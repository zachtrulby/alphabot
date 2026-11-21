import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { leaderboardQuerySchema, type LeaderboardRow } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled, serializeSnapshot } from "@/lib/agents";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const url = new URL(req.url);
  const parsed = leaderboardQuerySchema.safeParse({
    mode: url.searchParams.get("mode") ?? undefined,
    window: url.searchParams.get("window") ?? undefined,
    scope: url.searchParams.get("scope") ?? undefined,
    limit: url.searchParams.get("limit")
      ? Number(url.searchParams.get("limit"))
      : undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const { mode, window, scope, limit } = parsed.data;
  if (scope === "global") {
    // Feature-flagged off for v1 privacy; workspace boards only.
    return NextResponse.json(
      { error: "Global leaderboard is not enabled", eligibility: "mode_mismatch" },
      { status: 403 },
    );
  }

  const snapshots = await prisma.agentMetricSnapshot.findMany({
    where: {
      scopeKey: "",
      metricMode: mode,
      window,
      agent: { workspaceId: ws.id, archivedAt: null },
    },
    include: {
      agent: {
        include: { activeVersion: true },
      },
    },
    orderBy: [{ score: "desc" }, { profitUsd: "desc" }],
    take: limit * 2,
  });

  const rows: LeaderboardRow[] = [];
  let rank = 1;
  for (const snap of snapshots) {
    if (rows.length >= limit) break;
    const serialized = serializeSnapshot(snap);
    const version = snap.agent.activeVersion?.version ?? 0;
    if (version <= 0) continue;
    const eligible = serialized.eligibility === "ok";
    rows.push({
      rank: eligible ? rank : null,
      agentId: snap.agentId,
      displayName: snap.agent.displayName,
      version,
      metricMode: serialized.metricMode,
      window: serialized.window,
      hitRate: serialized.hitRate,
      profitUsd: serialized.profitUsd,
      profitVolumeUsd: serialized.profitVolumeUsd,
      score: serialized.score,
      tradeCount: serialized.tradeCount,
      decisionCount: serialized.decisionCount,
      eligibility: serialized.eligibility,
    });
    if (eligible) rank += 1;
  }

  return NextResponse.json({
    mode,
    window,
    scope,
    rows,
  });
}
