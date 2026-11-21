import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { evaluateOrderIntent, strategyProfileSchema, type BotMode } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { executionQueue } from "@/lib/queues";

const postSchema = z.object({
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  notionalUsd: z.number().positive(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const intents = await prisma.orderIntent.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ intents });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  const active = await prisma.strategyProfile.findFirst({
    where: { workspaceId: ws.id, isActive: true },
  });
  if (!active) {
    return NextResponse.json({ error: "No active strategy profile" }, { status: 400 });
  }
  const profile = strategyProfileSchema.parse(active.configJson);
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const ordersToday = await prisma.orderIntent.count({
    where: {
      workspaceId: ws.id,
      createdAt: { gte: startOfDay },
      status: { in: ["executed", "pending", "working", "partially_filled"] },
    },
  });

  const brokerConfigured =
    (await prisma.venueConnection.count({ where: { workspaceId: ws.id, venueKind: "broker", status: "validated" } })) > 0;
  // Quick pre-check; the execution worker re-evaluates with fresh broker cash, positions and quotes.
  const pre = evaluateOrderIntent(parsed.data, profile, {
    killSwitch: user?.killSwitch ?? false,
    mode: ws.botMode as BotMode,
    ordersToday,
    currentDrawdownPct: 0,
    openNotionalUsd: 0,
    broker: { configured: brokerConfigured, liveTradingEnabled: ws.liveTradingEnabled },
    budget: {
      tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
      deployedCapitalUsd: Number(ws.tradingBudgetConsumedUsd),
    },
    lossLimit: {
      lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
      pnlSinceBudgetStartUsd: Number(ws.pnlSinceBudgetStartUsd),
    },
  });
  if (!pre.ok) {
    return NextResponse.json({ error: pre.reason, code: pre.code, checks: pre.checks }, { status: 403 });
  }

  const intent = await prisma.orderIntent.create({
    data: {
      workspaceId: ws.id,
      symbol: parsed.data.symbol,
      side: parsed.data.side,
      notionalUsd: parsed.data.notionalUsd,
      status: "pending",
    },
  });
  await executionQueue.add("execute", { orderIntentId: intent.id }, { jobId: `${intent.id}-a1` });
  return NextResponse.json({ id: intent.id, status: "pending" });
}
