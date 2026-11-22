import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled, serializeSnapshot } from "@/lib/agents";
import { serializeHrProposal, serializeTradingDecision } from "@/lib/committee";
import { serializeBoardReport } from "@/lib/board-reports";

/** Steering Committee aggregate: HR queue + trading evals + Arena-lite board. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const url = new URL(req.url);
  const hrStatus = url.searchParams.get("hrStatus") ?? "pending";
  const tradingStatus = url.searchParams.get("tradingStatus") ?? "open";
  const mode = url.searchParams.get("mode") ?? (ws.botMode.startsWith("live") ? "live" : "paper");

  const [hrProposals, tradingDecisions, snapshots, agents, boardReports] = await Promise.all([
    prisma.committeeHrProposal.findMany({
      where: {
        workspaceId: ws.id,
        ...(hrStatus === "all" ? {} : { status: hrStatus }),
      },
      include: { agent: { select: { id: true, displayName: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.committeeTradingDecision.findMany({
      where: {
        workspaceId: ws.id,
        ...(tradingStatus === "all" ? {} : { status: tradingStatus }),
      },
      include: { agent: { select: { id: true, displayName: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.agentMetricSnapshot.findMany({
      where: {
        scopeKey: "",
        metricMode: mode,
        window: "30d",
        agent: { workspaceId: ws.id, archivedAt: null },
      },
      include: {
        agent: {
          include: { activeVersion: true, strategyProfile: { select: { isActive: true } } },
        },
      },
      orderBy: [{ score: "desc" }, { profitUsd: "desc" }],
      take: 40,
    }),
    prisma.agent.findMany({
      where: { workspaceId: ws.id, archivedAt: null },
      select: { id: true, displayName: true },
      orderBy: { displayName: "asc" },
    }),
    prisma.boardReport.findMany({
      where: { workspaceId: ws.id, status: "sent" },
      orderBy: { sentAt: "desc" },
      take: 20,
    }),
  ]);

  const pendingHrByAgent = new Map<string, string>();
  for (const p of hrProposals) {
    if (p.status === "pending" && p.agentId && !pendingHrByAgent.has(p.agentId)) {
      pendingHrByAgent.set(p.agentId, p.action);
    }
  }
  // Also load any pending not in filtered list
  if (hrStatus !== "pending") {
    const pending = await prisma.committeeHrProposal.findMany({
      where: { workspaceId: ws.id, status: "pending", agentId: { not: null } },
      select: { agentId: true, action: true },
    });
    for (const p of pending) {
      if (p.agentId && !pendingHrByAgent.has(p.agentId)) {
        pendingHrByAgent.set(p.agentId, p.action);
      }
    }
  }

  const performance = snapshots.map((snap, i) => {
    const serialized = serializeSnapshot(snap);
    return {
      rank: serialized.eligibility === "ok" ? i + 1 : null,
      agentId: snap.agentId,
      displayName: snap.agent.displayName,
      version: snap.agent.activeVersion?.version ?? 0,
      isActive: Boolean(snap.agent.strategyProfile?.isActive),
      pendingHrAction: pendingHrByAgent.get(snap.agentId) ?? null,
      hitRate: serialized.hitRate,
      profitUsd: serialized.profitUsd,
      profitVolumeUsd: serialized.profitVolumeUsd,
      score: serialized.score,
      tradeCount: serialized.tradeCount,
      decisionCount: serialized.decisionCount,
      eligibility: serialized.eligibility,
    };
  });

  return NextResponse.json({
    presidentUserId: session.user.id,
    botMode: ws.botMode,
    metricMode: mode,
    hrProposals: hrProposals.map(serializeHrProposal),
    tradingDecisions: tradingDecisions.map(serializeTradingDecision),
    boardReports: boardReports.map(serializeBoardReport),
    performance,
    roster: agents,
    pendingHrCount: hrProposals.filter((p) => p.status === "pending").length,
    openTradingCount: tradingDecisions.filter((d) => d.status === "open").length,
  });
}
