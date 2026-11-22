import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { metricModeSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { isLedgerOutcome } from "@/lib/outcomes";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  mode: metricModeSchema.optional(),
});

/** Calendar-day PnL rollups (O3 still open — calendar day chosen for Phase 1). */
function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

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
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const outcomes = (
    await prisma.agentTradeOutcome.findMany({
      where: {
        agentId: id,
        workspaceId: ws.id,
        ...(parsed.data.mode ? { metricMode: parsed.data.mode } : {}),
      },
      select: { side: true, pnlUsd: true, resolvedAt: true },
      orderBy: { resolvedAt: "asc" },
    })
  ).filter((o) => isLedgerOutcome(o));

  const byDay = new Map<string, number>();
  let total = 0;
  for (const o of outcomes) {
    const pnl = Number(o.pnlUsd);
    total += pnl;
    const key = dayKey(o.resolvedAt);
    byDay.set(key, (byDay.get(key) ?? 0) + pnl);
  }

  const todayKey = dayKey(new Date());
  const todayPnl = byDay.get(todayKey) ?? 0;
  const dayValues = [...byDay.values()];
  const dailyAverage = dayValues.length > 0 ? total / dayValues.length : 0;

  return NextResponse.json({
    agentId: id,
    metricMode: parsed.data.mode ?? null,
    unit: "usd",
    dayBasis: "calendar",
    totalPnlUsd: total,
    todayPnlUsd: todayPnl,
    dailyAveragePnlUsd: dailyAverage,
    daysWithTrades: dayValues.length,
    tradeCount: outcomes.length,
  });
}
