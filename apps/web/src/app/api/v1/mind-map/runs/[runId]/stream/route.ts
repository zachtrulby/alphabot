import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SSE live stream for a single BotRun — cards/edges as the worker appends them. */
export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }
  const ws = await getWorkspaceForUser(session.user.id);
  const { runId } = await ctx.params;

  const owned = await prisma.botRun.findFirst({
    where: { id: runId, workspaceId: ws.id },
    select: { id: true },
  });
  if (!owned) return new Response("Not found", { status: 404 });

  const encoder = new TextEncoder();
  let closed = false;
  let lastSig = "";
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
          const run = await prisma.botRun.findFirst({
            where: { id: runId, workspaceId: ws.id },
            include: {
              cards: { orderBy: { createdAt: "asc" } },
              edges: true,
              agent: { select: { id: true, displayName: true, slug: true } },
              agentVersion: { select: { id: true, version: true } },
            },
          });
          if (!run) {
            send("error", { error: "Not found" });
            return;
          }
          const sig = `${run.status}:${run.cards.length}:${run.edges.length}:${run.cards.at(-1)?.id ?? ""}`;
          if (sig === lastSig) {
            controller.enqueue(encoder.encode(`: ping\n\n`));
            return;
          }
          lastSig = sig;
          send("run", {
            run: {
              id: run.id,
              symbol: run.symbol,
              status: run.status,
              createdAt: run.createdAt,
              completedAt: run.completedAt,
              metaJson: run.metaJson,
              botInstanceId: run.botInstanceId,
              agentId: run.agentId,
              agentVersionId: run.agentVersionId,
              agentDisplayName: run.agent?.displayName ?? null,
              agentSlug: run.agent?.slug ?? null,
              version: run.agentVersion?.version ?? null,
            },
            cards: run.cards.map((c) => ({
              id: c.id,
              cardType: c.cardType,
              title: c.title,
              summary: c.summary,
              payloadJson: c.payloadJson,
              parentCardId: c.parentCardId,
              orderIntentId: c.orderIntentId,
              createdAt: c.createdAt,
            })),
            edges: run.edges.map((e) => ({
              id: e.id,
              fromCardId: e.fromCardId,
              toCardId: e.toCardId,
              kind: e.kind,
              weight: e.weight,
              label: e.label,
            })),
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
