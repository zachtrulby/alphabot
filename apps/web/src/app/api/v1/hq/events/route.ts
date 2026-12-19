import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { applyHqClientFilters, mapHqEventRows, parseHqHistorySearchParams, serializeHqEvents } from "@/lib/hq-api";
import type { Prisma } from "@alphabot/db";

/** Session/history query for Live HQ observation and Simulation Lab replay. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const q = parseHqHistorySearchParams(new URL(req.url));
  const where: Prisma.HqEventWhereInput = {
    workspaceId: ws.id,
    ...(q.afterSeq != null ? { seq: { gt: BigInt(q.afterSeq) } } : {}),
    ...(q.liveOnly ? { sessionId: null } : q.sessionId !== undefined ? { sessionId: q.sessionId } : {}),
    ...(q.unitId ? { unitId: q.unitId } : {}),
    ...(q.stage ? { stage: q.stage } : {}),
    ...(q.queueStatus ? { queueStatus: q.queueStatus } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.source ? { source: q.source } : {}),
  };

  const rows = await prisma.hqEvent.findMany({
    where,
    orderBy: { seq: "asc" },
    take: q.limit ?? 100,
  });

  let events = mapHqEventRows(rows);
  // Correlation filter is client-side only (not always indexed).
  if (q.correlationId) events = applyHqClientFilters(events, { correlationId: q.correlationId });

  const latestSeq = events.length > 0 ? events[events.length - 1]!.seq : q.afterSeq ?? 0;
  return NextResponse.json({
    botMode: ws.botMode,
    events: serializeHqEvents(events),
    latestSeq,
    modeBanner: ws.botMode.startsWith("live") ? "live_trade_api" : "paper",
  });
}
