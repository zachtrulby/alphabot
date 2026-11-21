import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { agentMetricsQuerySchema, metricWindowSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled, serializeSnapshot } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id } });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const url = new URL(req.url);
  const parsed = agentMetricsQuerySchema.safeParse({
    mode: url.searchParams.get("mode") ?? undefined,
    window: url.searchParams.get("window") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const window = parsed.data.window ?? metricWindowSchema.parse("30d");
  const versionId = url.searchParams.get("versionId");
  // Default: agent-level rollup (scopeKey ""). Optional versionId → version-scoped snapshot.
  const snapshots = await prisma.agentMetricSnapshot.findMany({
    where: {
      agentId: id,
      scopeKey: versionId ?? "",
      ...(versionId ? { agentVersionId: versionId } : {}),
      metricMode: parsed.data.mode,
      window,
    },
  });

  return NextResponse.json({
    agentId: id,
    mode: parsed.data.mode,
    window,
    versionId: versionId ?? null,
    metrics: snapshots.map(serializeSnapshot),
  });
}
