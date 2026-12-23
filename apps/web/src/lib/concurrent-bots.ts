import type { Prisma, PrismaClient } from "@alphabot/db";
import { prisma } from "./prisma";

/** Product ceiling: concurrent quants trading at once (R5). */
export const MAX_CONCURRENT_QUANTS = 20;

type Tx = Prisma.TransactionClient | PrismaClient;

export async function countRunningBots(workspaceId: string, tx: Tx = prisma): Promise<number> {
  return tx.botInstance.count({
    where: { workspaceId, status: "running" },
  });
}

/**
 * Ensure a BotInstance row exists for this agent (1:1). Does not start it.
 */
export async function ensureBotForAgent(
  tx: Tx,
  input: {
    workspaceId: string;
    agentId: string;
    strategyProfileId: string | null;
    agentVersionId: string | null;
  },
) {
  const existing = await tx.botInstance.findFirst({
    where: {
      OR: [
        { agentId: input.agentId },
        // Legacy: single workspace bot bound to this version/profile
        {
          workspaceId: input.workspaceId,
          agentId: null,
          ...(input.agentVersionId ? { agentVersionId: input.agentVersionId } : {}),
        },
      ],
    },
    orderBy: { createdAt: "asc" },
  });

  if (existing) {
    return tx.botInstance.update({
      where: { id: existing.id },
      data: {
        agentId: input.agentId,
        strategyProfileId: input.strategyProfileId,
        agentVersionId: input.agentVersionId,
      },
    });
  }

  return tx.botInstance.create({
    data: {
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      strategyProfileId: input.strategyProfileId,
      agentVersionId: input.agentVersionId,
      status: "stopped",
    },
  });
}

export async function startBotForAgent(input: {
  workspaceId: string;
  agentId: string;
  userId: string;
  killSwitch?: boolean;
}): Promise<
  | { ok: true; bot: { id: string; status: string; agentId: string | null } }
  | { ok: false; error: string; status: number }
> {
  if (input.killSwitch) {
    return { ok: false, error: "Turn off the kill switch first.", status: 409 };
  }

  const pendingHr = await prisma.committeeHrProposal.findFirst({
    where: {
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      status: "pending",
      action: { in: ["fire", "modify"] },
    },
    select: { id: true, action: true },
  });
  if (pendingHr) {
    return {
      ok: false,
      error: `HR ${pendingHr.action} proposal awaits Board President clearance before trading resumes.`,
      status: 409,
    };
  }

  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, workspaceId: input.workspaceId, archivedAt: null },
    include: {
      strategyProfile: true,
      activeVersion: true,
    },
  });
  if (!agent) return { ok: false, error: "Not found", status: 404 };
  if (!agent.activeVersionId || !agent.activeVersion) {
    return { ok: false, error: "Activate a version before starting this quant.", status: 409 };
  }

  const profile =
    agent.strategyProfile ??
    (await prisma.strategyProfile.findFirst({
      where: { workspaceId: input.workspaceId, agentId: agent.id },
    }));
  if (!profile) {
    return { ok: false, error: "Quant has no strategy profile.", status: 409 };
  }

  const bot = await ensureBotForAgent(prisma, {
    workspaceId: input.workspaceId,
    agentId: agent.id,
    strategyProfileId: profile.id,
    agentVersionId: agent.activeVersionId,
  });

  if (bot.status === "running") {
    return { ok: true, bot };
  }

  const running = await countRunningBots(input.workspaceId);
  if (running >= MAX_CONCURRENT_QUANTS) {
    return {
      ok: false,
      error: `At most ${MAX_CONCURRENT_QUANTS} quants can trade at once. Stop one before starting another.`,
      status: 409,
    };
  }

  // Arm profile without disarming other concurrent quants.
  await prisma.strategyProfile.update({
    where: { id: profile.id },
    data: {
      isActive: true,
      configJson: agent.activeVersion.configJson as Prisma.InputJsonValue,
      name: agent.displayName,
    },
  });

  const updated = await prisma.botInstance.update({
    where: { id: bot.id },
    data: {
      status: "running",
      agentId: agent.id,
      strategyProfileId: profile.id,
      agentVersionId: agent.activeVersionId,
    },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "bot_start",
      metaJson: { agentId: agent.id, botInstanceId: updated.id },
    },
  });

  return { ok: true, bot: updated };
}

export async function stopBotForAgent(input: {
  workspaceId: string;
  agentId: string;
  userId: string;
}): Promise<
  | { ok: true; bot: { id: string; status: string; agentId: string | null } | null }
  | { ok: false; error: string; status: number }
> {
  const bot = await prisma.botInstance.findFirst({
    where: {
      workspaceId: input.workspaceId,
      OR: [{ agentId: input.agentId }, { agentVersion: { agentId: input.agentId } }],
    },
    orderBy: { createdAt: "asc" },
  });
  if (!bot) return { ok: true, bot: null };

  const updated = await prisma.botInstance.update({
    where: { id: bot.id },
    data: { status: "stopped", agentId: input.agentId },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "bot_stop",
      metaJson: { agentId: input.agentId, botInstanceId: updated.id },
    },
  });

  return { ok: true, bot: updated };
}

/**
 * Pause a quant into exit-only mode: no new buys, held shares remain monitored and exits still work.
 * Distinct from stopBotForAgent ("stopped"), which halts all ticking and execution.
 */
export async function pauseBotForAgent(input: {
  workspaceId: string;
  agentId: string;
  userId: string;
}): Promise<
  | { ok: true; bot: { id: string; status: string; agentId: string | null } | null }
  | { ok: false; error: string; status: number }
> {
  const bot = await prisma.botInstance.findFirst({
    where: {
      workspaceId: input.workspaceId,
      OR: [{ agentId: input.agentId }, { agentVersion: { agentId: input.agentId } }],
    },
    orderBy: { createdAt: "asc" },
  });
  if (!bot) return { ok: true, bot: null };
  // Never wake a fully stopped bot into paused mode.
  if (bot.status === "stopped") return { ok: true, bot };

  const updated = await prisma.botInstance.update({
    where: { id: bot.id },
    data: { status: "paused", agentId: input.agentId },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "bot_pause",
      metaJson: { agentId: input.agentId, botInstanceId: updated.id },
    },
  });

  return { ok: true, bot: updated };
}
