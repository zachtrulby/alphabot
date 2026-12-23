import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MARKETPLACE_SCROLLS,
  MARKETPLACE_TONICS,
  MARKETPLACE_TRAITS,
  MARKETPLACE_VALUATION_CUES,
  catalogItemKind,
  getMarketplaceScroll,
  getMarketplaceTonic,
  getMarketplaceTrait,
  getMarketplaceValuationCue,
} from "../src/lib/marketplace-catalog.js";
import {
  computeLegacyProvenanceBreakdown,
  estimateMarketplaceValuation,
  sampleWeight,
  scrollUnlockSatisfied,
  shrinkHitRate,
  type QuantProvenanceDossier,
} from "../src/lib/marketplace-listings.js";

test("floor chief tonics: 5 grounded buffs with duration", () => {
  assert.equal(MARKETPLACE_TONICS.length, 5);
  const ids = MARKETPLACE_TONICS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(getMarketplaceTonic("tonic-volatility-calibrated"));
  assert.ok(getMarketplaceTonic("tonic-spread-tightener"));
  assert.ok(getMarketplaceTonic("tonic-regime-clarity"));
  assert.ok(getMarketplaceTonic("tonic-volume-proof"));
  assert.ok(getMarketplaceTonic("tonic-t1-cash-velocity"));
  for (const t of MARKETPLACE_TONICS) {
    assert.ok(t.priceCredits > 0);
    assert.ok(t.durationTradingDays >= 5);
    assert.ok(t.affects.length > 0);
    assert.ok(t.mechanic.length > 0);
  }
});

test("trait-enhancing abilities: 4 slotted quant traits", () => {
  assert.equal(MARKETPLACE_TRAITS.length, 4);
  assert.ok(getMarketplaceTrait("trait-asymmetric-mean-reversion"));
  assert.ok(getMarketplaceTrait("trait-adaptive-lookback"));
  assert.ok(getMarketplaceTrait("trait-passive-limit-patience"));
  assert.ok(getMarketplaceTrait("trait-drawdown-aware-throttle"));
  for (const t of MARKETPLACE_TRAITS) {
    assert.ok(["uncommon", "rare", "epic"].includes(t.rarity));
    assert.equal(catalogItemKind(t.id), "trait");
  }
});

test("forbidden scrolls declare extrema + achievement unlock + bypass", () => {
  assert.equal(MARKETPLACE_SCROLLS.length, 4);
  const ids = MARKETPLACE_SCROLLS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of MARKETPLACE_SCROLLS) {
    assert.ok(s.extrema.label.length > 0);
    assert.ok(s.unlockPath.label.length > 0);
    assert.ok(/bypass/i.test(s.bypassNote));
    assert.ok(getMarketplaceScroll(s.id));
    assert.equal(catalogItemKind(s.id), "scroll");
  }
  assert.ok(getMarketplaceScroll("scroll-saddle-point-fraction"));
  assert.ok(getMarketplaceScroll("scroll-local-extrema-bounds"));
  assert.ok(getMarketplaceScroll("scroll-peak-to-trough-ratchet"));
  assert.ok(getMarketplaceScroll("scroll-convex-risk-budgeting"));
});

test("legacy provenance valuation cues: exactly four tier drivers", () => {
  assert.equal(MARKETPLACE_VALUATION_CUES.length, 4);
  assert.ok(getMarketplaceValuationCue("cue-oos-survival"));
  assert.ok(getMarketplaceValuationCue("cue-shrinkage-hit-pf"));
  assert.ok(getMarketplaceValuationCue("cue-calmar-velocity"));
  assert.ok(getMarketplaceValuationCue("cue-execution-fidelity"));
});

test("estimateMarketplaceValuation rewards verified edge and eligibility", () => {
  const climbing = estimateMarketplaceValuation({
    marketplaceEligible: false,
    hitRate: 0.52,
    tradeCount: 12,
    profitUsd: 20,
  });
  assert.equal(climbing.tier, "climbing");

  const listed = estimateMarketplaceValuation({
    marketplaceEligible: true,
    hitRate: 0.62,
    tradeCount: 40,
    profitUsd: 180,
    maxDrawdownPct: 8,
    tier: "proven",
    badgesUnlocked: 4,
    bestWinStreak: 6,
  });
  assert.equal(listed.tier, "listed");
  assert.ok(listed.estimateCredits > climbing.estimateCredits);

  const legacy = estimateMarketplaceValuation({
    marketplaceEligible: true,
    archived: true,
    hitRate: 0.6,
    tradeCount: 50,
    profitUsd: 250,
  });
  assert.equal(legacy.tier, "legacy_premium");
});

test("sampleWeight and shrinkHitRate gate at n=20 / full at n=50", () => {
  assert.equal(sampleWeight(19), 0);
  assert.ok(sampleWeight(20) > 0);
  assert.equal(sampleWeight(50), 1);
  assert.ok(Math.abs(shrinkHitRate(1, 0) - 0.5) < 1e-9);
  assert.ok(shrinkHitRate(1, 50) > shrinkHitRate(1, 10));
});

test("computeLegacyProvenanceBreakdown returns four cue scores", () => {
  const weak = computeLegacyProvenanceBreakdown({
    hitRate: 0.4,
    tradeCount: 5,
    profitUsd: -10,
    cleanFeed: false,
  });
  assert.equal(weak.cues.length, 4);
  assert.ok(weak.cues[0]!.gated);
  assert.ok(weak.composite >= 0 && weak.composite <= 1);

  const strong = computeLegacyProvenanceBreakdown({
    hitRate: 0.62,
    tradeCount: 50,
    profitUsd: 200,
    maxDrawdownPct: 6,
    marketplaceEligible: true,
    oosExpectancy: 4,
    isExpectancy: 5,
    profitFactor: 2.2,
    slippageBps: 2,
    cleanFeed: true,
    t1Hygiene: true,
  });
  assert.ok(strong.composite > weak.composite);
  assert.ok(strong.estimateCredits > 0);
  assert.ok(strong.cues.every((c) => c.score >= 0 && c.score <= 1));
});

test("scrollUnlockSatisfied reads badges, gates, and achievement heuristics", () => {
  const dossier: QuantProvenanceDossier = {
    agentId: "a1",
    displayName: "Nova",
    archived: false,
    marketplaceEligible: true,
    valuation: estimateMarketplaceValuation({
      marketplaceEligible: true,
      hitRate: 0.6,
      tradeCount: 50,
      profitUsd: 100,
      maxDrawdownPct: 8,
    }),
    ledger: { hitRate: 0.6, tradeCount: 50, profitUsd: 100, maxDrawdownPct: 8, score: 12 },
    rank: { tier: "proven", label: "Proven", xp: 700 },
    streaks: { currentWinStreak: 2, bestWinStreak: 12, consistencyLabel: "steady" },
    badgesUnlocked: ["hot_hand", "drawdown_disciplined"],
    gatesPassed: 5,
    gatesTotal: 5,
  };

  assert.equal(scrollUnlockSatisfied({ kind: "badge", code: "hot_hand" }, dossier), true);
  assert.equal(scrollUnlockSatisfied({ kind: "gate", code: "hit_rate" }, dossier), true);
  assert.equal(
    scrollUnlockSatisfied({ kind: "achievement", code: "saddle_kelly_proof" }, dossier),
    true,
  );
  assert.equal(
    scrollUnlockSatisfied({ kind: "achievement", code: "ratchet_streak_proof" }, dossier),
    true,
  );
  assert.equal(scrollUnlockSatisfied({ kind: "badge", code: "hot_hand" }, null), false);
});
