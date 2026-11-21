import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const target = await prisma.strategyProfile.findFirst({
    where: { id, workspaceId: ws.id },
  });
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.$transaction([
    prisma.strategyProfile.updateMany({
      where: { workspaceId: ws.id },
      data: { isActive: false },
    }),
    prisma.strategyProfile.update({
      where: { id: target.id },
      data: { isActive: true },
    }),
  ]);
  return NextResponse.json({ ok: true, activeId: id });
}
