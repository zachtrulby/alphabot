import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAgentBodySchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  createAgentWithVersion,
  isGamifiedAgentsEnabled,
  lazyBackfillAgentsFromProfiles,
  serializeSnapshot,
  serializeVersion,
} from "@/lib/agents";

const createBodySchema = createAgentBodySchema.extend({
  activate: z.boolean().optional().default(false),
});

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  await lazyBackfillAgentsFromProfiles(ws.id);

  const url = new URL(req.url);
  const archivedOnly = url.searchParams.get("archived") === "1" || url.searchParams.get("archived") === "true";

  const [agents, bots] = await Promise.all([
    prisma.agent.findMany({
      where: {
        workspaceId: ws.id,
        archivedAt: archivedOnly ? { not: null } : null,
      },
      orderBy: archivedOnly ? { archivedAt: "desc" } : { updatedAt: "desc" },
      include: {
        activeVersion: true,
        strategyProfile: { select: { id: true, isActive: true } },
        metricSnapshots: {
          where: { scopeKey: "", window: "30d" },
        },
      },
    }),
    archivedOnly
      ? Promise.resolve([])
      : prisma.botInstance.findMany({ where: { workspaceId: ws.id } }),
  ]);

  const botByAgent = new Map<string, (typeof bots)[number]>();
  for (const b of bots) {
    if (b.agentId) botByAgent.set(b.agentId, b);
  }

  return NextResponse.json({
    agents: agents.map((a) => {
      const bot = botByAgent.get(a.id);
      return {
        id: a.id,
        slug: a.slug,
        displayName: a.displayName,
        origin: a.origin,
        archivedAt: a.archivedAt?.toISOString() ?? null,
        activeVersion: a.activeVersion ? serializeVersion(a.activeVersion) : null,
        strategyProfileId: a.strategyProfile?.id ?? null,
        isActive: Boolean(a.strategyProfile?.isActive),
        botStatus: (bot?.status === "running" ? "running" : "stopped") as "running" | "stopped",
        botInstanceId: bot?.id ?? null,
        metrics: a.metricSnapshots.map(serializeSnapshot),
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      };
    }),
  });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const parsed = createBodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const { agent, version } = await createAgentWithVersion({
    workspaceId: ws.id,
    userId: session.user.id,
    displayName: parsed.data.displayName,
    slug: parsed.data.slug,
    origin: parsed.data.origin,
    config: parsed.data.config,
    changeSummary: parsed.data.changeSummary,
    activate: parsed.data.activate,
  });

  return NextResponse.json(
    {
      id: agent.id,
      slug: agent.slug,
      displayName: agent.displayName,
      origin: agent.origin,
      activeVersionId: parsed.data.activate ? version.id : null,
      version: serializeVersion(version),
    },
    { status: 201 },
  );
}
