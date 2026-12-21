/**
 * Paper-safe marketplace listing + provenance helpers.
 * Derives valuation cues from verified progression / ledger facts only.
 */
import {
  MARKETPLACE_MAX_DRAWDOWN_PCT,
  MARKETPLACE_MIN_HIT_RATE,
  MARKETPLACE_MIN_TRADES,
  type AgentProgression,
  type AgentProgressionSummary,
  type BadgeId,
  type RankTier,
} from "@alphabot/core-domain";

export type MarketplaceListingTier = "watch" | "climbing" | "listed" | "legacy_premium";

export type MarketplaceValuationCue = {
  tier: MarketplaceListingTier;
  label: string;
  /** Fictitious paper desk-credit estimate — not real money / not executable. */
  estimateCredits: number;
  whyLucrative: string[];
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
  return false;
}
