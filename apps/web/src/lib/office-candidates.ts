import type { StrategyProfile } from "@alphabot/core-domain";
import {
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  agentVersionConfigSchema,
  evaluateHireEligibility,
  hireBlockReason,
  meetsHireFloor,
  strategyPresets,
  type HireEligibility,
} from "@alphabot/core-domain";
import { prisma } from "./prisma";

/** Given names for composite hires — sampled at random each generation. */
const CANDIDATE_FIRST_NAMES = [
  "Aisha",
  "Amelia",
  "Andre",
  "Camille",
  "Darius",
  "Elena",
  "Farah",
  "Gabriel",
  "Helena",
  "Imani",
  "Jonas",
  "Keiko",
  "Leo",
  "Maris",
  "Nadia",
  "Omar",
  "Priya",
  "Quentin",
  "Ravi",
  "Sofia",
  "Theo",
  "Uma",
  "Victor",
  "Wendy",
  "Yara",
  "Zane",
] as const;

/** Surnames for composite hires — paired randomly with first names. */
const CANDIDATE_LAST_NAMES = [
  "Ashford",
  "Blackwood",
  "Calder",
  "Davenport",
  "Ellison",
  "Fujimoto",
  "Garcia",
  "Hollis",
  "Ibrahim",
  "Jiang",
  "Khan",
  "Larsen",
  "Moreau",
  "Nguyen",
  "Okoye",
  "Patel",
  "Quill",
  "Reyes",
  "Sato",
  "Tanaka",
  "Upton",
  "Vargas",
  "Whitfield",
  "Xu",
  "Young",
  "Zimmerman",
] as const;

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

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function pickIndex(max: number): number {
  if (max <= 0) return 0;
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0]! % max;
  }
  return Math.floor(Math.random() * max);
}

function slugName(displayName: string): string {
  return displayName.toLowerCase().replace(/\s+/g, "-");
}

/** Build `count` unique "First Last" labels; never reuse a fixed example order. */
export function randomCandidateNames(count: number, avoid: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  const used = new Set([...avoid].map((n) => n.toLowerCase()));
  const maxAttempts = Math.max(count * 40, 80);

  for (let attempt = 0; out.length < count && attempt < maxAttempts; attempt++) {
    const first = CANDIDATE_FIRST_NAMES[pickIndex(CANDIDATE_FIRST_NAMES.length)]!;
    const last = CANDIDATE_LAST_NAMES[pickIndex(CANDIDATE_LAST_NAMES.length)]!;
    const name = `${first} ${last}`;
    const key = name.toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    out.push(name);
  }

  // Extremely unlikely fallback if the avoid-set is huge.
  let n = 1;
  while (out.length < count) {
    const name = `Quant ${n++}`;
    if (used.has(name.toLowerCase())) continue;
    used.add(name.toLowerCase());
    out.push(name);
  }
  return out;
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
    // Paper-first: never inherit oversized experimental notionals into a fresh hire.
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
  return agentVersionConfigSchema.parse(blended);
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

async function existingAgentNames(workspaceId: string): Promise<Set<string>> {
  const rows = await prisma.agent.findMany({
    where: { workspaceId },
    select: { displayName: true },
  });
  return new Set(rows.map((r) => r.displayName));
}

function seedCandidates(names: string[]): HiringCandidate[] {
  const presets = [
    strategyPresets.conservative,
    strategyPresets.balanced,
    strategyPresets.experimental,
  ];
  return names.slice(0, 3).map((displayName, i) => {
    const base = presets[i]!;
    const hitRate = [0.62, 0.58, 0.55][i]!;
    const universe = base.monteCarloPaths * (8 + i * 3);
    const profitVolumeUsd = [12_400, 9_800, 15_200][i]!;
    // Paper-first seeds: cap experimental size so first hires cannot bleed like a −$249 hold tape.
    const config = {
      ...base,
      name: displayName,
      maxNotionalUsd: Math.min(base.maxNotionalUsd, i === 0 ? 500 : i === 1 ? 750 : 1_000),
      maxDrawdownPct: Math.min(base.maxDrawdownPct, i === 0 ? 5 : i === 1 ? 10 : 12),
    };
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

function blockedWatchCandidates(
  snapshots: Array<{
    agentId: string;
    hitRate: unknown;
    profitVolumeUsd: unknown;
    decisionCount: number;
    metricMode: string;
    agent: { displayName: string; activeVersion: { configJson: unknown } | null };
  }>,
): HiringCandidate[] {
  const out: HiringCandidate[] = [];
  for (const s of snapshots.slice(0, 3)) {
    if (!s.agent.activeVersion) continue;
    const hitRate = clamp(Number(s.hitRate), 0, 1);
    const hireStatus = evaluateHireEligibility({ hitRate, decisionCount: s.decisionCount });
    if (hireStatus === "eligible") continue;
    const config = agentVersionConfigSchema.parse(s.agent.activeVersion.configJson);
    out.push({
      id: `watch-${s.agentId.slice(0, 8)}`,
      displayName: s.agent.displayName,
      hitRate,
      profitVolumeUsd: Number(s.profitVolumeUsd),
      decisionCount: s.decisionCount,
      monteCarloUniverseSize: config.monteCarloPaths,
      sourceAgentIds: [s.agentId],
      sourceMetricMode: s.metricMode,
      config: { ...config, name: s.agent.displayName },
      hireStatus,
      hireEligible: false,
      blockReason: hireBlockReason(hireStatus),
      background: bioFor({
        displayName: s.agent.displayName,
        hitRate,
        profitVolumeUsd: Number(s.profitVolumeUsd),
        universe: config.monteCarloPaths,
        parents: [s.agent.displayName],
        hireStatus,
      }),
    });
  }
  return out;
}

/**
 * Past-performance aggregator: highest % hit-rate snapshots (prefer backtest),
 * composite strategy configs, randomly chosen human names + truncated executive bios.
 * Weak books below the hire floor are listed as blocked watch cards (Hire disabled).
 */
export async function generateHiringCandidates(workspaceId: string): Promise<HiringCandidate[]> {
  const modeOrder = ["backtest", "paper", "shadow", "live"] as const;
  const avoid = await existingAgentNames(workspaceId);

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

  const withVersion = snapshots.filter((s) => s.agent.activeVersion);
  const usable = withVersion.filter((s) =>
    meetsHireFloor({ hitRate: Number(s.hitRate), decisionCount: s.decisionCount }),
  );
  const blocked = blockedWatchCandidates(
    withVersion.filter((s) => !meetsHireFloor({ hitRate: Number(s.hitRate), decisionCount: s.decisionCount })),
  );

  if (usable.length < 2) {
    return [...seedCandidates(randomCandidateNames(3, avoid)), ...blocked];
  }

  const ranked = usable.slice(0, 6);
  const nameCount = Math.max(3, Math.ceil(ranked.length / 2));
  const names = randomCandidateNames(nameCount, avoid);
  const candidates: HiringCandidate[] = [];

  for (let i = 0; i < nameCount; i++) {
    const a = ranked[i % ranked.length]!;
    const b = ranked[(i + 1) % ranked.length]!;
    const parents = [a, b].filter((x, idx, arr) => arr.findIndex((y) => y.agentId === x.agentId) === idx);
    const configs = parents.map((p) =>
      agentVersionConfigSchema.parse(p.agent.activeVersion!.configJson),
    );
    const displayName = names[i]!;
    const hitRate = clamp(
      parents.reduce((s, p) => s + Number(p.hitRate), 0) / parents.length,
      0,
      1,
    );
    const decisionCount = Math.round(
      parents.reduce((s, p) => s + p.decisionCount, 0) / parents.length,
    );
    const profitVolumeUsd = parents.reduce((s, p) => s + Number(p.profitVolumeUsd), 0) / parents.length;
    const universe = Math.round(
      configs.reduce((s, c) => s + c.monteCarloPaths, 0) * (6 + hitRate * 10),
    );
    const config = blendConfigs(configs, displayName);
    const hireStatus = evaluateHireEligibility({ hitRate, decisionCount });
    candidates.push({
      id: `cand-${slugName(displayName)}-${parents.map((p) => p.agentId.slice(0, 4)).join("")}`,
      displayName,
      hitRate,
      profitVolumeUsd,
      decisionCount,
      monteCarloUniverseSize: universe,
      sourceAgentIds: parents.map((p) => p.agentId),
      sourceMetricMode: parents[0]!.metricMode,
      config,
      hireStatus,
      hireEligible: hireStatus === "eligible",
      blockReason: hireBlockReason(hireStatus),
      background: bioFor({
        displayName,
        hitRate,
        profitVolumeUsd,
        universe,
        parents: parents.map((p) => p.agent.displayName),
        hireStatus,
      }),
    });
  }

  return [...candidates.filter((c) => c.hireEligible), ...blocked];
}

/** Server-side gate for Office hire / propose payloads. */
export function assertCandidateHireAllowed(input: {
  hitRate: number;
  decisionCount: number;
  sourceMetricMode?: string;
}): { ok: true } | { ok: false; error: string } {
  const isSeed = input.sourceMetricMode === "seed";
  if (!meetsHireFloor({ hitRate: input.hitRate, decisionCount: input.decisionCount, isSeed })) {
    const status = evaluateHireEligibility({
      hitRate: input.hitRate,
      decisionCount: input.decisionCount,
      isSeed,
    });
    return {
      ok: false,
      error:
        hireBlockReason(status) ??
        `Candidate below hire floor (${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hit-rate, n≥${HIRE_MIN_DECISIONS})`,
    };
  }
  return { ok: true };
}
