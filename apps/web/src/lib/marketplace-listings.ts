/**
 * Paper-safe marketplace listing + provenance helpers.
 * Derives valuation cues from verified progression / ledger facts only.
 */
import {
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  MARKETPLACE_MAX_DRAWDOWN_PCT,
  MARKETPLACE_MIN_HIT_RATE,
  MARKETPLACE_MIN_TRADES,
  PAPER_AGENT_PAUSE_LOSS_USD,
  SCORE_SAMPLE_FULL_AT,
  type AgentProgression,
  type AgentProgressionSummary,
  type BadgeId,
  type RankTier,
} from "@alphabot/core-domain";
import { MARKETPLACE_VALUATION_CUES } from "./marketplace-catalog.js";

export type MarketplaceListingTier = "watch" | "climbing" | "listed" | "legacy_premium";

export type MarketplaceValuationCue = {
  tier: MarketplaceListingTier;
  label: string;
  /** Fictitious paper desk-credit estimate — not real money / not executable. */
  estimateCredits: number;
  whyLucrative: string[];
};

/** Per-cue score for the Test-List Quant sandbox flow. */
export type LegacyProvenanceCueScore = {
  id: string;
  name: string;
  tagline: string;
  /** 0–1 contribution weight after sample gating. */
  score: number;
  weight: number;
  detail: string;
  gated: boolean;
};

export type LegacyProvenanceBreakdown = {
  cues: LegacyProvenanceCueScore[];
  /** Aggregate 0–1 quality score. */
  composite: number;
  tier: MarketplaceListingTier;
  label: string;
  estimateCredits: number;
};

export type QuantProvenanceDossier = {
  agentId: string;
  displayName: string;
  slug?: string | null;
  archived: boolean;
  marketplaceEligible: boolean;
  valuation: MarketplaceValuationCue;
  ledger: {
    hitRate: number;
    tradeCount: number;
    profitUsd: number;
    maxDrawdownPct: number | null;
    score: number;
  };
  rank: {
    tier: RankTier | string;
    label: string;
    xp: number;
  };
  streaks: {
    currentWinStreak: number;
    bestWinStreak: number;
    consistencyLabel: string;
  };
  badgesUnlocked: BadgeId[] | string[];
  gatesPassed: number;
  gatesTotal: number;
  graduationGates?: AgentProgression["graduation"]["gates"];
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Estimate paper marketplace tier + desk-credit cue from verified stats. */
export function estimateMarketplaceValuation(input: {
  marketplaceEligible: boolean;
  archived?: boolean;
  hitRate: number;
  tradeCount: number;
  profitUsd: number;
  maxDrawdownPct?: number | null;
  tier?: RankTier | string;
  badgesUnlocked?: number;
  bestWinStreak?: number;
}): MarketplaceValuationCue {
  const hit = Number.isFinite(input.hitRate) ? input.hitRate : 0;
  const n = Math.max(0, Math.floor(input.tradeCount));
  const pnl = Number.isFinite(input.profitUsd) ? input.profitUsd : 0;
  const dd = input.maxDrawdownPct;
  const why: string[] = [];

  if (input.marketplaceEligible) {
    why.push(
      `Cleared graduation: n≥${MARKETPLACE_MIN_TRADES}, hit-rate ≥${(MARKETPLACE_MIN_HIT_RATE * 100).toFixed(0)}%, PnL>0, DD≤${MARKETPLACE_MAX_DRAWDOWN_PCT}%, provenance.`,
    );
  } else {
    why.push(
      `Still climbing graduation (${n}/${MARKETPLACE_MIN_TRADES} trades · ${(hit * 100).toFixed(0)}% hit-rate).`,
    );
  }

  if (hit >= MARKETPLACE_MIN_HIT_RATE && n >= MARKETPLACE_MIN_TRADES) {
    why.push(`Verified ledger edge: ${(hit * 100).toFixed(1)}% hit-rate over ${n} scored closes.`);
  }
  if (pnl > 0) {
    why.push(`Realized paper PnL positive ($${pnl.toFixed(2)}) — buyers price expectancy, not vibes.`);
  }
  if (dd != null && Number.isFinite(dd) && dd <= MARKETPLACE_MAX_DRAWDOWN_PCT) {
    why.push(`Drawdown disciplined at ${dd.toFixed(1)}% (≤${MARKETPLACE_MAX_DRAWDOWN_PCT}% marketplace cap).`);
  }
  if ((input.bestWinStreak ?? 0) >= 5) {
    why.push(`Hot streak pedigree: best ${input.bestWinStreak}W on verified closes.`);
  }
  if ((input.badgesUnlocked ?? 0) >= 3) {
    why.push(`${input.badgesUnlocked} badges unlocked — provenance denser than a raw scoreboard row.`);
  }

  let tier: MarketplaceListingTier = "watch";
  let label = "Watchlist";
  if (input.archived && input.marketplaceEligible) {
    tier = "legacy_premium";
    label = "Legacy Premium";
    why.push("Retired with marketplace-ready provenance — scarce Wall of Legacies deed.");
  } else if (input.marketplaceEligible) {
    tier = "listed";
    label = "Listed-ready";
  } else if (n >= 10 || hit >= 0.5) {
    tier = "climbing";
    label = "Climbing";
  }

  // Paper desk-credit heuristic (display only): base + edge + sample + pnl + tier bump.
  const edgePts = clamp(hit - 0.5, -0.2, 0.35) * 800;
  const samplePts = clamp(n / MARKETPLACE_MIN_TRADES, 0, 2) * 120;
  const pnlPts = clamp(pnl, -200, 2000) * 0.35;
  const eligibleBonus = input.marketplaceEligible ? 220 : 0;
  const legacyBonus = input.archived && input.marketplaceEligible ? 150 : 0;
  const tierBump =
    input.tier === "floor_elite"
      ? 180
      : input.tier === "proven"
        ? 120
        : input.tier === "contender"
          ? 60
          : 0;
  const estimateCredits = Math.round(
    clamp(80 + edgePts + samplePts + pnlPts + eligibleBonus + legacyBonus + tierBump, 40, 1200),
  );

  if (why.length === 0) {
    why.push("Needs more verified ledger sample before a crisp marketplace ask.");
  }

  return { tier, label, estimateCredits, whyLucrative: why.slice(0, 5) };
}

/** Build a provenance dossier from full desk progression. */
export function buildProvenanceFromProgression(input: {
  agentId: string;
  displayName: string;
  slug?: string | null;
  archived?: boolean;
  progression: AgentProgression;
}): QuantProvenanceDossier {
  const p = input.progression;
  const valuation = estimateMarketplaceValuation({
    marketplaceEligible: p.graduation.marketplaceEligible,
    archived: input.archived,
    hitRate: p.metrics.hitRate,
    tradeCount: p.metrics.tradeCount,
    profitUsd: p.metrics.profitUsd,
    maxDrawdownPct: p.metrics.maxDrawdownPct,
    tier: p.rank.tier,
    badgesUnlocked: p.badges.filter((b) => b.unlocked).length,
    bestWinStreak: p.streaks.bestWinStreak,
  });

  return {
    agentId: input.agentId,
    displayName: input.displayName,
    slug: input.slug,
    archived: Boolean(input.archived),
    marketplaceEligible: p.graduation.marketplaceEligible,
    valuation,
    ledger: {
      hitRate: p.metrics.hitRate,
      tradeCount: p.metrics.tradeCount,
      profitUsd: p.metrics.profitUsd,
      maxDrawdownPct: p.metrics.maxDrawdownPct,
      score: p.metrics.score,
    },
    rank: {
      tier: p.rank.tier,
      label: p.rank.label,
      xp: p.rank.xp,
    },
    streaks: {
      currentWinStreak: p.streaks.currentWinStreak,
      bestWinStreak: p.streaks.bestWinStreak,
      consistencyLabel: p.streaks.consistencyLabel,
    },
    badgesUnlocked: p.badges.filter((b) => b.unlocked).map((b) => b.id),
    gatesPassed: p.graduation.gatesPassed,
    gatesTotal: p.graduation.gatesTotal,
    graduationGates: p.graduation.gates,
  };
}

/** Compact Floor-card summary → dossier (gates detail omitted). */
export function buildProvenanceFromSummary(input: {
  agentId: string;
  displayName: string;
  slug?: string | null;
  archived?: boolean;
  hitRate: number;
  tradeCount: number;
  profitUsd: number;
  maxDrawdownPct?: number | null;
  score?: number;
  progression: AgentProgressionSummary;
}): QuantProvenanceDossier {
  const s = input.progression;
  const valuation = estimateMarketplaceValuation({
    marketplaceEligible: s.marketplaceEligible,
    archived: input.archived,
    hitRate: input.hitRate,
    tradeCount: input.tradeCount,
    profitUsd: input.profitUsd,
    maxDrawdownPct: input.maxDrawdownPct,
    tier: s.tier,
    badgesUnlocked: s.badgesUnlocked,
    bestWinStreak: s.bestWinStreak,
  });

  return {
    agentId: input.agentId,
    displayName: input.displayName,
    slug: input.slug,
    archived: Boolean(input.archived),
    marketplaceEligible: s.marketplaceEligible,
    valuation,
    ledger: {
      hitRate: input.hitRate,
      tradeCount: input.tradeCount,
      profitUsd: input.profitUsd,
      maxDrawdownPct: input.maxDrawdownPct ?? null,
      score: input.score ?? 0,
    },
    rank: {
      tier: s.tier,
      label: s.tierLabel,
      xp: s.xp,
    },
    streaks: {
      currentWinStreak: s.currentWinStreak,
      bestWinStreak: s.bestWinStreak,
      consistencyLabel: s.consistencyLabel,
    },
    badgesUnlocked: s.unlockedBadgeIds,
    gatesPassed: s.gatesPassed,
    gatesTotal: s.gatesTotal,
  };
}

/** Whether a scroll's achievement path is already cleared on this dossier. */
export function scrollUnlockSatisfied(
  scrollUnlock: { kind: string; code: string },
  dossier: QuantProvenanceDossier | null | undefined,
): boolean {
  if (!dossier) return false;
  if (scrollUnlock.kind === "badge") {
    return dossier.badgesUnlocked.includes(scrollUnlock.code as BadgeId);
  }
  if (scrollUnlock.kind === "gate") {
    if (dossier.marketplaceEligible) return true;
    const gate = dossier.graduationGates?.find((g) => g.code === scrollUnlock.code);
    return Boolean(gate?.passed);
  }
  if (scrollUnlock.kind === "achievement") {
    // Achievement scrolls use ledger heuristics relative to dossier sample.
    if (scrollUnlock.code === "saddle_kelly_proof") {
      return (
        dossier.ledger.tradeCount >= SCORE_SAMPLE_FULL_AT &&
        dossier.ledger.hitRate >= HIRE_MIN_HIT_RATE &&
        (dossier.ledger.maxDrawdownPct == null || dossier.ledger.maxDrawdownPct <= 10)
      );
    }
    if (scrollUnlock.code === "local_extrema_proof") {
      return dossier.ledger.tradeCount >= 30 && dossier.ledger.profitUsd > 0;
    }
    if (scrollUnlock.code === "ratchet_streak_proof") {
      return dossier.streaks.bestWinStreak >= 10;
    }
    if (scrollUnlock.code === "convex_pool_proof") {
      return dossier.marketplaceEligible && (dossier.ledger.maxDrawdownPct == null || dossier.ledger.maxDrawdownPct <= 8);
    }
  }
  if (scrollUnlock.kind === "paper_access") {
    return true;
  }
  return false;
}

/** Sample weight: 0 below n=20, positive at n=20, full weight at n=50. */
export function sampleWeight(n: number): number {
  if (n < HIRE_MIN_DECISIONS) return 0;
  if (n >= SCORE_SAMPLE_FULL_AT) return 1;
  return (n - HIRE_MIN_DECISIONS + 1) / (SCORE_SAMPLE_FULL_AT - HIRE_MIN_DECISIONS + 1);
}

/** Bayesian shrinkage of hit rate toward 50%. */
export function shrinkHitRate(hitRate: number, n: number, priorStrength = 10): number {
  const h = clamp(hitRate, 0, 1);
  const nn = Math.max(0, n);
  return (priorStrength * 0.5 + nn * h) / (priorStrength + nn);
}

/**
 * Four Legacy Provenance Valuation Cues breakdown for Test-List Quant.
 * Pure display math from verified ledger facts (+ optional OOS/IS inputs).
 */
export function computeLegacyProvenanceBreakdown(input: {
  hitRate: number;
  tradeCount: number;
  profitUsd: number;
  maxDrawdownPct?: number | null;
  marketplaceEligible?: boolean;
  archived?: boolean;
  /** Out-of-sample expectancy (paper/live). Defaults to profit/n proxy. */
  oosExpectancy?: number;
  /** In-sample / backtest expectancy. Defaults to oos when unknown. */
  isExpectancy?: number;
  /** Gross wins / gross losses. Defaults from hitRate heuristic when unknown. */
  profitFactor?: number;
  /** Realized slippage vs mid in bps (0 = perfect). */
  slippageBps?: number;
  /** True when feed is verified clean (no mock contamination). */
  cleanFeed?: boolean;
  /** True when T+1 settled-cash hygiene is clean. */
  t1Hygiene?: boolean;
  /** Whether loss_limit_tripped / pause-loss fired. */
  lossLimitTripped?: boolean;
  tier?: RankTier | string;
  badgesUnlocked?: number;
  bestWinStreak?: number;
}): LegacyProvenanceBreakdown {
  const n = Math.max(0, Math.floor(input.tradeCount));
  const hit = Number.isFinite(input.hitRate) ? input.hitRate : 0;
  const pnl = Number.isFinite(input.profitUsd) ? input.profitUsd : 0;
  const dd = input.maxDrawdownPct;
  const w = sampleWeight(n);
  const oos = input.oosExpectancy ?? (n > 0 ? pnl / n : 0);
  const isExp = input.isExpectancy ?? oos;
  const pf =
    input.profitFactor ??
    (hit > 0 && hit < 1 ? (hit * Math.max(pnl, 0.01)) / ((1 - hit) * Math.max(Math.abs(Math.min(pnl, 0)), 0.01) + 1e-6) : hit >= 1 ? 3 : 0);

  // 1) OOS / IS Survival Ratio
  const oosRatio = isExp > 0 ? clamp(oos / isExp, 0, 2) / 2 : oos > 0 ? 0.5 : 0;
  const oosScore = oosRatio * w;
  const oosGated = n < HIRE_MIN_DECISIONS;

  // 2) Shrinkage-adjusted hit rate & PF
  const shrunk = shrinkHitRate(hit, n);
  const hitComponent = clamp((shrunk - 0.45) / (HIRE_MIN_HIT_RATE - 0.45 + 1e-9), 0, 1);
  const pfComponent = clamp(pf / 2, 0, 1);
  const shrinkScore = ((hitComponent + pfComponent) / 2) * w;

  // 3) Drawdown-adjusted velocity (Calmar-ish)
  const maxDd = dd != null && Number.isFinite(dd) && dd > 0 ? dd : pnl > 0 ? 5 : 100;
  const calmar = pnl > 0 ? pnl / maxDd : 0;
  let calmarScore = clamp(calmar / 20, 0, 1) * w;
  if (input.lossLimitTripped) {
    calmarScore *= 0.5;
  }
  // Soft penalty referencing pause-loss constant (display hygiene, not altering guards).
  if (pnl < 0 && Math.abs(pnl) >= PAPER_AGENT_PAUSE_LOSS_USD * 0.25) {
    calmarScore *= 0.75;
  }

  // 4) Execution fidelity & clean-feed provenance
  const slip = Math.abs(input.slippageBps ?? 5);
  const slipScore = clamp(1 - slip / 40, 0, 1);
  const clean = input.cleanFeed !== false ? 1 : 0;
  const t1 = input.t1Hygiene !== false ? 1 : 0;
  const fidelityScore = slipScore * 0.5 + clean * 0.25 + t1 * 0.25;

  const cueDefs = MARKETPLACE_VALUATION_CUES;
  const scores = [oosScore, shrinkScore, calmarScore, fidelityScore];
  const details = [
    oosGated
      ? `Gated: n=${n} < ${HIRE_MIN_DECISIONS}. OOS/IS=${(oosRatio * 2).toFixed(2)} (partial weight 0).`
      : `OOS/IS=${(oosRatio * 2).toFixed(2)} · sampleWeight=${w.toFixed(2)} (n=${n}).`,
    `shrink(hit)=${(shrunk * 100).toFixed(1)}% · PF≈${pf.toFixed(2)} · weight=${w.toFixed(2)}.`,
    `Calmar≈${calmar.toFixed(2)} (PnL $${pnl.toFixed(2)} / DD ${maxDd.toFixed(1)}%)${
      input.lossLimitTripped ? " · loss_limit penalty" : ""
    }.`,
    `Slippage ${slip.toFixed(1)} bps · cleanFeed=${clean === 1 ? "yes" : "no"} · T+1=${t1 === 1 ? "ok" : "warn"}.`,
  ];
  const gatedFlags = [oosGated, n < HIRE_MIN_DECISIONS, false, clean === 0 || t1 === 0];

  const cues: LegacyProvenanceCueScore[] = cueDefs.map((def, i) => ({
    id: def.id,
    name: def.name,
    tagline: def.tagline,
    score: scores[i]!,
    weight: 0.25,
    detail: details[i]!,
    gated: gatedFlags[i]!,
  }));

  const composite = cues.reduce((a, c) => a + c.score * c.weight, 0) / cues.reduce((a, c) => a + c.weight, 0);

  const base = estimateMarketplaceValuation({
    marketplaceEligible: Boolean(input.marketplaceEligible),
    archived: input.archived,
    hitRate: hit,
    tradeCount: n,
    profitUsd: pnl,
    maxDrawdownPct: dd,
    tier: input.tier,
    badgesUnlocked: input.badgesUnlocked,
    bestWinStreak: input.bestWinStreak,
  });

  // Blend paper ask with provenance composite (±15%).
  const estimateCredits = Math.round(clamp(base.estimateCredits * (0.85 + 0.3 * composite), 40, 1200));

  return {
    cues,
    composite,
    tier: base.tier,
    label: base.label,
    estimateCredits,
  };
}
