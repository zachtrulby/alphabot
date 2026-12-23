import { auth } from "@/auth";
import { NextResponse } from "next/server";
import {
  LEDGER_MODE_FOR,
  buildLiveLine,
  buildPaperLine,
  mergeTrades,
  paperBuysFromIntents,
  parseMode,
  parseRange,
  rangeStart,
  toNullableNumber,
  type BotRef,
  type HeldPosition,
  type LineTrade,
  type LiveQuote,
  type PriceObs,
  type ResetEvent,
  type TradeRow,
} from "@alphabot/core-domain";
import type { MarketDataPort } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { workspaceMarketData } from "@/lib/broker";
import { getWorkspaceForUser } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const MAX_TRADES = 5000;
const QUOTE_TTL_MS = 8_000;
const BARS_TTL_MS = 10 * 60_000;
const LIVE_STATE_STALE_MS = 60 * 60_000;

type CachedQuote = { fetchedAt: number; quote: LiveQuote };
const quoteCache = new Map<string, CachedQuote>();
const barsCache = new Map<string, { fetchedAt: number; bars: PriceObs[] }>();
/** Counts upstream quote requests since process start (for rate-limit checks; no secrets). */
let upstreamQuoteCalls = 0;

function isRealSource(md: MarketDataPort | null): md is MarketDataPort {
  return !!md && md.id !== "mock" && !md.id.startsWith("mock");
}

async function realMarketData(workspaceId: string): Promise<MarketDataPort | null> {
  try {
    const md = await workspaceMarketData(workspaceId, false);
    return isRealSource(md) ? md : null;
  } catch {
    return null;
  }
}

async function cachedQuote(md: MarketDataPort, symbol: string, nowMs: number): Promise<LiveQuote> {
  const key = md.id + "|" + symbol;
  const hit = quoteCache.get(key);
  if (hit && nowMs - hit.fetchedAt < QUOTE_TTL_MS) return hit.quote;
  let quote: LiveQuote;
  try {
    upstreamQuoteCalls += 1;
    const q = await md.getQuote(symbol);
    const px = q.last > 0 ? q.last : q.bid > 0 && q.ask > 0 ? (q.bid + q.ask) / 2 : null;
    quote = { symbol, price: px != null && Number.isFinite(px) && px > 0 ? px : null, quoteAtMs: q.exchangeTs > 0 ? q.exchangeTs : null, source: q.source ?? md.id };
  } catch {
    quote = { symbol, price: null, quoteAtMs: null, source: md.id };
  }
  quoteCache.set(key, { fetchedAt: nowMs, quote });
  return quote;
}

async function cachedBars(md: MarketDataPort, symbol: string, sinceMs: number, nowMs: number): Promise<PriceObs[]> {
  const key = md.id + "|" + symbol;
  const hit = barsCache.get(key);
  if (hit && nowMs - hit.fetchedAt < BARS_TTL_MS) return hit.bars.filter((b) => b.atMs >= sinceMs);
  try {
    const spanMin = Math.max(60, (nowMs - sinceMs) / 60_000);
    const limit = Math.min(10_000, Math.ceil(spanMin / 15) + 200);
    const bars = await md.getBars(symbol, "15m", limit);
    const obs = bars.filter((b) => b.close > 0 && b.ts > 0).map((b) => ({ symbol, atMs: b.ts + 15 * 60_000, price: b.close }));
    barsCache.set(key, { fetchedAt: nowMs, bars: obs });
    return obs.filter((b) => b.atMs >= sinceMs);
  } catch {
    return hit ? hit.bars.filter((b) => b.atMs >= sinceMs) : [];
  }
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function paperPositions(v: unknown): HeldPosition[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((p) => rec(p))
    .filter((p) => typeof p.symbol === "string" && toNullableNumber(p.qty) != null && Math.abs(Number(p.qty)) > 1e-12)
    .map((p) => ({ symbol: String(p.symbol), qty: Number(p.qty) }));
}

function brokerPositions(v: unknown): HeldPosition[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((p) => rec(p))
    .filter((p) => typeof p.symbol === "string" && toNullableNumber(p.quantity) != null && Math.abs(Number(p.quantity)) > 1e-12)
    .map((p) => ({ symbol: String(p.symbol), qty: Number(p.quantity) }));
}

/**
 * GET /api/v1/balance-line?mode=paper|live&range=1d|1w|1m|all
 * Read-only. Balance line with reconstructed history since the last paper reset, trade flows,
 * and a live point valued from stored holdings plus real quotes. Never contacts a broker,
 * never writes to the database. Paper and live are never mixed.
 */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const url = new URL(req.url);
  const mode = parseMode(url.searchParams.get("mode"));
  const range = parseRange(url.searchParams.get("range"));
  if (!mode || !range) {
    return NextResponse.json({ error: "Invalid query", detail: "mode must be paper|live and range must be 1d|1w|1m|all" }, { status: 400 });
  }
  const now = new Date();
  const start = rangeStart(range, now);

  try {
    const snapshots = await prisma.balanceSnapshot.findMany({
      where: { workspaceId: ws.id, mode },
      orderBy: { capturedAt: "asc" },
      take: 20000,
    });
    const snapIn = snapshots.map((s) => ({
      capturedAt: s.capturedAt,
      cashUsd: toNullableNumber(s.cashUsd),
      positionsValueUsd: toNullableNumber(s.positionsValueUsd),
      totalBalanceUsd: toNullableNumber(s.totalBalanceUsd),
      status: s.status,
    }));

    const md = await realMarketData(ws.id);
    const quotesFor = async (held: HeldPosition[]): Promise<LiveQuote[]> => {
      if (!md || held.length === 0) return [];
      return Promise.all(held.slice(0, 20).map((h) => cachedQuote(md, h.symbol, Date.now())));
    };

    if (mode === "live") {
      const conns = await prisma.venueConnection.findMany({
        where: { workspaceId: ws.id, venueKind: "broker", status: "validated", environment: "live" },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });
      let state = null as Awaited<ReturnType<typeof prisma.brokerAccountState.findUnique>>;
      for (const c of conns) {
        state = await prisma.brokerAccountState.findUnique({ where: { venueConnectionId: c.id } });
        if (state) break;
      }
      let cash: number | null = null;
      let positions: HeldPosition[] | null = null;
      if (state) {
        const parts = [state.settledCashUsd, state.unsettledCashUsd, state.frozenCashUsd].map(toNullableNumber);
        cash = parts.every((p) => p != null) ? parts.reduce<number>((a, p) => a + (p ?? 0), 0) : null;
        positions = brokerPositions(state.positionsJson);
      }
      const quotes = positions ? await quotesFor(positions) : [];
      const result = buildLiveLine({
        now,
        rangeStartMs: start ? start.getTime() : null,
        snapshots: snapIn,
        cash,
        positions: state ? positions : null,
        storedAt: state?.refreshedAt ?? null,
        storedFresh: !!state && now.getTime() - state.refreshedAt.getTime() <= LIVE_STATE_STALE_MS,
        quotes,
        quoteSourceAvailable: !!md,
      });
      return NextResponse.json({ ...result, range, quoteCalls: upstreamQuoteCalls });
    }

    // Paper.
    const [paper, resetRow] = await Promise.all([
      prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } }),
      prisma.auditEvent.findFirst({
        where: { userId: ws.userId, action: "paper_portfolio_reset" },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const resetMeta = rec(resetRow?.metaJson);
    const reset: ResetEvent | null = resetRow
      ? { at: resetRow.createdAt, cashUsd: toNullableNumber(resetMeta.cashUsd), previousCashUsd: toNullableNumber(resetMeta.previousCashUsd) }
      : null;

    const intents = await prisma.orderIntent.findMany({
      where: { workspaceId: ws.id, status: "executed", brokerOrders: { none: {} } },
      orderBy: { createdAt: "asc" },
      take: MAX_TRADES,
      select: { id: true, side: true, symbol: true, status: true, executedAt: true, updatedAt: true, botRunId: true, notionalUsd: true },
    });
    const intentIds = intents.map((i) => i.id);
    const [fillCards, outcomes, audits] = await Promise.all([
      intentIds.length
        ? prisma.mindMapCard.findMany({
            where: { workspaceId: ws.id, cardType: "PnLUpdate", orderIntentId: { in: intentIds }, title: { startsWith: "Paper fill" } },
            orderBy: { createdAt: "asc" },
            select: { id: true, orderIntentId: true, payloadJson: true },
          })
        : Promise.resolve([]),
      prisma.agentTradeOutcome.findMany({
        where: { workspaceId: ws.id, metricMode: LEDGER_MODE_FOR.paper, side: "sell" },
        select: { id: true, orderIntentId: true, pnlUsd: true },
      }),
      prisma.auditEvent.findMany({
        where: { userId: ws.userId, action: "order_executed" },
        select: { metaJson: true },
        take: 20000,
      }),
    ]);
    const bots = new Map<string, BotRef>();
    const runIds = [...new Set(intents.map((i) => i.botRunId).filter((x): x is string => Boolean(x)))];
    if (runIds.length) {
      const runs = await prisma.botRun.findMany({ where: { id: { in: runIds }, workspaceId: ws.id }, select: { id: true, agent: { select: { id: true, displayName: true } } } });
      for (const r of runs) bots.set(r.id, r.agent ? { id: r.agent.id, name: r.agent.displayName } : null);
    }
    const buys = paperBuysFromIntents({
      intents: intents.filter((i) => i.side === "buy").map((i) => ({
        id: i.id, side: i.side, symbol: i.symbol, status: i.status, executedAt: i.executedAt, updatedAt: i.updatedAt, brokerOrderCount: 0,
        bot: i.botRunId ? (bots.get(i.botRunId) ?? null) : null,
      })),
      paperFillCards: fillCards,
    });
    const sells: TradeRow[] = intents.filter((i) => i.side === "sell").map((i) => {
      const card = fillCards.find((c) => c.orderIntentId === i.id);
      const p = rec(card?.payloadJson);
      const audit = audits.map((a) => rec(a.metaJson)).find((m) => m.orderIntentId === i.id && m.mode === "paper");
      const outcome = outcomes.find((o) => o.orderIntentId === i.id);
      const qty = toNullableNumber(p.qty) ?? toNullableNumber(audit?.qty);
      const px = toNullableNumber(p.px) ?? toNullableNumber(audit?.px);
      return {
        // Same id as GET /api/v1/balance-history uses for ledger sells, so the ticker can match flows.
        id: outcomes.find((o) => o.orderIntentId === i.id)?.id ?? "paper-sell:" + i.id,
        mode: "paper",
        at: i.executedAt ?? i.updatedAt,
        botId: i.botRunId ? (bots.get(i.botRunId)?.id ?? null) : null,
        botName: i.botRunId ? (bots.get(i.botRunId)?.name ?? null) : null,
        symbol: i.symbol,
        side: "sell",
        quantity: qty != null && qty > 0 ? qty : null,
        price: px != null && px > 0 ? px : null,
        realizedPnl: outcome ? toNullableNumber(outcome.pnlUsd) : toNullableNumber(p.realizedPnlUsd),
      };
    });
    const intentByTrade = new Map<string, (typeof intents)[number]>();
    for (const i of intents) {
      intentByTrade.set("paper-buy:" + i.id, i);
      intentByTrade.set(outcomes.find((o) => o.orderIntentId === i.id)?.id ?? "paper-sell:" + i.id, i);
    }
    const trades: LineTrade[] = mergeTrades(buys, sells)
      .filter((t) => t.side === "buy" || t.side === "sell")
      .map((t) => {
        const intent = intentByTrade.get(t.id);
        const card = intent ? fillCards.find((c) => c.orderIntentId === intent.id) : undefined;
        const p = rec(card?.payloadJson);
        const audit = intent ? audits.map((a) => rec(a.metaJson)).find((m) => m.orderIntentId === intent.id && m.mode === "paper") : undefined;
        return {
          id: t.id,
          at: t.at,
          botId: t.botId,
          botName: t.botName,
          symbol: t.symbol,
          side: t.side as "buy" | "sell",
          quantity: t.quantity ?? (toNullableNumber(audit?.qty) || null),
          price: t.price ?? (toNullableNumber(audit?.px) || null),
          notionalUsd: intent ? toNullableNumber(intent.notionalUsd) : null,
          realizedPnl: t.side === "sell" ? t.realizedPnl : null,
          cashAfterFill: toNullableNumber(p.cash),
        };
      });

    // Stored real quotes while shares were held (mock feed samples are never used).
    const sinceMs = reset ? reset.at.getTime() : (start ? start.getTime() : now.getTime() - 30 * 86_400_000);
    const symbols = [...new Set(trades.filter((t) => t.at.getTime() >= sinceMs).map((t) => t.symbol))];
    const prices: PriceObs[] = [];
    if (symbols.length) {
      const cards = await prisma.mindMapCard.findMany({
        where: { workspaceId: ws.id, cardType: "MarketSnapshot", createdAt: { gte: new Date(sinceMs) } },
        orderBy: { createdAt: "asc" },
        take: 50000,
        select: { createdAt: true, payloadJson: true },
      });
      for (const c of cards) {
        const q = rec(rec(c.payloadJson).quote);
        const sym = typeof q.symbol === "string" ? q.symbol : null;
        const src = typeof q.source === "string" ? q.source : "";
        if (!sym || !symbols.includes(sym) || src === "mock" || src === "") continue;
        const last = toNullableNumber(q.last);
        const bid = toNullableNumber(q.bid);
        const ask = toNullableNumber(q.ask);
        const px = last != null && last > 0 ? last : bid != null && ask != null && bid > 0 && ask > 0 ? (bid + ask) / 2 : null;
        if (px == null) continue;
        const ts = toNullableNumber(q.exchangeTs);
        prices.push({ symbol: sym, atMs: ts != null && ts > 0 ? ts : c.createdAt.getTime(), price: px });
      }
      if (md) {
        for (const sym of symbols.slice(0, 10)) prices.push(...(await cachedBars(md, sym, sinceMs, now.getTime())));
      }
    }

    const current = paper ? { cashUsd: toNullableNumber(paper.cashUsd), positions: paperPositions(paper.positions) } : null;
    const quotes = current ? await quotesFor(current.positions) : [];
    const result = buildPaperLine({
      now,
      rangeStartMs: start ? start.getTime() : null,
      reset,
      trades,
      prices,
      snapshots: snapIn,
      current: current && current.cashUsd != null ? { cashUsd: current.cashUsd, positions: current.positions } : current ? { cashUsd: null, positions: current.positions } : null,
      quotes,
      quoteSourceAvailable: !!md,
    });

    // Trade metadata for display (names), keyed by flow id.
    const meta = new Map(trades.map((t) => [t.id, t]));
    const flows = result.flows.map((f) => {
      const t = meta.get(f.id);
      return { ...f, at: t?.at.toISOString() ?? null, symbol: t?.symbol ?? null, side: t?.side ?? null, botName: t?.botName ?? null, realizedPnl: t?.realizedPnl ?? null };
    });
    return NextResponse.json({ ...result, flows, range, quoteCalls: upstreamQuoteCalls });
  } catch {
    return NextResponse.json({ mode, points: [], flows: [], reset: null, status: "unavailable" }, { status: 200 });
  }
}
