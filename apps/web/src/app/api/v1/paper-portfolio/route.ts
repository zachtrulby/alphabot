import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } });
  if (!paper) {
    return NextResponse.json({ cashUsd: 100_000, positions: [] });
  }
  return NextResponse.json({
    cashUsd: Number(paper.cashUsd),
    positions: paper.positions,
  });
}
