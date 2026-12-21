import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEMO_SANDBOX_STARTING_CREDITS,
  DEMO_SANDBOX_TOP_UP_CREDITS,
  canAcquireItem,
  canEquipItem,
  isMarketplaceDemoSandboxEnabled,
  resolveMarketplaceEntitlement,
} from "../src/lib/marketplace-entitlements.js";
import {
  computeSandboxImpact,
  drawdownThrottleFactor,
  minimaxPoolSlices,
} from "../src/lib/marketplace-impact.js";
import {
  acquireSandboxItem,
  createDefaultSandboxState,
  emptyLoadout,
  equipSandboxItem,
  loadoutBadgesForAgent,
  parseSandboxState,
  resetSandboxState,
  tonicDaysRemaining,
  topUpSandboxCredits,
  unequipSandboxItem,
} from "../src/lib/marketplace-sandbox.js";

test("demo sandbox feature flag defaults true", () => {
  assert.equal(isMarketplaceDemoSandboxEnabled({}), true);
  assert.equal(isMarketplaceDemoSandboxEnabled({ NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX: "" }), true);
  assert.equal(isMarketplaceDemoSandboxEnabled({ NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX: "true" }), true);
  assert.equal(isMarketplaceDemoSandboxEnabled({ NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX: "0" }), false);
  assert.equal(isMarketplaceDemoSandboxEnabled({ NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX: "false" }), false);
});

test("entitlements: acquire requires credits when sandbox on; lock when off", () => {
  const locked = canAcquireItem("tonic-spread-tightener", {
    demoSandbox: false,
    ownedItemIds: [],
    credits: 9999,
  });
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.reason, "feature_locked");

  const poor = canAcquireItem("tonic-spread-tightener", {
    demoSandbox: true,
    ownedItemIds: [],
    credits: 1,
  });
  assert.equal(poor.ok, false);
  if (!poor.ok) assert.equal(poor.reason, "insufficient_credits");

  const ok = canAcquireItem("tonic-spread-tightener", {
    demoSandbox: true,
    ownedItemIds: [],
    credits: 500,
  });
  assert.equal(ok.ok, true);

  const owned = canEquipItem("tonic-spread-tightener", {
    demoSandbox: true,
    ownedItemIds: ["tonic-spread-tightener"],
    credits: 0,
  });
  assert.equal(owned.ok, true);

  const notOwned = canEquipItem("tonic-spread-tightener", {
    demoSandbox: true,
    ownedItemIds: [],
    credits: 500,
  });
  assert.equal(notOwned.ok, false);

  const resolved = resolveMarketplaceEntitlement("trait-adaptive-lookback", {
    demoSandbox: true,
    ownedItemIds: [],
    credits: 1000,
  });
  assert.ok(resolved);
  assert.equal(resolved!.kind, "trait");
  assert.equal(resolved!.canAcquire.ok, true);
});

test("sandbox state: acquire deducts credits; equip/unequip loadout; top-up and reset", () => {
  let state = createDefaultSandboxState("ws-test");
  assert.equal(state.credits, DEMO_SANDBOX_STARTING_CREDITS);

  const bought = acquireSandboxItem(state, "tonic-volatility-calibrated", true);
  assert.equal(bought.ok, true);
  if (!bought.ok) return;
  state = bought.state;
  assert.ok(state.ownedItemIds.includes("tonic-volatility-calibrated"));
  assert.ok(state.credits < DEMO_SANDBOX_STARTING_CREDITS);

  const equipped = equipSandboxItem(state, "agent-1", "tonic-volatility-calibrated", true);
  assert.equal(equipped.ok, true);
  if (!equipped.ok) return;
  state = equipped.state;
  assert.ok(state.loadouts["agent-1"]!.tonicIds.includes("tonic-volatility-calibrated"));

  const badges = loadoutBadgesForAgent(state, "agent-1");
  assert.ok(badges.some((b) => b.id === "tonic-volatility-calibrated" && b.kind === "tonic"));
  assert.ok(badges.some((b) => b.daysRemaining != null && b.daysRemaining > 0));

  const off = unequipSandboxItem(state, "agent-1", "tonic-volatility-calibrated");
  assert.equal(off.ok, true);
  if (!off.ok) return;
  state = off.state;
  assert.equal(state.loadouts["agent-1"]!.tonicIds.includes("tonic-volatility-calibrated"), false);

  const topped = topUpSandboxCredits(state);
  assert.equal(topped.credits, state.credits + DEMO_SANDBOX_TOP_UP_CREDITS);

  // resetSandboxState writes localStorage — in node test env window may be undefined,
  // so it still returns a fresh in-memory default.
  const reset = resetSandboxState("ws-test");
  assert.equal(reset.credits, DEMO_SANDBOX_STARTING_CREDITS);
  assert.deepEqual(reset.ownedItemIds, []);
});

test("parseSandboxState ignores foreign workspace and unknown items", () => {
  const parsed = parseSandboxState(
    {
      workspaceId: "other",
      credits: 50,
      ownedItemIds: ["tonic-spread-tightener", "bogus"],
      loadouts: {},
    },
    "ws-mine",
  );
  assert.equal(parsed.workspaceId, "ws-mine");
  assert.equal(parsed.credits, DEMO_SANDBOX_STARTING_CREDITS);

  const ok = parseSandboxState(
    {
      workspaceId: "ws-mine",
      credits: 42,
      ownedItemIds: ["tonic-spread-tightener", "nope"],
      loadouts: {
        a1: {
          tonicIds: ["tonic-spread-tightener"],
          traitIds: ["trait-passive-limit-patience"],
          scrollIds: [],
          tonicEquippedAt: { "tonic-spread-tightener": new Date().toISOString() },
        },
      },
    },
    "ws-mine",
  );
  assert.equal(ok.credits, 42);
  assert.deepEqual(ok.ownedItemIds, ["tonic-spread-tightener"]);
  assert.ok(ok.loadouts.a1!.traitIds.includes("trait-passive-limit-patience"));
});

test("tonicDaysRemaining counts down from duration", () => {
  const now = Date.parse("2026-01-10T00:00:00.000Z");
  const start = "2026-01-05T00:00:00.000Z"; // 5 days ago
  // vol draught is 5 trading days
  assert.equal(tonicDaysRemaining("tonic-volatility-calibrated", start, now), 0);
  assert.equal(
    tonicDaysRemaining("tonic-regime-clarity", start, now),
    5, // 10 - 5
  );
});

test("impact preview: vol scales down only; spread gate; DD throttle; minimax pool", () => {
  assert.equal(drawdownThrottleFactor(0.4), 1);
  assert.ok(drawdownThrottleFactor(0.75) < 1);
  assert.equal(drawdownThrottleFactor(1), 0.25);

  const slices = minimaxPoolSlices([0.01, 0.02, 0.015], 100);
  assert.equal(slices.length, 3);
  assert.ok(Math.abs(slices.reduce((a, b) => a + b, 0) - 100) < 0.05);
  assert.ok(slices.every((w) => w <= 90 + 1e-6));
  // Lower sigma gets larger weight
  assert.ok(slices[0]! > slices[1]!);

  const base = computeSandboxImpact({ loadout: emptyLoadout() });
  assert.equal(base.effectiveMaxNotionalUsd, 100);
  assert.equal(base.volSizeMultiplier, 1);
  assert.equal(base.edgeSpreadMultiple, null);

  const loaded = computeSandboxImpact({
    loadout: {
      tonicIds: [
        "tonic-volatility-calibrated",
        "tonic-spread-tightener",
        "tonic-regime-clarity",
        "tonic-volume-proof",
        "tonic-t1-cash-velocity",
      ],
      traitIds: [
        "trait-asymmetric-mean-reversion",
        "trait-adaptive-lookback",
        "trait-passive-limit-patience",
        "trait-drawdown-aware-throttle",
      ],
      scrollIds: [
        "scroll-saddle-point-fraction",
        "scroll-local-extrema-bounds",
        "scroll-peak-to-trough-ratchet",
        "scroll-convex-risk-budgeting",
      ],
      tonicEquippedAt: {},
    },
    sigma1h: 0.02,
    drawdownFractionOfMax: 0.8,
  });
  assert.ok(loaded.volSizeMultiplier < 1);
  assert.equal(loaded.edgeSpreadMultiple, 3);
  assert.ok(loaded.effectiveMaxSpreadBps < 30);
  assert.equal(loaded.dailyBuyZ24hFactor, -0.75);
  assert.equal(loaded.relativeVolumeMultiple, 1.25);
  assert.equal(loaded.cashVelocityRank, true);
  assert.ok(loaded.exitZ != null);
  assert.ok(loaded.lookbackGrid);
  assert.equal(loaded.passiveLimitBuys, true);
  assert.ok(loaded.drawdownThrottleFactor < 1);
  assert.equal(loaded.quarterKellyCap, 0.25);
  assert.equal(loaded.localExtremaGate, true);
  assert.equal(loaded.peakToTroughRatchet, true);
  assert.ok(loaded.sharedPoolMinimaxSliceUsd != null);
  assert.ok(loaded.effectiveMaxNotionalUsd < 100);
  assert.ok(loaded.lines.length >= 5);
});
