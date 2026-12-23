import type { Prisma } from "@alphabot/db";
import {
  agentVersionConfigSchema,
  equityPresets,
  toUsEquityStrategyProfile,
} from "@alphabot/core-domain";
import { prisma } from "./prisma";
import { createAgentWithVersion, publishAgentVersion } from "./agents";
import { pauseBotForAgent, startBotForAgent } from "./concurrent-bots";
import { evaluateBoardImmediateApply } from "./committee-policy";

export { evaluateBoardImmediateApply } from "./committee-policy";

export const HR_ACTIONS = ["hire", "modify", "fire"] as const;
export type HrAction = (typeof HR_ACTIONS)[number];

export const TRADING_KINDS = ["pause", "resume", "note", "reduce_notional"] as const;
export type TradingKind = (typeof TRADING_KINDS)[number];

export function serializeHrProposal(p: {
  id: string;
  workspaceId: string;
  action: string;
  status: string;
  agentId: string | null;
  payloadJson: unknown;
  rationale: string | null;
  createdBy: string;
  resolvedByUserId: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  agent?: { id: string; displayName: string } | null;
}) {
  return {
    id: p.id,
    workspaceId: p.workspaceId,
    action: p.action,
    status: p.status,
    agentId: p.agentId,
    agentDisplayName: p.agent?.displayName ?? null,
    payload: p.payloadJson,
    rationale: p.rationale,
    createdBy: p.createdBy,
    resolvedByUserId: p.resolvedByUserId,
    resolvedAt: p.resolvedAt?.toISOString() ?? null,
    resolutionNote: p.resolutionNote,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function serializeTradingDecision(d: {
  id: string;
  workspaceId: string;
  agentId: string | null;
  kind: string;
  status: string;
  summary: string;
  detail: string | null;
  payloadJson: unknown;
  createdBy: string;
  appliedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  agent?: { id: string; displayName: string } | null;
}) {
  return {
    id: d.id,
    workspaceId: d.workspaceId,
    agentId: d.agentId,
    agentDisplayName: d.agent?.displayName ?? null,
    kind: d.kind,
    status: d.status,
    summary: d.summary,
    detail: d.detail,
    payload: d.payloadJson,
    createdBy: d.createdBy,
    appliedAt: d.appliedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

/** Pending Fire/Modify proposals pause the quant until President clears or rejects. */
export async function pauseAgentForPendingHr(workspaceId: string, agentId: string, userId: string) {
  await pauseBotForAgent({ workspaceId, agentId, userId });
}

/** Runtime gate: open Fire/Modify proposals block Start until President resolves. */
export async function findBlockingHrProposal(workspaceId: string, agentId: string) {
  return prisma.committeeHrProposal.findFirst({
    where: {
      workspaceId,
      agentId,
      status: "pending",
      action: { in: ["fire", "modify"] },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function executeHrProposal(input: {
  workspaceId: string;
  userId: string;
  proposalId: string;
}): Promise<{ ok: true; result: unknown } | { ok: false; error: string; status: number }> {
  const proposal = await prisma.committeeHrProposal.findFirst({
    where: { id: input.proposalId, workspaceId: input.workspaceId },
  });
  if (!proposal) return { ok: false, error: "Not found", status: 404 };
  if (proposal.status !== "pending") {
    return { ok: false, error: `Proposal is ${proposal.status}`, status: 409 };
  }

  const payload = (proposal.payloadJson ?? {}) as {
    displayName?: string;
    config?: unknown;
    changeSummary?: string;
  };

  let result: unknown = null;

  if (proposal.action === "hire") {
    const rawConfig = payload.config ?? {
      ...equityPresets.conservative,
      name: payload.displayName?.trim() || "Basic strategy",
    };
    const config = agentVersionConfigSchema.safeParse(rawConfig);
    if (!config.success) {
      return { ok: false, error: "Hire proposal missing valid config", status: 400 };
    }
    const equityConfig = toUsEquityStrategyProfile(config.data);
    const hirePayload = payload as {
      hitRate?: number;
      decisionCount?: number;
      sourceMetricMode?: string;
    };
    if (typeof hirePayload.hitRate === "number") {
      const { assertCandidateHireAllowed } = await import("./office-candidates");
      const gate = assertCandidateHireAllowed({
        hitRate: hirePayload.hitRate,
        decisionCount: hirePayload.decisionCount ?? 0,
        sourceMetricMode: hirePayload.sourceMetricMode,
      });
      if (!gate.ok) return { ok: false, error: gate.error, status: 403 };
    }
    const name = payload.displayName?.trim() || equityConfig.name || "Board hire";
    const created = await createAgentWithVersion({
      workspaceId: input.workspaceId,
      userId: input.userId,
      displayName: name,
      origin: "preset",
      config: equityConfig,
      changeSummary: payload.changeSummary ?? "Hired via Steering Committee (President cleared)",
      activate: true,
      createdBy: "system",
    });
    result = { agentId: created.agent.id, versionId: created.version.id };
  } else if (proposal.action === "modify") {
    if (!proposal.agentId) return { ok: false, error: "Modify proposal missing agentId", status: 400 };
    const agent = await prisma.agent.findFirst({
      where: { id: proposal.agentId, workspaceId: input.workspaceId, archivedAt: null },
      include: { activeVersion: true },
    });
    if (!agent) return { ok: false, error: "Agent not found", status: 404 };

    let nextConfig = payload.config;
    if (!nextConfig && agent.activeVersion) {
      const current = agentVersionConfigSchema.parse(agent.activeVersion.configJson);
      nextConfig = {
        ...current,
        maxNotionalUsd: Math.max(100, Math.floor(current.maxNotionalUsd * 0.75)),
        maxDailyOrders: Math.max(1, Math.floor(current.maxDailyOrders * 0.75)),
      };
    }
    const config = agentVersionConfigSchema.safeParse(nextConfig);
    if (!config.success) {
      return { ok: false, error: "Modify proposal missing valid config", status: 400 };
    }
    const version = await publishAgentVersion({
      workspaceId: input.workspaceId,
      userId: input.userId,
      agentId: proposal.agentId,
      config: config.data,
      changeSummary: payload.changeSummary ?? "Modified via Steering Committee (President cleared)",
      activate: true,
    });
    if (!version) return { ok: false, error: "Agent not found", status: 404 };
    if (payload.displayName?.trim()) {
      await prisma.agent.update({
        where: { id: proposal.agentId },
        data: { displayName: payload.displayName.trim() },
      });
    }
    result = { agentId: proposal.agentId, versionId: version.id };
  } else if (proposal.action === "fire") {
    if (!proposal.agentId) return { ok: false, error: "Fire proposal missing agentId", status: 400 };
    if (!proposal.rationale?.trim()) {
      return { ok: false, error: "Fire requires rationale", status: 400 };
    }
    const agent = await prisma.agent.findFirst({
      where: { id: proposal.agentId, workspaceId: input.workspaceId },
      include: { strategyProfile: true },
    });
    if (!agent) return { ok: false, error: "Agent not found", status: 404 };
    if (agent.archivedAt) {
      result = { agentId: agent.id, alreadyArchived: true };
    } else {
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        if (agent.strategyProfile) {
          await tx.strategyProfile.update({
            where: { id: agent.strategyProfile.id },
            data: { isActive: false },
          });
        }
        await tx.botInstance.updateMany({
          where: {
            workspaceId: input.workspaceId,
            OR: [
              { agentId: agent.id },
              ...(agent.activeVersionId ? [{ agentVersionId: agent.activeVersionId }] : []),
            ],
          },
          data: { status: "stopped" },
        });
        await tx.agent.update({
          where: { id: agent.id },
          data: { archivedAt: new Date() },
        });
        await tx.auditEvent.create({
          data: {
            userId: input.userId,
            action: "agent_fire",
            metaJson: {
              agentId: agent.id,
              rationale: proposal.rationale,
              via: "committee_hr_clear",
              proposalId: proposal.id,
            },
          },
        });
      });
      result = { agentId: agent.id, archived: true };
    }
  } else {
    return { ok: false, error: "Unknown action", status: 400 };
  }

  await prisma.committeeHrProposal.update({
    where: { id: proposal.id },
    data: {
      status: "executed",
      resolvedByUserId: input.userId,
      resolvedAt: new Date(),
      resolutionNote: "Cleared by Board President",
    },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "committee_hr_cleared",
      metaJson: {
        proposalId: proposal.id,
        action: proposal.action,
        result: result as Prisma.InputJsonValue,
      },
    },
  });

  return { ok: true, result };
}

export async function rejectHrProposal(input: {
  workspaceId: string;
  userId: string;
  proposalId: string;
  note?: string;
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const proposal = await prisma.committeeHrProposal.findFirst({
    where: { id: input.proposalId, workspaceId: input.workspaceId },
  });
  if (!proposal) return { ok: false, error: "Not found", status: 404 };
  if (proposal.status !== "pending") {
    return { ok: false, error: `Proposal is ${proposal.status}`, status: 409 };
  }

  await prisma.committeeHrProposal.update({
    where: { id: proposal.id },
    data: {
      status: "rejected",
      resolvedByUserId: input.userId,
      resolvedAt: new Date(),
      resolutionNote: input.note?.trim() || "Rejected by Board President",
    },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "committee_hr_rejected",
      metaJson: { proposalId: proposal.id, action: proposal.action },
    },
  });

  return { ok: true };
}

export async function applyTradingDecision(input: {
  workspaceId: string;
  userId: string;
  decisionId: string;
  /** Defaults to "board" (only pause and strict reduce_notional allowed). Risk-adding actions require "owner". */
  actor?: "board" | "owner";
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const actor = input.actor ?? "board";
  const decision = await prisma.committeeTradingDecision.findFirst({
    where: { id: input.decisionId, workspaceId: input.workspaceId },
  });
  if (!decision) return { ok: false, error: "Not found", status: 404 };
  if (decision.status !== "open") {
    return { ok: false, error: `Decision is ${decision.status}`, status: 409 };
  }

  const payload = (decision.payloadJson ?? {}) as { maxNotionalUsd?: number };

  if (decision.kind === "pause" && decision.agentId) {
    await pauseBotForAgent({
      workspaceId: input.workspaceId,
      agentId: decision.agentId,
      userId: input.userId,
    });
  } else if (decision.kind === "resume" && decision.agentId) {
    if (actor !== "owner") {
      return {
        ok: false,
        error: "Resume adds risk and requires owner approval; decision remains pending.",
        status: 403,
      };
    }
    const blocking = await findBlockingHrProposal(input.workspaceId, decision.agentId);
    if (blocking) {
      return {
        ok: false,
        error: "Cannot resume — HR proposal awaits Board President clearance.",
        status: 409,
      };
    }
    const user = await prisma.user.findUnique({ where: { id: input.userId } });
    const started = await startBotForAgent({
      workspaceId: input.workspaceId,
      agentId: decision.agentId,
      userId: input.userId,
      killSwitch: user?.killSwitch ?? false,
    });
    if (!started.ok) return { ok: false, error: started.error, status: started.status };
  } else if (decision.kind === "reduce_notional" && decision.agentId) {
    const agent = await prisma.agent.findFirst({
      where: { id: decision.agentId, workspaceId: input.workspaceId, archivedAt: null },
      include: { activeVersion: true },
    });
    if (!agent?.activeVersion) return { ok: false, error: "Agent has no active version", status: 409 };
    const config = agentVersionConfigSchema.parse(agent.activeVersion.configJson);
    const gate = evaluateBoardImmediateApply({
      kind: "reduce_notional",
      currentMaxNotionalUsd: config.maxNotionalUsd,
      requestedMaxNotionalUsd: payload.maxNotionalUsd ?? null,
    });
    if (!gate.allowed || gate.nextNotionalUsd == null) {
      return { ok: false, error: gate.allowed ? "Invalid reduction" : gate.reason, status: 403 };
    }
    await publishAgentVersion({
      workspaceId: input.workspaceId,
      userId: input.userId,
      agentId: agent.id,
      config: { ...config, maxNotionalUsd: gate.nextNotionalUsd },
      changeSummary: `Board trading decision: reduce notional to ${gate.nextNotionalUsd}`,
      activate: true,
    });
  } else if (actor !== "owner") {
    const gate = evaluateBoardImmediateApply({ kind: decision.kind });
    if (!gate.allowed) {
      return { ok: false, error: gate.reason, status: 403 };
    }
  }
  // kind === "note" — record only

  await prisma.committeeTradingDecision.update({
    where: { id: decision.id },
    data: { status: "applied", appliedAt: new Date() },
  });

  await prisma.auditEvent.create({
    data: {
      userId: input.userId,
      action: "committee_trading_applied",
      metaJson: { decisionId: decision.id, kind: decision.kind, agentId: decision.agentId },
    },
  });

  return { ok: true };
}
