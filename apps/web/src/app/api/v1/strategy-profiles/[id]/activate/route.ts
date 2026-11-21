import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { ensureAgentForProfile } from "@/lib/agents";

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

  // Compatibility: lazy-backfill Agent / AgentVersion and bind the bot instance.
  const agent = await ensureAgentForProfile(ws.id, target.id);
  if (agent) {
    const version =
      (agent.activeVersionId
        ? await prisma.agentVersion.findUnique({ where: { id: agent.activeVersionId } })
        : null) ??
      (await prisma.agentVersion.findFirst({
        where: { agentId: agent.id },
        orderBy: { version: "desc" },
      }));
    if (version) {
      await prisma.agent.update({
        where: { id: agent.id },
        data: { activeVersionId: version.id },
      });
      const bot = await prisma.botInstance.findFirst({
        where: { workspaceId: ws.id },
        orderBy: { createdAt: "asc" },
      });
      if (bot) {
        await prisma.botInstance.update({
          where: { id: bot.id },
          data: { strategyProfileId: target.id, agentVersionId: version.id },
        });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    activeId: id,
    agentId: agent?.id ?? null,
  });
}
