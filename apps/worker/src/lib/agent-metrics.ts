import { createHash } from "node:crypto";
import {
  SCORE_FORMULA_VERSION,
  agentVersionConfigSchema,
  computeAgentScore,
  strategyProfileSchema,
} from "@alphabot/core-domain";
import type { PrismaClient } from "@alphabot/db";

const WINDOWS = ["all", "7d", "30d", "budget_period"] as const;

function idempotencyKey(simulationRunId: string): string {
  return createHash("sha256").update(`backtest|${simulationRunId}`).digest("hex");
}

function hashConfig(config: unknown): string {
  return createHash("sha256").update(JSON.stringify(config)).digest("hex");
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base.length > 0 ? base : "agent";
}

/** Ensure StrategyProfile has a linked Agent + version, then write backtest ledger + snapshots. */
export async function recordBacktestMetrics(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    strategyProfileId: string;
    simulationRunId: string;
    metrics: {
      winRate: number;
      meanReturnPct: number;
      paths: number;
      maxDrawdownPct?: number;
    };
  },
) {
  const profile = await prisma.strategyProfile.findFirst({
    where: { id: input.strategyProfileId, workspaceId: input.workspaceId },
  });
  if (!profile) return;

  let agentId = profile.agentId;
  let versionId: string | null = null;

  if (!agentId) {
    const config = strategyProfileSchema.parse(profile.configJson);
    const baseSlug = slugify(profile.name);
    let slug = baseSlug;
    for (let i = 0; i < 20; i++) {
      const candidate = i === 0 ? baseSlug : `${baseSlug}-${i + 1}`;
      const clash = await prisma.agent.findFirst({
        where: { workspaceId: input.workspaceId, slug: candidate },
        select: { id: true },
      });
      if (!clash) {
        slug = candidate;
        break;
      }
    }
    const agent = await prisma.agent.create({
      data: {
        workspaceId: input.workspaceId,
        slug,
        displayName: profile.name,
        origin: "custom",
      },
    });
    const version = await prisma.agentVersion.create({
      data: {
        agentId: agent.id,
        version: 1,
        configJson: config,
        configHash: hashConfig(config),
        changeSummary: "Backfilled from StrategyProfile (backtest)",
        createdBy: "system",
      },
    });
    await prisma.agent.update({
      where: { id: agent.id },
      data: { activeVersionId: profile.isActive ? version.id : null },
    });
    await prisma.strategyProfile.update({
      where: { id: profile.id },
      data: { agentId: agent.id },
    });
    agentId = agent.id;
    versionId = version.id;
  } else {
    const agent = await prisma.agent.findUnique({
      where: { id: agentId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    versionId = agent?.activeVersionId ?? agent?.versions[0]?.id ?? null;
  }

  if (!agentId || !versionId) return;

  const version = await prisma.agentVersion.findUniqueOrThrow({ where: { id: versionId } });
  const config = agentVersionConfigSchema.parse(version.configJson);
  const profitUsd = (input.metrics.meanReturnPct / 100) * config.maxNotionalUsd;
  const profitVolumeUsd = Math.max(0, profitUsd);
  const hitRate = Math.min(1, Math.max(0, input.metrics.winRate));
  const decisionCount = input.metrics.paths;
  const score = computeAgentScore({ hitRate, profitVolumeUsd, decisionCount });
  const now = new Date();
  const key = idempotencyKey(input.simulationRunId);

  await prisma.agentTradeOutcome.upsert({
    where: { idempotencyKey: key },
    create: {
      workspaceId: input.workspaceId,
      agentId,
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
      idempotencyKey: key,
    },
    update: {
      hit: profitUsd > 0,
      pnlUsd: profitUsd,
      notionalUsd: config.maxNotionalUsd,
      resolvedAt: now,
    },
  });

  for (const window of WINDOWS) {
    await prisma.agentMetricSnapshot.upsert({
      where: {
        agentId_metricMode_window_scopeKey: {
          agentId,
          metricMode: "backtest",
          window,
          scopeKey: "",
        },
      },
      create: {
        agentId,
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
  }
}
