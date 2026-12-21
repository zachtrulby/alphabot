/**
 * Provenance Audit Stamp — scannable summary of Floor Chief's 4 cues.
 * Never headlines raw % return without drawdown and OOS survival beside it.
 */
import {
  computeLegacyProvenanceBreakdown,
  type LegacyProvenanceBreakdown,
} from "./marketplace-listings";

export type ProvenanceAuditStampInput = {
  hitRate: number;
  tradeCount: number;
  profitUsd: number;
  maxDrawdownPct?: number | null;
  marketplaceEligible?: boolean;
  archived?: boolean;
  oosExpectancy?: number;
  isExpectancy?: number;
  profitFactor?: number;
  slippageBps?: number;
  cleanFeed?: boolean;
  t1Hygiene?: boolean;
  lossLimitTripped?: boolean;
  tier?: string;
  badgesUnlocked?: number;
  bestWinStreak?: number;
};

export type ProvenanceAuditStamp = {
  /** Compact one-line scannable summary for listing cards. */
  summaryLine: string;
  /** Four cue chips — never return-only. */
  cues: {
    id: string;
    shortLabel: string;
    value: string;
    score: number;
    gated: boolean;
  }[];
  /** OOS survival ratio (display). */
  oosSurvivalRatio: number;
  /** Max drawdown % when known. */
  maxDrawdownPct: number | null;
  /** Hit rate only shown alongside DD + OOS — never alone as a headline. */
  hitRatePct: number;
  /** Composite quality 0–1. */
  composite: number;
  tier: string;
  label: string;
  estimateCredits: number;
  breakdown: LegacyProvenanceBreakdown;
};

const SHORT_LABELS: Record<string, string> = {
  "cue-oos-survival": "OOS Survival",
  "cue-shrinkage-hit-pf": "Shrink Hit·PF",
  "cue-calmar-velocity": "DD Velocity",
  "cue-execution-fidelity": "Clean-Feed",
};

function fmtPct(n: number, digits = 0): string {
  return `${(n * 100).toFixed(digits)}%`;
}

/**
 * Build a Provenance Audit Stamp from verified ledger facts.
 * Headline always pairs expectancy/hit with drawdown + OOS survival.
 */
export function buildProvenanceAuditStamp(input: ProvenanceAuditStampInput): ProvenanceAuditStamp {
  const breakdown = computeLegacyProvenanceBreakdown(input);
  const dd = input.maxDrawdownPct;
  const hitPct = (Number.isFinite(input.hitRate) ? input.hitRate : 0) * 100;
  const oosCue = breakdown.cues.find((c) => c.id === "cue-oos-survival");
  // Reconstruct approximate OOS/IS display ratio from cue detail math (score is weighted).
  const oosSurvivalRatio =
    oosCue && !oosCue.gated ? Math.min(2, Math.max(0, oosCue.score * 2 / Math.max(oosCue.weight * 4, 0.01))) : 0;

  // Prefer explicit expectancy ratio when provided.
  const oos = input.oosExpectancy;
  const isExp = input.isExpectancy;
  let oosRatioDisplay = oosSurvivalRatio;
  if (oos != null && isExp != null && isExp > 0) {
    oosRatioDisplay = oos / isExp;
  } else if (oos != null && oos > 0 && (isExp == null || isExp === 0)) {
    oosRatioDisplay = 0.5;
  }

  const cues = breakdown.cues.map((c) => ({
    id: c.id,
    shortLabel: SHORT_LABELS[c.id] ?? c.name,
    value: c.gated ? "gated" : fmtPct(c.score, 0),
    score: c.score,
    gated: c.gated,
  }));

  const ddPart = dd != null && Number.isFinite(dd) ? `DD ${dd.toFixed(1)}%` : "DD —";
  const oosPart = `OOS ${oosRatioDisplay.toFixed(2)}×`;
  // Never headline raw % return alone — always pair with DD + OOS.
  const pnlPart =
    input.profitUsd !== 0
      ? `PnL $${input.profitUsd.toFixed(0)} · ${hitPct.toFixed(0)}% hit`
      : `${hitPct.toFixed(0)}% hit`;
  const summaryLine = `${pnlPart} · ${ddPart} · ${oosPart}`;

  return {
    summaryLine,
    cues,
    oosSurvivalRatio: oosRatioDisplay,
    maxDrawdownPct: dd != null && Number.isFinite(dd) ? dd : null,
    hitRatePct: hitPct,
    composite: breakdown.composite,
    tier: breakdown.tier,
    label: breakdown.label,
    estimateCredits: breakdown.estimateCredits,
    breakdown,
  };
}

/** Whether a return-style headline is safe (always requires DD + OOS companions). */
export function isSafeReturnHeadline(parts: {
  hasReturn: boolean;
  hasDrawdown: boolean;
  hasOosSurvival: boolean;
}): boolean {
  if (!parts.hasReturn) return true;
  return parts.hasDrawdown && parts.hasOosSurvival;
}
