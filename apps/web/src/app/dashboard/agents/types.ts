export type MetricMode = "backtest" | "paper" | "shadow" | "live";
export type MetricWindow = "all" | "7d" | "30d" | "budget_period";

export type AgentMetrics = {
  agentId?: string;
  agentVersionId?: string | null;
  metricMode: MetricMode;
  window: MetricWindow | string;
  hitRate: number;
  profitUsd: number;
  profitVolumeUsd: number;
  tradeCount: number;
  decisionCount: number;
  score: number;
  eligibility: "ok" | "insufficient_samples" | "mode_mismatch";
  unit?: string;
  estimated?: boolean;
  computedAt?: string;
};

export type AgentVersion = {
  id: string;
  version: number;
  config: Record<string, unknown>;
  configHash: string;
  changeSummary: string | null;
  createdBy: string;
  createdAt: string;
};

export type AgentListItem = {
  id: string;
  slug: string;
  displayName: string;
  origin: string;
  isActive?: boolean;
  activeVersion: AgentVersion | null;
  strategyProfileId?: string | null;
  metrics: AgentMetrics[];
};

export type LeaderboardRow = {
  rank: number | null;
  agentId: string;
  displayName: string;
  version: number;
  metricMode: MetricMode;
  window: string;
  hitRate: number;
  profitUsd: number;
  profitVolumeUsd: number;
  score: number;
  tradeCount: number;
  decisionCount: number;
  eligibility: string;
};

export const MODE_LANES: { id: MetricMode; label: string }[] = [
  { id: "backtest", label: "Backtest" },
  { id: "shadow", label: "Shadow" },
  { id: "paper", label: "Paper" },
  { id: "live", label: "Live" },
];

export function metricModeFromBotMode(botMode: string | undefined | null): MetricMode {
  if (botMode === "live_shadow") return "shadow";
  if (botMode === "live_limited" || botMode === "live_full") return "live";
  return "paper";
}

/** Pick mode-scoped snapshot for the active lane (never mix modes). */
export function pickLaneMetrics(
  metrics: AgentMetrics[] | null | undefined,
  mode: MetricMode,
  window: MetricWindow = "30d",
): AgentMetrics | null {
  if (!metrics?.length) return null;
  return (
    metrics.find((m) => m.metricMode === mode && m.window === window) ??
    metrics.find((m) => m.metricMode === mode) ??
    null
  );
}

export function pct(n: number) {
  return `${(n * 100).toFixed(1)}%`;
}

export function usd(n: number) {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
