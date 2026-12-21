/**
 * Web-layer helpers for agent progression (XP, streaks, badges, graduation).
 * Pure computation lives in `@alphabot/core-domain`; this file maps Prisma rows.
 */
import {
  computeAgentProgression,
  summarizeProgression,
  type AgentProgression,
  type AgentProgressionSummary,
  type MetricMode,
  type ProgressionWindowPoint,
} from "@alphabot/core-domain";
import { botModeToMetricMode } from "@alphabot/core-domain";

export type {
  AgentProgression,
  AgentProgressionSummary,
} from "@alphabot/core-domain";

export {
  computeAgentProgression,
  summarizeProgression,
} from "@alphabot/core-domain";

/** Max ledger rows loaded for Floor card progression (streaks + drawdown). */
export const FLOOR_PROGRESSION_OUTCOME_LIMIT = 200;

/** Max ledger rows for desk / full progression endpoint. */
export const DESK_PROGRESSION_OUTCOME_LIMIT = 500;

export type OutcomeRow = {
  side: string;
  hit: boolean;
  pnlUsd: unknown;
  resolvedAt: Date | string;
  metricMode?: string;
};

export type SnapshotRow = {
  metricMode: string;
  window: string;
  hitRate: number;
  profitUsd: unknown;
  decisionCount: number;
  score: number;
  maxDrawdownPct: number | null;
  computedAt?: Date | string;
  scopeKey?: string;
};

export type VersionRow = {
  configHash: string | null;
  version?: number;
} | null;

function num(v: unknown): number {
  return Number(v);
}

/** Prefer workspace lane; fall back to paper. */
export function progressionModeForBotMode(botMode: string): MetricMode {
  if (
    botMode === "paper" ||
    botMode === "live_shadow" ||
    botMode === "live_limited" ||
    botMode === "live_full"
  ) {
    return botModeToMetricMode(botMode);
  }
  return "paper";
}

export function buildAgentProgression(opts: {
  metricMode: MetricMode;
  outcomes: readonly OutcomeRow[];
  snapshots?: readonly SnapshotRow[];
  activeVersion?: VersionRow;
}): AgentProgression {
  const modeOutcomes = opts.outcomes.filter(
    (o) => !o.metricMode || o.metricMode === opts.metricMode,
  );

  const agentSnaps = (opts.snapshots ?? []).filter(
    (s) => s.metricMode === opts.metricMode && (s.scopeKey == null || s.scopeKey === ""),
  );
  const primary =
    agentSnaps.find((s) => s.window === "30d") ??
    agentSnaps.find((s) => s.window === "all") ??
    agentSnaps[0] ??
    null;

  const windows: ProgressionWindowPoint[] = agentSnaps.map((s) => ({
    window: s.window,
    hitRate: s.hitRate,
    profitUsd: num(s.profitUsd),
    maxDrawdownPct: s.maxDrawdownPct,
    score: s.score,
    decisionCount: s.decisionCount,
    computedAt:
      s.computedAt instanceof Date
        ? s.computedAt.toISOString()
        : typeof s.computedAt === "string"
          ? s.computedAt
          : undefined,
  }));

  return computeAgentProgression({
    metricMode: opts.metricMode,
    outcomes: modeOutcomes.map((o) => ({
      side: o.side,
      hit: o.hit,
      pnlUsd: num(o.pnlUsd),
      resolvedAt: o.resolvedAt,
    })),
    snapshot: primary
      ? {
          hitRate: primary.hitRate,
          decisionCount: primary.decisionCount,
          profitUsd: num(primary.profitUsd),
          score: primary.score,
          maxDrawdownPct: primary.maxDrawdownPct,
        }
      : null,
    activeVersion: opts.activeVersion
      ? { configHash: opts.activeVersion.configHash, version: opts.activeVersion.version }
      : null,
    windows,
  });
}

export function buildAgentProgressionSummary(
  opts: Parameters<typeof buildAgentProgression>[0],
): AgentProgressionSummary {
  return summarizeProgression(buildAgentProgression(opts));
}
