/**
 * Balance history response builder for GET /api/v1/balance-history.
 * Pure (no Prisma / Next imports) so mode separation, null handling and status rules are unit-testable.
 */

export type BalanceHistoryMode = "paper" | "live";
export type BalanceHistoryRange = "1d" | "1w" | "1m" | "all";
export type BalanceHistoryStatus = "ok" | "empty" | "stale" | "unavailable";

export type SnapshotRow = {
  mode: string;
  capturedAt: Date;
  cashUsd: unknown;
  positionsValueUsd: unknown;
  totalBalanceUsd: unknown;
  status: string;
};

export type TradeRow = {
  id: string;
  mode: string;
  at: Date;
  botId: string | null;
  botName: string | null;
  symbol: string;
  side: string;
  quantity: number | null;
  price: number | null;
  realizedPnl: number | null;
};

export type BalanceHistoryResponse = {
  mode: BalanceHistoryMode;
  startingBalance: number | null;
  points: { at: string; cash: number | null; positionsValue: number | null; totalBalance: number | null }[];
  trades: {
    id: string;
    at: string;
    botId: string | null;
    botName: string | null;
    symbol: string;
    side: string;
    quantity: number | null;
    price: number | null;
    realizedPnl: number | null;
  }[];
  asOf: string;
  status: BalanceHistoryStatus;
};

/** Ledger metricMode that belongs to each balance mode. Shadow and backtest rows belong to neither. */
export const LEDGER_MODE_FOR: Record<BalanceHistoryMode, string> = { paper: "paper", live: "live" };

/** Latest snapshot older than this is stale. */
export const BALANCE_STALE_AFTER_MS = 30 * 60_000;

const RANGE_MS: Record<Exclude<BalanceHistoryRange, "all">, number> = {
  "1d": 86_400_000,
  "1w": 7 * 86_400_000,
  "1m": 30 * 86_400_000,
};

export function rangeStart(range: BalanceHistoryRange, now: Date): Date | null {
  if (range === "all") return null;
  return new Date(now.getTime() - RANGE_MS[range]);
}

export function parseMode(v: string | null): BalanceHistoryMode | null {
  if (v == null || v === "") return "paper";
  return v === "paper" || v === "live" ? v : null;
}

export function parseRange(v: string | null): BalanceHistoryRange | null {
  if (v == null || v === "") return "1d";
  return v === "1d" || v === "1w" || v === "1m" || v === "all" ? v : null;
}

/** Decimal / string / number to finite number, else null. Never coerces unknown to 0. */
export function toNullableNumber(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    if (v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof v === "object" && typeof (v as { toString?: unknown }).toString === "function") {
    const s = String(v);
    if (s === "[object Object]") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function buildBalanceHistory(input: {
  mode: BalanceHistoryMode;
  range: BalanceHistoryRange;
  now: Date;
  snapshots: SnapshotRow[];
  trades: TradeRow[];
  /** Configured starting balance when known (paper: starting cash); null otherwise. */
  configuredStartingBalance: number | null;
}): BalanceHistoryResponse {
  const start = rangeStart(input.range, input.now);
  const inRange = (d: Date) => (start == null || d >= start) && d <= input.now;

  // Defense in depth: drop any row from the other mode even if the query leaked it.
  const snaps = input.snapshots
    .filter((s) => s.mode === input.mode && inRange(s.capturedAt))
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());

  const points = snaps.map((s) => {
    const unreadable = s.status === "unavailable";
    return {
      at: s.capturedAt.toISOString(),
      cash: unreadable ? null : toNullableNumber(s.cashUsd),
      positionsValue: unreadable ? null : toNullableNumber(s.positionsValueUsd),
      totalBalance: unreadable ? null : toNullableNumber(s.totalBalanceUsd),
    };
  });

  const ledgerMode = LEDGER_MODE_FOR[input.mode];
  const trades = input.trades
    .filter((t) => t.mode === ledgerMode && inRange(t.at))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((t) => ({
      id: t.id,
      at: t.at.toISOString(),
      botId: t.botId,
      botName: t.botName,
      symbol: t.symbol,
      side: t.side,
      quantity: toNullableNumber(t.quantity),
      price: toNullableNumber(t.price),
      realizedPnl: toNullableNumber(t.realizedPnl),
    }));

  const valued = points.filter((p) => p.totalBalance != null);
  let startingBalance: number | null;
  if (input.range === "all" && input.configuredStartingBalance != null) {
    startingBalance = input.configuredStartingBalance;
  } else {
    startingBalance = valued[0]?.totalBalance ?? null;
  }

  const latest = snaps[snaps.length - 1];
  let status: BalanceHistoryStatus;
  if (!latest) {
    status = trades.length > 0 ? "unavailable" : "empty";
  } else if (latest.status === "unavailable" || points[points.length - 1]!.totalBalance == null) {
    status = "unavailable";
  } else if (latest.status === "stale" || input.now.getTime() - latest.capturedAt.getTime() > BALANCE_STALE_AFTER_MS) {
    status = "stale";
  } else {
    status = "ok";
  }

  return {
    mode: input.mode,
    startingBalance,
    points,
    trades,
    asOf: (latest?.capturedAt ?? input.now).toISOString(),
    status,
  };
}
