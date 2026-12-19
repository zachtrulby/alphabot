import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { mapHqEventRows, parseHqHistorySearchParams, serializeHqEvents } from "@/lib/hq-api";
import type { Prisma } from "@alphabot/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SSE stream of HQ bus events — polls Postgres; never blocks the worker path. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return new Response("Unauthorized", { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return new Response("Feature disabled", { status: 404 });
  }

  const q = parseHqHistorySearchParams(new URL(req.url));
  let afterSeq = q.afterSeq ?? 0;
  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      send("meta", {
        botMode: ws.botMode,
        modeBanner: ws.botMode.startsWith("live") ? "live_trade_api" : "paper",
        workspaceId: ws.id,
      });

      const tick = async () => {
        if (closed) return;
        try {
          const where: Prisma.HqEventWhereInput = {
            workspaceId: ws.id,
            seq: { gt: BigInt(afterSeq) },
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
            take: 100,
          });
          if (rows.length === 0) {
            controller.enqueue(encoder.encode(`: ping\n\n`));
            return;
          }
          const events = mapHqEventRows(rows);
          afterSeq = events[events.length - 1]!.seq;
          send("hq", {
            events: serializeHqEvents(events),
            latestSeq: afterSeq,
            botMode: ws.botMode,
            modeBanner: ws.botMode.startsWith("live") ? "live_trade_api" : "paper",
          });
        } catch {
          if (!closed) controller.enqueue(encoder.encode(`: error\n\n`));
        }
      };

      void tick();
      timer = setInterval(() => void tick(), 1500);
    },
    cancel() {
      closed = true;
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
