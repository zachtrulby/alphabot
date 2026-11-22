import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { agentVersionConfigSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import {
  HR_ACTIONS,
  pauseAgentForPendingHr,
  serializeHrProposal,
} from "@/lib/committee";

const createSchema = z.object({
  action: z.enum(HR_ACTIONS),
  agentId: z.string().min(1).optional(),
  rationale: z.string().max(2000).optional(),
  displayName: z.string().min(1).max(80).optional(),
  config: agentVersionConfigSchema.optional(),
  changeSummary: z.string().max(500).optional(),
});

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const status = new URL(req.url).searchParams.get("status") ?? "pending";
  const rows = await prisma.committeeHrProposal.findMany({
    where: {
      workspaceId: ws.id,
      ...(status === "all" ? {} : { status }),
    },
    include: { agent: { select: { id: true, displayName: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ proposals: rows.map(serializeHrProposal) });
}

/**
 * Board proposes Hire / Modify / Fire — never executes.
 * Fire requires rationale. Fire/Modify pause the quant pending President clear.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const { action, agentId, rationale, displayName, config, changeSummary } = parsed.data;

  if (action === "fire") {
    if (!agentId) return NextResponse.json({ error: "Fire requires agentId" }, { status: 400 });
    if (!rationale?.trim()) {
      return NextResponse.json({ error: "Fire requires a written rationale" }, { status: 400 });
    }
  }
  if (action === "modify" && !agentId) {
    return NextResponse.json({ error: "Modify requires agentId" }, { status: 400 });
  }
  if (action === "hire" && !displayName?.trim() && !config) {
    // Allowed: execute path defaults to Basic strategy
  }

  if (agentId) {
    const agent = await prisma.agent.findFirst({
      where: { id: agentId, workspaceId: ws.id, archivedAt: null },
    });
    if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });

    const dup = await prisma.committeeHrProposal.findFirst({
      where: { workspaceId: ws.id, agentId, action, status: "pending" },
    });
    if (dup) {
      return NextResponse.json(
        { error: `A pending ${action} proposal already exists for this quant`, proposalId: dup.id },
        { status: 409 },
      );
    }
  }

  const proposal = await prisma.committeeHrProposal.create({
    data: {
      workspaceId: ws.id,
      action,
      status: "pending",
      agentId: agentId ?? null,
      rationale: rationale?.trim() || null,
      payloadJson: {
        ...(displayName ? { displayName: displayName.trim() } : {}),
        ...(config ? { config } : {}),
        ...(changeSummary ? { changeSummary } : {}),
      },
      createdBy: "board",
    },
    include: { agent: { select: { id: true, displayName: true } } },
  });

  if ((action === "fire" || action === "modify") && agentId) {
    await pauseAgentForPendingHr(ws.id, agentId, session.user.id);
  }

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "committee_hr_proposed",
      metaJson: { proposalId: proposal.id, hrAction: action, agentId: agentId ?? null },
    },
  });

  return NextResponse.json({ proposal: serializeHrProposal(proposal) }, { status: 201 });
}
