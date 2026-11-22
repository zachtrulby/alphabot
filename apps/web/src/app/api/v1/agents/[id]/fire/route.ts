import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@alphabot/db";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  rationale: z.string().max(500).optional(),
});

/**
 * Fire = soft archive onto Wall of Legacies.
 * Stops this quant's BotInstance; recoverable via restore.
 */
export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const agent = await prisma.agent.findFirst({
    where: { id, workspaceId: ws.id },
    include: { strategyProfile: true, activeVersion: true },
  });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (agent.archivedAt) {
    return NextResponse.json({
      id: agent.id,
      archivedAt: agent.archivedAt.toISOString(),
      alreadyArchived: true,
    });
  }

  const wasActive = Boolean(agent.strategyProfile?.isActive);

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (agent.strategyProfile) {
      await tx.strategyProfile.update({
        where: { id: agent.strategyProfile.id },
        data: { isActive: false },
      });
    }

    await tx.botInstance.updateMany({
      where: {
        workspaceId: ws.id,
        OR: [
          { agentId: id },
          ...(agent.activeVersionId ? [{ agentVersionId: agent.activeVersionId }] : []),
        ],
      },
      data: { status: "stopped" },
    });

    await tx.agent.update({
      where: { id },
      data: { archivedAt: new Date() },
    });

    // President direct Fire supersedes open board HR proposals for this quant.
    await tx.committeeHrProposal.updateMany({
      where: { workspaceId: ws.id, agentId: id, status: "pending" },
      data: {
        status: "rejected",
        resolvedByUserId: session.user!.id,
        resolvedAt: new Date(),
        resolutionNote: "Superseded by Board President direct Fire",
      },
    });

    await tx.auditEvent.create({
      data: {
        userId: session.user!.id,
        action: "agent_fire",
        metaJson: {
          agentId: id,
          rationale: parsed.data.rationale ?? null,
          wasActive,
        },
      },
    });
  });

  const updated = await prisma.agent.findUniqueOrThrow({ where: { id } });
  return NextResponse.json({
    id: updated.id,
    displayName: updated.displayName,
    archivedAt: updated.archivedAt?.toISOString() ?? null,
  });
}
