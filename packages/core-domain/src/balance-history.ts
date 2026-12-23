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
    .filter((t) => t.mode === ledgerMode && inRange(t.at) && (t.side === "buy" || t.side === "sell"))
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))
    .map((t) => ({
      id: t.id,
      at: t.at.toISOString(),
      botId: t.botId,
      botName: t.botName,
      symbol: t.symbol,
      side: t.side,
      quantity: toNullableNumber(t.quantity),
      price: toNullableNumber(t.price),
      realizedPnl: t.side === "buy" ? null : toNullableNumber(t.realizedPnl),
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

// ---------------------------------------------------------------------------
// Trade assembly: filled buys and sells from existing fill records.
// ---------------------------------------------------------------------------

export type BotRef = { id: string; name: string | null } | null;

/** A sell recorded in the scoring ledger (paper or live). */
export type SellOutcomeInput = {
  id: string;
  metricMode: string;
  side: string;
  resolvedAt: Date;
  symbol: string;
  pnlUsd: unknown;
  orderIntentId: string | null;
  brokerOrderId: string | null;
  bot: BotRef;
};

/** A paper order intent. Paper fills are immediate and complete, and only filled intents reach "executed". */
export type PaperIntentInput = {
  id: string;
  side: string;
  symbol: string;
  status: string;
  executedAt: Date | null;
  updatedAt: Date;
  /** Number of broker orders on this intent; paper intents never have any. */
  brokerOrderCount: number;
  bot: BotRef;
};

/** A recorded paper fill (mind-map "PnLUpdate" card titled "Paper fill ..."). */
export type PaperFillCardInput = { id: string; orderIntentId: string | null; payloadJson: unknown };

/** A broker order attempt. filledQuantity is the quantity actually filled on that attempt. */
export type BrokerFillInput = {
  id: string;
  orderIntentId: string;
  side: string;
  symbol: string;
  status: string;
  filledQuantity: unknown;
  avgFillPrice: unknown;
  closedAt: Date | null;
  updatedAt: Date;
  /** Environment of the broker connection: only "live" belongs to live balance history. */
  connectionEnvironment: string | null;
  bot: BotRef;
};

function positive(v: unknown): number | null {
  const n = toNullableNumber(v);
  return n != null && n > 0 ? n : null;
}

/**
 * Sells: ledger sell rows for this mode, one per recorded sell fill.
 * Live sells are matched to their broker order for filled quantity and price; paper sells to the recorded paper fill.
 */
export function sellsFromOutcomes(input: {
  mode: BalanceHistoryMode;
  outcomes: SellOutcomeInput[];
  brokerOrders: BrokerFillInput[];
  paperFillCards: PaperFillCardInput[];
}): TradeRow[] {
  const ledgerMode = LEDGER_MODE_FOR[input.mode];
  return input.outcomes
    .filter((o) => o.metricMode === ledgerMode && o.side === "sell")
    .map((o) => {
      let quantity: number | null = null;
      let price: number | null = null;
      if (input.mode === "live") {
        const match = input.brokerOrders.find(
          (b) => o.brokerOrderId != null && b.id === o.brokerOrderId,
        );
        if (match) {
          quantity = positive(match.filledQuantity);
          price = positive(match.avgFillPrice);
        }
      } else {
        const card = o.orderIntentId ? input.paperFillCards.find((c) => c.orderIntentId === o.orderIntentId) : undefined;
        const p = (card?.payloadJson ?? {}) as Record<string, unknown>;
        quantity = positive(p.qty);
        price = positive(p.px);
      }
      return {
        id: o.id,
        mode: ledgerMode,
        at: o.resolvedAt,
        botId: o.bot?.id ?? null,
        botName: o.bot?.name ?? null,
        symbol: o.symbol,
        side: "sell",
        quantity,
        price,
        realizedPnl: toNullableNumber(o.pnlUsd),
      };
    });
}

/**
 * Paper buys: executed paper buy intents that have no broker orders. The intent row is permanent, so a buy stays
 * listed after its position is closed (unlike the standing open-position "hold" rows, which are deleted on close).
 * Quantity and price come from the recorded paper fill card; null when that record is missing.
 */
export function paperBuysFromIntents(input: { intents: PaperIntentInput[]; paperFillCards: PaperFillCardInput[] }): TradeRow[] {
  return input.intents
    .filter((i) => i.side === "buy" && i.status === "executed" && i.brokerOrderCount === 0)
    .map((i) => {
      const card = input.paperFillCards.find((c) => c.orderIntentId === i.id);
      const p = (card?.payloadJson ?? {}) as Record<string, unknown>;
      return {
        id: "paper-buy:" + i.id,
        mode: "paper",
        at: i.executedAt ?? i.updatedAt,
        botId: i.bot?.id ?? null,
        botName: i.bot?.name ?? null,
        symbol: i.symbol,
        side: "buy",
        quantity: positive(p.qty),
        price: positive(p.px),
        realizedPnl: null,
      };
    });
}

/**
 * Live fills from broker orders on live broker connections. One row per broker order attempt with a fill,
 * using only the filled quantity, whatever the attempt's final status (filled, partially filled then cancelled, etc.).
 * Attempts with no fill (unfilled, rejected, expired, cancelled, needs_attention) never appear.
 */
export function liveFillsFromBrokerOrders(orders: BrokerFillInput[], sides: ("buy" | "sell")[] = ["buy"]): TradeRow[] {
  return orders
    .filter((b) => b.connectionEnvironment === "live" && (sides as string[]).includes(b.side) && (positive(b.filledQuantity) ?? 0) > 0)
    .map((b) => ({
      id: "live-" + b.side + ":" + b.id,
      mode: "live",
      at: b.closedAt ?? b.updatedAt,
      botId: b.bot?.id ?? null,
      botName: b.bot?.name ?? null,
      symbol: b.symbol,
      side: b.side,
      quantity: positive(b.filledQuantity),
      price: positive(b.avgFillPrice),
      realizedPnl: null,
    }));
}

/**
 * Live sells: keep the ledger sell rows (they carry realized PnL). A filled live sell broker order that has no
 * ledger row (for example if the score write failed) is added from the broker record with realizedPnl null.
 */
export function liveSells(outcomes: TradeRow[], orders: BrokerFillInput[], outcomeBrokerIds: Map<string, string | null>): TradeRow[] {
  const covered = new Set<string>();
  for (const o of outcomes) {
    const ref = outcomeBrokerIds.get(o.id);
    if (!ref) continue;
    for (const b of orders) if (b.id === ref) covered.add(b.id);
  }
  const extra = liveFillsFromBrokerOrders(
    orders.filter((b) => !covered.has(b.id)),
    ["sell"],
  );
  return [...outcomes, ...extra];
}

/** Combine and de-duplicate by id (stable, unique ids per source). */
export function mergeTrades(...lists: TradeRow[][]): TradeRow[] {
  const seen = new Set<string>();
  const out: TradeRow[] = [];
  for (const list of lists) {
    for (const t of list) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}
