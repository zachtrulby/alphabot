import { createHash } from "node:crypto";
import {
  SCORE_FORMULA_VERSION,
  agentVersionConfigSchema,
  assertMetricModeForBotMode,
  botModeToMetricMode,
  computeAgentScore,
  strategyProfileSchema,
  summarizeLedgerOutcomes,
  type BotMode,
  type MetricMode,
  type MetricWindow,
} from "@alphabot/core-domain";
import type { PrismaClient } from "@alphabot/db";
import { outcomeHit, scoreBacktestMetrics, shadowMarkPnl } from "@alphabot/quant";

const WINDOWS = ["all", "7d", "30d", "budget_period"] as const;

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

function outcomeKey(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

export type AgentRef = { agentId: string; agentVersionId: string };

/** Lazy backfill StrategyProfile → Agent + AgentVersion. */
export async function ensureAgentForProfile(
  prisma: PrismaClient,
  workspaceId: string,
  strategyProfileId: string,
): Promise<AgentRef | null> {
  const profile = await prisma.strategyProfile.findFirst({
    where: { id: strategyProfileId, workspaceId },
  });
  if (!profile) return null;

  if (profile.agentId) {
    const agent = await prisma.agent.findUnique({
      where: { id: profile.agentId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    const versionId = agent?.activeVersionId ?? agent?.versions[0]?.id;
    if (agent && versionId) return { agentId: agent.id, agentVersionId: versionId };
  }

  const config = strategyProfileSchema.parse(profile.configJson);
  const baseSlug = slugify(profile.name);
  let slug = baseSlug;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? baseSlug : `${baseSlug}-${i + 1}`;
    const clash = await prisma.agent.findFirst({
      where: { workspaceId, slug: candidate },
      select: { id: true },
    });
    if (!clash) {
      slug = candidate;
      break;
    }
  }
  const agent = await prisma.agent.create({
    data: { workspaceId, slug, displayName: profile.name, origin: "custom" },
  });
  const version = await prisma.agentVersion.create({
    data: {
      agentId: agent.id,
      version: 1,
      configJson: config,
      configHash: hashConfig(config),
      changeSummary: "Backfilled from StrategyProfile",
      createdBy: "system",
    },
  });
  await prisma.agent.update({
    where: { id: agent.id },
    data: { activeVersionId: profile.isActive ? version.id : version.id },
  });
  await prisma.strategyProfile.update({
    where: { id: profile.id },
    data: { agentId: agent.id },
  });
  return { agentId: agent.id, agentVersionId: version.id };
}

export async function resolveActiveAgent(
  prisma: PrismaClient,
  workspaceId: string,
): Promise<AgentRef | null> {
  const profile = await prisma.strategyProfile.findFirst({
    where: { workspaceId, isActive: true },
  });
  if (!profile) return null;
  return ensureAgentForProfile(prisma, workspaceId, profile.id);
}

function windowStart(window: MetricWindow, budgetStartedAt: Date | null, now = new Date()): Date | null {
  if (window === "7d") return new Date(now.getTime() - 7 * 86_400_000);
  if (window === "30d") return new Date(now.getTime() - 30 * 86_400_000);
  if (window === "budget_period") return budgetStartedAt;
  return null;
}

async function upsertSnapshot(
  prisma: PrismaClient,
  input: {
    agentId: string;
    agentVersionId: string | null;
    scopeKey: string;
    metricMode: MetricMode;
    window: (typeof WINDOWS)[number];
    summary: ReturnType<typeof summarizeLedgerOutcomes>;
    unit: string;
    watermark: Date | null;
    now: Date;
  },
) {
  await prisma.agentMetricSnapshot.upsert({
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

/** Rebuild agent-level + version-scoped snapshots for one mode from the ledger. */
export async function refreshModeSnapshots(
  prisma: PrismaClient,
  input: { workspaceId: string; agentId: string; metricMode: MetricMode },
) {
  const ws = await prisma.workspace.findUnique({ where: { id: input.workspaceId } });
  const now = new Date();
  const unit = input.metricMode === "backtest" ? "simulated" : "usd";

  for (const window of WINDOWS) {
    const since = windowStart(window, ws?.budgetStartedAt ?? null, now);
    const outcomes = (
      await prisma.agentTradeOutcome.findMany({
        where: {
          agentId: input.agentId,
          workspaceId: input.workspaceId,
          metricMode: input.metricMode,
          ...(since ? { resolvedAt: { gte: since } } : {}),
        },
        orderBy: { resolvedAt: "asc" },
      })
    ).filter((o) => {
      const pnl = Math.abs(Number(o.pnlUsd));
      if (o.side === "hold" || o.side === "buy") return pnl > 1e-9;
      return true;
    });
    const summary = summarizeLedgerOutcomes(
      outcomes.map((o) => ({ side: o.side, hit: o.hit, pnlUsd: Number(o.pnlUsd) })),
    );
    const watermark = outcomes.at(-1)?.resolvedAt ?? null;
    await upsertSnapshot(prisma, {
      agentId: input.agentId,
      agentVersionId: null,
      scopeKey: "",
      metricMode: input.metricMode,
      window,
      summary,
      unit,
      watermark,
      now,
    });

    const byVersion = new Map<string, typeof outcomes>();
    for (const o of outcomes) {
      const list = byVersion.get(o.agentVersionId) ?? [];
      list.push(o);
      byVersion.set(o.agentVersionId, list);
    }
    for (const [versionId, versionOutcomes] of byVersion) {
      const versionSummary = summarizeLedgerOutcomes(
        versionOutcomes.map((o) => ({ side: o.side, hit: o.hit, pnlUsd: Number(o.pnlUsd) })),
      );
      await upsertSnapshot(prisma, {
        agentId: input.agentId,
        agentVersionId: versionId,
        scopeKey: versionId,
        metricMode: input.metricMode,
        window,
        summary: versionSummary,
        unit,
        watermark: versionOutcomes.at(-1)?.resolvedAt ?? null,
        now,
      });
    }
  }
}

export async function recordRealizedOutcome(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    agent: AgentRef;
    metricMode: MetricMode;
    botMode?: BotMode;
    symbol: string;
    /** buy | sell | hold (hold = decision with no fill; Floor tape POC). */
    side: "buy" | "sell" | "hold";
    pnlUsd: number;
    notionalUsd: number;
    decisionAt?: Date;
    resolvedAt?: Date;
    orderIntentId?: string;
    brokerOrderId?: string;
    botRunId?: string;
    simulationRunId?: string;
    idempotencyParts: string[];
  },
) {
  if (input.botMode && !assertMetricModeForBotMode(input.botMode, input.metricMode)) {
    throw new Error(`mode isolation: botMode=${input.botMode} cannot write metricMode=${input.metricMode}`);
  }
  const resolvedAt = input.resolvedAt ?? new Date();
  const decisionAt = input.decisionAt ?? resolvedAt;
  const hit = outcomeHit(input.pnlUsd);
  const idempotencyKey = outcomeKey([input.metricMode, ...input.idempotencyParts]);

  await prisma.agentTradeOutcome.upsert({
    where: { idempotencyKey },
    create: {
      workspaceId: input.workspaceId,
      agentId: input.agent.agentId,
      agentVersionId: input.agent.agentVersionId,
      metricMode: input.metricMode,
      symbol: input.symbol,
      side: input.side,
      decisionAt,
      resolvedAt,
      hit,
      pnlUsd: input.pnlUsd,
      notionalUsd: Math.max(input.notionalUsd, 1e-8),
      orderIntentId: input.orderIntentId,
      brokerOrderId: input.brokerOrderId,
      botRunId: input.botRunId,
      simulationRunId: input.simulationRunId,
      idempotencyKey,
    },
    update: {},
  });

  await refreshModeSnapshots(prisma, {
    workspaceId: input.workspaceId,
    agentId: input.agent.agentId,
    metricMode: input.metricMode,
  });
}

/** Stable key for the open mark-to-market row (one per agent×symbol in paper). */
export function paperMarkIdempotencyKey(agentId: string, symbol: string): string {
  return outcomeKey(["paper", "mtm", agentId, symbol]);
}

/**
 * Upsert open-lot unrealized PnL so Floor/Desk totals move between fills.
 * Replaces the prior POC that wrote a fresh $0 hold every tick (hit-rate poison).
 */
export async function recordPaperMarkToMarket(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    agent: AgentRef;
    symbol: string;
    qty: number;
    avgPx: number;
    mid: number;
    botRunId?: string;
  },
) {
  const pnlUsd = input.qty * (input.mid - input.avgPx);
  const notionalUsd = Math.max(input.qty * input.mid, 1e-8);
  const now = new Date();
  const hit = outcomeHit(pnlUsd);
  const idempotencyKey = paperMarkIdempotencyKey(input.agent.agentId, input.symbol);

  await prisma.agentTradeOutcome.upsert({
    where: { idempotencyKey },
    create: {
      workspaceId: input.workspaceId,
      agentId: input.agent.agentId,
      agentVersionId: input.agent.agentVersionId,
      metricMode: "paper",
      symbol: input.symbol,
      side: "hold",
      decisionAt: now,
      resolvedAt: now,
      hit,
      pnlUsd,
      notionalUsd,
      botRunId: input.botRunId,
      idempotencyKey,
    },
    update: {
      agentVersionId: input.agent.agentVersionId,
      pnlUsd,
      notionalUsd,
      hit,
      resolvedAt: now,
      botRunId: input.botRunId,
    },
  });

  await refreshModeSnapshots(prisma, {
    workspaceId: input.workspaceId,
    agentId: input.agent.agentId,
    metricMode: "paper",
  });
}

/** Drop the standing MTM row when the paper lot is fully (or partially last) closed. */
export async function clearPaperMarkToMarket(
  prisma: PrismaClient,
  input: { agentId: string; symbol: string },
) {
  await prisma.agentTradeOutcome.deleteMany({
    where: { idempotencyKey: paperMarkIdempotencyKey(input.agentId, input.symbol) },
  });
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
      sharpe?: number;
    };
  },
) {
  const agent = await ensureAgentForProfile(prisma, input.workspaceId, input.strategyProfileId);
  if (!agent) return;

  const version = await prisma.agentVersion.findUniqueOrThrow({ where: { id: agent.agentVersionId } });
  const config = agentVersionConfigSchema.parse(version.configJson);
  const scored = scoreBacktestMetrics(
    {
      winRate: input.metrics.winRate,
      meanReturnPct: input.metrics.meanReturnPct,
      paths: input.metrics.paths,
      maxDrawdownPct: input.metrics.maxDrawdownPct ?? 0,
      sharpe: input.metrics.sharpe ?? 0,
    },
    config.maxNotionalUsd,
  );
  const now = new Date();
  const key = outcomeKey(["backtest", input.simulationRunId]);

  await prisma.agentTradeOutcome.upsert({
    where: { idempotencyKey: key },
    create: {
      workspaceId: input.workspaceId,
      agentId: agent.agentId,
      agentVersionId: agent.agentVersionId,
      metricMode: "backtest",
      symbol: config.symbols[0] ?? "PORTFOLIO",
      side: "buy",
      decisionAt: now,
      resolvedAt: now,
      hit: scored.profitUsd > 0,
      pnlUsd: scored.profitUsd,
      notionalUsd: config.maxNotionalUsd,
      simulationRunId: input.simulationRunId,
      idempotencyKey: key,
    },
    update: {
      hit: scored.profitUsd > 0,
      pnlUsd: scored.profitUsd,
      notionalUsd: config.maxNotionalUsd,
      resolvedAt: now,
    },
  });

  for (const window of WINDOWS) {
    await prisma.agentMetricSnapshot.upsert({
      where: {
        agentId_metricMode_window_scopeKey: {
          agentId: agent.agentId,
          metricMode: "backtest",
          window,
          scopeKey: "",
        },
      },
      create: {
        agentId: agent.agentId,
        agentVersionId: null,
        scopeKey: "",
        metricMode: "backtest",
        window,
        hitRate: scored.hitRate,
        profitUsd: scored.profitUsd,
        profitVolumeUsd: scored.profitVolumeUsd,
        tradeCount: scored.tradeCount,
        decisionCount: scored.decisionCount,
        maxDrawdownPct: scored.maxDrawdownPct,
        score: scored.score,
        scoreFormulaVersion: SCORE_FORMULA_VERSION,
        unit: "simulated",
        sourceWatermark: now,
        computedAt: now,
      },
      update: {
        hitRate: scored.hitRate,
        profitUsd: scored.profitUsd,
        profitVolumeUsd: scored.profitVolumeUsd,
        tradeCount: scored.tradeCount,
        decisionCount: scored.decisionCount,
        maxDrawdownPct: scored.maxDrawdownPct,
        score: scored.score,
        scoreFormulaVersion: SCORE_FORMULA_VERSION,
        unit: "simulated",
        sourceWatermark: now,
        computedAt: now,
      },
    });
  }
}

export async function openShadowLot(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    agent: AgentRef;
    symbol: string;
    side: "buy" | "sell";
    notionalUsd: number;
    entryPx: number;
    botRunId?: string;
    orderIntentId?: string;
  },
) {
  return prisma.shadowOpenLot.create({
    data: {
      workspaceId: input.workspaceId,
      agentId: input.agent.agentId,
      agentVersionId: input.agent.agentVersionId,
      symbol: input.symbol,
      side: input.side,
      notionalUsd: input.notionalUsd,
      entryPx: input.entryPx,
      botRunId: input.botRunId,
      orderIntentId: input.orderIntentId,
    },
  });
}

/** Resolve open shadow lots for a symbol at mid, then optionally open a new lot. */
export async function resolveShadowLotsAndOpen(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    symbol: string;
    mid: number;
    botRunId: string;
    next?: { side: "buy" | "sell"; notionalUsd: number };
  },
) {
  const agent = await resolveActiveAgent(prisma, input.workspaceId);
  if (!agent) return;

  const openLots = await prisma.shadowOpenLot.findMany({
    where: { workspaceId: input.workspaceId, symbol: input.symbol },
    orderBy: { openedAt: "asc" },
  });

  for (const lot of openLots) {
    const pnlUsd = shadowMarkPnl({
      side: lot.side as "buy" | "sell",
      notionalUsd: Number(lot.notionalUsd),
      entryPx: Number(lot.entryPx),
      exitPx: input.mid,
    });
    await recordRealizedOutcome(prisma, {
      workspaceId: input.workspaceId,
      agent: { agentId: lot.agentId, agentVersionId: lot.agentVersionId },
      metricMode: "shadow",
      botMode: "live_shadow",
      symbol: lot.symbol,
      side: lot.side as "buy" | "sell",
      pnlUsd,
      notionalUsd: Number(lot.notionalUsd),
      decisionAt: lot.openedAt,
      botRunId: input.botRunId,
      orderIntentId: lot.orderIntentId ?? undefined,
      idempotencyParts: ["shadow", lot.id],
    });
    await prisma.shadowOpenLot.delete({ where: { id: lot.id } });
  }

  if (input.next && input.next.notionalUsd > 0) {
    await openShadowLot(prisma, {
      workspaceId: input.workspaceId,
      agent,
      symbol: input.symbol,
      side: input.next.side,
      notionalUsd: input.next.notionalUsd,
      entryPx: input.mid,
      botRunId: input.botRunId,
    });
  }
}

export { botModeToMetricMode, computeAgentScore };
