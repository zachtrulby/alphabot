import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const { runId } = await ctx.params;

  const run = await prisma.botRun.findFirst({
    where: { id: runId, workspaceId: ws.id },
    include: {
      cards: { orderBy: { createdAt: "asc" } },
      edges: true,
      agent: { select: { id: true, displayName: true, slug: true } },
      agentVersion: { select: { id: true, version: true } },
    },
  });

  if (!run) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({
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
}
