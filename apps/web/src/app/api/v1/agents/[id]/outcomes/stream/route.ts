import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { metricModeSchema } from "@alphabot/core-domain";
import { isLedgerOutcome } from "@/lib/outcomes";
import { TapeSendTracker, tapePnlPct } from "@/lib/trade-tape";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** SSE trade tape for a quant — polls outcomes and emits snapshots when the ledger changes. */
export async function GET(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return new Response("Unauthorized", { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return new Response("Feature disabled", { status: 404 });
  }

  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id }, select: { id: true } });
  if (!agent) return new Response("Not found", { status: 404 });

  const url = new URL(req.url);
  const modeRaw = url.searchParams.get("mode");
  const modeParsed = modeRaw ? metricModeSchema.safeParse(modeRaw) : null;
  const mode = modeParsed?.success ? modeParsed.data : undefined;

  const encoder = new TextEncoder();
  let closed = false;
  const tracker = new TapeSendTracker();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const tick = async () => {
        if (closed) return;
        try {
          const rows = (
            await prisma.agentTradeOutcome.findMany({
              where: {
                agentId: id,
                workspaceId: ws.id,
                ...(mode ? { metricMode: mode } : {}),
              },
              orderBy: [{ resolvedAt: "desc" }, { id: "desc" }],
              take: 80,
            })
          )
            .filter((o) => isLedgerOutcome({ side: o.side, pnlUsd: o.pnlUsd }))
            .slice(0, 40);
          // Include pnl so standing MTM upserts refresh the tape without a new row id.
          const sig = rows.map((r) => `${r.id}:${r.pnlUsd}:${r.resolvedAt.toISOString()}`).join("|");
          if (!tracker.shouldSend(sig)) {
            controller.enqueue(encoder.encode(`: ping\n\n`));
            return;
          }
          send("tape", {
            outcomes: rows.map((o) => ({
              id: o.id,
              agentVersionId: o.agentVersionId,
              metricMode: o.metricMode,
              symbol: o.symbol,
              side: o.side,
              decisionAt: o.decisionAt.toISOString(),
              resolvedAt: o.resolvedAt.toISOString(),
              hit: o.hit,
              pnlUsd: Number(o.pnlUsd),
              notionalUsd: Number(o.notionalUsd),
              pnlPct: tapePnlPct(Number(o.pnlUsd), Number(o.notionalUsd)),
              orderIntentId: o.orderIntentId,
              brokerOrderId: o.brokerOrderId,
              botRunId: o.botRunId,
            })),
          });
        } catch {
          if (!closed) controller.enqueue(encoder.encode(`: error\n\n`));
        }
      };

      void tick();
      timer = setInterval(() => void tick(), 2000);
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
