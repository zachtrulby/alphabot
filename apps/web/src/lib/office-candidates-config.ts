/**
 * Pure Manager's Office candidate config helpers (no Prisma).
 * US-equity only — never seed crypto pairs onto IEX/Alpaca desks.
 */
import type { StrategyProfile } from "@alphabot/core-domain";
import {
  agentVersionConfigSchema,
  equityPresets,
  evaluateHireEligibility,
  hireBlockReason,
  HIRE_MIN_HIT_RATE,
  toUsEquityStrategyProfile,
  type HireEligibility,
} from "@alphabot/core-domain";
export type HiringCandidate = {
  id: string;
  displayName: string;
  background: string;
  hitRate: number;
  profitVolumeUsd: number;
  decisionCount: number;
  monteCarloUniverseSize: number;
  sourceAgentIds: string[];
  sourceMetricMode: string;
  config: StrategyProfile;
  hireStatus: HireEligibility;
  hireEligible: boolean;
  blockReason: string | null;
};

function slugName(displayName: string): string {
  return displayName.toLowerCase().replace(/\s+/g, "-");
}

function bioFor(input: {
  displayName: string;
  hitRate: number;
  profitVolumeUsd: number;
  universe: number;
  parents: string[];
  hireStatus: HireEligibility;
}): string {
  const pct = (input.hitRate * 100).toFixed(1);
  const parents =
    input.parents.length > 0
      ? `Composite of ${input.parents.slice(0, 3).join(", ")}${input.parents.length > 3 ? "…" : ""}.`
      : "Seeded from Monte Carlo Universe presets pending live backtest book.";
  const gate =
    input.hireStatus === "seed"
      ? " Paper-first seed — no auto Live."
      : input.hireStatus === "eligible"
        ? ` Clears ${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hire floor.`
        : ` Blocked: ${hireBlockReason(input.hireStatus) ?? "below hire floor"}.`;
  return (
    `${input.displayName} led MC Universe trials at ${pct}% hit-rate across ` +
    `~${input.universe.toLocaleString()} paths; profit volume $${Math.round(input.profitVolumeUsd).toLocaleString()}. ` +
    parents +
    gate
  ).slice(0, 320);
}

/** US-equity-only blend — strips crypto pairs so IEX/Alpaca hires never inherit BTC/USDT. */
export function blendConfigs(parents: StrategyProfile[], displayName: string): StrategyProfile {
  const equityParents = parents.map((p) => toUsEquityStrategyProfile(p));
  const symbols = [...new Set(equityParents.flatMap((p) => p.symbols))];
  const timeframes = [
    ...new Set(equityParents.flatMap((p) => p.timeframes)),
  ] as StrategyProfile["timeframes"];
  const avg = (pick: (p: StrategyProfile) => number) =>
    equityParents.reduce((s, p) => s + pick(p), 0) / Math.max(equityParents.length, 1);

  const blended = {
    version: 1 as const,
    name: displayName,
    symbols: symbols.length ? symbols : [...equityPresets.conservative.symbols],
    timeframes: timeframes.length ? timeframes : equityPresets.conservative.timeframes,
    monteCarloPaths: Math.round(avg((p) => p.monteCarloPaths)),
    maxNotionalUsd: Math.min(1_000, Math.round(avg((p) => p.maxNotionalUsd))),
    maxDailyOrders: Math.round(avg((p) => p.maxDailyOrders)),
    maxDrawdownPct: Math.min(12, Math.round(avg((p) => p.maxDrawdownPct) * 10) / 10),
    stdDevEntryMultiplier: Math.round(avg((p) => p.stdDevEntryMultiplier) * 100) / 100,
    sentimentWeight: Math.round(avg((p) => p.sentimentWeight) * 100) / 100,
    window1h: Math.round(avg((p) => p.window1h)),
    window24h: Math.round(avg((p) => p.window24h)),
    slippageBps: Math.round(avg((p) => p.slippageBps)),
    feeBps: Math.round(avg((p) => p.feeBps)),
  };
  return agentVersionConfigSchema.parse(toUsEquityStrategyProfile(blended));
}

/** Seed candidates from US-equity presets only (never strategyPresets crypto pairs). */
export function seedCandidates(names: string[]): HiringCandidate[] {
  const presets = [equityPresets.conservative, equityPresets.balanced, equityPresets.experimental];
  return names.slice(0, 3).map((displayName, i) => {
    const base = presets[i]!;
    const hitRate = [0.62, 0.58, 0.55][i]!;
    const universe = base.monteCarloPaths * (8 + i * 3);
    const profitVolumeUsd = [12_400, 9_800, 15_200][i]!;
    const config = toUsEquityStrategyProfile({
      ...base,
      name: displayName,
      maxNotionalUsd: Math.min(base.maxNotionalUsd, 100),
      maxDrawdownPct: Math.min(base.maxDrawdownPct, i === 0 ? 5 : i === 1 ? 10 : 12),
    });
    const hireStatus = evaluateHireEligibility({ hitRate, decisionCount: universe, isSeed: true });
    return {
      id: `seed-${slugName(displayName)}`,
      displayName,
      hitRate,
      profitVolumeUsd,
      decisionCount: universe,
      monteCarloUniverseSize: universe,
      sourceAgentIds: [],
      sourceMetricMode: "seed",
      config,
      hireStatus,
      hireEligible: true,
      blockReason: null,
      background: bioFor({
        displayName,
        hitRate,
        profitVolumeUsd,
        universe,
        parents: [],
        hireStatus,
      }),
    };
  });
}
