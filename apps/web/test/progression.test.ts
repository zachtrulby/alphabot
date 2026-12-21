import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAgentProgression,
  buildAgentProgressionSummary,
  progressionModeForBotMode,
} from "../src/lib/progression.js";

test("progressionModeForBotMode maps workspace botMode", () => {
  assert.equal(progressionModeForBotMode("paper"), "paper");
  assert.equal(progressionModeForBotMode("live_shadow"), "shadow");
  assert.equal(progressionModeForBotMode("live_full"), "live");
  assert.equal(progressionModeForBotMode("unknown"), "paper");
});

test("buildAgentProgression filters by metricMode and uses snapshot windows", () => {
  const full = buildAgentProgression({
    metricMode: "paper",
    outcomes: [
      {
        side: "sell",
        hit: true,
        pnlUsd: 10,
        resolvedAt: "2026-01-01T00:00:00.000Z",
        metricMode: "paper",
      },
      {
        side: "sell",
        hit: false,
        pnlUsd: -3,
        resolvedAt: "2026-01-02T00:00:00.000Z",
        metricMode: "live",
      },
      {
        side: "sell",
        hit: true,
        pnlUsd: 8,
        resolvedAt: "2026-01-03T00:00:00.000Z",
        metricMode: "paper",
      },
    ],
    snapshots: [
      {
        metricMode: "paper",
        window: "30d",
        hitRate: 1,
        profitUsd: 18,
        decisionCount: 2,
        score: 12,
        maxDrawdownPct: null,
        scopeKey: "",
        computedAt: "2026-01-03T01:00:00.000Z",
      },
      {
        metricMode: "paper",
        window: "all",
        hitRate: 1,
        profitUsd: 18,
        decisionCount: 2,
        score: 12,
        maxDrawdownPct: null,
        scopeKey: "",
      },
    ],
    activeVersion: { configHash: "abc123", version: 1 },
  });

  assert.equal(full.metricMode, "paper");
  assert.equal(full.metrics.tradeCount, 2);
  assert.equal(full.streaks.currentWinStreak, 2);
  assert.equal(full.metrics.windows.length, 2);
  assert.ok(full.badges.find((b) => b.id === "first_verified_trade")?.unlocked);

  const summary = buildAgentProgressionSummary({
    metricMode: "paper",
    outcomes: [
      {
        side: "sell",
        hit: true,
        pnlUsd: 10,
        resolvedAt: "2026-01-01T00:00:00.000Z",
        metricMode: "paper",
      },
    ],
    activeVersion: { configHash: "abc123" },
  });
  assert.equal(summary.tier, "rookie");
  assert.equal(summary.badgesUnlocked >= 1, true);
  assert.equal(summary.gatesTotal, 5);
});

test("empty paper book yields incomplete graduation summary", () => {
  const summary = buildAgentProgressionSummary({
    metricMode: "paper",
    outcomes: [],
    activeVersion: null,
  });
  assert.equal(summary.marketplaceEligible, false);
  assert.equal(summary.gatesPassed, 0);
  assert.equal(summary.xp, 0);
  assert.equal(summary.unlockedBadgeIds.length, 0);
});
