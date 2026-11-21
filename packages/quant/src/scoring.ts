/**
 * Quant scoring adapters on top of `@alphabot/core-domain` gamified-agent contracts.
 * Architecture v0.1: hit-rate, profitUsd, profitVolumeUsd, composite score — mode-scoped.
 */
import {
  computeHitRate,
  computeAgentScore,
  leaderboardEligibility,
  SCORE_FORMULA_VERSION,
  summarizeOutcomes,
  type MetricMode,
  type MetricWindow,
} from "@alphabot/core-domain";
import type { BacktestMetrics } from "./monte-carlo.js";

export {
  computeAgentScore,
  computeHitRate,
  computeProfitUsd,
  computeProfitVolumeUsd,
  leaderboardEligibility,
  summarizeOutcomes,
  SCORE_FORMULA_VERSION,
  botModeToMetricMode,
  assertMetricModeForBotMode,
} from "@alphabot/core-domain";

/** Realized PnL for closing `qty` of a long at `exitPx` against average cost. */
export function realizedPnlForLongClose(input: {
  qty: number;
  exitPx: number;
  avgCost: number;
  feesUsd?: number;
}): number {
  return input.qty * (input.exitPx - input.avgCost) - (input.feesUsd ?? 0);
}

/** Hit when realized/marked pnl > 0 (architecture §5.1). */
export function outcomeHit(pnlUsd: number): boolean {
  return pnlUsd > 0;
}

/**
 * Hypothetical shadow PnL from entry mid → exit mid.
 * Buy profits when price rises; sell profits when price falls.
 */
export function shadowMarkPnl(input: {
  side: "buy" | "sell";
  notionalUsd: number;
  entryPx: number;
  exitPx: number;
}): number {
  if (input.entryPx <= 0 || input.notionalUsd <= 0) return 0;
  const qty = input.notionalUsd / input.entryPx;
  const move = input.exitPx - input.entryPx;
  return input.side === "buy" ? qty * move : qty * -move;
}

export type BacktestScoreSummary = ReturnType<typeof summarizeOutcomes> & {
  metricMode: "backtest";
  window: MetricWindow;
  maxDrawdownPct: number | null;
  scoreFormulaVersion: typeof SCORE_FORMULA_VERSION;
  /** Display hint: simulated dollars, not cash. */
  unit: "simulated";
};

/**
 * Map Monte Carlo BacktestMetrics → mode-scoped snapshot fields.
 * hitRate aligns with winRate; profitUsd = meanReturnPct/100 × notional (architecture §5.2).
 * decisionCount = paths (sample factor / eligibility).
 */
export function scoreBacktestMetrics(
  metrics: BacktestMetrics,
  notionalUsd: number,
  window: MetricWindow = "all",
): BacktestScoreSummary {
  const paths = Math.max(0, Math.floor(metrics.paths));
  const wins = Math.round(metrics.winRate * paths);
  const hitRate = computeHitRate(wins, paths);
  const meanFrac = metrics.meanReturnPct / 100;
  const profitUsd = meanFrac * notionalUsd;
  const profitVolumeUsd = Math.max(0, profitUsd);
  const decisionCount = paths;
  const eligibility = leaderboardEligibility(decisionCount);
  const score = computeAgentScore({ hitRate, profitVolumeUsd, decisionCount });
  return {
    metricMode: "backtest",
    window,
    hitRate,
    profitUsd,
    profitVolumeUsd,
    tradeCount: paths,
    decisionCount,
    score,
    eligibility,
    maxDrawdownPct: metrics.maxDrawdownPct,
    scoreFormulaVersion: SCORE_FORMULA_VERSION,
    unit: "simulated",
  };
}

/** Window cutoff for filtering ledger rows; `budget_period` is caller-supplied. */
export function metricWindowCutoffMs(window: MetricWindow, nowMs = Date.now()): number | null {
  if (window === "7d") return nowMs - 7 * 86_400_000;
  if (window === "30d") return nowMs - 30 * 86_400_000;
  return null;
}

export function isMetricMode(mode: string): mode is MetricMode {
  return mode === "backtest" || mode === "paper" || mode === "shadow" || mode === "live";
}
