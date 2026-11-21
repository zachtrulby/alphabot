import { z } from "zod";

/** Wizard questionnaire (WEBULL_PLAN section 7, step 7). */
export const riskAnswersSchema = z.object({
  experience: z.enum(["none", "some", "years"]),
  /** "How much of the budget could you lose without wanting to stop?" (percent of budget) */
  lossComfortPct: z.number().min(1).max(100),
  badWeekReaction: z.enum(["stop", "wait", "add"]),
});
export type RiskAnswers = z.infer<typeof riskAnswersSchema>;

export type RiskLevel = "novice" | "intermediate" | "experienced";

export const riskProfileSchema = z.object({
  level: z.enum(["novice", "intermediate", "experienced"]),
  toleranceFraction: z.number().min(0.01).max(1),
  answers: riskAnswersSchema,
  completedAt: z.string(),
});
export type RiskProfile = z.infer<typeof riskProfileSchema>;

export function deriveRiskProfile(answers: RiskAnswers, now = new Date()): RiskProfile {
  let level: RiskLevel = "intermediate";
  if (answers.experience === "none" || answers.badWeekReaction === "stop") level = "novice";
  else if (answers.experience === "years") level = "experienced";
  return { level, toleranceFraction: answers.lossComfortPct / 100, answers, completedAt: now.toISOString() };
}

const PROFILE_FRACTION: Record<RiskLevel, number> = { novice: 0.1, intermediate: 0.2, experienced: 0.35 };
/** Above this fraction of the budget the user must explicitly confirm. */
const PROFILE_CEILING: Record<RiskLevel, number> = { novice: 0.25, intermediate: 0.5, experienced: 1 };
export const MIN_LOSS_LIMIT_USD = 5;
/** A limit below this multiple of the typical bad day would likely trip on normal noise. */
export const NOISE_MULTIPLE = 3;

export type LossLimitRecommendation = {
  level: RiskLevel;
  budgetUsd: number;
  dayRisk95Usd: number;
  profileUsd: number;
  recommendedUsd: number;
  ceilingUsd: number;
  noiseFloorUsd: number;
  /** True when even the ceiling sits below the noise floor: the strategy is too volatile for this profile. */
  suggestCalmerStrategy: boolean;
  reasons: string[];
  noviceExtras: { sandboxDaysRequired: number; firstLiveWeekBudgetFraction: number; startingPreset: string } | null;
};

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, "")}`;

/** WEBULL_PLAN section 8.1. Always a suggestion: the user chooses the final limit. */
export function recommendLossLimit(input: {
  profile: Pick<RiskProfile, "level" | "toleranceFraction">;
  budgetUsd: number;
  /** 95% one-day loss for a fully deployed budget, in USD (from estimateDayRisk95 × budget). */
  dayRisk95Usd: number;
}): LossLimitRecommendation {
  const { level, toleranceFraction } = input.profile;
  const B = input.budgetUsd;
  const reasons: string[] = [];
  const baseFraction = Math.min(PROFILE_FRACTION[level], toleranceFraction);
  const profileUsd = B * baseFraction;
  reasons.push(
    toleranceFraction < PROFILE_FRACTION[level]
      ? `You said you could lose about ${Math.round(toleranceFraction * 100)}% of the budget, so the starting point is ${usd(profileUsd)}.`
      : `${capitalize(level)} profiles start at ${Math.round(PROFILE_FRACTION[level] * 100)}% of the budget: ${usd(profileUsd)}.`,
  );

  const ceilingUsd = Math.min(B, B * PROFILE_CEILING[level]);
  const noiseFloorUsd = NOISE_MULTIPLE * input.dayRisk95Usd;
  let rec = profileUsd;
  let suggestCalmerStrategy = false;

  if (input.dayRisk95Usd > 0) {
    reasons.push(`This strategy's typical bad day (95% one-day loss) is about ${usd(input.dayRisk95Usd)}.`);
  }
  if (rec < noiseFloorUsd) {
    if (noiseFloorUsd <= ceilingUsd) {
      reasons.push(
        `${usd(rec)} would likely stop the bot within days of normal swings, so the recommendation is raised to ${usd(noiseFloorUsd)} (3× a typical bad day).`,
      );
      rec = noiseFloorUsd;
    } else {
      suggestCalmerStrategy = true;
      reasons.push(
        `Normal swings for this strategy (${usd(noiseFloorUsd)}) exceed what your profile allows (${usd(ceilingUsd)}). Consider a calmer strategy profile.`,
      );
      rec = ceilingUsd;
    }
  }

  const floor = Math.min(MIN_LOSS_LIMIT_USD, B);
  rec = Math.min(B, Math.max(floor, Math.ceil(rec)));
  if (rec === floor && profileUsd < floor) reasons.push(`Raised to the ${usd(floor)} minimum.`);

  return {
    level,
    budgetUsd: B,
    dayRisk95Usd: input.dayRisk95Usd,
    profileUsd,
    recommendedUsd: rec,
    ceilingUsd,
    noiseFloorUsd,
    suggestCalmerStrategy,
    reasons,
    noviceExtras:
      level === "novice" ? { sandboxDaysRequired: 7, firstLiveWeekBudgetFraction: 0.5, startingPreset: "conservative" } : null,
  };
}

export type LossLimitValidation =
  | { ok: true; requiresConfirmation: boolean; message?: string }
  | { ok: false; message: string };

export function validateLossLimit(valueUsd: number, rec: Pick<LossLimitRecommendation, "budgetUsd" | "ceilingUsd">): LossLimitValidation {
  if (!Number.isFinite(valueUsd) || valueUsd <= 0) return { ok: false, message: "Enter a positive amount." };
  if (valueUsd > rec.budgetUsd) return { ok: false, message: `Cannot exceed the budget (${usd(rec.budgetUsd)}).` };
  const floor = Math.min(MIN_LOSS_LIMIT_USD, rec.budgetUsd);
  if (valueUsd < floor) return { ok: false, message: `Minimum is ${usd(floor)}.` };
  if (valueUsd > rec.ceilingUsd) {
    return {
      ok: true,
      requiresConfirmation: true,
      message: `Above the ${usd(rec.ceilingUsd)} suggested ceiling for your profile. Confirm to continue.`,
    };
  }
  return { ok: true, requiresConfirmation: false };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
