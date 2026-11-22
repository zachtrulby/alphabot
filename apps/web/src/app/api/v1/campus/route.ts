import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { MAX_CONCURRENT_QUANTS, countRunningBots } from "@/lib/concurrent-bots";

/** Lightweight peeks for campus zone plaques — not a full dashboard. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const [runningCount, pendingHr, quantCount, legacyCount, sentReports] = await Promise.all([
    countRunningBots(ws.id),
    prisma.committeeHrProposal.count({
      where: { workspaceId: ws.id, status: "pending" },
    }),
    prisma.agent.count({ where: { workspaceId: ws.id, archivedAt: null } }),
    prisma.agent.count({ where: { workspaceId: ws.id, archivedAt: { not: null } } }),
    prisma.boardReport.count({ where: { workspaceId: ws.id, status: "sent" } }),
  ]);

  return NextResponse.json({
    botMode: ws.botMode,
    runningCount,
    maxConcurrent: MAX_CONCURRENT_QUANTS,
    pendingHrCount: pendingHr,
    quantCount,
    legacyCount,
    sentReportCount: sentReports,
  });
}
