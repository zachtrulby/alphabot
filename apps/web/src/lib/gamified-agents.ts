/**
 * Web-layer helpers for Agents / Arena UI.
 * Data: `/api/v1/agents` + `/api/v1/leaderboard` (Agent APIs PR).
 * Contracts: `@alphabot/core-domain` gamified-agents.
 */
import type { StrategyProfile } from "@alphabot/core-domain";
import { botModeToMetricMode, LEADERBOARD_MIN_DECISIONS, strategyProfileSchema } from "@alphabot/core-domain";
import type {
  AgentMetricSnapshot,
  LeaderboardRow,
  MetricMode,
  MetricWindow,
} from "@alphabot/core-domain";

export {
  botModeToMetricMode,
  computeAgentScore,
  LEADERBOARD_MIN_DECISIONS,
  metricModeSchema,
  metricWindowSchema,
  type AgentMetricSnapshot,
  type LeaderboardEligibility,
  type LeaderboardRow,
  type MetricMode,
  type MetricWindow,
} from "@alphabot/core-domain";

/** UX warm-up badge (stricter than rank eligibility). */
export const WARMUP_SAMPLES = 20;

/** UI time windows — `24h` maps to API `7d` (architecture has no 24h window). */
export const uiMetricWindows = ["24h", "7d", "30d", "all"] as const;
export type UiMetricWindow = (typeof uiMetricWindows)[number];

export const metricModes = ["backtest", "shadow", "paper", "live"] as const;

export type AgentVersionSummary = {
  id: string;
  version: number;
  config: StrategyProfile;
  configHash?: string;
  changeSummary?: string | null;
  createdBy?: string;
  createdAt?: string;
};

export type AgentSummary = {
  id: string;
  slug?: string;
  displayName: string;
  origin?: "preset" | "clone" | "custom";
  isActive: boolean;
  activeVersion: AgentVersionSummary | null;
  strategyProfileId?: string | null;
  metrics?: AgentMetricSnapshot[];
};

/** Extended row for UI (active pill). */
export type ArenaRow = LeaderboardRow & {
  isActive?: boolean;
};

export function metricModeLabel(mode: MetricMode): string {
  switch (mode) {
    case "backtest":
      return "Backtest";
    case "shadow":
      return "Shadow";
    case "paper":
      return "Paper";
    case "live":
      return "Live";
  }
}

export function formatHitRate(hitRate: number): string {
  return `${(hitRate * 100).toFixed(1)}%`;
}

export function formatUsd(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Map UX window → architecture MetricWindow for API queries. */
export function toApiWindow(w: UiMetricWindow): MetricWindow {
  if (w === "24h") return "7d";
  if (w === "all") return "all";
  return w;
}

export function workspaceLane(botMode: string): MetricMode {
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

export function snapshotForMode(
  metrics: AgentMetricSnapshot[] | undefined,
  mode: MetricMode,
  window: MetricWindow = "30d",
): AgentMetricSnapshot | null {
  if (!metrics?.length) return null;
  return (
    metrics.find((m) => m.metricMode === mode && m.window === window) ??
    metrics.find((m) => m.metricMode === mode) ??
    null
  );
}

export type TrophyKind = "ribbon" | "medal" | "dual" | "graduate";

export type AgentTrophy = {
  mode: MetricMode;
  kind: TrophyKind;
};

/** Workspace-local trophies from leaderboard evidence (UX §5.3). */
export function deriveTrophies(
  agentId: string,
  boards: Partial<Record<MetricMode, ArenaRow[]>>,
): AgentTrophy[] {
  const out: AgentTrophy[] = [];
  const ribbonModes = new Set<MetricMode>();

  for (const mode of metricModes) {
    const rows = boards[mode] ?? [];
    const row = rows.find((r) => r.agentId === agentId);
    if (!row) continue;
    if (row.decisionCount >= LEADERBOARD_MIN_DECISIONS) {
      out.push({ mode, kind: "ribbon" });
      ribbonModes.add(mode);
    }
    if (row.eligibility === "ok" && row.rank != null && row.rank <= 3) {
      out.push({ mode, kind: "medal" });
    }
  }

  for (const mode of metricModes) {
    const rows = boards[mode] ?? [];
    const byHit = [...rows]
      .filter((r) => r.eligibility === "ok")
      .sort((a, b) => b.hitRate - a.hitRate || b.profitVolumeUsd - a.profitVolumeUsd);
    const byProfit = [...rows]
      .filter((r) => r.eligibility === "ok")
      .sort((a, b) => b.profitVolumeUsd - a.profitVolumeUsd || b.hitRate - a.hitRate);
    const hitIdx = byHit.findIndex((r) => r.agentId === agentId);
    const profitIdx = byProfit.findIndex((r) => r.agentId === agentId);
    if (hitIdx >= 0 && hitIdx < 10 && profitIdx >= 0 && profitIdx < 10) {
      out.push({ mode, kind: "dual" });
    }
  }

  if (ribbonModes.has("paper") && ribbonModes.has("live")) {
    out.push({ mode: "live", kind: "graduate" });
  }

  return out;
}

export function blankStrategyConfig(name = "Custom agent"): StrategyProfile {
  return {
    version: 1,
    name,
    symbols: ["SPLG", "SCHD", "XLF"],
    timeframes: ["1h", "24h"],
    monteCarloPaths: 2000,
    maxNotionalUsd: 100,
    maxDailyOrders: 6,
    maxDrawdownPct: 15,
    stdDevEntryMultiplier: 1.5,
    sentimentWeight: 0.1,
    window1h: 20,
    window24h: 10,
    slippageBps: 15,
    feeBps: 1,
  };
}

/** UX §4.2 — suggested name `{Preset} · {symbol focus}`. */
export function suggestAgentName(presetLabel: string, symbols: string[]): string {
  const focus = symbols.slice(0, 2).join(" · ");
  const base = presetLabel.trim() || "Custom agent";
  return focus ? `${base} · ${focus}` : base;
}

/**
 * Soft universe vs budget hint (PRICE_ABOVE_BUDGET idea).
 * No live quotes in the sheet — warn when notional/budget likely can't cover the book.
 */
export function universeBudgetHint(opts: {
  symbolCount: number;
  maxNotionalUsd: number;
  tradingBudgetUsd: number | null | undefined;
}): string | null {
  const { symbolCount, maxNotionalUsd, tradingBudgetUsd } = opts;
  if (tradingBudgetUsd != null && maxNotionalUsd > tradingBudgetUsd) {
    return `Max notional ($${maxNotionalUsd}) exceeds workspace budget ($${tradingBudgetUsd}). Sizing may skip symbols (PRICE_ABOVE_BUDGET).`;
  }
  if (symbolCount >= 4 && maxNotionalUsd > 0 && maxNotionalUsd / symbolCount < 25) {
    return `Tight notional across ${symbolCount} symbols — whole-share sizing may skip names that don't fit (PRICE_ABOVE_BUDGET).`;
  }
  return null;
}

export function parseVersionConfig(raw: unknown): StrategyProfile | null {
  const parsed = strategyProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
