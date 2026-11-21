import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { metricModeSchema, metricWindowSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  isGamifiedAgentsEnabled,
  recomputeAgentMetrics,
  serializeSnapshot,
} from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  modes: z.array(metricModeSchema).optional(),
  windows: z.array(metricWindowSchema).optional(),
});

export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id } });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const rows = await recomputeAgentMetrics({
    workspaceId: ws.id,
    agentId: id,
    modes: parsed.data.modes,
    windows: parsed.data.windows,
  });

  return NextResponse.json({
    ok: true,
    metrics: rows.map(serializeSnapshot),
  });
}
