import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

/** Restore a Fired quant from the Wall of Legacies onto the Floor (idle; not auto-activated). */
export async function POST(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id } });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!agent.archivedAt) {
    return NextResponse.json({
      id: agent.id,
      archivedAt: null,
      alreadyActive: true,
    });
  }

  const updated = await prisma.agent.update({
    where: { id },
    data: { archivedAt: null },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "agent_restore",
      metaJson: { agentId: id },
    },
  });

  return NextResponse.json({
    id: updated.id,
    displayName: updated.displayName,
    archivedAt: null,
  });
}
