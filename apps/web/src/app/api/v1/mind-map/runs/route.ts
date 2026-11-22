import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const { searchParams } = new URL(req.url);
  const take = Math.min(50, Math.max(1, Number(searchParams.get("take")) || 30));
  const agentId = searchParams.get("agentId");
  const symbol = searchParams.get("symbol");

  const runs = await prisma.botRun.findMany({
    where: {
      workspaceId: ws.id,
      ...(agentId ? { agentId } : {}),
      ...(symbol ? { symbol } : {}),
    },
    orderBy: { createdAt: "desc" },
    take,
    include: {
      _count: { select: { cards: true, edges: true } },
      agent: { select: { id: true, displayName: true, slug: true } },
      agentVersion: { select: { id: true, version: true } },
    },
  });

  return NextResponse.json({
    runs: runs.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      status: r.status,
      createdAt: r.createdAt,
      completedAt: r.completedAt,
      metaJson: r.metaJson,
      agentId: r.agentId,
      agentVersionId: r.agentVersionId,
      agentDisplayName: r.agent?.displayName ?? null,
      agentSlug: r.agent?.slug ?? null,
      version: r.agentVersion?.version ?? null,
      cardCount: r._count.cards,
      edgeCount: r._count.edges,
    })),
  });
}
