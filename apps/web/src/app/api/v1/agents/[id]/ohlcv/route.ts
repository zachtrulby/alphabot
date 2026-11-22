import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Timeframe } from "@alphabot/core-domain";
import { synthesizeOhlcv } from "@alphabot/quant";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  symbol: z.string().min(1),
  timeframe: z.enum(["5m", "15m", "30m", "1h", "24h"]).default("1h"),
  limit: z.coerce.number().int().min(32).max(500).default(120),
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
    symbol: url.searchParams.get("symbol") ?? undefined,
    timeframe: url.searchParams.get("timeframe") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const { symbol, timeframe, limit } = parsed.data;
  const tf = timeframe as Timeframe;
  const seedParam = url.searchParams.get("seedIfEmpty");
  const seedIfEmpty = seedParam !== "0" && seedParam !== "false";

  let rows = await prisma.ohlcvBar.findMany({
    where: { workspaceId: ws.id, symbol, timeframe: tf },
    orderBy: { ts: "desc" },
    take: limit,
  });

  let seeded = false;
  if (rows.length < 16 && seedIfEmpty) {
    const synth = synthesizeOhlcv(symbol, tf, limit, 42);
    for (const b of synth) {
      await prisma.ohlcvBar.upsert({
        where: {
          workspaceId_symbol_timeframe_ts: {
            workspaceId: ws.id,
            symbol,
            timeframe: tf,
            ts: new Date(b.ts),
          },
        },
        create: {
          workspaceId: ws.id,
          symbol,
          timeframe: tf,
          ts: new Date(b.ts),
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        },
        update: {
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        },
      });
    }
    seeded = true;
    rows = await prisma.ohlcvBar.findMany({
      where: { workspaceId: ws.id, symbol, timeframe: tf },
      orderBy: { ts: "desc" },
      take: limit,
    });
  }

  const bars = rows
    .slice()
    .reverse()
    .map((r) => ({
      ts: r.ts.toISOString(),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume),
    }));

  return NextResponse.json({
    agentId: id,
    symbol,
    timeframe: tf,
    seeded,
    bars,
  });
}
