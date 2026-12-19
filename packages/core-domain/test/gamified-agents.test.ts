import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  LEADERBOARD_MIN_DECISIONS,
  LIVE_MIN_PAPER_DECISIONS,
  LIVE_MIN_PAPER_HIT_RATE,
  PAPER_AGENT_PAUSE_LOSS_USD,
  SCORE_FORMULA_VERSION,
  assertMetricModeForBotMode,
  botModeToMetricMode,
  botRunAttributionSchema,
  computeAgentScore,
  computeCareerScore,
  computeHitRate,
  computeProfitUsd,
  computeProfitVolumeUsd,
  createAgentBodySchema,
  evaluateHireEligibility,
  isScoredTradeOutcome,
  leaderboardEligibility,
  leaderboardQuerySchema,
  meetsHireFloor,
  summarizeLedgerOutcomes,
  summarizeOutcomes,
} from "../src/gamified-agents.js";

test("botModeToMetricMode maps paper/shadow/live", () => {
  assert.equal(botModeToMetricMode("paper"), "paper");
  assert.equal(botModeToMetricMode("live_shadow"), "shadow");
  assert.equal(botModeToMetricMode("live_limited"), "live");
  assert.equal(botModeToMetricMode("live_full"), "live");
});

test("assertMetricModeForBotMode isolates modes", () => {
  assert.equal(assertMetricModeForBotMode("paper", "paper"), true);
  assert.equal(assertMetricModeForBotMode("paper", "live"), false);
  assert.equal(assertMetricModeForBotMode("live_shadow", "shadow"), true);
  assert.equal(assertMetricModeForBotMode("paper", "backtest"), true);
});

test("hit-rate and profit volume definitions", () => {
  assert.equal(computeHitRate(3, 4), 0.75);
  assert.equal(computeHitRate(0, 0), 0);
  assert.equal(computeProfitVolumeUsd([10, -4, 2.5, 0]), 12.5);
  assert.equal(computeProfitUsd([10, -4, 2.5, 0]), 8.5);
});

test("composite score ramps with samples and volume", () => {
  const low = computeAgentScore({ hitRate: 1, profitVolumeUsd: 0, decisionCount: 5 });
  const mid = computeAgentScore({ hitRate: 1, profitVolumeUsd: 90, decisionCount: 25 });
  const full = computeAgentScore({ hitRate: 1, profitVolumeUsd: 90, decisionCount: 50 });
  assert.ok(low < mid);
  assert.ok(mid < full);
  assert.equal(computeAgentScore({ hitRate: 0, profitVolumeUsd: 1_000, decisionCount: 50 }), 0);
});

test("summarizeOutcomes + eligibility gate", () => {
  const few = summarizeOutcomes([
    { hit: true, pnlUsd: 5 },
    { hit: false, pnlUsd: -2 },
  ]);
  assert.equal(few.eligibility, "insufficient_samples");
  assert.equal(few.decisionCount, 2);
  assert.equal(few.hitRate, 0.5);
  assert.equal(few.profitVolumeUsd, 5);
  assert.equal(few.profitUsd, 3);

  const many = Array.from({ length: LEADERBOARD_MIN_DECISIONS }, (_, i) => ({
    hit: i % 2 === 0,
    pnlUsd: i % 2 === 0 ? 1 : -1,
  }));
  const ok = summarizeOutcomes(many);
  assert.equal(ok.eligibility, "ok");
  assert.equal(leaderboardEligibility(LEADERBOARD_MIN_DECISIONS - 1), "insufficient_samples");
});

test("career score uses fixed weights", () => {
  const s = computeCareerScore({ backtest: 100, paper: 100, shadow: 100, live: 100 });
  assert.equal(s, 100);
  assert.ok(computeCareerScore({ live: 100 }) > computeCareerScore({ backtest: 100 }));
});

test("botRunAttributionSchema is the mind-map agent contract", () => {
  const attributed = botRunAttributionSchema.parse({
    agentId: "agent_1",
    agentVersionId: "ver_1",
    agentDisplayName: "Balanced",
    version: 2,
  });
  assert.equal(attributed.version, 2);
  const empty = botRunAttributionSchema.parse({ agentId: null, agentVersionId: null });
  assert.equal(empty.agentId, null);
});

test("holds and flat buys are tape-only; ledger summary excludes them from hit-rate", () => {
  assert.equal(isScoredTradeOutcome({ side: "hold", pnlUsd: 0 }), false);
  assert.equal(isScoredTradeOutcome({ side: "buy", pnlUsd: 0 }), false);
  assert.equal(isScoredTradeOutcome({ side: "sell", pnlUsd: -12 }), true);
  assert.equal(isScoredTradeOutcome({ side: "buy", pnlUsd: 5 }), true);

  const summary = summarizeLedgerOutcomes([
    { side: "hold", hit: false, pnlUsd: 0 },
    { side: "hold", hit: false, pnlUsd: 0 },
    { side: "buy", hit: false, pnlUsd: 0 },
    { side: "sell", hit: false, pnlUsd: -40 },
    { side: "sell", hit: true, pnlUsd: 10 },
  ]);
  assert.equal(summary.decisionCount, 2);
  assert.equal(summary.hitRate, 0.5);
  assert.equal(summary.profitUsd, -30);
});

test("hire floors block weak / under-sampled books; seeds pass", () => {
  assert.equal(HIRE_MIN_HIT_RATE, 0.55);
  assert.equal(HIRE_MIN_DECISIONS, 20);
  assert.equal(PAPER_AGENT_PAUSE_LOSS_USD, 100);
  assert.equal(LIVE_MIN_PAPER_HIT_RATE, 0.5);
  assert.equal(LIVE_MIN_PAPER_DECISIONS, 30);

  assert.equal(evaluateHireEligibility({ hitRate: 0, decisionCount: 45 }), "blocked_hit_rate");
  assert.equal(evaluateHireEligibility({ hitRate: 0.6, decisionCount: 5 }), "blocked_samples");
  assert.equal(evaluateHireEligibility({ hitRate: 0.62, decisionCount: 40 }), "eligible");
  assert.equal(evaluateHireEligibility({ hitRate: 0.55, decisionCount: 0, isSeed: true }), "seed");
  assert.equal(meetsHireFloor({ hitRate: 0.54, decisionCount: 100 }), false);
  assert.equal(meetsHireFloor({ hitRate: 0.55, decisionCount: 20 }), true);
});

test("API body schemas accept presets-shaped config", () => {
  const parsed = createAgentBodySchema.parse({
    displayName: "Balanced clone",
    origin: "clone",
    config: {
      version: 1,
      name: "Balanced",
      symbols: ["BTC/USDT"],
      timeframes: ["1h"],
      monteCarloPaths: 1000,
      maxNotionalUsd: 500,
      maxDailyOrders: 10,
      maxDrawdownPct: 10,
    },
  });
  assert.equal(parsed.config.feeBps, 5);
  assert.equal(parsed.config.window1h, 20);
  assert.equal(parsed.config.window24h, 10);
  assert.equal(SCORE_FORMULA_VERSION, 1);

  const q = leaderboardQuerySchema.parse({ mode: "paper" });
  assert.equal(q.window, "30d");
  assert.equal(q.scope, "workspace");
});
