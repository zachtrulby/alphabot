/**
 * Trading HQ overview: turns GET /api/v1/balance-history responses into what the
 * composite graph, headline balance and balance ticker show.
 * Pure (no React / fetch) so it is unit-testable.
 *
 * Rules:
 * - Paper and live are never mixed: a response whose mode differs from the requested mode is rejected.
 * - Unknown (null) stays unknown. It is never turned into $0.
 * - empty / stale / unavailable are passed through so the UI can say so honestly.
 */

export type HqMode = "paper" | "live";
export type HqRange = "1d" | "1w" | "1m" | "all";
export type HqDataStatus = "ok" | "empty" | "stale" | "unavailable";

export type HqPoint = { at: string; ms: number; cash: number | null; positionsValue: number | null; totalBalance: number | null };
export type HqTrade = {
  id: string;
  at: string;
  ms: number;
  botId: string | null;
  botName: string | null;
  symbol: string;
  side: "buy" | "sell" | string;
  quantity: number | null;
  price: number | null;
  realizedPnl: number | null;
};

export type HqHistory = {
  mode: HqMode;
  startingBalance: number | null;
  points: HqPoint[];
  trades: HqTrade[];
  asOf: string | null;
  status: HqDataStatus;
  /** Why data is unavailable, when the client itself rejected or failed to load it. */
  problem: string | null;
};

export const HQ_RANGES: { id: HqRange; label: string; long: string }[] = [
  { id: "1d", label: "1D", long: "1D" },
  { id: "1w", label: "1W", long: "1W" },
  { id: "1m", label: "1M", long: "1M" },
  { id: "all", label: "All", long: "all time" },
];

export function modeLabel(mode: HqMode): string {
  return mode === "live" ? "live" : "paper";
}

/** Workspace botMode -> balance-history mode. live_shadow is not real money, so it views paper. */
export function hqModeForBotMode(botMode: string | null | undefined): HqMode {
  return botMode === "live_limited" || botMode === "live_full" ? "live" : "paper";
}

export function parseHqMode(v: string | null | undefined): HqMode | null {
  return v === "paper" || v === "live" ? v : null;
}

export function parseHqRange(v: string | null | undefined): HqRange | null {
  return v === "1d" || v === "1w" || v === "1m" || v === "all" ? v : null;
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function msOf(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

export function unavailableHistory(mode: HqMode, problem: string): HqHistory {
  return { mode, startingBalance: null, points: [], trades: [], asOf: null, status: "unavailable", problem };
}

/**
 * Validate and normalise an API body for the requested mode.
 * Anything malformed, or for the other mode, becomes "unavailable" rather than a guessed chart.
 */
export function parseBalanceHistory(body: unknown, requestedMode: HqMode): HqHistory {
  if (!body || typeof body !== "object") return unavailableHistory(requestedMode, "The balance history response was unreadable.");
  const b = body as Record<string, unknown>;
  if (b.mode !== requestedMode) {
    return unavailableHistory(requestedMode, `The balance history returned ${typeof b.mode === "string" ? b.mode : "no"} mode instead of ${requestedMode}.`);
  }
  const status = b.status;
  if (status !== "ok" && status !== "empty" && status !== "stale" && status !== "unavailable") {
    return unavailableHistory(requestedMode, "The balance history response had no status.");
  }
  const rawPoints = Array.isArray(b.points) ? b.points : [];
  const rawTrades = Array.isArray(b.trades) ? b.trades : [];

  const points: HqPoint[] = [];
  for (const p of rawPoints) {
    if (!p || typeof p !== "object") continue;
    const r = p as Record<string, unknown>;
    const ms = msOf(r.at);
    if (ms == null) continue;
    points.push({ at: r.at as string, ms, cash: num(r.cash), positionsValue: num(r.positionsValue), totalBalance: num(r.totalBalance) });
  }
  points.sort((a, c) => a.ms - c.ms);

  const trades: HqTrade[] = [];
  for (const t of rawTrades) {
    if (!t || typeof t !== "object") continue;
    const r = t as Record<string, unknown>;
    const ms = msOf(r.at);
    const id = str(r.id);
    if (ms == null || !id) continue;
    // Defense in depth: drop a trade that names the other ledger.
    if (typeof r.mode === "string" && r.mode !== requestedMode) continue;
    trades.push({
      id,
      at: r.at as string,
      ms,
      botId: str(r.botId),
      botName: str(r.botName),
      symbol: typeof r.symbol === "string" ? r.symbol : "?",
      side: typeof r.side === "string" ? r.side : "?",
      quantity: num(r.quantity),
      price: num(r.price),
      realizedPnl: r.side === "sell" ? num(r.realizedPnl) : null,
    });
  }
  trades.sort((a, c) => a.ms - c.ms);

  return {
    mode: requestedMode,
    startingBalance: num(b.startingBalance),
    points,
    trades,
    asOf: str(b.asOf),
    status,
    problem: null,
  };
}

/** Latest point whose total balance is known. */
export function latestKnownPoint(points: HqPoint[]): HqPoint | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i]!.totalBalance != null) return points[i]!;
  }
  return null;
}

export type HqHeadline = {
  balance: number | null;
  changeUsd: number | null;
  changePct: number | null;
  baseline: number | null;
};

/**
 * Headline balance and change over the range.
 * Balance: latest known total. Change: latest known total minus the range start
 * (startingBalance when the API gives one, else the first known total in range).
 */
export function headline(h: HqHistory): HqHeadline {
  if (h.status === "unavailable" && h.points.every((p) => p.totalBalance == null)) {
    return { balance: null, changeUsd: null, changePct: null, baseline: null };
  }
  const last = latestKnownPoint(h.points);
  const balance = last?.totalBalance ?? null;
  const first = h.points.find((p) => p.totalBalance != null) ?? null;
  const baseline = h.startingBalance ?? first?.totalBalance ?? null;
  if (balance == null || baseline == null) return { balance, changeUsd: null, changePct: null, baseline };
  const changeUsd = balance - baseline;
  const changePct = baseline !== 0 ? (changeUsd / baseline) * 100 : null;
  return { balance, changeUsd, changePct, baseline };
}

export type TickerKind = "buy" | "sell" | "balance";

export type TickerRow = {
  id: string;
  kind: TickerKind;
  ms: number;
  at: string;
  label: string;
  detail: string | null;
  /** Signed effect on total balance when known; null = unknown (shown as unknown, never $0). */
  deltaUsd: number | null;
  balanceAfter: number | null;
  tradeId: string | null;
};

function balanceAtOrBefore(points: HqPoint[], ms: number): number | null {
  let ans: number | null = null;
  for (const p of points) {
    if (p.ms > ms) break;
    if (p.totalBalance != null) ans = p.totalBalance;
  }
  return ans;
}

/**
 * Balance ticker rows, newest first, from real trades and real balance snapshots.
 * - Each trade is a row (sells carry realized P&L when known).
 * - Each snapshot-to-snapshot change that no trade explains is a "Balance change" row
 *   (price moves on held shares, deposits, etc.).
 */
export function buildTicker(h: HqHistory): TickerRow[] {
  const rows: TickerRow[] = [];
  for (const t of h.trades) {
    const who = t.botName ?? "Quant";
    const qty = t.quantity != null ? `${t.quantity} ` : "";
    rows.push({
      id: `t:${t.id}`,
      kind: t.side === "sell" ? "sell" : "buy",
      ms: t.ms,
      at: t.at,
      label: `${t.side === "sell" ? "Sell" : t.side === "buy" ? "Buy" : t.side} · ${who}`,
      detail: `${qty}${t.symbol}${t.price != null ? ` @ ${formatUsd(t.price)}` : ""}`,
      deltaUsd: t.side === "sell" ? t.realizedPnl : null,
      balanceAfter: balanceAtOrBefore(h.points, t.ms),
      tradeId: t.id,
    });
  }
  const known = h.points.filter((p) => p.totalBalance != null);
  for (let i = 1; i < known.length; i++) {
    const prev = known[i - 1]!;
    const cur = known[i]!;
    const delta = cur.totalBalance! - prev.totalBalance!;
    if (Math.abs(delta) < 0.005) continue;
    const traded = h.trades.some((t) => t.ms > prev.ms && t.ms <= cur.ms);
    if (traded) continue;
    rows.push({
      id: `b:${cur.at}`,
      kind: "balance",
      ms: cur.ms,
      at: cur.at,
      label: "Balance change",
      detail: "Between balance snapshots",
      deltaUsd: delta,
      balanceAfter: cur.totalBalance,
      tradeId: null,
    });
  }
  rows.sort((a, b) => b.ms - a.ms || a.id.localeCompare(b.id));
  return rows;
}

export type ChartMarker = { tradeId: string; x: number; y: number | null; side: string; label: string };

export type ChartGeometry = {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
};

export const DEFAULT_CHART: ChartGeometry = { width: 720, height: 260, padLeft: 64, padRight: 64, padTop: 18, padBottom: 28 };
/** Narrow screens: smaller coordinate space so text stays readable when the SVG is scaled down. */
export const PHONE_CHART: ChartGeometry = { width: 340, height: 250, padLeft: 58, padRight: 52, padTop: 20, padBottom: 30 };

export type ChartModel = {
  /** SVG path segments; gaps where total balance is unknown break the line. */
  segments: string[];
  markers: ChartMarker[];
  yTicks: { y: number; value: number }[];
  xTicks: { x: number; ms: number }[];
  startLine: { y: number; value: number } | null;
  lastPoint: { x: number; y: number; value: number } | null;
  hasLine: boolean;
  minMs: number;
  maxMs: number;
};

/** Build SVG geometry for the balance line plus trade markers. */
export function buildChart(h: HqHistory, g: ChartGeometry = DEFAULT_CHART): ChartModel {
  const known = h.points.filter((p) => p.totalBalance != null);
  const times = [...h.points.map((p) => p.ms), ...h.trades.map((t) => t.ms)];
  let minMs = times.length ? Math.min(...times) : 0;
  let maxMs = times.length ? Math.max(...times) : 1;
  if (maxMs - minMs < 60_000) {
    minMs -= 30 * 60_000;
    maxMs += 30 * 60_000;
  }
  const values = known.map((p) => p.totalBalance!);
  if (h.startingBalance != null) values.push(h.startingBalance);
  let lo = values.length ? Math.min(...values) : 0;
  let hi = values.length ? Math.max(...values) : 1;
  const span = hi - lo;
  const pad = span > 0 ? span * 0.15 : Math.max(Math.abs(hi) * 0.01, 1);
  lo -= pad;
  hi += pad;

  const innerW = g.width - g.padLeft - g.padRight;
  const innerH = g.height - g.padTop - g.padBottom;
  const x = (ms: number) => g.padLeft + ((ms - minMs) / (maxMs - minMs)) * innerW;
  const y = (v: number) => g.padTop + (1 - (v - lo) / (hi - lo)) * innerH;

  const segments: string[] = [];
  let cur: string[] = [];
  for (const p of h.points) {
    if (p.totalBalance == null) {
      if (cur.length) segments.push(cur.join(" "));
      cur = [];
      continue;
    }
    cur.push(`${cur.length ? "L" : "M"}${x(p.ms).toFixed(1)},${y(p.totalBalance).toFixed(1)}`);
  }
  if (cur.length) segments.push(cur.join(" "));

  const markers: ChartMarker[] = h.trades.map((t) => {
    const before = balanceAtOrBefore(h.points, t.ms);
    return {
      tradeId: t.id,
      x: x(t.ms),
      y: before != null ? y(before) : null,
      side: t.side,
      label: `${t.side === "buy" ? "Buy" : t.side === "sell" ? "Sell" : t.side} ${t.quantity != null ? t.quantity + " " : ""}${t.symbol}${t.botName ? " · " + t.botName : ""}`,
    };
  });

  const yTicks = [0, 0.5, 1].map((f) => {
    const v = lo + (hi - lo) * f;
    return { y: y(v), value: v };
  });
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const ms = minMs + (maxMs - minMs) * f;
    return { x: x(ms), ms };
  });
  const last = known[known.length - 1];
  return {
    segments,
    markers,
    yTicks,
    xTicks,
    startLine: h.startingBalance != null ? { y: y(h.startingBalance), value: h.startingBalance } : null,
    lastPoint: last ? { x: x(last.ms), y: y(last.totalBalance!), value: last.totalBalance! } : null,
    hasLine: known.length > 0,
    minMs,
    maxMs,
  };
}

export function formatUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Short axis label: time for 1D, day otherwise. */
export function formatAxisEt(ms: number, range: HqRange): string {
  if (range === "1d") return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(ms));
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date(ms));
}

export function formatSignedUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Math.round(v * 100) / 100;
  if (r === 0) return "±$0.00";
  return `${r > 0 ? "+" : "-"}$${Math.abs(r).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatSignedPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Math.round(v * 100) / 100;
  return `${r > 0 ? "+" : r < 0 ? "-" : ""}${Math.abs(r).toFixed(2)}%`;
}

export function formatEt(ms: number, withDay = true): string {
  const opts: Intl.DateTimeFormatOptions = withDay
    ? { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
    : { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" };
  return `${new Intl.DateTimeFormat("en-US", opts).format(new Date(ms))} ET`;
}

/** Honest message for non-ok states, or null when ok. */
export function statusMessage(h: HqHistory): string | null {
  const m = modeLabel(h.mode);
  switch (h.status) {
    case "ok":
      return null;
    case "empty":
      return `No ${m} balance history recorded yet. Balance snapshots are saved about every 5 minutes, whether or not quants are running; nothing is shown in their place.`;
    case "stale":
      return `Stale: the latest ${m} balance snapshot${h.asOf ? ` is from ${formatEt(Date.parse(h.asOf))}` : " is old"}. Figures are frozen at the last update.`;
    case "unavailable":
      return `${m[0]!.toUpperCase()}${m.slice(1)} balance history is unavailable${h.problem ? `: ${h.problem}` : "."} No number is shown in its place.`;
  }
}

