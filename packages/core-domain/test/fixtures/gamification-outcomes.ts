import type { AgentTradeOutcome, MetricMode } from "../../src/gamified-agents.js";
import { strategyPresets } from "../../src/strategy-profile.js";
import {
  leaderboardRowSchema,
  summarizeOutcomes,
  type LeaderboardRow,
  type MetricWindow,
} from "../../src/gamified-agents.js";

export const fixtureConfig = { ...strategyPresets.balanced, name: "QA Balanced" };

export type RankableAgent = {
  agentId: string;
  displayName: string;
  version: number;
  outcomes: Array<Pick<AgentTradeOutcome, "hit" | "pnlUsd" | "metricMode">>;
};

/** UX §5.1 trophy warm-up (stricter than LEADERBOARD_MIN_DECISIONS=10). */
export const UX_TROPHY_MIN_SAMPLES = 20;

export function hasLaneRibbon(decisionCount: number): boolean {
  return decisionCount >= UX_TROPHY_MIN_SAMPLES;
}

export function paperMixed(): Array<Pick<AgentTradeOutcome, "hit" | "pnlUsd" | "metricMode">> {
  const pnls = [40, -15, 25, -10, 30, 5, -20, 18, -8, 12, 22, -6];
  return pnls.map((pnlUsd) => ({ hit: pnlUsd > 0, pnlUsd, metricMode: "paper" as const }));
}

export function paperWarmup(): Array<Pick<AgentTradeOutcome, "hit" | "pnlUsd" | "metricMode">> {
  return [50, -10, 20].map((pnlUsd) => ({ hit: pnlUsd > 0, pnlUsd, metricMode: "paper" as const }));
}

export function shadowWithMisses(): Array<Pick<AgentTradeOutcome, "hit" | "pnlUsd" | "metricMode">> {
  const rows = [
    { hit: true, pnlUsd: 12 },
    { hit: false, pnlUsd: 0 },
    { hit: true, pnlUsd: 8 },
    { hit: false, pnlUsd: 0 },
    { hit: false, pnlUsd: -4 },
    { hit: true, pnlUsd: 15 },
    { hit: true, pnlUsd: 3 },
    { hit: false, pnlUsd: 0 },
    { hit: true, pnlUsd: 9 },
    { hit: true, pnlUsd: 11 },
    { hit: false, pnlUsd: 0 },
    { hit: true, pnlUsd: 6 },
  ];
  return rows.map((r) => ({ ...r, metricMode: "shadow" as const }));
}

export function liveBotBook(): Array<Pick<AgentTradeOutcome, "hit" | "pnlUsd" | "metricMode">> {
  const pnls = [100, -40, 60, 20, -15, 35, 10, -5, 45, 25, -30, 55];
  return pnls.map((pnlUsd) => ({ hit: pnlUsd > 0, pnlUsd, metricMode: "live" as const }));
}

export function arenaFixtureAgents(): RankableAgent[] {
  return [
    {
      agentId: "agent-alpha",
      displayName: "Alpha MR",
      version: 2,
      outcomes: paperMixed(),
    },
    {
      agentId: "agent-beta",
      displayName: "Beta Scalp",
      version: 1,
      outcomes: Array.from({ length: 20 }, (_, i) => ({
        hit: i !== 3 && i !== 7,
        pnlUsd: i === 3 || i === 7 ? -5 : 40,
        metricMode: "paper" as const,
      })),
    },
    {
      agentId: "agent-gamma",
      displayName: "Gamma Warmup",
      version: 1,
      outcomes: paperWarmup(),
    },
  ];
}

/**
 * Mirror BFF leaderboard ranking: mode-filter outcomes, score via summarizeOutcomes,
 * eligible rows get ranks; insufficient_samples get rank null.
 */
export function rankArenaBoard(input: {
  mode: MetricMode;
  window: MetricWindow;
  agents: RankableAgent[];
  includeIneligible?: boolean;
}): LeaderboardRow[] {
  const scored = input.agents.map((a) => {
    const scoped = a.outcomes.filter((o) => o.metricMode === input.mode);
    const summary = summarizeOutcomes(scoped);
    return { agent: a, summary };
  });

  const eligible = scored
    .filter((s) => s.summary.eligibility === "ok")
    .sort((a, b) => b.summary.score - a.summary.score || b.summary.profitUsd - a.summary.profitUsd);

  const rows: LeaderboardRow[] = eligible.map((s, i) =>
    leaderboardRowSchema.parse({
      rank: i + 1,
      agentId: s.agent.agentId,
      displayName: s.agent.displayName,
      version: s.agent.version,
      metricMode: input.mode,
      window: input.window,
      hitRate: s.summary.hitRate,
      profitUsd: s.summary.profitUsd,
      profitVolumeUsd: s.summary.profitVolumeUsd,
      score: s.summary.score,
      tradeCount: s.summary.tradeCount,
      decisionCount: s.summary.decisionCount,
      eligibility: s.summary.eligibility,
    }),
  );

  if (input.includeIneligible) {
    for (const s of scored.filter((x) => x.summary.eligibility !== "ok")) {
      rows.push(
        leaderboardRowSchema.parse({
          rank: null,
          agentId: s.agent.agentId,
          displayName: s.agent.displayName,
          version: s.agent.version,
          metricMode: input.mode,
          window: input.window,
          hitRate: s.summary.hitRate,
          profitUsd: s.summary.profitUsd,
          profitVolumeUsd: s.summary.profitVolumeUsd,
          score: s.summary.score,
          tradeCount: s.summary.tradeCount,
          decisionCount: s.summary.decisionCount,
          eligibility: s.summary.eligibility,
        }),
      );
    }
  }

  return rows;
}

export function filterMode<T extends { metricMode: MetricMode }>(rows: T[], mode: MetricMode): T[] {
  return rows.filter((r) => r.metricMode === mode);
}
