import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { patchAgentBodySchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  isGamifiedAgentsEnabled,
  serializeSnapshot,
  serializeVersion,
} from "@/lib/agents";
import {
  DESK_PROGRESSION_OUTCOME_LIMIT,
  buildAgentProgression,
  progressionModeForBotMode,
} from "@/lib/progression";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({
    where: { id, workspaceId: ws.id },
    include: {
      activeVersion: true,
      versions: { orderBy: { version: "desc" }, take: 50 },
      strategyProfile: { select: { id: true, isActive: true } },
      metricSnapshots: {
        orderBy: [{ metricMode: "asc" }, { window: "asc" }, { scopeKey: "asc" }],
      },
      tradeOutcomes: {
        orderBy: { resolvedAt: "desc" },
        take: DESK_PROGRESSION_OUTCOME_LIMIT,
        select: {
          side: true,
          hit: true,
          pnlUsd: true,
          resolvedAt: true,
          metricMode: true,
        },
      },
    },
  });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const agentMetrics = agent.metricSnapshots.filter((s) => s.scopeKey === "");
  const versionMetrics = agent.metricSnapshots.filter((s) => s.scopeKey !== "");
  const progressionMode = progressionModeForBotMode(ws.botMode);
  const progression = buildAgentProgression({
    metricMode: progressionMode,
    outcomes: agent.tradeOutcomes,
    snapshots: agent.metricSnapshots,
    activeVersion: agent.activeVersion
      ? { configHash: agent.activeVersion.configHash, version: agent.activeVersion.version }
      : null,
  });

  return NextResponse.json({
    id: agent.id,
    slug: agent.slug,
    displayName: agent.displayName,
    origin: agent.origin,
    archivedAt: agent.archivedAt?.toISOString() ?? null,
    activeVersion: agent.activeVersion ? serializeVersion(agent.activeVersion) : null,
    strategyProfileId: agent.strategyProfile?.id ?? null,
    isActive: Boolean(agent.strategyProfile?.isActive),
    versions: agent.versions.map(serializeVersion),
    metrics: agentMetrics.map(serializeSnapshot),
    versionMetrics: versionMetrics.map(serializeSnapshot),
    progression,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const parsed = patchAgentBodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }
  if (parsed.data.displayName === undefined && parsed.data.archived === undefined) {
    return NextResponse.json({ error: "No changes" }, { status: 400 });
  }

  const existing = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const updated = await prisma.agent.update({
    where: { id },
    data: {
      ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
      ...(parsed.data.archived === true ? { archivedAt: new Date() } : {}),
      ...(parsed.data.archived === false ? { archivedAt: null } : {}),
    },
  });

  // Keep backing StrategyProfile name in sync for dashboard compatibility.
  if (parsed.data.displayName !== undefined) {
    await prisma.strategyProfile.updateMany({
      where: { workspaceId: ws.id, agentId: id },
      data: { name: parsed.data.displayName },
    });
  }

  return NextResponse.json({
    id: updated.id,
    slug: updated.slug,
    displayName: updated.displayName,
    archivedAt: updated.archivedAt?.toISOString() ?? null,
  });
}
