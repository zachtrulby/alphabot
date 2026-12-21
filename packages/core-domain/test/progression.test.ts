import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BADGE_DEFS,
  CONSISTENCY_WINDOW,
  DRAWDOWN_BADGE_MIN_TRADES,
  HOT_HAND_STREAK,
  MARKETPLACE_MAX_DRAWDOWN_PCT,
  MARKETPLACE_MIN_HIT_RATE,
  MARKETPLACE_MIN_TRADES,
  RANK_LADDER,
  classifyConsistency,
  computeAgentProgression,
  computeMaxDrawdownPct,
  computeProgressionXp,
  computeWinStreaks,
  evaluateGraduationGates,
  rankForXp,
  summarizeProgression,
} from "../src/progression.js";
import { HIRE_MIN_DECISIONS, HIRE_MIN_HIT_RATE, SCORE_SAMPLE_FULL_AT } from "../src/gamified-agents.js";

function scored(
  rows: Array<{ hit: boolean; pnlUsd: number; at?: string }>,
): Array<{ side: string; hit: boolean; pnlUsd: number; resolvedAt?: string }> {
  return rows.map((r, i) => ({
    side: "sell",
    hit: r.hit,
    pnlUsd: r.pnlUsd,
    resolvedAt: r.at ?? `2026-01-01T00:${String(i).padStart(2, "0")}:00.000Z`,
  }));
}

test("empty history → Rookie, zero streaks, no badges, gates incomplete", () => {
  const p = computeAgentProgression({
    metricMode: "paper",
    outcomes: [],
    activeVersion: null,
  });
  assert.equal(p.rank.tier, "rookie");
  assert.equal(p.rank.xp, 0);
  assert.equal(p.streaks.currentWinStreak, 0);
  assert.equal(p.streaks.bestWinStreak, 0);
  assert.equal(p.streaks.consistencyLabel, "cold");
  assert.equal(p.badges.every((b) => !b.unlocked), true);
  assert.equal(p.graduation.marketplaceEligible, false);
  assert.equal(p.graduation.gatesPassed, 0);
  assert.equal(p.graduation.gatesTotal, 5);
  assert.equal(p.metrics.tradeCount, 0);
  assert.equal(p.metrics.trajectory.length, 0);
  assert.equal(p.metrics.maxDrawdownPct, 0);
});

test("holds and flat buys are ignored for progression", () => {
  const p = computeAgentProgression({
    outcomes: [
      { side: "hold", hit: false, pnlUsd: 0 },
      { side: "buy", hit: false, pnlUsd: 0 },
      { side: "sell", hit: true, pnlUsd: 12 },
    ],
    activeVersion: { configHash: "abc" },
  });
  assert.equal(p.metrics.tradeCount, 1);
  assert.equal(p.streaks.currentWinStreak, 1);
  assert.ok(p.badges.find((b) => b.id === "first_verified_trade")?.unlocked);
});

test("win streaks: current, best, and losing streak reset", () => {
  const hits = [true, true, false, true, true, true, false, true];
  const s = computeWinStreaks(hits);
  assert.equal(s.bestWinStreak, 3);
  assert.equal(s.currentWinStreak, 1);
  assert.equal(s.currentLoseStreak, 0);

  const losing = computeWinStreaks([true, true, false, false, false]);
  assert.equal(losing.currentWinStreak, 0);
  assert.equal(losing.currentLoseStreak, 3);
  assert.equal(losing.bestWinStreak, 2);

  const empty = computeWinStreaks([]);
  assert.deepEqual(empty, { currentWinStreak: 0, bestWinStreak: 0, currentLoseStreak: 0 });
});

test("streaks respect resolvedAt order, not input order", () => {
  const p = computeAgentProgression({
    outcomes: scored([
      { hit: true, pnlUsd: 1, at: "2026-01-03T00:00:00.000Z" },
      { hit: false, pnlUsd: -1, at: "2026-01-01T00:00:00.000Z" },
      { hit: true, pnlUsd: 1, at: "2026-01-02T00:00:00.000Z" },
      { hit: true, pnlUsd: 1, at: "2026-01-04T00:00:00.000Z" },
    ]),
  });
  // Chronological: L W W W → current 3, best 3
  assert.equal(p.streaks.currentWinStreak, 3);
  assert.equal(p.streaks.bestWinStreak, 3);
});

test("max drawdown from cumulative PnL curve", () => {
  // Peak 100 → trough 40 = 60% drawdown
  assert.equal(computeMaxDrawdownPct([50, 100, 40, 80]), 60);
  assert.equal(computeMaxDrawdownPct([]), 0);
  assert.equal(computeMaxDrawdownPct([-10, -20, -5]), 100);
  assert.equal(computeMaxDrawdownPct([10, 20, 30]), 0);
});

test("rank ladder boundaries", () => {
  assert.equal(rankForXp(0).tier, "rookie");
  assert.equal(rankForXp(99).tier, "rookie");
  assert.equal(rankForXp(100).tier, "apprentice");
  assert.equal(rankForXp(299).tier, "apprentice");
  assert.equal(rankForXp(300).tier, "contender");
  assert.equal(rankForXp(600).tier, "proven");
  assert.equal(rankForXp(1000).tier, "floor_elite");
  assert.equal(rankForXp(1000).xpForNextTier, null);
  assert.equal(rankForXp(1000).progressPct, 1);
  assert.ok(rankForXp(150).progressPct > 0 && rankForXp(150).progressPct < 1);
  assert.equal(RANK_LADDER.length, 5);
});

test("consistency labels", () => {
  assert.equal(classifyConsistency(0, 0), "cold");
  assert.equal(classifyConsistency(0.4, 5), "cold");
  assert.equal(classifyConsistency(0.5, 5), "warming");
  assert.equal(classifyConsistency(HIRE_MIN_HIT_RATE, 5), "steady");
  assert.equal(classifyConsistency(0.8, 5), "hot");
});

test("partial graduation progress", () => {
  const gates = evaluateGraduationGates({
    tradeCount: 12,
    hitRate: 0.6,
    profitUsd: 40,
    maxDrawdownPct: 8,
    hasConfigHash: true,
  });
  const byCode = Object.fromEntries(gates.map((g) => [g.code, g]));
  assert.equal(byCode.min_trades!.passed, false);
  assert.equal(byCode.min_trades!.current, 12);
  assert.equal(byCode.min_trades!.target, MARKETPLACE_MIN_TRADES);
  assert.equal(byCode.hit_rate!.passed, true);
  assert.equal(byCode.positive_pnl!.passed, true);
  assert.equal(byCode.max_drawdown!.passed, true);
  assert.equal(byCode.version_provenance!.passed, true);
  assert.equal(gates.filter((g) => g.passed).length, 4);
});

test("full marketplace graduation", () => {
  // Build a long winning book with shallow drawdown.
  const rows: Array<{ hit: boolean; pnlUsd: number }> = [];
  for (let i = 0; i < MARKETPLACE_MIN_TRADES; i += 1) {
    // Mostly wins; one small loss mid-book so drawdown stays mild.
    if (i === 10) rows.push({ hit: false, pnlUsd: -5 });
    else rows.push({ hit: true, pnlUsd: 20 });
  }
  const p = computeAgentProgression({
    metricMode: "paper",
    outcomes: scored(rows),
    activeVersion: { configHash: "sha256:deadbeef", version: 2 },
  });
  assert.ok(p.metrics.tradeCount >= MARKETPLACE_MIN_TRADES);
  assert.ok(p.metrics.hitRate >= MARKETPLACE_MIN_HIT_RATE);
  assert.ok(p.metrics.profitUsd > 0);
  assert.ok(p.metrics.maxDrawdownPct <= MARKETPLACE_MAX_DRAWDOWN_PCT);
  assert.equal(p.graduation.marketplaceEligible, true);
  assert.equal(p.graduation.gatesPassed, p.graduation.gatesTotal);
  assert.ok(p.badges.find((b) => b.id === "marketplace_ready")?.unlocked);
  assert.ok(p.badges.find((b) => b.id === "first_verified_trade")?.unlocked);
  assert.ok(p.badges.find((b) => b.id === "positive_expectancy")?.unlocked);
});

test("graduation blocked without configHash provenance", () => {
  const rows = Array.from({ length: MARKETPLACE_MIN_TRADES }, () => ({
    hit: true,
    pnlUsd: 15,
  }));
  const p = computeAgentProgression({
    outcomes: scored(rows),
    activeVersion: { configHash: "   " },
  });
  assert.equal(p.graduation.marketplaceEligible, false);
  const provenance = p.graduation.gates.find((g) => g.code === "version_provenance");
  assert.equal(provenance?.passed, false);
});

test("graduation blocked by deep drawdown", () => {
  // Spike then crash → large drawdown.
  const rows = [
    ...Array.from({ length: 20 }, () => ({ hit: true, pnlUsd: 50 })),
    ...Array.from({ length: 15 }, () => ({ hit: false, pnlUsd: -80 })),
  ];
  const p = computeAgentProgression({
    outcomes: scored(rows),
    activeVersion: { configHash: "hash" },
  });
  assert.ok(p.metrics.maxDrawdownPct > MARKETPLACE_MAX_DRAWDOWN_PCT);
  assert.equal(p.graduation.marketplaceEligible, false);
  assert.equal(p.graduation.gates.find((g) => g.code === "max_drawdown")?.passed, false);
  assert.equal(p.badges.find((b) => b.id === "drawdown_disciplined")?.unlocked, false);
});

test("hot hand badge unlocks at streak threshold", () => {
  const short = computeAgentProgression({
    outcomes: scored(Array.from({ length: HOT_HAND_STREAK - 1 }, () => ({ hit: true, pnlUsd: 5 }))),
  });
  assert.equal(short.badges.find((b) => b.id === "hot_hand")?.unlocked, false);

  const hot = computeAgentProgression({
    outcomes: scored(Array.from({ length: HOT_HAND_STREAK }, () => ({ hit: true, pnlUsd: 5 }))),
  });
  assert.equal(hot.badges.find((b) => b.id === "hot_hand")?.unlocked, true);
  assert.equal(hot.streaks.bestWinStreak, HOT_HAND_STREAK);
});

test("high sample size badge tracks SCORE_SAMPLE_FULL_AT", () => {
  const mid = computeAgentProgression({
    outcomes: scored(
      Array.from({ length: SCORE_SAMPLE_FULL_AT - 1 }, () => ({ hit: true, pnlUsd: 2 })),
    ),
  });
  const badge = mid.badges.find((b) => b.id === "high_sample_size")!;
  assert.equal(badge.unlocked, false);
  assert.equal(badge.progress.current, SCORE_SAMPLE_FULL_AT - 1);
  assert.equal(badge.progress.target, SCORE_SAMPLE_FULL_AT);

  const full = computeAgentProgression({
    outcomes: scored(
      Array.from({ length: SCORE_SAMPLE_FULL_AT }, () => ({ hit: true, pnlUsd: 2 })),
    ),
  });
  assert.equal(full.badges.find((b) => b.id === "high_sample_size")?.unlocked, true);
});

test("drawdown disciplined badge needs sample + shallow DD", () => {
  const shallow = computeAgentProgression({
    outcomes: scored(
      Array.from({ length: DRAWDOWN_BADGE_MIN_TRADES }, () => ({ hit: true, pnlUsd: 10 })),
    ),
  });
  assert.equal(shallow.badges.find((b) => b.id === "drawdown_disciplined")?.unlocked, true);

  const few = computeAgentProgression({
    outcomes: scored([{ hit: true, pnlUsd: 10 }, { hit: true, pnlUsd: 10 }]),
  });
  assert.equal(few.badges.find((b) => b.id === "drawdown_disciplined")?.unlocked, false);
});

test("positive expectancy requires samples, hit-rate, and profit", () => {
  const losing = computeAgentProgression({
    outcomes: scored(
      Array.from({ length: HIRE_MIN_DECISIONS }, (_, i) =>
        i < 5 ? { hit: true, pnlUsd: 1 } : { hit: false, pnlUsd: -5 },
      ),
    ),
  });
  assert.equal(losing.badges.find((b) => b.id === "positive_expectancy")?.unlocked, false);

  const winners = Array.from({ length: HIRE_MIN_DECISIONS }, (_, i) =>
    i % 5 === 0 ? { hit: false, pnlUsd: -2 } : { hit: true, pnlUsd: 10 },
  );
  const good = computeAgentProgression({ outcomes: scored(winners) });
  assert.ok(good.metrics.hitRate >= HIRE_MIN_HIT_RATE);
  assert.ok(good.metrics.profitUsd > 0);
  assert.equal(good.badges.find((b) => b.id === "positive_expectancy")?.unlocked, true);
});

test("XP increases with trades, hits, profit, consistency, and risk", () => {
  const base = computeProgressionXp({
    tradeCount: 0,
    hits: 0,
    profitUsd: 0,
    recentForm: 0,
    maxDrawdownPct: 0,
  });
  assert.equal(base, 0);

  const withTrades = computeProgressionXp({
    tradeCount: 10,
    hits: 6,
    profitUsd: 100,
    recentForm: 0.4,
    maxDrawdownPct: 50,
  });
  assert.ok(withTrades > 0);

  const withBonuses = computeProgressionXp({
    tradeCount: CONSISTENCY_WINDOW,
    hits: 8,
    profitUsd: 100,
    recentForm: HIRE_MIN_HIT_RATE,
    maxDrawdownPct: 5,
  });
  assert.ok(withBonuses > withTrades);
});

test("trajectory builds cumulative series and windows pass through", () => {
  const p = computeAgentProgression({
    outcomes: scored([
      { hit: true, pnlUsd: 10 },
      { hit: false, pnlUsd: -4 },
      { hit: true, pnlUsd: 6 },
    ]),
    windows: [
      {
        window: "30d",
        hitRate: 0.66,
        profitUsd: 12,
        maxDrawdownPct: 5,
        score: 10,
        decisionCount: 3,
      },
    ],
  });
  assert.equal(p.metrics.trajectory.length, 3);
  assert.equal(p.metrics.trajectory[0]!.cumulativePnlUsd, 10);
  assert.equal(p.metrics.trajectory[2]!.cumulativePnlUsd, 12);
  assert.equal(p.metrics.windows.length, 1);
  assert.equal(p.metrics.windows[0]!.window, "30d");
});

test("snapshot overrides hitRate/profit/score but streaks stay ledger-driven", () => {
  const p = computeAgentProgression({
    outcomes: scored([
      { hit: true, pnlUsd: 5 },
      { hit: true, pnlUsd: 5 },
      { hit: false, pnlUsd: -1 },
    ]),
    snapshot: { hitRate: 0.9, profitUsd: 999, score: 42 },
  });
  assert.equal(p.metrics.hitRate, 0.9);
  assert.equal(p.metrics.profitUsd, 999);
  assert.equal(p.metrics.score, 42);
  assert.equal(p.streaks.currentLoseStreak, 1);
  assert.equal(p.streaks.bestWinStreak, 2);
});

test("summarizeProgression is a compact Floor card payload", () => {
  const full = computeAgentProgression({
    outcomes: scored([{ hit: true, pnlUsd: 8 }]),
    activeVersion: { configHash: "x" },
  });
  const s = summarizeProgression(full);
  assert.equal(s.tier, full.rank.tier);
  assert.equal(s.tierLabel, full.rank.label);
  assert.equal(s.xp, full.rank.xp);
  assert.equal(s.currentWinStreak, full.streaks.currentWinStreak);
  assert.equal(s.badgesTotal, BADGE_DEFS.length);
  assert.equal(s.gatesTotal, full.graduation.gatesTotal);
  assert.ok(s.unlockedBadgeIds.includes("first_verified_trade"));
  assert.equal("trajectory" in s, false);
});

test("losing streak book stays Rookie-ish and not marketplace eligible", () => {
  const p = computeAgentProgression({
    outcomes: scored(
      Array.from({ length: 8 }, () => ({ hit: false, pnlUsd: -12 })),
    ),
    activeVersion: { configHash: "hash" },
  });
  assert.equal(p.streaks.currentLoseStreak, 8);
  assert.equal(p.streaks.currentWinStreak, 0);
  assert.equal(p.metrics.profitUsd < 0, true);
  assert.equal(p.graduation.marketplaceEligible, false);
  assert.equal(p.graduation.gates.find((g) => g.code === "positive_pnl")?.passed, false);
});
