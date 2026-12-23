import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { agentVersionConfigSchema, toUsEquityStrategyProfile } from "@alphabot/core-domain";
import { getWorkspaceForUser } from "@/lib/workspace";
import { createAgentWithVersion, isGamifiedAgentsEnabled } from "@/lib/agents";
import { assertCandidateHireAllowed, generateHiringCandidates } from "@/lib/office-candidates";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const candidates = await generateHiringCandidates(ws.id);
  return NextResponse.json({ candidates });
}

const hireSchema = z.object({
  /** hire = President direct; propose = Phase 3 HR queue */
  mode: z.enum(["hire", "propose"]).default("hire"),
  displayName: z.string().min(1).max(80),
  config: agentVersionConfigSchema,
  background: z.string().max(500).optional(),
  changeSummary: z.string().max(500).optional(),
  activate: z.boolean().optional().default(true),
  hitRate: z.number().min(0).max(1),
  decisionCount: z.number().int().min(0).default(0),
  sourceMetricMode: z.string().max(32).optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const parsed = hireSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const {
    mode,
    displayName,
    background,
    changeSummary,
    activate,
    hitRate,
    decisionCount,
    sourceMetricMode,
  } = parsed.data;
  // US-equity workspaces: never persist crypto pairs onto hired quants.
  const config = toUsEquityStrategyProfile(parsed.data.config);

  const gate = assertCandidateHireAllowed({ hitRate, decisionCount, sourceMetricMode });
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: 403 });
  }

  const summary =
    changeSummary ??
    `Hired from Manager’s Office candidate${background ? `: ${background.slice(0, 120)}` : ""}`;

  if (mode === "propose") {
    const proposal = await prisma.committeeHrProposal.create({
      data: {
        workspaceId: ws.id,
        action: "hire",
        status: "pending",
        rationale: null,
        payloadJson: {
          displayName,
          config,
          changeSummary: summary,
          background: background ?? null,
          hitRate,
          decisionCount,
          sourceMetricMode: sourceMetricMode ?? null,
        },
        createdBy: "board",
      },
    });
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: "office_candidate_propose_hire",
        metaJson: { proposalId: proposal.id, displayName, hitRate, decisionCount },
      },
    });
    return NextResponse.json(
      { mode: "propose", proposalId: proposal.id, displayName },
      { status: 201 },
    );
  }

  const created = await createAgentWithVersion({
    workspaceId: ws.id,
    userId: session.user.id,
    displayName,
    origin: "preset",
    config,
    changeSummary: summary,
    activate,
    createdBy: "system",
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "office_candidate_hire",
      metaJson: { agentId: created.agent.id, displayName, hitRate, decisionCount },
    },
  });

  return NextResponse.json(
    {
      mode: "hire",
      agentId: created.agent.id,
      displayName: created.agent.displayName,
      versionId: created.version.id,
    },
    { status: 201 },
  );
}
