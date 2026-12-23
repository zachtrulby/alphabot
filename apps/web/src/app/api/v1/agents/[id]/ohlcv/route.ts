import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Timeframe } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { workspaceMarketData } from "@/lib/broker";
import { loadChartBars } from "@/lib/chart-bars";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  symbol: z.string().min(1),
  timeframe: z.enum(["5m", "15m", "30m", "1h", "24h"]).default("1h"),
  limit: z.coerce.number().int().min(32).max(500).default(120),
});

/**
 * Quant desk price chart. Bars come from the workspace's real market-data feed
 * (workspaceMarketData with mock disabled), never from stored OhlcvBar rows, which are synthetic.
 * When the feed is missing, failing or has no bars, the response carries an honest status and no bars.
 */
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
  const parsed = querySchema.safeParse({
    symbol: url.searchParams.get("symbol") ?? undefined,
    timeframe: url.searchParams.get("timeframe") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const { symbol, timeframe, limit } = parsed.data;
  const tf = timeframe as Timeframe;

  const result = await loadChartBars({
    workspaceId: ws.id,
    symbol,
    timeframe: tf,
    limit,
    resolveSource: () => workspaceMarketData(ws.id, false),
  });

  return NextResponse.json({
    agentId: id,
    symbol,
    timeframe: tf,
    // Kept for older clients: the chart is never seeded with synthetic bars any more.
    seeded: false,
    status: result.status,
    source: result.source,
    reason: result.reason,
    cached: result.cached,
    asOf: result.fetchedAt,
    bars: result.bars,
  });
}
