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

  const runs = await prisma.botRun.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take,
    include: {
      _count: { select: { cards: true, edges: true } },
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
      cardCount: r._count.cards,
      edgeCount: r._count.edges,
    })),
  });
}
