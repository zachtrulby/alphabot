import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { agentVersionConfigSchema } from "@alphabot/core-domain";
import {
  TRADING_KINDS,
  applyTradingDecision,
  evaluateBoardImmediateApply,
  serializeTradingDecision,
} from "@/lib/committee";

const createSchema = z.object({
  kind: z.enum(TRADING_KINDS),
  agentId: z.string().min(1).optional(),
  summary: z.string().min(1).max(240),
  detail: z.string().max(2000).optional(),
  maxNotionalUsd: z.number().positive().optional(),
  /** Board-owned: only pause and genuine reduce_notional apply immediately; risk-adding kinds stay pending. */
  apply: z.boolean().optional(),
});

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const status = new URL(req.url).searchParams.get("status") ?? "open";
  const rows = await prisma.committeeTradingDecision.findMany({
    where: {
      workspaceId: ws.id,
      ...(status === "all" ? {} : { status }),
    },
    include: { agent: { select: { id: true, displayName: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ decisions: rows.map(serializeTradingDecision) });
}

/**
 * Board creates a trading evaluation. Optional `apply: true` executes without President.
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

  const { kind, agentId, summary, detail, maxNotionalUsd, apply } = parsed.data;

  if ((kind === "pause" || kind === "resume" || kind === "reduce_notional") && !agentId) {
    return NextResponse.json({ error: `${kind} requires agentId` }, { status: 400 });
  }

  if (agentId) {
    const agent = await prisma.agent.findFirst({
      where: { id: agentId, workspaceId: ws.id, archivedAt: null },
    });
    if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });
  }

  const decision = await prisma.committeeTradingDecision.create({
    data: {
      workspaceId: ws.id,
      kind,
      status: "open",
      agentId: agentId ?? null,
      summary: summary.trim(),
      detail: detail?.trim() || null,
      payloadJson: maxNotionalUsd != null ? { maxNotionalUsd } : undefined,
      createdBy: "board",
    },
    include: { agent: { select: { id: true, displayName: true } } },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "committee_trading_opened",
      metaJson: { decisionId: decision.id, kind, agentId: agentId ?? null },
    },
  });

  if (apply) {
    let currentMaxNotionalUsd: number | null = null;
    if (kind === "reduce_notional" && agentId) {
      const target = await prisma.agent.findFirst({
        where: { id: agentId, workspaceId: ws.id, archivedAt: null },
        include: { activeVersion: true },
      });
      if (target?.activeVersion) {
        const parsedCfg = agentVersionConfigSchema.safeParse(target.activeVersion.configJson);
        if (parsedCfg.success) currentMaxNotionalUsd = parsedCfg.data.maxNotionalUsd;
      }
    }
    const gate = evaluateBoardImmediateApply({
      kind,
      currentMaxNotionalUsd,
      requestedMaxNotionalUsd: maxNotionalUsd ?? null,
    });
    if (!gate.allowed) {
      // Risk-adding or unverified decisions stay pending ("open") for the owner with no side effects.
      return NextResponse.json(
        {
          decision: serializeTradingDecision(decision),
          appliedImmediately: false,
          pendingOwnerApproval: true,
          reason: gate.reason,
        },
        { status: 201 },
      );
    }

    const applied = await applyTradingDecision({
      workspaceId: ws.id,
      userId: session.user.id,
      decisionId: decision.id,
      actor: "board",
    });
    if (!applied.ok) {
      return NextResponse.json(
        {
          error: applied.error,
          decision: serializeTradingDecision(decision),
        },
        { status: applied.status },
      );
    }
    const updated = await prisma.committeeTradingDecision.findUniqueOrThrow({
      where: { id: decision.id },
      include: { agent: { select: { id: true, displayName: true } } },
    });
    return NextResponse.json(
      { decision: serializeTradingDecision(updated), appliedImmediately: true },
      { status: 201 },
    );
  }

  return NextResponse.json({ decision: serializeTradingDecision(decision) }, { status: 201 });
}
