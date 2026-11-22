import type { StrategyProfile } from "@alphabot/core-domain";
import { agentVersionConfigSchema, strategyPresets } from "@alphabot/core-domain";
import { prisma } from "./prisma";

/** Curated human labels for composite hires (O8 still open for generative). */
export const CANDIDATE_NAME_BANK = [
  "Abdul Goldenstein",
  "Ralph Edminster",
  "John Robin",
  "Maris Chen-Vale",
  "Helena Quill",
  "Theo Blackwood",
] as const;

export type HiringCandidate = {
  id: string;
  displayName: string;
  background: string;
  hitRate: number;
  profitVolumeUsd: number;
  monteCarloUniverseSize: number;
  sourceAgentIds: string[];
  sourceMetricMode: string;
  config: StrategyProfile;
};

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function blendConfigs(parents: StrategyProfile[], displayName: string): StrategyProfile {
  const symbols = [...new Set(parents.flatMap((p) => p.symbols))];
  const timeframes = [...new Set(parents.flatMap((p) => p.timeframes))] as StrategyProfile["timeframes"];
  const avg = (pick: (p: StrategyProfile) => number) =>
    parents.reduce((s, p) => s + pick(p), 0) / Math.max(parents.length, 1);

  const blended = {
    version: 1 as const,
    name: displayName,
    symbols: symbols.length ? symbols : strategyPresets.conservative.symbols,
    timeframes: timeframes.length ? timeframes : strategyPresets.conservative.timeframes,
    monteCarloPaths: Math.round(avg((p) => p.monteCarloPaths)),
    maxNotionalUsd: Math.round(avg((p) => p.maxNotionalUsd)),
    maxDailyOrders: Math.round(avg((p) => p.maxDailyOrders)),
    maxDrawdownPct: Math.round(avg((p) => p.maxDrawdownPct) * 10) / 10,
    stdDevEntryMultiplier: Math.round(avg((p) => p.stdDevEntryMultiplier) * 100) / 100,
    sentimentWeight: Math.round(avg((p) => p.sentimentWeight) * 100) / 100,
    slippageBps: Math.round(avg((p) => p.slippageBps)),
    feeBps: Math.round(avg((p) => p.feeBps)),
  };
  return agentVersionConfigSchema.parse(blended);
}

function bioFor(input: {
  displayName: string;
  hitRate: number;
  profitVolumeUsd: number;
  universe: number;
  parents: string[];
}): string {
  const pct = (input.hitRate * 100).toFixed(1);
  const parents =
    input.parents.length > 0
      ? `Composite of ${input.parents.slice(0, 3).join(", ")}${input.parents.length > 3 ? "…" : ""}.`
      : "Seeded from Monte Carlo Universe presets pending live backtest book.";
  return (
    `${input.displayName} led MC Universe trials at ${pct}% hit-rate across ` +
    `~${input.universe.toLocaleString()} paths; profit volume $${Math.round(input.profitVolumeUsd).toLocaleString()}. ` +
    parents
  ).slice(0, 280);
}

function seedCandidates(): HiringCandidate[] {
  const presets = [
    strategyPresets.conservative,
    strategyPresets.balanced,
    strategyPresets.experimental,
  ];
  const names = CANDIDATE_NAME_BANK.slice(0, 3);
  return names.map((displayName, i) => {
    const base = presets[i]!;
    const hitRate = [0.62, 0.58, 0.55][i]!;
    const universe = base.monteCarloPaths * (8 + i * 3);
    const config = { ...base, name: displayName };
    return {
      id: `seed-${displayName.toLowerCase().replace(/\s+/g, "-")}`,
      displayName,
      hitRate,
      profitVolumeUsd: [12_400, 9_800, 15_200][i]!,
      monteCarloUniverseSize: universe,
      sourceAgentIds: [],
      sourceMetricMode: "backtest",
      config,
      background: bioFor({
        displayName,
        hitRate,
        profitVolumeUsd: [12_400, 9_800, 15_200][i]!,
        universe,
        parents: [],
      }),
    };
  });
}

/**
 * Past-performance aggregator: highest % hit-rate snapshots (prefer backtest),
 * composite strategy configs, human names + truncated executive bios.
 */
export async function generateHiringCandidates(workspaceId: string): Promise<HiringCandidate[]> {
  const modeOrder = ["backtest", "paper", "shadow", "live"] as const;

  let snapshots = await prisma.agentMetricSnapshot.findMany({
    where: {
      scopeKey: "",
      window: "30d",
      metricMode: { in: [...modeOrder] },
      agent: { workspaceId, archivedAt: null },
    },
    include: {
      agent: { include: { activeVersion: true } },
    },
    orderBy: [{ hitRate: "desc" }, { profitVolumeUsd: "desc" }],
    take: 40,
  });

  // Prefer backtest rows when present.
  const backtest = snapshots.filter((s) => s.metricMode === "backtest");
  if (backtest.length >= 2) snapshots = backtest;
  else {
    for (const mode of modeOrder) {
      const subset = snapshots.filter((s) => s.metricMode === mode);
      if (subset.length >= 2) {
        snapshots = subset;
        break;
      }
    }
  }

  const usable = snapshots.filter((s) => s.agent.activeVersion && Number(s.hitRate) > 0);
  if (usable.length < 2) return seedCandidates();

  const ranked = usable.slice(0, 6);
  const candidates: HiringCandidate[] = [];
  const nameCount = Math.min(CANDIDATE_NAME_BANK.length, Math.max(3, Math.ceil(ranked.length / 2)));

  for (let i = 0; i < nameCount; i++) {
    const a = ranked[i % ranked.length]!;
    const b = ranked[(i + 1) % ranked.length]!;
    const parents = [a, b].filter((x, idx, arr) => arr.findIndex((y) => y.agentId === x.agentId) === idx);
    const configs = parents.map((p) =>
      agentVersionConfigSchema.parse(p.agent.activeVersion!.configJson),
    );
    const displayName = CANDIDATE_NAME_BANK[i]!;
    const hitRate = clamp(
      parents.reduce((s, p) => s + Number(p.hitRate), 0) / parents.length,
      0,
      1,
    );
    const profitVolumeUsd = parents.reduce((s, p) => s + Number(p.profitVolumeUsd), 0) / parents.length;
    const universe = Math.round(
      configs.reduce((s, c) => s + c.monteCarloPaths, 0) * (6 + hitRate * 10),
    );
    const config = blendConfigs(configs, displayName);
    candidates.push({
      id: `cand-${displayName.toLowerCase().replace(/\s+/g, "-")}-${parents.map((p) => p.agentId.slice(0, 4)).join("")}`,
      displayName,
      hitRate,
      profitVolumeUsd,
      monteCarloUniverseSize: universe,
      sourceAgentIds: parents.map((p) => p.agentId),
      sourceMetricMode: parents[0]!.metricMode,
      config,
      background: bioFor({
        displayName,
        hitRate,
        profitVolumeUsd,
        universe,
        parents: parents.map((p) => p.agent.displayName),
      }),
    });
  }

  return candidates;
}
