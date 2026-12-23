import type { PrismaClient } from "@alphabot/db";
import { strategyProfileSchema } from "@alphabot/core-domain";
import { runMonteCarloBacktest, type OhlcvBar } from "@alphabot/quant";
import type { MarketDataPort } from "@alphabot/venues";
import { createHash } from "node:crypto";

/** Monte Carlo needs at least this many real bars per timeframe (same threshold the engine used to synthesize below). */
export const BACKTEST_MIN_BARS = 64;
export const BACKTEST_BAR_LIMIT = 500;

export type BacktestJobData = { workspaceId: string; strategyProfileId: string; seed?: number };

export type BacktestResult =
  | { status: "completed"; simulationRunId: string; metrics: unknown; profileHash: string; barsSource: string }
  | { status: "refused"; code: "NO_REAL_MARKET_DATA" | "INSUFFICIENT_REAL_HISTORY" | "MARKET_DATA_UNAVAILABLE"; reason: string };

export class BacktestRefused extends Error {
  constructor(
    readonly code: "NO_REAL_MARKET_DATA" | "INSUFFICIENT_REAL_HISTORY" | "MARKET_DATA_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "BacktestRefused";
  }
}

function isMockId(id: string | null | undefined): boolean {
  if (!id) return false;
  if (id === "mock") return true;
  const m = /^composite\((.*)\)$/.exec(id);
  if (!m) return false;
  const inner = m[1]!.split(",").map((s) => s.trim()).filter(Boolean);
  return inner.length > 0 && inner.every((s) => s === "mock");
}

/**
 * Runs a backtest on real market history from the workspace's real feed.
 * Never reads stored OhlcvBar rows (they are synthetic) and never deletes anything.
 * Refuses with a clear reason instead of substituting synthetic bars.
 */
export async function runBacktestJob(
  prisma: PrismaClient,
  data: BacktestJobData,
  resolveMarketData: (workspaceId: string) => Promise<MarketDataPort | null>,
): Promise<BacktestResult> {
  const { workspaceId, strategyProfileId, seed } = data;
  const sp = await prisma.strategyProfile.findFirst({ where: { id: strategyProfileId, workspaceId } });
  if (!sp) throw new Error("Strategy profile not found");
  const profile = strategyProfileSchema.parse(sp.configJson);

  let md: MarketDataPort | null = null;
  try {
    md = await resolveMarketData(workspaceId);
  } catch {
    md = null;
  }
  if (!md || isMockId(md.id)) {
    throw new BacktestRefused(
      "NO_REAL_MARKET_DATA",
      "Backtest refused: no real market-data feed is connected for this workspace, and synthetic bars are not used.",
    );
  }

  const barsBySymbolTf: Record<string, Record<string, OhlcvBar[]>> = {};
  for (const sym of profile.symbols) {
    barsBySymbolTf[sym] = {};
    for (const tf of profile.timeframes) {
      let bars: OhlcvBar[];
      try {
        const raw = await md.getBars(sym, tf, BACKTEST_BAR_LIMIT);
        bars = raw
          .filter((b) => [b.ts, b.open, b.high, b.low, b.close].every((n) => Number.isFinite(n)) && b.close > 0)
          .map((b) => ({ ts: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 }))
          .sort((a, b) => a.ts - b.ts);
      } catch {
        throw new BacktestRefused(
          "MARKET_DATA_UNAVAILABLE",
          "Backtest refused: the market-data feed could not return " + tf + " history for " + sym + ".",
        );
      }
      barsBySymbolTf[sym]![tf] = bars;
    }
  }

  // The engine only uses the first symbol, and used to synthesize bars when history was short.
  const symbol = profile.symbols[0];
  if (symbol) {
    for (const tf of profile.timeframes) {
      const n = barsBySymbolTf[symbol]?.[tf]?.length ?? 0;
      if (n < BACKTEST_MIN_BARS) {
        throw new BacktestRefused(
          "INSUFFICIENT_REAL_HISTORY",
          "Backtest refused: only " + n + " real " + tf + " bars are available for " + symbol + "; at least " + BACKTEST_MIN_BARS + " are needed. Synthetic bars are not used.",
        );
      }
    }
  }

  const { metrics, equityCurve } = runMonteCarloBacktest({ profile, barsBySymbolTf, seed });
  const profileHash = createHash("sha256").update(JSON.stringify(profile)).digest("hex");
  const simulation = await prisma.simulationRun.create({
    data: {
      workspaceId,
      profileHash,
      metricsJson: metrics as object,
      equityCurve: equityCurve as object,
      status: "completed",
    },
  });
  try {
    const { recordBacktestMetrics } = await import("./lib/agent-metrics.js");
    await recordBacktestMetrics(prisma, {
      workspaceId,
      strategyProfileId,
      simulationRunId: simulation.id,
      metrics,
    });
  } catch (err) {
    console.warn("agent metrics backtest dual-write failed", err);
  }
  return { status: "completed", simulationRunId: simulation.id, metrics, profileHash, barsSource: md.id };
}
