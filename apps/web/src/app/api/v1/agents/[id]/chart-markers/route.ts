import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  symbol: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});

type Marker = {
  id: string;
  kind: "signal" | "fill" | "order";
  ts: string;
  symbol: string | null;
  side: string | null;
  price: number | null;
  label: string;
  botRunId: string | null;
};

/**
 * Chart overlays from recent mind-map cards + trade outcomes for this quant.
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
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", details: parsed.error.flatten() }, { status: 400 });
  }

  const symbol = parsed.data.symbol ?? null;
  const markers: Marker[] = [];

  const runs = await prisma.botRun.findMany({
    where: {
      workspaceId: ws.id,
      agentId: id,
      ...(symbol ? { symbol } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    include: {
      cards: {
        where: { cardType: { in: ["Signal", "OrderIntent", "PnLUpdate"] } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  for (const run of runs) {
    for (const card of run.cards) {
      const p = (card.payloadJson ?? {}) as Record<string, unknown>;
      const px =
        typeof p.avgFillPrice === "number"
          ? p.avgFillPrice
          : typeof p.px === "number"
            ? p.px
            : typeof (p.price as { mid?: number } | undefined)?.mid === "number"
              ? (p.price as { mid: number }).mid
              : null;
      const side = typeof p.side === "string" ? p.side : null;
      const kind: Marker["kind"] =
        card.cardType === "PnLUpdate" ? "fill" : card.cardType === "Signal" ? "signal" : "order";
      markers.push({
        id: card.id,
        kind,
        ts: card.createdAt.toISOString(),
        symbol: run.symbol,
        side,
        price: px,
        label: card.title || card.cardType,
        botRunId: run.id,
      });
    }
  }

  const outcomes = await prisma.agentTradeOutcome.findMany({
    where: {
      agentId: id,
      workspaceId: ws.id,
      ...(symbol ? { symbol } : {}),
    },
    orderBy: { resolvedAt: "desc" },
    take: parsed.data.limit,
  });

  // Outcomes supply fill times when mind-map cards are sparse (price snapped on the chart).
  for (const o of outcomes) {
    markers.push({
      id: `outcome-${o.id}`,
      kind: "fill",
      ts: o.resolvedAt.toISOString(),
      symbol: o.symbol,
      side: o.side,
      price: null,
      label: `${o.side.toUpperCase()} ${o.symbol}`,
      botRunId: o.botRunId,
    });
  }

  markers.sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());
  const trimmed = markers.slice(0, parsed.data.limit);

  return NextResponse.json({ markers: trimmed });
}
