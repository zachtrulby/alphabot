import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { metricModeSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { isLedgerOutcome } from "@/lib/outcomes";
import { tapePnlPct } from "@/lib/trade-tape";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  mode: metricModeSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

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
    mode: url.searchParams.get("mode") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const rows = (
    await prisma.agentTradeOutcome.findMany({
      where: {
        agentId: id,
        workspaceId: ws.id,
        ...(parsed.data.mode ? { metricMode: parsed.data.mode } : {}),
        ...(parsed.data.cursor ? { id: { lt: parsed.data.cursor } } : {}),
      },
      orderBy: [{ resolvedAt: "desc" }, { id: "desc" }],
      take: Math.min(parsed.data.limit * 4, 200),
    })
  ).filter((o) => isLedgerOutcome({ side: o.side, pnlUsd: o.pnlUsd }));

  const hasMore = rows.length > parsed.data.limit;
  const page = hasMore ? rows.slice(0, parsed.data.limit) : rows;
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  return NextResponse.json({
    outcomes: page.map((o) => ({
      id: o.id,
      agentVersionId: o.agentVersionId,
      metricMode: o.metricMode,
      symbol: o.symbol,
      side: o.side,
      decisionAt: o.decisionAt.toISOString(),
      resolvedAt: o.resolvedAt.toISOString(),
      hit: o.hit,
      pnlUsd: Number(o.pnlUsd),
      notionalUsd: Number(o.notionalUsd),
      pnlPct: tapePnlPct(Number(o.pnlUsd), Number(o.notionalUsd)),
      orderIntentId: o.orderIntentId,
      brokerOrderId: o.brokerOrderId,
      simulationRunId: o.simulationRunId,
      botRunId: o.botRunId,
    })),
    nextCursor,
  });
}
