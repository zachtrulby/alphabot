import type { PrismaClient } from "@alphabot/db";
import type { MarketDataPort } from "@alphabot/venues";

/**
 * Balance snapshot job: records paper and live balances per workspace for the balance-history API.
 * Reads the database (and real market-data quotes to value paper positions). Never contacts a broker,
 * never places or changes orders, and stores null for anything unknown instead of zero.
 */

export type BalanceMode = "paper" | "live";

export type SnapshotValues = {
  cashUsd: number | null;
  positionsValueUsd: number | null;
  totalBalanceUsd: number | null;
  status: "ok" | "partial" | "unavailable" | "stale";
  source: string | null;
  detail: string | null;
};

/** Live broker state older than this is recorded as stale (values kept, flagged). */
export const LIVE_STATE_STALE_MS = 60 * 60_000;
/** Default interval between snapshot passes. */
export const BALANCE_SNAPSHOT_INTERVAL_MS = 5 * 60_000;

type PaperPos = { symbol: string; qty: number; avgPx: number };
type BrokerPos = { symbol: string; quantity: number; avgCost?: number; lastPrice?: number };

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function round8(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

function unavailable(source: string | null, detail: string): SnapshotValues {
  return { cashUsd: null, positionsValueUsd: null, totalBalanceUsd: null, status: "unavailable", source, detail };
}

async function quotePrice(md: MarketDataPort | null, symbol: string): Promise<number | null> {
  if (!md || md.id === "mock") return null;
  try {
    const q = await md.getQuote(symbol);
    const px = q.last > 0 ? q.last : q.bid > 0 && q.ask > 0 ? (q.bid + q.ask) / 2 : null;
    return px != null && Number.isFinite(px) && px > 0 ? px : null;
  } catch {
    return null;
  }
}

export async function computePaperSnapshot(
  prisma: PrismaClient,
  workspaceId: string,
  resolveMarketData: (workspaceId: string) => Promise<MarketDataPort | null>,
): Promise<SnapshotValues> {
  const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId } });
  if (!paper) return unavailable(null, "No paper portfolio exists for this workspace.");
  const cash = num(paper.cashUsd);
  const positions = (Array.isArray(paper.positions) ? (paper.positions as unknown as PaperPos[]) : []).filter(
    (p) => p && typeof p.symbol === "string" && num(p.qty) != null && Math.abs(Number(p.qty)) > 1e-12,
  );

  let positionsValue: number | null = 0;
  let detail: string | null = null;
  if (positions.length > 0) {
    let md: MarketDataPort | null = null;
    try {
      md = await resolveMarketData(workspaceId);
    } catch {
      md = null;
    }
    let sum = 0;
    for (const p of positions) {
      const px = await quotePrice(md, p.symbol);
      if (px == null) {
        positionsValue = null;
        detail = "No real quote for " + p.symbol + "; positions value unknown.";
        break;
      }
      sum += Number(p.qty) * px;
    }
    if (positionsValue != null) positionsValue = round8(sum);
  }

  const total = cash != null && positionsValue != null ? round8(cash + positionsValue) : null;
  return {
    cashUsd: cash,
    positionsValueUsd: positionsValue,
    totalBalanceUsd: total,
    status: total != null ? "ok" : "partial",
    source: "paper_portfolio",
    detail,
  };
}

export async function computeLiveSnapshot(prisma: PrismaClient, workspaceId: string, now = new Date()): Promise<SnapshotValues> {
  const conns = await prisma.venueConnection.findMany({
    where: { workspaceId, venueKind: "broker", status: "validated", environment: "live" },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  if (conns.length === 0) return unavailable(null, "No validated live broker connection.");
  let state = null as Awaited<ReturnType<typeof prisma.brokerAccountState.findUnique>>;
  for (const c of conns) {
    state = await prisma.brokerAccountState.findUnique({ where: { venueConnectionId: c.id } });
    if (state) break;
  }
  if (!state) return unavailable("broker_account_state", "Live broker balances have not been reconciled yet.");

  const parts = [num(state.settledCashUsd), num(state.unsettledCashUsd), num(state.frozenCashUsd)];
  const cash = parts.every((p) => p != null) ? round8(parts.reduce<number>((a, p) => a + (p ?? 0), 0)) : null;
  const positions = (Array.isArray(state.positionsJson) ? (state.positionsJson as unknown as BrokerPos[]) : []).filter(
    (p) => p && typeof p.symbol === "string" && num(p.quantity) != null && Math.abs(Number(p.quantity)) > 1e-12,
  );
  let positionsValue: number | null = 0;
  let detail: string | null = null;
  let sum = 0;
  for (const p of positions) {
    const px = num(p.lastPrice);
    if (px == null || px <= 0) {
      positionsValue = null;
      detail = "Broker reported no last price for " + p.symbol + "; positions value unknown.";
      break;
    }
    sum += Number(p.quantity) * px;
  }
  if (positionsValue != null) positionsValue = round8(sum);
  const total = cash != null && positionsValue != null ? round8(cash + positionsValue) : null;
  const stale = now.getTime() - state.refreshedAt.getTime() > LIVE_STATE_STALE_MS;
  return {
    cashUsd: cash,
    positionsValueUsd: positionsValue,
    totalBalanceUsd: total,
    status: stale ? "stale" : total != null ? "ok" : "partial",
    source: "broker_account_state",
    detail: stale ? "Live broker state last refreshed at " + state.refreshedAt.toISOString() + "." : detail,
  };
}

export async function recordBalanceSnapshots(
  prisma: PrismaClient,
  resolveMarketData: (workspaceId: string) => Promise<MarketDataPort | null>,
  now = new Date(),
): Promise<{ paper: number; live: number; errors: number }> {
  const workspaces = await prisma.workspace.findMany({ select: { id: true } });
  const counts = { paper: 0, live: 0, errors: 0 };
  for (const ws of workspaces) {
    for (const mode of ["paper", "live"] as BalanceMode[]) {
      try {
        const v = mode === "paper" ? await computePaperSnapshot(prisma, ws.id, resolveMarketData) : await computeLiveSnapshot(prisma, ws.id, now);
        // Live balances that cannot be read are not recorded as a balance; an "unavailable" marker row keeps the history honest.
        await prisma.balanceSnapshot.create({
          data: {
            workspaceId: ws.id,
            mode,
            capturedAt: now,
            cashUsd: v.cashUsd,
            positionsValueUsd: v.positionsValueUsd,
            totalBalanceUsd: v.totalBalanceUsd,
            status: v.status,
            source: v.source,
            detail: v.detail,
          },
        });
        counts[mode]++;
      } catch (err) {
        counts.errors++;
        console.warn("[balance-snapshot] failed for one workspace/mode", mode, err instanceof Error ? err.message : err);
      }
    }
  }
  return counts;
}

/** Starts the periodic snapshot pass. Returns a stop function. */
export function startBalanceSnapshotJob(
  prisma: PrismaClient,
  resolveMarketData: (workspaceId: string) => Promise<MarketDataPort | null>,
  intervalMs = BALANCE_SNAPSHOT_INTERVAL_MS,
): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await recordBalanceSnapshots(prisma, resolveMarketData);
    } catch (err) {
      console.warn("[balance-snapshot] pass failed", err instanceof Error ? err.message : err);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
