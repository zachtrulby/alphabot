export type ImmediateApplyDecision =
  | { allowed: true; nextNotionalUsd?: number }
  | { allowed: false; reason: string };

/**
 * Board trading autonomy gate:
 * Only risk-reducing actions (pause, or a genuine strict reduction in maxNotionalUsd)
 * may apply immediately without owner approval. Anything that adds or restores risk
 * (resume, notional increase, or unverified reduction) stays pending for the owner.
 */
export function evaluateBoardImmediateApply(input: {
  kind: string;
  currentMaxNotionalUsd?: number | null;
  requestedMaxNotionalUsd?: number | null;
}): ImmediateApplyDecision {
  if (input.kind === "pause") {
    return { allowed: true };
  }
  if (input.kind === "reduce_notional") {
    const current = input.currentMaxNotionalUsd;
    if (typeof current !== "number" || !Number.isFinite(current) || current <= 0) {
      return {
        allowed: false,
        reason: "Cannot verify current maxNotionalUsd for reduction; requires owner approval.",
      };
    }
    const next =
      typeof input.requestedMaxNotionalUsd === "number" &&
      Number.isFinite(input.requestedMaxNotionalUsd) &&
      input.requestedMaxNotionalUsd > 0
        ? input.requestedMaxNotionalUsd
        : Math.floor(current * 0.5);
    if (!(next > 0 && next < current)) {
      return {
        allowed: false,
        reason: `Requested maxNotionalUsd ($${next}) is not strictly less than current ($${current}); risk increases require owner approval.`,
      };
    }
    return { allowed: true, nextNotionalUsd: next };
  }
  return {
    allowed: false,
    reason: `Decision kind "${input.kind}" cannot apply without owner approval; left pending.`,
  };
}
