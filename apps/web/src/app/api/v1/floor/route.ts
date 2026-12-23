import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  isGamifiedAgentsEnabled,
  lazyBackfillAgentsFromProfiles,
  serializeSnapshot,
  serializeVersion,
} from "@/lib/agents";
import { MAX_CONCURRENT_QUANTS, countRunningBots } from "@/lib/concurrent-bots";
import {
  FLOOR_PROGRESSION_OUTCOME_LIMIT,
  buildAgentProgressionSummary,
  progressionModeForBotMode,
} from "@/lib/progression";
import {
  buildLiveScanFromRun,
  isFloorLedgerRow,
  latestRunByAgent,
  mergeTapePeekWithLiveScan,
  type FloorTapePeek,
} from "@/lib/floor-live-scan";

/** Floor aggregate: quants + per-card runtime, tape peek, live scan, spark. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  await lazyBackfillAgentsFromProfiles(ws.id);

  // Paper and live ledgers stay separate: sparks, tape peek and PnL use only the workspace's current mode.
  const ledgerMode = progressionModeForBotMode(ws.botMode);

  const [agents, bots, runningCount, pendingHr] = await Promise.all([
    prisma.agent.findMany({
      where: { workspaceId: ws.id, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      include: {
        activeVersion: true,
        strategyProfile: { select: { id: true, isActive: true } },
        metricSnapshots: { where: { scopeKey: "", window: "30d" } },
        tradeOutcomes: {
          where: { metricMode: ledgerMode },
          orderBy: { resolvedAt: "desc" },
          take: FLOOR_PROGRESSION_OUTCOME_LIMIT,
          select: {
            id: true,
            symbol: true,
            side: true,
            hit: true,
            pnlUsd: true,
            resolvedAt: true,
            metricMode: true,
          },
        },
      },
    }),
    prisma.botInstance.findMany({ where: { workspaceId: ws.id } }),
    countRunningBots(ws.id),
    prisma.committeeHrProposal.findMany({
      where: { workspaceId: ws.id, status: "pending", agentId: { not: null } },
      select: { agentId: true, action: true, id: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const agentIds = agents.map((a) => a.id);
  const recentRuns =
    agentIds.length === 0
      ? []
      : await prisma.botRun.findMany({
          where: { workspaceId: ws.id, agentId: { in: agentIds } },
          orderBy: { createdAt: "desc" },
          take: Math.min(agentIds.length * 4, 80),
          select: {
            id: true,
            agentId: true,
            symbol: true,
            status: true,
            createdAt: true,
            completedAt: true,
            cards: {
              where: { cardType: { in: ["Signal", "ErrorOrReject"] } },
              orderBy: { createdAt: "desc" },
              take: 2,
              select: {
                id: true,
                cardType: true,
                title: true,
                summary: true,
                createdAt: true,
              },
            },
          },
        });
  const runByAgent = latestRunByAgent(recentRuns);

  const pendingHrByAgent = new Map<string, { action: string; proposalId: string }>();
  for (const p of pendingHr) {
    if (p.agentId && !pendingHrByAgent.has(p.agentId)) {
      pendingHrByAgent.set(p.agentId, { action: p.action, proposalId: p.id });
    }
  }

  const botByAgent = new Map<string, (typeof bots)[number]>();
  for (const b of bots) {
    if (b.agentId) botByAgent.set(b.agentId, b);
  }
  // Legacy: bind orphan bots via agentVersion → agent
  for (const b of bots) {
    if (b.agentId || !b.agentVersionId) continue;
    const ver = await prisma.agentVersion.findUnique({
      where: { id: b.agentVersionId },
      select: { agentId: true },
    });
    if (ver && !botByAgent.has(ver.agentId)) botByAgent.set(ver.agentId, b);
  }

  const progressionMode = progressionModeForBotMode(ws.botMode);
  const nowMs = Date.now();

  return NextResponse.json({
    botMode: ws.botMode,
    tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
    runningCount,
    maxConcurrent: MAX_CONCURRENT_QUANTS,
    agents: agents.map((a) => {
      const bot = botByAgent.get(a.id) ?? null;
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const ledger = a.tradeOutcomes.filter(
        (o) => o.metricMode === ledgerMode && isFloorLedgerRow(o.side, Number(o.pnlUsd)),
      );
      // Closed / MTM ledger for spark + session PnL (exclude live-scan synthetic rows).
      const recent = ledger.slice(0, 40);
      const ledgerPeek: FloorTapePeek[] = recent.slice(0, 5).map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side,
        pnlUsd: Number(o.pnlUsd),
        resolvedAt: o.resolvedAt.toISOString(),
        metricMode: o.metricMode,
      }));
      const liveScan = buildLiveScanFromRun(runByAgent.get(a.id), nowMs);
      const peek = mergeTapePeekWithLiveScan(ledgerPeek, liveScan);
      // Spark: cumulative ledger PnL (realized sells + standing open MTM holds).
      let cum = 0;
      const spark = recent
        .slice()
        .reverse()
        .map((o) => {
          cum += Number(o.pnlUsd);
          return cum;
        });
      const sessionPnlUsd = ledger
        .filter((o) => o.resolvedAt >= dayStart)
        .reduce((s, o) => s + Number(o.pnlUsd), 0);
      const totalPnlUsd = ledger.reduce((s, o) => s + Number(o.pnlUsd), 0);
      const closedTradeCount = a.tradeOutcomes.filter(
        (o) => o.metricMode === ledgerMode && (o.side === "sell" || (o.side === "buy" && Math.abs(Number(o.pnlUsd)) > 1e-9)),
      ).length;
      const progression = buildAgentProgressionSummary({
        metricMode: progressionMode,
        outcomes: a.tradeOutcomes,
        snapshots: a.metricSnapshots,
        activeVersion: a.activeVersion
          ? { configHash: a.activeVersion.configHash, version: a.activeVersion.version }
          : null,
      });
      return {
        id: a.id,
        slug: a.slug,
        displayName: a.displayName,
        origin: a.origin,
        activeVersion: a.activeVersion ? serializeVersion(a.activeVersion) : null,
        strategyProfileId: a.strategyProfile?.id ?? null,
        /** Armed: profile marked active / ready to trade. */
        isActive: Boolean(a.strategyProfile?.isActive),
        botStatus: (bot?.status === "running" ? "running" : bot?.status === "paused" ? "paused" : "stopped") as
          | "running"
          | "paused"
          | "stopped",
        botInstanceId: bot?.id ?? null,
        pendingHr: pendingHrByAgent.get(a.id) ?? null,
        metrics: a.metricSnapshots.map(serializeSnapshot),
        tapePeek: peek,
        liveScan,
        closedTradeCount,
        spark,
        sessionPnlUsd,
        totalPnlUsd,
        progression,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      };
    }),
  });
}
