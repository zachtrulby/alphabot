/**
 * Live balance line and history since the last paper reset.
 * Pure (no Prisma / Next / fetch) so reconstruction, reset boundaries, partial data,
 * stale quotes and closed-market behaviour are unit-testable.
 *
 * Rules:
 * - Paper and live are never mixed: callers pass one mode's records only, and the result names its mode.
 * - A balance is only computed from stored records. When it cannot be derived, the point is null (a gap).
 * - Reconstructed points are labelled "reconstructed"; recorded snapshots are "recorded"; the newest
 *   point valued with a current quote is "live".
 * - Trades before the last paper reset belong to the earlier balance and are flagged beforeReset.
 */

import { usEquityMarketClock } from "./market-clock.js";

export type LineMode = "paper" | "live";
export type PointKind = "recorded" | "reconstructed" | "live" | "reset";

export type LinePoint = {
  at: string;
  cash: number | null;
  positionsValue: number | null;
  totalBalance: number | null;
  kind: PointKind;
};

export type LineTrade = {
  id: string;
  at: Date;
  botId: string | null;
  botName: string | null;
  symbol: string;
  side: "buy" | "sell";
  quantity: number | null;
  price: number | null;
  notionalUsd: number | null;
  realizedPnl: number | null;
  cashAfterFill: number | null;
};

export type ResetEvent = { at: Date; cashUsd: number | null; previousCashUsd: number | null };
export type PriceObs = { symbol: string; atMs: number; price: number };
export type HeldPosition = { symbol: string; qty: number };
export type SnapshotInput = {
  capturedAt: Date;
  cashUsd: number | null;
  positionsValueUsd: number | null;
  totalBalanceUsd: number | null;
  status: string;
};

export type QuoteState = "fresh" | "stale" | "missing" | "closed" | "none";
export type LiveQuote = { symbol: string; price: number | null; quoteAtMs: number | null; source: string | null };

export type LiveState = {
  live: boolean;
  quoteState: QuoteState;
  marketOpen: boolean;
  holdings: { symbol: string; qty: number; price: number | null; quoteAt: string | null }[];
  allCash: boolean;
  cash: number | null;
  balance: number | null;
  updatedAt: string | null;
  message: string | null;
  refreshSeconds: number;
};

export type Reconciliation = {
  status: "ok" | "gap" | "not_checked";
  computedCash: number | null;
  storedCash: number | null;
  detail: string | null;
};

export type TradeFlow = {
  id: string;
  cashFlowUsd: number | null;
  balanceAfter: number | null;
  quantity: number | null;
  price: number | null;
  beforeReset: boolean;
};

export type BalanceLineResult = {
  mode: LineMode;
  points: LinePoint[];
  flows: TradeFlow[];
  reset: { at: string; cashUsd: number | null; previousCashUsd: number | null } | null;
  tradesBeforeReset: number;
  startingBalance: number | null;
  reconciliation: Reconciliation;
  live: LiveState;
  notes: string[];
};

export const LIVE_REFRESH_SECONDS = 10;
export const IDLE_REFRESH_SECONDS = 30;
export const QUOTE_STALE_MS = 2 * 60_000;
export const HISTORY_PRICE_MAX_AGE_OPEN_MS = 90 * 60_000;
export const HISTORY_PRICE_MAX_AGE_CLOSED_MS = 4 * 86_400_000;
const EPS = 1e-9;
const CASH_TOLERANCE = 0.01;

export function isCryptoSymbol(symbol: string): boolean { return symbol.includes("/"); }
export function equityMarketOpen(atMs: number): boolean { return usEquityMarketClock(new Date(atMs)).isOpen; }
function r8(n: number): number { return Math.round(n * 1e8) / 1e8; }
function iso(ms: number): string { return new Date(ms).toISOString(); }

type Lot = { qty: number; cost: number };

export function replayPaperLedger(
  startCash: number,
  trades: LineTrade[],
): {
  states: { trade: LineTrade; cash: number | null; positions: Map<string, Lot> | null; derivedQty: number | null }[];
  endCash: number | null;
  endPositions: Map<string, Lot> | null;
} {
  let cash: number | null = startCash;
  let pos: Map<string, Lot> | null = new Map();
  const states: { trade: LineTrade; cash: number | null; positions: Map<string, Lot> | null; derivedQty: number | null }[] = [];
  for (const t of trades) {
    const notional = t.notionalUsd ?? (t.quantity != null && t.price != null ? t.quantity * t.price : null);
    let qty = t.quantity;
    if (qty == null && t.price != null && t.price > 0 && notional != null) qty = notional / t.price;

    if (t.side === "buy") {
      if (cash != null) {
        if (t.cashAfterFill != null) cash = t.cashAfterFill;
        else if (notional != null) cash = cash - notional;
        else cash = null;
      }
      if (pos != null) {
        if (qty == null || t.price == null) pos = null;
        else {
          const next: Map<string, Lot> = new Map<string, Lot>([...pos].map(([k, v]) => [k, { ...v }]));
          const lot = next.get(t.symbol) ?? { qty: 0, cost: 0 };
          lot.cost += qty * t.price;
          lot.qty += qty;
          next.set(t.symbol, lot);
          pos = next;
        }
      }
    } else {
      const held = pos?.get(t.symbol) ?? null;
      if (qty == null && held && notional != null && t.realizedPnl != null && Math.abs(notional - held.cost - t.realizedPnl) <= CASH_TOLERANCE) {
        qty = held.qty;
      }
      if (cash != null) {
        if (t.cashAfterFill != null) cash = t.cashAfterFill;
        else if (notional != null) cash = cash + notional;
        else cash = null;
      }
      if (pos != null) {
        if (qty == null || !held || qty > held.qty + 1e-6) pos = null;
        else {
          const next: Map<string, Lot> = new Map<string, Lot>([...pos].map(([k, v]) => [k, { ...v }]));
          const lot = next.get(t.symbol)!;
          const avg = lot.qty > EPS ? lot.cost / lot.qty : 0;
          lot.qty -= qty;
          lot.cost -= avg * qty;
          if (lot.qty <= 1e-9) next.delete(t.symbol);
          pos = next;
        }
      }
    }
    states.push({ trade: t, cash: cash == null ? null : r8(cash), positions: pos, derivedQty: qty });
  }
  return { states, endCash: cash == null ? null : r8(cash), endPositions: pos };
}

function priceAt(obs: PriceObs[], symbol: string, atMs: number): number | null {
  let best: PriceObs | null = null;
  for (const o of obs) {
    if (o.symbol !== symbol || o.atMs > atMs) continue;
    if (!best || o.atMs >= best.atMs) best = o;
  }
  if (!best) return null;
  const age = atMs - best.atMs;
  const maxAge = isCryptoSymbol(symbol) || equityMarketOpen(atMs) ? HISTORY_PRICE_MAX_AGE_OPEN_MS : HISTORY_PRICE_MAX_AGE_CLOSED_MS;
  return age <= maxAge ? best.price : null;
}

function heldList(pos: Map<string, Lot> | null): HeldPosition[] | null {
  if (pos == null) return null;
  return [...pos].filter(([, l]) => l.qty > EPS).map(([symbol, l]) => ({ symbol, qty: l.qty }));
}

function valueHeld(cash: number | null, held: HeldPosition[] | null, obs: PriceObs[], atMs: number): { positionsValue: number | null; total: number | null } {
  if (cash == null || held == null) return { positionsValue: null, total: null };
  let pv = 0;
  for (const h of held) {
    const px = priceAt(obs, h.symbol, atMs);
    if (px == null) return { positionsValue: null, total: null };
    pv += h.qty * px;
  }
  return { positionsValue: r8(pv), total: r8(cash + pv) };
}

function sameHoldings(a: HeldPosition[] | null, b: HeldPosition[]): boolean {
  if (a == null) return false;
  const norm = (xs: HeldPosition[]) => xs.filter((x) => x.qty > EPS).map((x) => x.symbol + ":" + x.qty.toFixed(6)).sort().join("|");
  return norm(a) === norm(b);
}

export type BuildPaperLineInput = {
  now: Date;
  rangeStartMs: number | null;
  reset: ResetEvent | null;
  trades: LineTrade[];
  prices: PriceObs[];
  snapshots: SnapshotInput[];
  current: { cashUsd: number | null; positions: HeldPosition[] } | null;
  quotes: LiveQuote[];
  quoteSourceAvailable: boolean;
};

export function buildPaperLine(input: BuildPaperLineInput): BalanceLineResult {
  const nowMs = input.now.getTime();
  const notes: string[] = [];
  const reset = input.reset;
  const resetMs = reset ? reset.at.getTime() : null;
  const allTrades = [...input.trades].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  const since = allTrades.filter((t) => resetMs == null || t.at.getTime() >= resetMs);
  const before = allTrades.filter((t) => resetMs != null && t.at.getTime() < resetMs);

  const flows: TradeFlow[] = [];
  const points: LinePoint[] = [];
  let reconciliation: Reconciliation = { status: "not_checked", computedCash: null, storedCash: input.current?.cashUsd ?? null, detail: null };

  type Segment = { fromMs: number; toMs: number; cash: number | null; held: HeldPosition[] | null };
  const segments: Segment[] = [];
  const anchors: { ms: number; cash: number | null; total: number | null; kind: PointKind }[] = [];

  if (reset && reset.cashUsd != null) {
    const replay = replayPaperLedger(reset.cashUsd, since);
    anchors.push({ ms: resetMs!, cash: reset.cashUsd, total: reset.cashUsd, kind: "reset" });
    let prevMs = resetMs!;
    let prevCash: number | null = reset.cashUsd;
    let prevHeld: HeldPosition[] | null = [];
    for (const s of replay.states) {
      const t = s.trade;
      const ms = t.at.getTime();
      segments.push({ fromMs: prevMs, toMs: ms, cash: prevCash, held: prevHeld });
      const effQty = t.quantity ?? s.derivedQty;
      const effPx = t.price ?? (t.notionalUsd != null && effQty != null && effQty > EPS ? r8(t.notionalUsd / effQty) : null);
      const cashFlowUsd = t.notionalUsd != null ? r8(t.side === "buy" ? -t.notionalUsd : t.notionalUsd) : effQty != null && effPx != null ? r8((t.side === "buy" ? -1 : 1) * effQty * effPx) : null;
      const heldAfter = heldList(s.positions);
      let totalAfter: number | null = null;
      if (s.cash != null && heldAfter != null) {
        totalAfter = s.cash;
        for (const h of heldAfter) {
          const px = h.symbol === t.symbol && effPx != null ? effPx : priceAt(input.prices, h.symbol, ms);
          if (px == null) { totalAfter = null; break; }
          totalAfter += h.qty * px;
        }
        if (totalAfter != null) totalAfter = r8(totalAfter);
      }
      anchors.push({ ms, cash: s.cash, total: totalAfter, kind: "reconstructed" });
      flows.push({ id: t.id, cashFlowUsd, balanceAfter: totalAfter, quantity: effQty, price: effPx, beforeReset: false });
      prevMs = ms;
      prevCash = s.cash;
      prevHeld = heldAfter;
    }
    segments.push({ fromMs: prevMs, toMs: nowMs, cash: prevCash, held: prevHeld });
    const storedCash = input.current?.cashUsd ?? null;
    const endHeld = heldList(replay.endPositions);
    if (storedCash == null || replay.endCash == null || endHeld == null) {
      reconciliation = { status: "gap", computedCash: replay.endCash, storedCash, detail: "The balance since the paper reset could not be fully derived from stored records." };
    } else if (Math.abs(storedCash - replay.endCash) > CASH_TOLERANCE || !sameHoldings(endHeld, input.current!.positions)) {
      reconciliation = {
        status: "gap",
        computedCash: replay.endCash,
        storedCash,
        detail: "The trades since the paper reset do not reconcile to the stored paper cash and holdings, so reconstructed history is not drawn.",
      };
    } else {
      reconciliation = { status: "ok", computedCash: replay.endCash, storedCash, detail: null };
    }
  } else if (reset) {
    reconciliation = { status: "gap", computedCash: null, storedCash: input.current?.cashUsd ?? null, detail: "The paper reset record has no cash amount." };
  } else {
    for (const t of since) {
      flows.push({ id: t.id, cashFlowUsd: t.notionalUsd != null ? r8(t.side === "buy" ? -t.notionalUsd : t.notionalUsd) : null, balanceAfter: null, quantity: t.quantity, price: t.price, beforeReset: false });
    }
    notes.push("No paper reset is recorded, so history comes only from recorded balance snapshots.");
  }

  const drawReconstructed = reconciliation.status === "ok";
  if (reconciliation.status === "gap") {
    for (const f of flows) f.balanceAfter = null;
    if (reconciliation.detail) notes.push(reconciliation.detail);
  }

  if (drawReconstructed) {
    for (const a of anchors) {
      points.push({ at: iso(a.ms), cash: a.cash, positionsValue: a.total != null && a.cash != null ? r8(a.total - a.cash) : null, totalBalance: a.total, kind: a.kind });
    }
    for (const seg of segments) {
      if (!seg.held || seg.held.length === 0) continue;
      const times = new Set<number>();
      for (const p of input.prices) {
        if (p.atMs > seg.fromMs && p.atMs < seg.toMs && seg.held.some((h) => h.symbol === p.symbol)) times.add(p.atMs);
      }
      for (const ms of [...times].sort((a, b) => a - b)) {
        const v = valueHeld(seg.cash, seg.held, input.prices, ms);
        points.push({ at: iso(ms), cash: seg.cash, positionsValue: v.positionsValue, totalBalance: v.total, kind: "reconstructed" });
      }
    }
  }

  const validSnaps = input.snapshots.filter((s) => resetMs == null || s.capturedAt.getTime() >= resetMs);
  const firstSnapMs = validSnaps.length > 0 ? Math.min(...validSnaps.map((s) => s.capturedAt.getTime())) : Infinity;
  for (const s of validSnaps) {
    const unreadable = s.status === "unavailable";
    points.push({
      at: s.capturedAt.toISOString(),
      cash: unreadable ? null : s.cashUsd,
      positionsValue: unreadable ? null : s.positionsValueUsd,
      totalBalance: unreadable ? null : s.totalBalanceUsd,
      kind: "recorded",
    });
  }

  if (drawReconstructed && segments.length > 0) {
    const lastSeg = segments[segments.length - 1]!;
    if (lastSeg.held && lastSeg.held.length === 0 && lastSeg.cash != null && Number.isFinite(firstSnapMs) && firstSnapMs > lastSeg.fromMs + 1000) {
      points.push({ at: iso(firstSnapMs - 1000), cash: lastSeg.cash, positionsValue: 0, totalBalance: lastSeg.cash, kind: "reconstructed" });
    }
  }

  for (const t of before) {
    flows.push({
      id: t.id,
      cashFlowUsd: t.notionalUsd != null ? r8(t.side === "buy" ? -t.notionalUsd : t.notionalUsd) : null,
      balanceAfter: null,
      quantity: t.quantity,
      price: t.price,
      beforeReset: true,
    });
  }

  const live = liveState({
    mode: "paper",
    now: input.now,
    cash: input.current?.cashUsd ?? null,
    positions: input.current?.positions ?? null,
    quotes: input.quotes,
    quoteSourceAvailable: input.quoteSourceAvailable,
    storedFresh: true,
  });
  if (live.balance != null && (live.live || live.allCash)) {
    points.push({
      at: live.updatedAt ?? input.now.toISOString(),
      cash: live.cash,
      positionsValue: live.cash != null ? r8(live.balance - live.cash) : null,
      totalBalance: live.balance,
      kind: live.live ? "live" : "recorded",
    });
  }

  const inRange = (p: LinePoint) => input.rangeStartMs == null || Date.parse(p.at) >= input.rangeStartMs;
  const sorted = points.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || kindOrder(a.kind) - kindOrder(b.kind));
  // Break the reconstructed line where shares were held but no market price covers the span,
  // instead of drawing a straight line across missing prices.
  if (drawReconstructed) {
    const withGaps: LinePoint[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i]!;
      withGaps.push(p);
      const q = sorted[i + 1];
      if (!q || p.totalBalance == null || q.totalBalance == null) continue;
      const a = Date.parse(p.at);
      const b = Date.parse(q.at);
      if (b - a <= HISTORY_PRICE_MAX_AGE_OPEN_MS) continue;
      const heldDuring = segments.some((sg) => sg.held != null && sg.held.length > 0 && sg.fromMs <= a + 1000 && sg.toMs >= b - 1000);
      if (!heldDuring) continue;
      let openInside = false;
      for (let t = a + 15 * 60_000; t < b && !openInside; t += 15 * 60_000) if (equityMarketOpen(t)) openInside = true;
      if (!openInside) continue;
      withGaps.push({ at: iso(a + 1), cash: null, positionsValue: null, totalBalance: null, kind: "reconstructed" });
      withGaps.push({ at: iso(b - 1), cash: null, positionsValue: null, totalBalance: null, kind: "reconstructed" });
    }
    sorted.length = 0;
    sorted.push(...withGaps);
  }
  let out = sorted.filter(inRange);
  if (input.rangeStartMs != null) {
    const beforeRange = sorted.filter((p) => !inRange(p) && p.totalBalance != null);
    const carry = beforeRange[beforeRange.length - 1];
    if (carry && (out.length === 0 || Date.parse(out[0]!.at) > input.rangeStartMs)) {
      out = [{ ...carry, at: iso(input.rangeStartMs), kind: carry.kind === "reset" ? "reconstructed" : carry.kind }, ...out];
    }
  }

  const startInRange = reset && reset.cashUsd != null && (input.rangeStartMs == null || resetMs! >= input.rangeStartMs);
  const startingBalance = startInRange ? reset!.cashUsd : (out.find((p) => p.totalBalance != null)?.totalBalance ?? null);

  return {
    mode: "paper",
    points: out,
    flows,
    reset: reset ? { at: reset.at.toISOString(), cashUsd: reset.cashUsd, previousCashUsd: reset.previousCashUsd } : null,
    tradesBeforeReset: before.length,
    startingBalance,
    reconciliation,
    live,
    notes,
  };
}

function kindOrder(k: PointKind): number {
  return k === "reset" ? 0 : k === "reconstructed" ? 1 : k === "recorded" ? 2 : 3;
}

export function liveState(input: {
  mode: LineMode;
  now: Date;
  cash: number | null;
  positions: HeldPosition[] | null;
  quotes: LiveQuote[];
  quoteSourceAvailable: boolean;
  storedFresh: boolean;
  storedAt?: Date | null;
}): LiveState {
  const nowMs = input.now.getTime();
  const m = input.mode;
  if (input.cash == null || input.positions == null) {
    return {
      live: false, quoteState: "none", marketOpen: equityMarketOpen(nowMs), holdings: [], allCash: false, cash: input.cash, balance: null,
      updatedAt: null, message: "The " + m + " balance cannot be read right now.", refreshSeconds: IDLE_REFRESH_SECONDS,
    };
  }
  const held = input.positions.filter((p) => p.qty > EPS);
  if (held.length === 0) {
    return {
      live: false, quoteState: "none", marketOpen: equityMarketOpen(nowMs), holdings: [], allCash: true, cash: input.cash, balance: r8(input.cash),
      updatedAt: input.now.toISOString(),
      message: "All cash, no shares held: the " + m + " line stays flat at " + usd(input.cash) + " until a trade fills.",
      refreshSeconds: IDLE_REFRESH_SECONDS,
    };
  }
  const equities = held.filter((h) => !isCryptoSymbol(h.symbol));
  const marketOpen = equities.length === 0 ? true : equityMarketOpen(nowMs);
  const holdings = held.map((h) => {
    const q = input.quotes.find((x) => x.symbol === h.symbol);
    return { symbol: h.symbol, qty: h.qty, price: q?.price ?? null, quoteAt: q?.quoteAtMs != null ? iso(q.quoteAtMs) : null };
  });
  const names = held.map((h) => fmtQty(h.qty) + " " + h.symbol).join(", ");
  const base = { marketOpen, holdings, allCash: false, cash: input.cash };
  if (!input.storedFresh) {
    return {
      ...base, live: false, quoteState: "stale", balance: null, updatedAt: input.storedAt ? input.storedAt.toISOString() : null,
      message: "Stored live broker balances are stale" + (input.storedAt ? " (from " + fmtEt(input.storedAt.getTime()) + ")" : "") + "; the line is not updated live.",
      refreshSeconds: IDLE_REFRESH_SECONDS,
    };
  }
  if (!marketOpen) {
    return {
      ...base, live: false, quoteState: "closed", balance: null, updatedAt: null,
      message: "Market closed: holding " + names + ". The line is not updated live until the market opens.",
      refreshSeconds: IDLE_REFRESH_SECONDS,
    };
  }
  if (!input.quoteSourceAvailable) {
    return {
      ...base, live: false, quoteState: "missing", balance: null, updatedAt: null,
      message: "Holding " + names + ", but no real quote source is connected; the balance is not valued live.",
      refreshSeconds: IDLE_REFRESH_SECONDS,
    };
  }
  const missing = holdings.filter((h) => h.price == null);
  if (missing.length > 0) {
    return {
      ...base, live: false, quoteState: "missing", balance: null, updatedAt: null,
      message: "Holding " + names + ", but no current quote for " + missing.map((x) => x.symbol).join(", ") + "; the live balance is unknown.",
      refreshSeconds: LIVE_REFRESH_SECONDS,
    };
  }
  const stale = holdings.filter((h) => h.quoteAt == null || nowMs - Date.parse(h.quoteAt) > QUOTE_STALE_MS);
  let balance = input.cash;
  for (const h of holdings) balance += h.qty * h.price!;
  const oldest = Math.min(...holdings.map((h) => (h.quoteAt ? Date.parse(h.quoteAt) : 0)));
  if (stale.length > 0) {
    return {
      ...base, live: false, quoteState: "stale", balance: r8(balance), updatedAt: oldest > 0 ? iso(oldest) : null,
      message: "Quote for " + stale.map((s) => s.symbol).join(", ") + " is stale" + (oldest > 0 ? " (from " + fmtEt(oldest) + ")" : "") + "; the line is not updated live.",
      refreshSeconds: LIVE_REFRESH_SECONDS,
    };
  }
  return {
    ...base, live: true, quoteState: "fresh", balance: r8(balance), updatedAt: iso(oldest),
    message: "Live: holding " + names + ", valued with real quotes.",
    refreshSeconds: LIVE_REFRESH_SECONDS,
  };
}

function usd(v: number): string {
  return (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtQty(q: number): string {
  const abs = Math.abs(q);
  const digits = abs >= 1 ? 4 : abs >= 0.01 ? 5 : 8;
  return Number(q.toFixed(digits)).toLocaleString("en-US", { maximumFractionDigits: digits });
}

function fmtEt(ms: number): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms)) + " ET";
}

export type BuildLiveLineInput = {
  now: Date;
  rangeStartMs: number | null;
  snapshots: SnapshotInput[];
  cash: number | null;
  positions: HeldPosition[] | null;
  storedAt: Date | null;
  storedFresh: boolean;
  quotes: LiveQuote[];
  quoteSourceAvailable: boolean;
};

export function buildLiveLine(input: BuildLiveLineInput): BalanceLineResult {
  const points: LinePoint[] = [];
  for (const s of input.snapshots) {
    const ms = s.capturedAt.getTime();
    if (input.rangeStartMs != null && ms < input.rangeStartMs) continue;
    const unreadable = s.status === "unavailable";
    points.push({
      at: s.capturedAt.toISOString(),
      cash: unreadable ? null : s.cashUsd,
      positionsValue: unreadable ? null : s.positionsValueUsd,
      totalBalance: unreadable ? null : s.totalBalanceUsd,
      kind: "recorded",
    });
  }
  const live = liveState({
    mode: "live", now: input.now, cash: input.cash, positions: input.positions,
    quotes: input.quotes, quoteSourceAvailable: input.quoteSourceAvailable,
    storedFresh: input.storedFresh, storedAt: input.storedAt,
  });
  if (live.balance != null && (live.live || live.allCash)) {
    points.push({
      at: live.updatedAt ?? input.now.toISOString(),
      cash: live.cash,
      positionsValue: live.cash != null ? r8(live.balance - live.cash) : null,
      totalBalance: live.balance,
      kind: live.live ? "live" : "recorded",
    });
  }
  return {
    mode: "live",
    points,
    flows: [],
    reset: null,
    tradesBeforeReset: 0,
    startingBalance: points.find((p) => p.totalBalance != null)?.totalBalance ?? null,
    reconciliation: { status: "not_checked", computedCash: null, storedCash: input.cash, detail: null },
    live,
    notes: [],
  };
}
