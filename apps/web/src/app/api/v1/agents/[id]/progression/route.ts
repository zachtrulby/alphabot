import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { metricModeSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import {
  DESK_PROGRESSION_OUTCOME_LIMIT,
  buildAgentProgression,
  progressionModeForBotMode,
} from "@/lib/progression";

type Ctx = { params: Promise<{ id: string }> };

/** Full progression payload for a quant desk (mode-scoped). */
export async function GET(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const url = new URL(req.url);
  const modeRaw = url.searchParams.get("mode");
  const modeParsed = modeRaw
    ? metricModeSchema.safeParse(modeRaw)
    : { success: true as const, data: progressionModeForBotMode(ws.botMode) };
  if (!modeParsed.success) {
    return NextResponse.json({ error: "Invalid mode" }, { status: 400 });
  }
  const metricMode = modeParsed.data;

  const agent = await prisma.agent.findFirst({
    where: { id, workspaceId: ws.id },
    include: {
      activeVersion: { select: { configHash: true, version: true } },
      metricSnapshots: {
        where: { scopeKey: "" },
        orderBy: [{ metricMode: "asc" }, { window: "asc" }],
      },
      tradeOutcomes: {
        where: { metricMode },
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

  const progression = buildAgentProgression({
    metricMode,
    outcomes: agent.tradeOutcomes,
    snapshots: agent.metricSnapshots,
    activeVersion: agent.activeVersion,
  });

  return NextResponse.json({
    agentId: agent.id,
    metricMode,
    progression,
  });
}
