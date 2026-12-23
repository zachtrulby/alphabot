import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/hq-status
 * Read-only status for the Trading HQ header (one Status button) and notices.
 * Never changes trading state. Unknown values are null.
 */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { killSwitch: true } });

  const [bots, agents, attentionIntents, attentionBroker, pendingHr, openTrading, reports] = await Promise.all([
    prisma.botInstance.findMany({ where: { workspaceId: ws.id }, select: { agentId: true, status: true } }),
    prisma.agent.findMany({ where: { workspaceId: ws.id, archivedAt: null }, select: { id: true, displayName: true } }),
    prisma.orderIntent.findMany({
      where: { workspaceId: ws.id, status: "needs_attention" },
      select: { id: true, symbol: true, side: true, updatedAt: true, policyReason: true },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    prisma.brokerOrder.findMany({
      where: { workspaceId: ws.id, status: "needs_attention" },
      select: { id: true, orderIntentId: true, symbol: true, side: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    prisma.committeeHrProposal.count({ where: { workspaceId: ws.id, status: "pending" } }),
    prisma.committeeTradingDecision.count({ where: { workspaceId: ws.id, status: "open" } }),
    prisma.boardReport.count({ where: { workspaceId: ws.id, status: "sent" } }),
  ]);

  const nameById = new Map(agents.map((a) => [a.id, a.displayName]));
  const statusByAgent = new Map<string, string>();
  for (const b of bots) if (b.agentId && nameById.has(b.agentId)) statusByAgent.set(b.agentId, b.status);
  const quants = agents.map((a) => ({ id: a.id, name: a.displayName, status: statusByAgent.get(a.id) ?? "stopped" }));

  const seen = new Set<string>();
  const needsAttention: { id: string; symbol: string; side: string; at: string; reason: string | null }[] = [];
  for (const i of attentionIntents) {
    seen.add(i.id);
    needsAttention.push({ id: i.id, symbol: i.symbol, side: i.side, at: i.updatedAt.toISOString(), reason: i.policyReason });
  }
  for (const b of attentionBroker) {
    if (seen.has(b.orderIntentId)) continue;
    seen.add(b.orderIntentId);
    needsAttention.push({ id: b.orderIntentId, symbol: b.symbol, side: b.side, at: b.updatedAt.toISOString(), reason: null });
  }

  let db: "up" | "down" = "up";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    db = "down";
  }

  return NextResponse.json({
    botMode: ws.botMode,
    killSwitch: user?.killSwitch ?? null,
    lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
    tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
    quants,
    runningCount: quants.filter((q) => q.status === "running").length,
    pausedCount: quants.filter((q) => q.status === "paused").length,
    needsAttention,
    pendingHrCount: pendingHr,
    openTradingCount: openTrading,
    boardReportsSent: reports,
    db,
    asOf: new Date().toISOString(),
  });
}

