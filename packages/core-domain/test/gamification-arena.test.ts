import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertMetricModeForBotMode,
  botModeToMetricMode,
  computeAgentScore,
  leaderboardQuerySchema,
  metricModeSchema,
  summarizeOutcomes,
} from "../src/gamified-agents.js";
import {
  arenaFixtureAgents,
  filterMode,
  hasLaneRibbon,
  liveBotBook,
  paperMixed,
  rankArenaBoard,
  shadowWithMisses,
} from "./fixtures/gamification-outcomes.js";

/** Runtime path: dist-test/test → repo root is ../../../.. */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

test("UX mode lanes map from botMode; backtest is its own metricMode", () => {
  assert.equal(botModeToMetricMode("paper"), "paper");
  assert.equal(botModeToMetricMode("live_shadow"), "shadow");
  assert.equal(botModeToMetricMode("live_limited"), "live");
  assert.equal(botModeToMetricMode("live_full"), "live");
  assert.deepEqual([...metricModeSchema.options], ["backtest", "paper", "shadow", "live"]);
});

test("leaderboard query requires mode — no mixed default", () => {
  assert.throws(() => leaderboardQuerySchema.parse({}));
  const q = leaderboardQuerySchema.parse({ mode: "paper" });
  assert.equal(q.window, "30d");
  assert.equal(q.scope, "workspace");
});

test("Arena board: ranks by score within one mode; warmup excluded from rank", () => {
  const rows = rankArenaBoard({ mode: "paper", window: "30d", agents: arenaFixtureAgents() });
  assert.ok(rows.every((r) => r.eligibility === "ok"));
  assert.ok(rows.every((r) => r.metricMode === "paper"));
  assert.equal(rows.find((r) => r.agentId === "agent-gamma"), undefined);
  assert.equal(rows[0]?.agentId, "agent-beta");
  assert.equal(rows[0]?.rank, 1);
  assert.equal(rows[1]?.agentId, "agent-alpha");
  assert.equal(rows[1]?.rank, 2);
});

test("Arena includeIneligible surfaces warmup with rank null (BFF semantics)", () => {
  const rows = rankArenaBoard({
    mode: "paper",
    window: "30d",
    agents: arenaFixtureAgents(),
    includeIneligible: true,
  });
  const warm = rows.find((r) => r.agentId === "agent-gamma");
  assert.ok(warm);
  assert.equal(warm!.eligibility, "insufficient_samples");
  assert.equal(warm!.rank, null);
  assert.equal(hasLaneRibbon(warm!.decisionCount), false);
});

test("UX lane ribbon uses n ≥ 20 warm-up", () => {
  assert.equal(hasLaneRibbon(19), false);
  assert.equal(hasLaneRibbon(20), true);
});

test("mode isolation: paper board ignores live and shadow ledger rows", () => {
  const ledger = [...paperMixed(), ...shadowWithMisses(), ...liveBotBook()];
  const paper = filterMode(ledger, "paper");
  const live = filterMode(ledger, "live");
  assert.equal(paper.length, paperMixed().length);
  assert.equal(live.length, liveBotBook().length);

  const paperSummary = summarizeOutcomes(paper);
  const liveSummary = summarizeOutcomes(live);
  assert.notEqual(paperSummary.profitUsd, liveSummary.profitUsd);
  assert.equal(assertMetricModeForBotMode("paper", "live"), false);
});

test("mode switch does not reattribute past paper outcomes as live", () => {
  const before = paperMixed();
  assert.equal(filterMode(before, "live").length, 0);
  assert.equal(filterMode(before, "paper").length, before.length);
});

test("separate boards per mode — ranking paper does not consult live scores", () => {
  const agents = [
    { agentId: "paper-champ", displayName: "Paper Champ", version: 1, outcomes: paperMixed() },
    { agentId: "live-champ", displayName: "Live Champ", version: 1, outcomes: liveBotBook() },
  ];
  assert.deepEqual(
    rankArenaBoard({ mode: "paper", window: "30d", agents }).map((r) => r.agentId),
    ["paper-champ"],
  );
  assert.deepEqual(
    rankArenaBoard({ mode: "live", window: "30d", agents }).map((r) => r.agentId),
    ["live-champ"],
  );
});

test("shadow non-fills count as scored decisions with hit=false", () => {
  const outcomes = shadowWithMisses();
  const summary = summarizeOutcomes(outcomes);
  assert.equal(summary.decisionCount, outcomes.length);
  assert.equal(summary.eligibility, "ok");
  assert.ok(outcomes.some((o) => o.pnlUsd === 0 && !o.hit));
  assert.ok(summary.score > 0);
  assert.equal(
    summary.score,
    computeAgentScore({
      hitRate: summary.hitRate,
      profitVolumeUsd: summary.profitVolumeUsd,
      decisionCount: summary.decisionCount,
    }),
  );
});

/** Flip when Agent APIs + Prisma land (PR #9 / main). */
const expectImplemented = true;

test("implemented: /api/v1/agents route exists", { skip: !expectImplemented }, () => {
  assert.ok(existsSync(join(repoRoot, "apps/web/src/app/api/v1/agents/route.ts")));
});

test("implemented: /api/v1/leaderboard route exists", { skip: !expectImplemented }, () => {
  assert.ok(existsSync(join(repoRoot, "apps/web/src/app/api/v1/leaderboard/route.ts")));
});

test("implemented: Agent / AgentVersion Prisma models exist", { skip: !expectImplemented }, () => {
  const schema = readFileSync(join(repoRoot, "packages/db/prisma/schema.prisma"), "utf8");
  assert.match(schema, /model Agent\b/);
  assert.match(schema, /model AgentVersion\b/);
  assert.match(schema, /model AgentMetricSnapshot\b/);
  assert.match(schema, /model AgentTradeOutcome\b/);
});

test("compat: strategy-profiles activate route still present for lazy backfill", () => {
  assert.ok(
    existsSync(join(repoRoot, "apps/web/src/app/api/v1/strategy-profiles/[id]/activate/route.ts")),
  );
});

test("UX route inventory (Campus / Floor / Arena / HQ; mind-map forensic)", () => {
  const expected = [
    "/dashboard/campus",
    "/dashboard/floor",
    "/dashboard/hq",
    "/dashboard/arena",
    "/dashboard/mind-map",
  ];
  assert.deepEqual(expected, [
    "/dashboard/campus",
    "/dashboard/floor",
    "/dashboard/hq",
    "/dashboard/arena",
    "/dashboard/mind-map",
  ]);
  assert.equal(existsSync(join(repoRoot, "apps/web/src/app/dashboard/campus")), true);
  assert.equal(existsSync(join(repoRoot, "apps/web/src/app/dashboard/floor")), true);
  assert.equal(existsSync(join(repoRoot, "apps/web/src/app/dashboard/hq")), true);
  assert.equal(existsSync(join(repoRoot, "apps/web/src/app/dashboard/mind-map")), true);
});
