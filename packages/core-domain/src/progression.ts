/**
 * Deterministic paper-trading progression: XP/rank, streaks, badges, and
 * marketplace-eligibility graduation gates.
 *
 * Derived strictly from verified AgentTradeOutcome / AgentMetricSnapshot facts
 * (never invented stats). Behavioral source: Epic #46 Phase 1.
 */
import { z } from "zod";
import {
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  LIVE_MIN_PAPER_DECISIONS,
  LIVE_MIN_PAPER_HIT_RATE,
  SCORE_SAMPLE_FULL_AT,
  computeAgentScore,
  computeHitRate,
  computeProfitUsd,
  computeProfitVolumeUsd,
  isScoredTradeOutcome,
  metricModeSchema,
  type MetricMode,
} from "./gamified-agents.js";

/** Marketplace graduation: minimum verified scored closed trades. */
export const MARKETPLACE_MIN_TRADES = LIVE_MIN_PAPER_DECISIONS;

/** Marketplace graduation: minimum hit-rate (hire floor). */
export const MARKETPLACE_MIN_HIT_RATE = HIRE_MIN_HIT_RATE;

/** Marketplace graduation: max peak-to-trough drawdown (% of peak equity). */
export const MARKETPLACE_MAX_DRAWDOWN_PCT = 15;

/** Rolling window for recent-form / consistency indicator. */
export const CONSISTENCY_WINDOW = 10;

/** Win streak length that unlocks the Hot Hand badge. */
export const HOT_HAND_STREAK = 5;

/** Minimum scored trades for Drawdown Disciplined badge. */
export const DRAWDOWN_BADGE_MIN_TRADES = 15;

/** XP awarded per scored closed trade. */
export const XP_PER_TRADE = 10;

/** Extra XP per winning scored trade. */
export const XP_PER_HIT = 5;

/** Soft profit XP: 1 XP per $10 of positive net PnL (capped). */
export const XP_PROFIT_PER_10_USD = 1;
export const XP_PROFIT_CAP = 400;

/** Consistency XP when recent form clears the hire floor. */
export const XP_CONSISTENCY_BONUS = 50;

/** Risk-discipline XP when drawdown stays within marketplace threshold. */
export const XP_RISK_BONUS = 75;

export const rankTierSchema = z.enum([
  "rookie",
  "apprentice",
  "contender",
  "proven",
  "floor_elite",
]);
export type RankTier = z.infer<typeof rankTierSchema>;

export const consistencyLabelSchema = z.enum(["cold", "warming", "steady", "hot"]);
export type ConsistencyLabel = z.infer<typeof consistencyLabelSchema>;

export const badgeIdSchema = z.enum([
  "first_verified_trade",
  "hot_hand",
  "positive_expectancy",
  "drawdown_disciplined",
  "high_sample_size",
  "marketplace_ready",
]);
export type BadgeId = z.infer<typeof badgeIdSchema>;

export const graduationGateCodeSchema = z.enum([
  "min_trades",
  "hit_rate",
  "positive_pnl",
  "max_drawdown",
  "version_provenance",
]);
export type GraduationGateCode = z.infer<typeof graduationGateCodeSchema>;

/** Rank ladder: [tier, minXp inclusive). Floor Elite has no upper bound. */
export const RANK_LADDER: ReadonlyArray<{
  tier: RankTier;
  label: string;
  minXp: number;
}> = [
  { tier: "rookie", label: "Rookie", minXp: 0 },
  { tier: "apprentice", label: "Apprentice", minXp: 100 },
  { tier: "contender", label: "Contender", minXp: 300 },
  { tier: "proven", label: "Proven", minXp: 600 },
  { tier: "floor_elite", label: "Floor Elite", minXp: 1000 },
] as const;

export const BADGE_DEFS: ReadonlyArray<{
  id: BadgeId;
  label: string;
  description: string;
}> = [
  {
    id: "first_verified_trade",
    label: "First Verified Trade",
    description: "Close your first scored paper trade on the ledger.",
  },
  {
    id: "hot_hand",
    label: "Hot Hand",
    description: `Land a win streak of ${HOT_HAND_STREAK}+ verified closes.`,
  },
  {
    id: "positive_expectancy",
    label: "Positive Expectancy",
    description: `Net positive PnL with ≥${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hit-rate over ${HIRE_MIN_DECISIONS}+ trades.`,
  },
  {
    id: "drawdown_disciplined",
    label: "Drawdown Disciplined",
    description: `Keep max drawdown ≤${MARKETPLACE_MAX_DRAWDOWN_PCT}% across ${DRAWDOWN_BADGE_MIN_TRADES}+ trades.`,
  },
  {
    id: "high_sample_size",
    label: "High Sample Size",
    description: `Accumulate ${SCORE_SAMPLE_FULL_AT}+ scored closed trades.`,
  },
  {
    id: "marketplace_ready",
    label: "Marketplace Ready",
    description: "Clear every marketplace graduation gate.",
  },
] as const;

export type ProgressionOutcomeInput = {
  side: string;
  hit: boolean;
  pnlUsd: number;
  resolvedAt?: string | Date;
};

export type ProgressionSnapshotInput = {
  hitRate?: number;
  decisionCount?: number;
  profitUsd?: number;
  score?: number;
  maxDrawdownPct?: number | null;
};

export type ProgressionVersionInput = {
  configHash: string | null | undefined;
  version?: number;
} | null;

export type ProgressionWindowPoint = {
  window: string;
  hitRate: number;
  profitUsd: number;
  maxDrawdownPct: number | null;
  score: number;
  decisionCount: number;
  computedAt?: string;
};

export type ProgressionGate = {
  code: GraduationGateCode;
  label: string;
  current: number;
  target: number;
  unit?: string;
  passed: boolean;
};

export type ProgressionBadge = {
  id: BadgeId;
  label: string;
  description: string;
  unlocked: boolean;
  progress: { current: number; target: number };
};

export type ProgressionTrajectoryPoint = {
  index: number;
  resolvedAt: string | null;
  cumulativePnlUsd: number;
  hitRate: number;
  drawdownPct: number;
  score: number;
};

export type AgentProgression = {
  metricMode: MetricMode;
  rank: {
    tier: RankTier;
    label: string;
    xp: number;
    xpIntoTier: number;
    xpForNextTier: number | null;
    progressPct: number;
  };
  streaks: {
    currentWinStreak: number;
    bestWinStreak: number;
    currentLoseStreak: number;
    recentForm: number;
    consistencyLabel: ConsistencyLabel;
  };
  badges: ProgressionBadge[];
  graduation: {
    marketplaceEligible: boolean;
    gatesPassed: number;
    gatesTotal: number;
    gates: ProgressionGate[];
  };
  metrics: {
    tradeCount: number;
    hitRate: number;
    profitUsd: number;
    maxDrawdownPct: number;
    score: number;
    trajectory: ProgressionTrajectoryPoint[];
    windows: ProgressionWindowPoint[];
  };
};

/** Compact card-facing subset (Floor list). */
export type AgentProgressionSummary = {
  metricMode: MetricMode;
  tier: RankTier;
  tierLabel: string;
  xp: number;
  progressPct: number;
  currentWinStreak: number;
  bestWinStreak: number;
  consistencyLabel: ConsistencyLabel;
  badgesUnlocked: number;
  badgesTotal: number;
  marketplaceEligible: boolean;
  gatesPassed: number;
  gatesTotal: number;
  unlockedBadgeIds: BadgeId[];
};

export type ComputeProgressionInput = {
  metricMode?: MetricMode;
  outcomes: readonly ProgressionOutcomeInput[];
  /** Optional snapshot override (e.g. window rollup); ledger still drives streaks/drawdown. */
  snapshot?: ProgressionSnapshotInput | null;
  activeVersion?: ProgressionVersionInput;
  /** Cross-window AgentMetricSnapshot rollups for UI trajectory cards. */
  windows?: readonly ProgressionWindowPoint[];
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function toIso(value: string | Date | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function sortKey(value: string | Date | undefined, index: number): number {
  if (value == null) return index;
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(t) ? t : index;
}

/**
 * Peak-to-trough drawdown as % of peak cumulative equity.
 * When peak never rises above 0, uses absolute underwater depth vs starting 0
 * as a percentage of the worst loss magnitude (capped at 100).
 */
export function computeMaxDrawdownPct(cumulativePnls: readonly number[]): number {
  if (cumulativePnls.length === 0) return 0;
  let peak = 0;
  let maxDdPct = 0;
  let worstUnderwater = 0;
  for (const equity of cumulativePnls) {
    if (equity > peak) peak = equity;
    const underwater = peak - equity;
    if (underwater > worstUnderwater) worstUnderwater = underwater;
    if (peak > 0) {
      const ddPct = (underwater / peak) * 100;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }
  }
  if (peak <= 0 && worstUnderwater > 0) {
    // Never green: treat full underwater as 100% drawdown of the loss stack.
    return 100;
  }
  return Math.min(100, Math.max(0, maxDdPct));
}

export function computeWinStreaks(hits: readonly boolean[]): {
  currentWinStreak: number;
  bestWinStreak: number;
  currentLoseStreak: number;
} {
  let bestWinStreak = 0;
  let run = 0;
  for (const hit of hits) {
    if (hit) {
      run += 1;
      if (run > bestWinStreak) bestWinStreak = run;
    } else {
      run = 0;
    }
  }

  let currentWinStreak = 0;
  let currentLoseStreak = 0;
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    if (hits[i]) {
      if (currentLoseStreak > 0) break;
      currentWinStreak += 1;
    } else {
      if (currentWinStreak > 0) break;
      currentLoseStreak += 1;
    }
  }

  return { currentWinStreak, bestWinStreak, currentLoseStreak };
}

export function classifyConsistency(recentForm: number, sampleSize: number): ConsistencyLabel {
  if (sampleSize <= 0) return "cold";
  if (recentForm >= 0.7) return "hot";
  if (recentForm >= HIRE_MIN_HIT_RATE) return "steady";
  if (recentForm >= LIVE_MIN_PAPER_HIT_RATE) return "warming";
  return "cold";
}

export function rankForXp(xp: number): {
  tier: RankTier;
  label: string;
  xpIntoTier: number;
  xpForNextTier: number | null;
  progressPct: number;
} {
  const safeXp = Math.max(0, Math.floor(xp));
  let idx = 0;
  for (let i = 0; i < RANK_LADDER.length; i += 1) {
    if (safeXp >= RANK_LADDER[i]!.minXp) idx = i;
  }
  const current = RANK_LADDER[idx]!;
  const next = RANK_LADDER[idx + 1] ?? null;
  const xpIntoTier = safeXp - current.minXp;
  if (!next) {
    return {
      tier: current.tier,
      label: current.label,
      xpIntoTier,
      xpForNextTier: null,
      progressPct: 1,
    };
  }
  const span = next.minXp - current.minXp;
  return {
    tier: current.tier,
    label: current.label,
    xpIntoTier,
    xpForNextTier: span,
    progressPct: clamp01(span > 0 ? xpIntoTier / span : 1),
  };
}

export function computeProgressionXp(input: {
  tradeCount: number;
  hits: number;
  profitUsd: number;
  recentForm: number;
  maxDrawdownPct: number;
}): number {
  const tradeXp = Math.max(0, input.tradeCount) * XP_PER_TRADE;
  const hitXp = Math.max(0, input.hits) * XP_PER_HIT;
  const profitXp = Math.min(
    XP_PROFIT_CAP,
    Math.floor(Math.max(0, input.profitUsd) / 10) * XP_PROFIT_PER_10_USD,
  );
  const consistencyXp =
    input.tradeCount >= CONSISTENCY_WINDOW && input.recentForm >= HIRE_MIN_HIT_RATE
      ? XP_CONSISTENCY_BONUS
      : 0;
  const riskXp =
    input.tradeCount >= DRAWDOWN_BADGE_MIN_TRADES &&
    input.maxDrawdownPct <= MARKETPLACE_MAX_DRAWDOWN_PCT
      ? XP_RISK_BONUS
      : 0;
  return tradeXp + hitXp + profitXp + consistencyXp + riskXp;
}

export function evaluateGraduationGates(input: {
  tradeCount: number;
  hitRate: number;
  profitUsd: number;
  maxDrawdownPct: number;
  hasConfigHash: boolean;
}): ProgressionGate[] {
  return [
    {
      code: "min_trades",
      label: "Verified closed trades",
      current: input.tradeCount,
      target: MARKETPLACE_MIN_TRADES,
      unit: "trades",
      passed: input.tradeCount >= MARKETPLACE_MIN_TRADES,
    },
    {
      code: "hit_rate",
      label: "Hit-rate floor",
      current: Math.round(clamp01(input.hitRate) * 1000) / 10,
      target: MARKETPLACE_MIN_HIT_RATE * 100,
      unit: "%",
      passed: clamp01(input.hitRate) >= MARKETPLACE_MIN_HIT_RATE,
    },
    {
      code: "positive_pnl",
      label: "Positive net PnL",
      current: Math.round(input.profitUsd * 100) / 100,
      target: 0,
      unit: "usd",
      // Passed when net PnL is strictly above zero (target is the break-even line).
      passed: input.profitUsd > 0,
    },
    {
      code: "max_drawdown",
      label: "Drawdown discipline",
      current: Math.round(input.maxDrawdownPct * 10) / 10,
      target: MARKETPLACE_MAX_DRAWDOWN_PCT,
      unit: "%",
      // Lower-is-better: passed when current ≤ target (and we have any sample).
      passed:
        input.tradeCount > 0 && input.maxDrawdownPct <= MARKETPLACE_MAX_DRAWDOWN_PCT,
    },
    {
      code: "version_provenance",
      label: "Active version provenance",
      current: input.hasConfigHash ? 1 : 0,
      target: 1,
      unit: "hash",
      passed: input.hasConfigHash,
    },
  ];
}

function badgeProgress(
  id: BadgeId,
  facts: {
    tradeCount: number;
    bestWinStreak: number;
    hitRate: number;
    profitUsd: number;
    maxDrawdownPct: number;
    marketplaceEligible: boolean;
  },
): { unlocked: boolean; progress: { current: number; target: number } } {
  switch (id) {
    case "first_verified_trade":
      return {
        unlocked: facts.tradeCount >= 1,
        progress: { current: Math.min(facts.tradeCount, 1), target: 1 },
      };
    case "hot_hand":
      return {
        unlocked: facts.bestWinStreak >= HOT_HAND_STREAK,
        progress: {
          current: Math.min(facts.bestWinStreak, HOT_HAND_STREAK),
          target: HOT_HAND_STREAK,
        },
      };
    case "positive_expectancy": {
      const sampleOk = facts.tradeCount >= HIRE_MIN_DECISIONS;
      const rateOk = clamp01(facts.hitRate) >= HIRE_MIN_HIT_RATE;
      const pnlOk = facts.profitUsd > 0;
      const parts = [sampleOk, rateOk, pnlOk].filter(Boolean).length;
      return {
        unlocked: sampleOk && rateOk && pnlOk,
        progress: { current: parts, target: 3 },
      };
    }
    case "drawdown_disciplined": {
      const sampleOk = facts.tradeCount >= DRAWDOWN_BADGE_MIN_TRADES;
      const ddOk = facts.maxDrawdownPct <= MARKETPLACE_MAX_DRAWDOWN_PCT;
      return {
        unlocked: sampleOk && ddOk,
        progress: {
          current: sampleOk && ddOk ? DRAWDOWN_BADGE_MIN_TRADES : Math.min(facts.tradeCount, DRAWDOWN_BADGE_MIN_TRADES),
          target: DRAWDOWN_BADGE_MIN_TRADES,
        },
      };
    }
    case "high_sample_size":
      return {
        unlocked: facts.tradeCount >= SCORE_SAMPLE_FULL_AT,
        progress: {
          current: Math.min(facts.tradeCount, SCORE_SAMPLE_FULL_AT),
          target: SCORE_SAMPLE_FULL_AT,
        },
      };
    case "marketplace_ready":
      return {
        unlocked: facts.marketplaceEligible,
        progress: { current: facts.marketplaceEligible ? 1 : 0, target: 1 },
      };
  }
}

/**
 * Compute full progression for one agent × metric mode from verified ledger rows.
 * Outcomes may include tape-only holds / flat buys; they are filtered via isScoredTradeOutcome.
 */
export function computeAgentProgression(input: ComputeProgressionInput): AgentProgression {
  const metricMode = metricModeSchema.catch("paper").parse(input.metricMode ?? "paper");

  const scored = input.outcomes
    .map((o, index) => ({ o, index }))
    .filter(({ o }) => isScoredTradeOutcome(o))
    .sort((a, b) => {
      const ta = sortKey(a.o.resolvedAt, a.index);
      const tb = sortKey(b.o.resolvedAt, b.index);
      return ta - tb || a.index - b.index;
    })
    .map(({ o }) => o);

  const hitsArr = scored.map((o) => o.hit);
  const pnls = scored.map((o) => o.pnlUsd);
  const tradeCount = scored.length;
  const hits = hitsArr.filter(Boolean).length;
  const hitRateFromLedger = computeHitRate(hits, tradeCount);
  const profitUsdFromLedger = computeProfitUsd(pnls);
  const profitVolumeUsd = computeProfitVolumeUsd(pnls);

  const cumulative: number[] = [];
  let running = 0;
  for (const pnl of pnls) {
    running += pnl;
    cumulative.push(running);
  }
  const maxDrawdownPct = computeMaxDrawdownPct(cumulative);

  const hitRate =
    input.snapshot?.hitRate != null && Number.isFinite(input.snapshot.hitRate)
      ? clamp01(input.snapshot.hitRate)
      : hitRateFromLedger;
  const profitUsd =
    input.snapshot?.profitUsd != null && Number.isFinite(input.snapshot.profitUsd)
      ? input.snapshot.profitUsd
      : profitUsdFromLedger;
  const score =
    input.snapshot?.score != null && Number.isFinite(input.snapshot.score)
      ? input.snapshot.score
      : computeAgentScore({
          hitRate: hitRateFromLedger,
          profitVolumeUsd,
          decisionCount: tradeCount,
        });

  const { currentWinStreak, bestWinStreak, currentLoseStreak } = computeWinStreaks(hitsArr);
  const recentSlice = hitsArr.slice(-CONSISTENCY_WINDOW);
  const recentForm = computeHitRate(
    recentSlice.filter(Boolean).length,
    recentSlice.length,
  );
  const consistencyLabel = classifyConsistency(recentForm, recentSlice.length);

  const xp = computeProgressionXp({
    tradeCount,
    hits,
    profitUsd: profitUsdFromLedger,
    recentForm,
    maxDrawdownPct,
  });
  const rank = rankForXp(xp);

  const hasConfigHash = Boolean(input.activeVersion?.configHash?.trim());
  const gates = evaluateGraduationGates({
    tradeCount,
    hitRate,
    profitUsd,
    maxDrawdownPct,
    hasConfigHash,
  });
  const gatesPassed = gates.filter((g) => g.passed).length;
  const marketplaceEligible = gates.every((g) => g.passed);

  const badgeFacts = {
    tradeCount,
    bestWinStreak,
    hitRate,
    profitUsd,
    maxDrawdownPct,
    marketplaceEligible,
  };
  const badges: ProgressionBadge[] = BADGE_DEFS.map((def) => {
    const { unlocked, progress } = badgeProgress(def.id, badgeFacts);
    return { ...def, unlocked, progress };
  });

  const trajectory: ProgressionTrajectoryPoint[] = [];
  let runHits = 0;
  let runVolume = 0;
  let peak = 0;
  for (let i = 0; i < scored.length; i += 1) {
    const o = scored[i]!;
    if (o.hit) runHits += 1;
    runVolume += Math.max(0, o.pnlUsd);
    const cum = cumulative[i]!;
    if (cum > peak) peak = cum;
    const dd = peak > 0 ? ((peak - cum) / peak) * 100 : cum < 0 ? 100 : 0;
    const hr = computeHitRate(runHits, i + 1);
    trajectory.push({
      index: i + 1,
      resolvedAt: toIso(o.resolvedAt),
      cumulativePnlUsd: cum,
      hitRate: hr,
      drawdownPct: Math.min(100, Math.max(0, dd)),
      score: computeAgentScore({
        hitRate: hr,
        profitVolumeUsd: runVolume,
        decisionCount: i + 1,
      }),
    });
  }

  return {
    metricMode,
    rank: {
      tier: rank.tier,
      label: rank.label,
      xp,
      xpIntoTier: rank.xpIntoTier,
      xpForNextTier: rank.xpForNextTier,
      progressPct: rank.progressPct,
    },
    streaks: {
      currentWinStreak,
      bestWinStreak,
      currentLoseStreak,
      recentForm,
      consistencyLabel,
    },
    badges,
    graduation: {
      marketplaceEligible,
      gatesPassed,
      gatesTotal: gates.length,
      gates,
    },
    metrics: {
      tradeCount,
      hitRate,
      profitUsd,
      maxDrawdownPct,
      score,
      trajectory,
      windows: [...(input.windows ?? [])],
    },
  };
}

/** Slim payload for Floor cards — avoids shipping full trajectory. */
export function summarizeProgression(full: AgentProgression): AgentProgressionSummary {
  return {
    metricMode: full.metricMode,
    tier: full.rank.tier,
    tierLabel: full.rank.label,
    xp: full.rank.xp,
    progressPct: full.rank.progressPct,
    currentWinStreak: full.streaks.currentWinStreak,
    bestWinStreak: full.streaks.bestWinStreak,
    consistencyLabel: full.streaks.consistencyLabel,
    badgesUnlocked: full.badges.filter((b) => b.unlocked).length,
    badgesTotal: full.badges.length,
    marketplaceEligible: full.graduation.marketplaceEligible,
    gatesPassed: full.graduation.gatesPassed,
    gatesTotal: full.graduation.gatesTotal,
    unlockedBadgeIds: full.badges.filter((b) => b.unlocked).map((b) => b.id),
  };
}

export const agentProgressionSummarySchema = z.object({
  metricMode: metricModeSchema,
  tier: rankTierSchema,
  tierLabel: z.string(),
  xp: z.number().int().nonnegative(),
  progressPct: z.number().min(0).max(1),
  currentWinStreak: z.number().int().nonnegative(),
  bestWinStreak: z.number().int().nonnegative(),
  consistencyLabel: consistencyLabelSchema,
  badgesUnlocked: z.number().int().nonnegative(),
  badgesTotal: z.number().int().positive(),
  marketplaceEligible: z.boolean(),
  gatesPassed: z.number().int().nonnegative(),
  gatesTotal: z.number().int().positive(),
  unlockedBadgeIds: z.array(badgeIdSchema),
});
