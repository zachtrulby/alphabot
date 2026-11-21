import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveRiskProfile, recommendLossLimit, validateLossLimit } from "../src/risk.js";

const novice = { level: "novice" as const, toleranceFraction: 0.2 };
const intermediate = { level: "intermediate" as const, toleranceFraction: 0.3 };

test("derives levels from answers", () => {
  assert.equal(deriveRiskProfile({ experience: "none", lossComfortPct: 50, badWeekReaction: "add" }).level, "novice");
  assert.equal(deriveRiskProfile({ experience: "years", lossComfortPct: 20, badWeekReaction: "stop" }).level, "novice");
  assert.equal(deriveRiskProfile({ experience: "some", lossComfortPct: 20, badWeekReaction: "wait" }).level, "intermediate");
  assert.equal(deriveRiskProfile({ experience: "years", lossComfortPct: 40, badWeekReaction: "wait" }).level, "experienced");
});

test("novice on a calm strategy gets 10% of budget", () => {
  const r = recommendLossLimit({ profile: novice, budgetUsd: 100, dayRisk95Usd: 2 });
  assert.equal(r.recommendedUsd, 10);
  assert.equal(r.suggestCalmerStrategy, false);
  assert.ok(r.noviceExtras);
});

test("plan example: novice limit raised to 3x typical bad day", () => {
  const r = recommendLossLimit({ profile: novice, budgetUsd: 100, dayRisk95Usd: 4 });
  assert.equal(r.recommendedUsd, 12);
  assert.ok(r.reasons.some((s) => s.includes("raised")));
});

test("too volatile for the profile: capped at ceiling and suggests calmer strategy", () => {
  const r = recommendLossLimit({ profile: novice, budgetUsd: 100, dayRisk95Usd: 10 });
  assert.equal(r.recommendedUsd, 25);
  assert.equal(r.suggestCalmerStrategy, true);
});

test("tolerance answer lowers the starting point", () => {
  const r = recommendLossLimit({ profile: { level: "experienced", toleranceFraction: 0.15 }, budgetUsd: 100, dayRisk95Usd: 1 });
  assert.equal(r.recommendedUsd, 15);
  assert.equal(r.noviceExtras, null);
});

test("hard bounds: at least $5 and never above budget", () => {
  assert.equal(recommendLossLimit({ profile: novice, budgetUsd: 20, dayRisk95Usd: 0 }).recommendedUsd, 5);
  assert.equal(recommendLossLimit({ profile: novice, budgetUsd: 3, dayRisk95Usd: 0 }).recommendedUsd, 3);
});

test("validation: above ceiling needs confirmation, above budget is invalid", () => {
  const r = recommendLossLimit({ profile: intermediate, budgetUsd: 100, dayRisk95Usd: 2 });
  assert.deepEqual(validateLossLimit(30, r), { ok: true, requiresConfirmation: false });
  const high = validateLossLimit(60, r);
  assert.ok(high.ok && high.requiresConfirmation);
  assert.equal(validateLossLimit(101, r).ok, false);
  assert.equal(validateLossLimit(4, r).ok, false);
});
