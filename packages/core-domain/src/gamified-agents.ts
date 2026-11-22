import { z } from "zod";
import { botModeSchema, type BotMode, strategyProfileSchema } from "./strategy-profile.js";

/**
 * Shared contracts for gamified agents (hit-rate + profit across modes).
 * Behavioral source of truth: docs/gamified-agents-architecture.md
 */

export const metricModeSchema = z.enum(["backtest", "paper", "shadow", "live"]);
export type MetricMode = z.infer<typeof metricModeSchema>;

export const metricWindowSchema = z.enum(["all", "7d", "30d", "budget_period"]);
export type MetricWindow = z.infer<typeof metricWindowSchema>;

export const agentOriginSchema = z.enum(["preset", "clone", "custom"]);
export type AgentOrigin = z.infer<typeof agentOriginSchema>;

export const leaderboardScopeSchema = z.enum(["workspace", "global"]);
export type LeaderboardScope = z.infer<typeof leaderboardScopeSchema>;

export const leaderboardEligibilitySchema = z.enum([
  "ok",
  "insufficient_samples",
  "mode_mismatch",
]);
export type LeaderboardEligibility = z.infer<typeof leaderboardEligibilitySchema>;

/** Minimum scored decisions before an agent may take a leaderboard rank. */
export const LEADERBOARD_MIN_DECISIONS = 10;

/** Soft ramp for composite score sample factor (full weight at this count). */
export const SCORE_SAMPLE_FULL_AT = 50;

/**
 * Office / Hire composite floor: parents (and seeds) must clear this hit-rate.
 * 55% matches the lowest seed preset and blocks 0%-hold-diluted books from hire cards.
 */
export const HIRE_MIN_HIT_RATE = 0.55;

/** Minimum scored (non-hold) decisions before a snapshot may parent a hire composite. */
export const HIRE_MIN_DECISIONS = 20;

/**
 * Paper risk: auto-pause a running quant when realized paper P/L ≤ −this (USD).
 * Stops Ralph-style bleed (~−$249) before it compounds; trading autonomy (no President).
 */
export const PAPER_AGENT_PAUSE_LOSS_USD = 100;

/**
 * Live readiness: workspace must show paper proof at/above this hit-rate
 * with enough scored decisions. Paper-first; never auto-promotes to live.
 */
export const LIVE_MIN_PAPER_HIT_RATE = 0.5;
export const LIVE_MIN_PAPER_DECISIONS = 30;

/** Formula version stamped on scores when persisted. */
export const SCORE_FORMULA_VERSION = 1 as const;

export const hireEligibilitySchema = z.enum([
  "eligible",
  "blocked_hit_rate",
  "blocked_samples",
  "seed",
]);
export type HireEligibility = z.infer<typeof hireEligibilitySchema>;

/** Whether a ledger side counts toward hit-rate / score (tape-only holds and flat open buys do not). */
export function isScoredTradeOutcome(outcome: { side: string; pnlUsd: number }): boolean {
  if (outcome.side === "hold") return false;
  // Open entries are dual-written at pnl 0 for Floor tape; wait for sell / marked resolve.
  if (outcome.side === "buy" && outcome.pnlUsd === 0) return false;
  return true;
}

export function evaluateHireEligibility(input: {
  hitRate: number;
  decisionCount: number;
  isSeed?: boolean;
}): HireEligibility {
  if (input.isSeed) return "seed";
  if (input.decisionCount < HIRE_MIN_DECISIONS) return "blocked_samples";
  if (clamp01(input.hitRate) < HIRE_MIN_HIT_RATE) return "blocked_hit_rate";
  return "eligible";
}

export function meetsHireFloor(input: { hitRate: number; decisionCount: number; isSeed?: boolean }): boolean {
  const status = evaluateHireEligibility(input);
  return status === "eligible" || status === "seed";
}

export function hireBlockReason(status: HireEligibility): string | null {
  switch (status) {
    case "blocked_hit_rate":
      return `Hit-rate below ${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hire floor`;
    case "blocked_samples":
      return `Fewer than ${HIRE_MIN_DECISIONS} scored decisions (holds excluded)`;
    default:
      return null;
  }
}

/**
 * Map workspace botMode (or a synthetic backtest source) → metric mode.
 * Backtest is not a botMode; callers pass metricMode directly for SimulationRun.
 */
export function botModeToMetricMode(mode: BotMode): Exclude<MetricMode, "backtest"> {
  switch (mode) {
    case "paper":
      return "paper";
    case "live_shadow":
      return "shadow";
    case "live_limited":
    case "live_full":
      return "live";
  }
}

export const agentVersionConfigSchema = strategyProfileSchema;
export type AgentVersionConfig = z.infer<typeof agentVersionConfigSchema>;

export const createAgentBodySchema = z.object({
  displayName: z.string().min(1).max(80),
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase kebab-case")
    .optional(),
  origin: agentOriginSchema.default("custom"),
  /** Initial published config; defaults applied by strategyProfileSchema. */
  config: agentVersionConfigSchema,
  changeSummary: z.string().max(280).optional(),
});
export type CreateAgentBody = z.infer<typeof createAgentBodySchema>;

export const patchAgentBodySchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  archived: z.boolean().optional(),
});
export type PatchAgentBody = z.infer<typeof patchAgentBodySchema>;

export const publishAgentVersionBodySchema = z.object({
  config: agentVersionConfigSchema,
  changeSummary: z.string().max(280).optional(),
});
export type PublishAgentVersionBody = z.infer<typeof publishAgentVersionBodySchema>;

export const activateAgentVersionBodySchema = z.object({
  /** Dangerous: wipe paper book when activating. Default false. */
  resetPaper: z.boolean().optional().default(false),
});
export type ActivateAgentVersionBody = z.infer<typeof activateAgentVersionBodySchema>;

export const agentMetricsQuerySchema = z.object({
  mode: metricModeSchema,
  window: metricWindowSchema.default("30d"),
});
export type AgentMetricsQuery = z.infer<typeof agentMetricsQuerySchema>;

export const leaderboardQuerySchema = z.object({
  mode: metricModeSchema,
  window: metricWindowSchema.default("30d"),
  scope: leaderboardScopeSchema.default("workspace"),
  limit: z.number().int().min(1).max(100).default(25),
});
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export const agentMetricSnapshotSchema = z.object({
  agentId: z.string().min(1),
  agentVersionId: z.string().min(1).nullable(),
  metricMode: metricModeSchema,
  window: metricWindowSchema,
  hitRate: z.number().min(0).max(1),
  profitUsd: z.number(),
  /** Gross winning dollars only (sum of positive outcome pnl). */
  profitVolumeUsd: z.number().min(0),
  tradeCount: z.number().int().min(0),
  decisionCount: z.number().int().min(0),
  maxDrawdownPct: z.number().min(0).nullable().optional(),
  score: z.number(),
  scoreFormulaVersion: z.literal(SCORE_FORMULA_VERSION),
  eligibility: leaderboardEligibilitySchema,
  sourceWatermark: z.string().datetime().nullable().optional(),
  computedAt: z.string().datetime(),
});
export type AgentMetricSnapshot = z.infer<typeof agentMetricSnapshotSchema>;

export const leaderboardRowSchema = z.object({
  rank: z.number().int().positive().nullable(),
  agentId: z.string().min(1),
  displayName: z.string().min(1),
  version: z.number().int().positive(),
  metricMode: metricModeSchema,
  window: metricWindowSchema,
  hitRate: z.number().min(0).max(1),
  profitUsd: z.number(),
  profitVolumeUsd: z.number().min(0),
  score: z.number(),
  tradeCount: z.number().int().min(0),
  decisionCount: z.number().int().min(0),
  eligibility: leaderboardEligibilitySchema,
});
export type LeaderboardRow = z.infer<typeof leaderboardRowSchema>;

export const agentTradeOutcomeSchema = z.object({
  agentVersionId: z.string().min(1),
  workspaceId: z.string().min(1),
  metricMode: metricModeSchema,
  symbol: z.string().min(1),
  side: z.enum(["buy", "sell"]),
  decisionAt: z.string().datetime(),
  resolvedAt: z.string().datetime(),
  hit: z.boolean(),
  pnlUsd: z.number(),
  notionalUsd: z.number().positive(),
  orderIntentId: z.string().optional(),
  brokerOrderId: z.string().optional(),
  simulationRunId: z.string().optional(),
  botRunId: z.string().optional(),
});
export type AgentTradeOutcome = z.infer<typeof agentTradeOutcomeSchema>;

/**
 * Mind-map / BotRun attribution contract (P1 schema+API; P2 canvas consumes).
 * Prefer FKs on BotRun; metaJson mirrors for older clients.
 */
export const botRunAttributionSchema = z.object({
  agentId: z.string().min(1).nullable(),
  agentVersionId: z.string().min(1).nullable(),
  agentDisplayName: z.string().min(1).optional(),
  version: z.number().int().positive().optional(),
});
export type BotRunAttribution = z.infer<typeof botRunAttributionSchema>;

export type ScoreInput = {
  hitRate: number;
  profitVolumeUsd: number;
  decisionCount: number;
};

/**
 * Composite leaderboard score within a single metricMode × window.
 * score = 100 * hitRate * log10(10 + profitVolumeUsd) * sampleFactor
 */
export function computeAgentScore(input: ScoreInput): number {
  const hit = clamp01(input.hitRate);
  const volume = Math.max(0, input.profitVolumeUsd);
  const sampleFactor = Math.min(1, Math.max(0, input.decisionCount) / SCORE_SAMPLE_FULL_AT);
  return 100 * hit * Math.log10(10 + volume) * sampleFactor;
}

export function computeHitRate(hits: number, decisionCount: number): number {
  if (decisionCount <= 0) return 0;
  return clamp01(hits / decisionCount);
}

/** v1: profit volume = sum of positive pnl only. */
export function computeProfitVolumeUsd(outcomePnls: readonly number[]): number {
  return outcomePnls.reduce((sum, pnl) => sum + Math.max(0, pnl), 0);
}

export function computeProfitUsd(outcomePnls: readonly number[]): number {
  return outcomePnls.reduce((sum, pnl) => sum + pnl, 0);
}

export function leaderboardEligibility(decisionCount: number): LeaderboardEligibility {
  if (decisionCount < LEADERBOARD_MIN_DECISIONS) return "insufficient_samples";
  return "ok";
}

export function summarizeOutcomes(
  outcomes: readonly Pick<AgentTradeOutcome, "hit" | "pnlUsd">[],
): Pick<
  AgentMetricSnapshot,
  "hitRate" | "profitUsd" | "profitVolumeUsd" | "tradeCount" | "decisionCount" | "score" | "eligibility"
> {
  const decisionCount = outcomes.length;
  const hits = outcomes.reduce((n, o) => n + (o.hit ? 1 : 0), 0);
  const pnls = outcomes.map((o) => o.pnlUsd);
  const hitRate = computeHitRate(hits, decisionCount);
  const profitUsd = computeProfitUsd(pnls);
  const profitVolumeUsd = computeProfitVolumeUsd(pnls);
  const eligibility = leaderboardEligibility(decisionCount);
  const score = computeAgentScore({ hitRate, profitVolumeUsd, decisionCount });
  return {
    hitRate,
    profitUsd,
    profitVolumeUsd,
    tradeCount: decisionCount,
    decisionCount,
    score,
    eligibility,
  };
}

/**
 * Summarize a ledger that may include tape-only holds / flat buys.
 * Hit-rate and score use scored rows only; signed profit still includes every row's pnl.
 */
export function summarizeLedgerOutcomes(
  outcomes: readonly { side: string; hit: boolean; pnlUsd: number }[],
): ReturnType<typeof summarizeOutcomes> {
  const scored = outcomes.filter(isScoredTradeOutcome);
  const summary = summarizeOutcomes(scored.map((o) => ({ hit: o.hit, pnlUsd: o.pnlUsd })));
  // Keep full signed P/L (holds are 0; losing sells still count) even when hit-rate excludes holds.
  const profitUsd = computeProfitUsd(outcomes.map((o) => o.pnlUsd));
  return { ...summary, profitUsd };
}

/** Proposed career-board weights (feature-flagged; not used by default leaderboard). */
export const CAREER_MODE_WEIGHTS: Readonly<Record<MetricMode, number>> = {
  backtest: 0.1,
  paper: 0.25,
  shadow: 0.25,
  live: 0.4,
};

export function computeCareerScore(scoresByMode: Partial<Record<MetricMode, number>>): number {
  let total = 0;
  for (const mode of metricModeSchema.options) {
    const w = CAREER_MODE_WEIGHTS[mode];
    const s = scoresByMode[mode];
    if (s != null && Number.isFinite(s)) total += w * s;
  }
  return total;
}

/** Runtime check helper for writers: botMode must map to the metricMode being recorded (except backtest). */
export function assertMetricModeForBotMode(botMode: BotMode, metricMode: MetricMode): boolean {
  if (metricMode === "backtest") return true;
  return botModeToMetricMode(botMode) === metricMode;
}

export const botModeForMetricGuardSchema = botModeSchema;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}
