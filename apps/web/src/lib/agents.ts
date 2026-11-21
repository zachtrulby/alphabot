import { createHash } from "node:crypto";
import {
  SCORE_FORMULA_VERSION,
  agentVersionConfigSchema,
  botModeToMetricMode,
  computeAgentScore,
  leaderboardEligibility,
  metricModeSchema,
  metricWindowSchema,
  summarizeOutcomes,
  type AgentOrigin,
  type AgentVersionConfig,
  type MetricMode,
  type MetricWindow,
} from "@alphabot/core-domain";
import type { Prisma, PrismaClient, Workspace } from "@alphabot/db";
import { prisma } from "./prisma";

export const GAMIFIED_AGENTS_FLAG = "gamified_agents";

/** Windows we materialize on recompute / backtest upsert. */
export const METRIC_WINDOWS: MetricWindow[] = ["all", "7d", "30d", "budget_period"];

export function hashAgentConfig(config: AgentVersionConfig): string {
  return createHash("sha256").update(JSON.stringify(config)).digest("hex");
}

export function slugifyAgentName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base.length > 0 ? base : "agent";
}

/**
 * V2-exclusive: absent flag defaults ON. Explicit `enabled: false` still disables.
 * Call `ensureGamifiedAgentsFlag` on register / first agents list to materialize the row.
 */
export async function isGamifiedAgentsEnabled(workspaceId: string): Promise<boolean> {
  const flag = await prisma.featureFlag.findUnique({
    where: { workspaceId_key: { workspaceId, key: GAMIFIED_AGENTS_FLAG } },
  });
  if (!flag) return true;
  return flag.enabled;
}

export async function ensureGamifiedAgentsFlag(
  workspaceId: string,
  tx: Prisma.TransactionClient | PrismaClient = prisma,
): Promise<void> {
  await tx.featureFlag.upsert({
    where: { workspaceId_key: { workspaceId, key: GAMIFIED_AGENTS_FLAG } },
    create: { workspaceId, key: GAMIFIED_AGENTS_FLAG, enabled: true },
    update: {},
  });
}

export async function ensureUniqueAgentSlug(
  workspaceId: string,
  desired: string,
  excludeAgentId?: string,
  tx: Prisma.TransactionClient | PrismaClient = prisma,
): Promise<string> {
  const base = slugifyAgentName(desired);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base.slice(0, 60)}-${i + 1}`;
    const existing = await tx.agent.findFirst({
      where: {
        workspaceId,
        slug,
        ...(excludeAgentId ? { NOT: { id: excludeAgentId } } : {}),
      },
      select: { id: true },
    });
    if (!existing) return slug;
  }
  return `${base.slice(0, 40)}-${Date.now().toString(36)}`;
}

type Tx = Prisma.TransactionClient | PrismaClient;

export async function lazyBackfillAgentsFromProfiles(workspaceId: string, tx: Tx = prisma) {
  await ensureGamifiedAgentsFlag(workspaceId, tx);
  const profiles = await tx.strategyProfile.findMany({
    where: { workspaceId, agentId: null },
    orderBy: { createdAt: "asc" },
  });
  for (const profile of profiles) {
    const config = agentVersionConfigSchema.parse(profile.configJson);
    const slug = await ensureUniqueAgentSlug(workspaceId, profile.name, undefined, tx);
    const agent = await tx.agent.create({
      data: {
        workspaceId,
        slug,
        displayName: profile.name,
        origin: "custom",
      },
    });
    const version = await tx.agentVersion.create({
      data: {
        agentId: agent.id,
        version: 1,
        configJson: config,
        configHash: hashAgentConfig(config),
        changeSummary: "Backfilled from StrategyProfile",
        createdBy: "system",
      },
    });
    await tx.agent.update({
      where: { id: agent.id },
      data: { activeVersionId: profile.isActive ? version.id : null },
    });
    await tx.strategyProfile.update({
      where: { id: profile.id },
      data: { agentId: agent.id },
    });
    if (profile.isActive) {
      const bot = await tx.botInstance.findFirst({
        where: { workspaceId },
        orderBy: { createdAt: "asc" },
      });
      if (bot) {
        await tx.botInstance.update({
          where: { id: bot.id },
          data: { strategyProfileId: profile.id, agentVersionId: version.id },
        });
      }
    }
  }
}

export async function ensureAgentForProfile(
  workspaceId: string,
  strategyProfileId: string,
  tx: Tx = prisma,
) {
  const profile = await tx.strategyProfile.findFirst({
    where: { id: strategyProfileId, workspaceId },
  });
  if (!profile) return null;
  if (profile.agentId) {
    return tx.agent.findFirst({
      where: { id: profile.agentId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
  }
  await lazyBackfillAgentsFromProfiles(workspaceId, tx);
  return tx.agent.findFirst({
    where: { workspaceId, strategyProfile: { id: strategyProfileId } },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
}

export function serializeVersion(v: {
  id: string;
  version: number;
  configJson: unknown;
  configHash: string;
  changeSummary: string | null;
  createdBy: string;
  createdAt: Date;
}) {
  return {
    id: v.id,
    version: v.version,
    config: v.configJson,
    configHash: v.configHash,
    changeSummary: v.changeSummary,
    createdBy: v.createdBy,
    createdAt: v.createdAt.toISOString(),
  };
}

export function serializeSnapshot(s: {
  agentId: string;
  agentVersionId: string | null;
  metricMode: string;
  window: string;
  hitRate: number;
  profitUsd: { toString(): string } | number;
  profitVolumeUsd: { toString(): string } | number;
  tradeCount: number;
  decisionCount: number;
  maxDrawdownPct: number | null;
  score: number;
  unit: string;
  sourceWatermark: Date | null;
  computedAt: Date;
}) {
  const decisionCount = s.decisionCount;
  return {
    agentId: s.agentId,
    agentVersionId: s.agentVersionId,
    metricMode: metricModeSchema.parse(s.metricMode),
    window: metricWindowSchema.parse(s.window),
    hitRate: s.hitRate,
    profitUsd: Number(s.profitUsd),
    profitVolumeUsd: Number(s.profitVolumeUsd),
    tradeCount: s.tradeCount,
    decisionCount,
    maxDrawdownPct: s.maxDrawdownPct,
    score: s.score,
    scoreFormulaVersion: SCORE_FORMULA_VERSION,
    eligibility: leaderboardEligibility(decisionCount),
    unit: s.unit,
    sourceWatermark: s.sourceWatermark?.toISOString() ?? null,
    computedAt: s.computedAt.toISOString(),
  };
}

export async function createAgentWithVersion(input: {
  workspaceId: string;
  userId: string;
  displayName: string;
  slug?: string;
  origin: AgentOrigin;
  config: AgentVersionConfig;
  changeSummary?: string;
  activate?: boolean;
  createdBy?: "user" | "system" | "preset";
}) {
  const slug = await ensureUniqueAgentSlug(input.workspaceId, input.slug ?? input.displayName);
  const configHash = hashAgentConfig(input.config);

  return prisma.$transaction(async (tx) => {
    const agent = await tx.agent.create({
      data: {
        workspaceId: input.workspaceId,
        slug,
        displayName: input.displayName,
        origin: input.origin,
      },
    });
    const version = await tx.agentVersion.create({
      data: {
        agentId: agent.id,
        version: 1,
        configJson: input.config,
        configHash,
        changeSummary: input.changeSummary ?? "Initial version",
        createdBy: input.createdBy ?? (input.origin === "preset" ? "preset" : "user"),
      },
    });
    await tx.strategyProfile.create({
      data: {
        workspaceId: input.workspaceId,
        name: input.displayName,
        configJson: input.config,
        isActive: false,
        agentId: agent.id,
      },
    });

    if (input.activate) {
      await activateAgentVersionInTx(tx, {
        workspaceId: input.workspaceId,
        userId: input.userId,
        agentId: agent.id,
        versionId: version.id,
        resetPaper: false,
      });
    }

    return { agent, version };
  });
}

export async function publishAgentVersion(input: {
  workspaceId: string;
  userId: string;
  agentId: string;
  config: AgentVersionConfig;
  changeSummary?: string;
  activate?: boolean;
}) {
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, workspaceId: input.workspaceId, archivedAt: null },
  });
  if (!agent) return null;

  const latest = await prisma.agentVersion.findFirst({
    where: { agentId: agent.id },
    orderBy: { version: "desc" },
  });
  const nextVersion = (latest?.version ?? 0) + 1;
  const configHash = hashAgentConfig(input.config);

  return prisma.$transaction(async (tx) => {
    const version = await tx.agentVersion.create({
      data: {
        agentId: agent.id,
        version: nextVersion,
        configJson: input.config,
        configHash,
        changeSummary: input.changeSummary,
        createdBy: "user",
      },
    });
    if (input.activate) {
      await activateAgentVersionInTx(tx, {
        workspaceId: input.workspaceId,
        userId: input.userId,
        agentId: agent.id,
        versionId: version.id,
        resetPaper: false,
      });
    }
    return version;
  });
}

async function activateAgentVersionInTx(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    userId: string;
    agentId: string;
    versionId: string;
    resetPaper: boolean;
  },
) {
  const version = await tx.agentVersion.findFirst({
    where: { id: input.versionId, agentId: input.agentId },
  });
  if (!version) throw new Error("VERSION_NOT_FOUND");
  const config = agentVersionConfigSchema.parse(version.configJson);

  await tx.agent.update({
    where: { id: input.agentId },
    data: { activeVersionId: version.id },
  });

  let profile = await tx.strategyProfile.findFirst({
    where: { workspaceId: input.workspaceId, agentId: input.agentId },
  });
  if (!profile) {
    profile = await tx.strategyProfile.create({
      data: {
        workspaceId: input.workspaceId,
        name: config.name,
        configJson: config,
        isActive: false,
        agentId: input.agentId,
      },
    });
  }

  await tx.strategyProfile.updateMany({
    where: { workspaceId: input.workspaceId },
    data: { isActive: false },
  });
  await tx.strategyProfile.update({
    where: { id: profile.id },
    data: {
      name: config.name,
      configJson: config,
      isActive: true,
    },
  });

  const bot = await tx.botInstance.findFirst({
    where: { workspaceId: input.workspaceId },
    orderBy: { createdAt: "asc" },
  });
  if (bot) {
    await tx.botInstance.update({
      where: { id: bot.id },
      data: { strategyProfileId: profile.id, agentVersionId: version.id },
    });
  } else {
    await tx.botInstance.create({
      data: {
        workspaceId: input.workspaceId,
        strategyProfileId: profile.id,
        agentVersionId: version.id,
        status: "stopped",
      },
    });
  }

  if (input.resetPaper) {
    await tx.paperPortfolio.upsert({
      where: { workspaceId: input.workspaceId },
      create: { workspaceId: input.workspaceId, cashUsd: 100_000, positions: [] },
      update: { cashUsd: 100_000, positions: [] },
    });
  }

  await tx.auditEvent.create({
    data: {
      userId: input.userId,
      action: "agent_version_activate",
      metaJson: {
        agentId: input.agentId,
        agentVersionId: version.id,
        version: version.version,
        resetPaper: input.resetPaper,
      },
    },
  });

  return { version, profile };
}

export async function activateAgentVersion(input: {
  workspaceId: string;
  userId: string;
  agentId: string;
  versionId: string;
  resetPaper?: boolean;
}) {
  return prisma.$transaction((tx) =>
    activateAgentVersionInTx(tx, {
      ...input,
      resetPaper: input.resetPaper ?? false,
    }),
  );
}

function windowStart(window: MetricWindow, workspace: Workspace, now = new Date()): Date | null {
  switch (window) {
    case "all":
      return null;
    case "7d":
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    case "30d":
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    case "budget_period":
      return workspace.budgetStartedAt ?? null;
  }
}

async function upsertMetricSnapshot(input: {
  agentId: string;
  agentVersionId: string | null;
  scopeKey: string;
  metricMode: MetricMode;
  window: MetricWindow;
  summary: ReturnType<typeof summarizeOutcomes>;
  unit: string;
  watermark: Date | null;
  now: Date;
}) {
  return prisma.agentMetricSnapshot.upsert({
    where: {
      agentId_metricMode_window_scopeKey: {
        agentId: input.agentId,
        metricMode: input.metricMode,
        window: input.window,
        scopeKey: input.scopeKey,
      },
    },
    create: {
      agentId: input.agentId,
      agentVersionId: input.agentVersionId,
      scopeKey: input.scopeKey,
      metricMode: input.metricMode,
      window: input.window,
      hitRate: input.summary.hitRate,
      profitUsd: input.summary.profitUsd,
      profitVolumeUsd: input.summary.profitVolumeUsd,
      tradeCount: input.summary.tradeCount,
      decisionCount: input.summary.decisionCount,
      score: input.summary.score,
      scoreFormulaVersion: SCORE_FORMULA_VERSION,
      unit: input.unit,
      sourceWatermark: input.watermark,
      computedAt: input.now,
    },
    update: {
      agentVersionId: input.agentVersionId,
      hitRate: input.summary.hitRate,
      profitUsd: input.summary.profitUsd,
      profitVolumeUsd: input.summary.profitVolumeUsd,
      tradeCount: input.summary.tradeCount,
      decisionCount: input.summary.decisionCount,
      score: input.summary.score,
      scoreFormulaVersion: SCORE_FORMULA_VERSION,
      unit: input.unit,
      sourceWatermark: input.watermark,
      computedAt: input.now,
    },
  });
}

export async function recomputeAgentMetrics(input: {
  workspaceId: string;
  agentId: string;
  modes?: MetricMode[];
  windows?: MetricWindow[];
}) {
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId } });
  const modes = input.modes ?? ([...metricModeSchema.options] as MetricMode[]);
  const windows = input.windows ?? METRIC_WINDOWS;
  const now = new Date();
  const results = [];

  for (const mode of modes) {
    for (const window of windows) {
      const since = windowStart(window, workspace, now);
      const outcomes = await prisma.agentTradeOutcome.findMany({
        where: {
          agentId: input.agentId,
          workspaceId: input.workspaceId,
          metricMode: mode,
          ...(since ? { resolvedAt: { gte: since } } : {}),
        },
        orderBy: { resolvedAt: "asc" },
      });

      const summary = summarizeOutcomes(
        outcomes.map((o) => ({ hit: o.hit, pnlUsd: Number(o.pnlUsd) })),
      );
      const watermark = outcomes.length > 0 ? outcomes[outcomes.length - 1]!.resolvedAt : null;
      const unit = mode === "backtest" ? "simulated" : "usd";

      // Agent-level rollup (scopeKey "").
      results.push(
        await upsertMetricSnapshot({
          agentId: input.agentId,
          agentVersionId: null,
          scopeKey: "",
          metricMode: mode,
          window,
          summary,
          unit,
          watermark,
          now,
        }),
      );

      // Version-scoped projections (architecture §3.1 uniqueness).
      const byVersion = new Map<string, typeof outcomes>();
      for (const o of outcomes) {
        const list = byVersion.get(o.agentVersionId) ?? [];
        list.push(o);
        byVersion.set(o.agentVersionId, list);
      }
      for (const [versionId, versionOutcomes] of byVersion) {
        const versionSummary = summarizeOutcomes(
          versionOutcomes.map((o) => ({ hit: o.hit, pnlUsd: Number(o.pnlUsd) })),
        );
        const versionWatermark =
          versionOutcomes.length > 0 ? versionOutcomes[versionOutcomes.length - 1]!.resolvedAt : null;
        results.push(
          await upsertMetricSnapshot({
            agentId: input.agentId,
            agentVersionId: versionId,
            scopeKey: versionId,
            metricMode: mode,
            window,
            summary: versionSummary,
            unit,
            watermark: versionWatermark,
            now,
          }),
        );
      }
    }
  }
  return results;
}

export function outcomeIdempotencyKey(parts: {
  metricMode: MetricMode;
  simulationRunId?: string;
  orderIntentId?: string;
  brokerOrderId?: string;
  botRunId?: string;
  symbol?: string;
  resolvedAt?: string;
}): string {
  const material = [
    parts.metricMode,
    parts.simulationRunId ?? "",
    parts.orderIntentId ?? "",
    parts.brokerOrderId ?? "",
    parts.botRunId ?? "",
    parts.symbol ?? "",
    parts.resolvedAt ?? "",
  ].join("|");
  return createHash("sha256").update(material).digest("hex");
}

/** Upsert backtest snapshots from Monte Carlo metrics for the agent linked to a profile. */
export async function upsertBacktestSnapshotFromSimulation(input: {
  workspaceId: string;
  strategyProfileId: string;
  simulationRunId: string;
  metrics: {
    winRate: number;
    meanReturnPct: number;
    paths: number;
    maxDrawdownPct?: number;
  };
}) {
  let agent = await ensureAgentForProfile(input.workspaceId, input.strategyProfileId);
  if (!agent) return null;

  const full = await prisma.agent.findFirst({
    where: { id: agent.id },
    include: {
      versions: { orderBy: { version: "desc" }, take: 5 },
      strategyProfile: true,
    },
  });
  if (!full) return null;

  const versionId = full.activeVersionId ?? full.versions[0]?.id;
  if (!versionId) return null;
  const version =
    full.versions.find((v) => v.id === versionId) ??
    (await prisma.agentVersion.findUniqueOrThrow({ where: { id: versionId } }));
  const config = agentVersionConfigSchema.parse(version.configJson);
  const profitUsd = (input.metrics.meanReturnPct / 100) * config.maxNotionalUsd;
  const profitVolumeUsd = Math.max(0, profitUsd);
  const hitRate = Math.min(1, Math.max(0, input.metrics.winRate));
  const decisionCount = input.metrics.paths;
  const score = computeAgentScore({ hitRate, profitVolumeUsd, decisionCount });
  const now = new Date();
  const idempotencyKey = outcomeIdempotencyKey({
    metricMode: "backtest",
    simulationRunId: input.simulationRunId,
  });

  await prisma.agentTradeOutcome.upsert({
    where: { idempotencyKey },
    create: {
      workspaceId: input.workspaceId,
      agentId: full.id,
      agentVersionId: versionId,
      metricMode: "backtest",
      symbol: config.symbols[0] ?? "PORTFOLIO",
      side: "buy",
      decisionAt: now,
      resolvedAt: now,
      hit: profitUsd > 0,
      pnlUsd: profitUsd,
      notionalUsd: config.maxNotionalUsd,
      simulationRunId: input.simulationRunId,
      idempotencyKey,
    },
    update: {
      hit: profitUsd > 0,
      pnlUsd: profitUsd,
      notionalUsd: config.maxNotionalUsd,
      resolvedAt: now,
    },
  });

  const snapshots = [];
  for (const window of METRIC_WINDOWS) {
    const row = await prisma.agentMetricSnapshot.upsert({
      where: {
        agentId_metricMode_window_scopeKey: {
          agentId: full.id,
          metricMode: "backtest",
          window,
          scopeKey: "",
        },
      },
      create: {
        agentId: full.id,
        agentVersionId: null,
        scopeKey: "",
        metricMode: "backtest",
        window,
        hitRate,
        profitUsd,
        profitVolumeUsd,
        tradeCount: decisionCount,
        decisionCount,
        maxDrawdownPct: input.metrics.maxDrawdownPct ?? null,
        score,
        scoreFormulaVersion: SCORE_FORMULA_VERSION,
        unit: "simulated",
        sourceWatermark: now,
        computedAt: now,
      },
      update: {
        hitRate,
        profitUsd,
        profitVolumeUsd,
        tradeCount: decisionCount,
        decisionCount,
        maxDrawdownPct: input.metrics.maxDrawdownPct ?? null,
        score,
        scoreFormulaVersion: SCORE_FORMULA_VERSION,
        unit: "simulated",
        sourceWatermark: now,
        computedAt: now,
      },
    });
    snapshots.push(row);
  }
  return snapshots;
}

export { botModeToMetricMode };
