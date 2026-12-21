import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MARKETPLACE_SCROLLS,
  MARKETPLACE_TONICS,
  getMarketplaceScroll,
  getMarketplaceTonic,
} from "../src/lib/marketplace-catalog.js";
import {
  estimateMarketplaceValuation,
  scrollUnlockSatisfied,
  type QuantProvenanceDossier,
} from "../src/lib/marketplace-listings.js";

test("marketplace tonics catalog is non-empty with stable ids", () => {
  assert.ok(MARKETPLACE_TONICS.length >= 4);
  const ids = MARKETPLACE_TONICS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(getMarketplaceTonic(ids[0]!));
  assert.equal(getMarketplaceTonic("missing"), undefined);
  for (const t of MARKETPLACE_TONICS) {
    assert.ok(t.priceCredits > 0);
    assert.ok(t.affects.length > 0);
  }
});

test("forbidden scrolls declare extrema math and achievement unlock paths", () => {
  assert.ok(MARKETPLACE_SCROLLS.length >= 4);
  const ids = MARKETPLACE_SCROLLS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of MARKETPLACE_SCROLLS) {
    assert.ok(s.extrema.label.length > 0);
    assert.ok(s.unlockPath.label.length > 0);
    assert.ok(s.bypassNote.toLowerCase().includes("bypass") || s.bypassNote.includes("Forbidden"));
    assert.ok(getMarketplaceScroll(s.id));
  }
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
  assert.ok(listed.whyLucrative.some((w) => /graduation|hit-rate|PnL|Drawdown|badge|streak/i.test(w)));

  const legacy = estimateMarketplaceValuation({
    marketplaceEligible: true,
    archived: true,
    hitRate: 0.6,
    tradeCount: 50,
    profitUsd: 250,
  });
  assert.equal(legacy.tier, "legacy_premium");
});

test("scrollUnlockSatisfied reads badges and marketplace eligibility", () => {
  const dossier: QuantProvenanceDossier = {
    agentId: "a1",
    displayName: "Nova",
    archived: false,
    marketplaceEligible: true,
    valuation: estimateMarketplaceValuation({
      marketplaceEligible: true,
      hitRate: 0.6,
      tradeCount: 40,
      profitUsd: 100,
    }),
    ledger: { hitRate: 0.6, tradeCount: 40, profitUsd: 100, maxDrawdownPct: 10, score: 12 },
    rank: { tier: "proven", label: "Proven", xp: 700 },
    streaks: { currentWinStreak: 2, bestWinStreak: 6, consistencyLabel: "steady" },
    badgesUnlocked: ["hot_hand", "drawdown_disciplined"],
    gatesPassed: 5,
    gatesTotal: 5,
  };

  assert.equal(
    scrollUnlockSatisfied({ kind: "badge", code: "hot_hand" }, dossier),
    true,
  );
  assert.equal(
    scrollUnlockSatisfied({ kind: "badge", code: "high_sample_size" }, dossier),
    false,
  );
  assert.equal(
    scrollUnlockSatisfied({ kind: "gate", code: "hit_rate" }, dossier),
    true,
  );
  assert.equal(scrollUnlockSatisfied({ kind: "badge", code: "hot_hand" }, null), false);
});
