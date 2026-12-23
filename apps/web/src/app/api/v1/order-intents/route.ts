import { auth } from "@/auth";
import { z } from "zod";
import { easternDayStart, evaluateOrderIntent, strategyProfileSchema, type BotMode } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { executionQueue } from "@/lib/queues";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

const postSchema = z.object({
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  notionalUsd: z.number().positive(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const intents = await prisma.orderIntent.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return v1DeprecatedJson({ intents });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return v1DeprecatedJson({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  const active = await prisma.strategyProfile.findFirst({
    where: { workspaceId: ws.id, isActive: true },
  });
  if (!active) {
    return v1DeprecatedJson({ error: "No active strategy profile" }, { status: 400 });
  }
  const profile = strategyProfileSchema.parse(active.configJson);
  const startOfDay = easternDayStart();
  const modeBucket = (m: string) => (m === "paper" ? "paper" : m === "live_shadow" ? "live_shadow" : "live");
  const targetBucket = modeBucket(ws.botMode);
  const todayRows = await prisma.orderIntent.findMany({
    where: {
      workspaceId: ws.id,
      createdAt: { gte: startOfDay },
    },
    select: {
      status: true,
      sizingJson: true,
      policyJson: true,
      brokerOrders: { select: { filledQuantity: true } },
    },
  });
  const ordersToday = todayRows.filter((row) => {
    const hasFill = row.brokerOrders.some((bo) => Number(bo.filledQuantity) > 0);
    if ((row.status === "cancelled" || row.status === "rejected" || row.status === "expired") && !hasFill) return false;
    const sizingMode = (row.sizingJson as { mode?: unknown } | null)?.mode;
    const checks = (row.policyJson as { checks?: { code?: string; detail?: string }[] } | null)?.checks;
    const shadow = Array.isArray(checks) ? checks.find((c) => c.code === "SHADOW_MODE") : undefined;
    const rowBucket =
      typeof sizingMode === "string" && sizingMode.length > 0
        ? modeBucket(sizingMode)
        : shadow?.detail?.startsWith("mode=")
          ? modeBucket(shadow.detail.slice("mode=".length))
          : row.brokerOrders.length > 0
            ? "live"
            : "paper";
    return rowBucket === targetBucket;
  }).length;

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
    return v1DeprecatedJson({ error: pre.reason, code: pre.code, checks: pre.checks }, { status: 403 });
  }

  const intent = await prisma.orderIntent.create({
    data: {
      workspaceId: ws.id,
      symbol: parsed.data.symbol,
      side: parsed.data.side,
      notionalUsd: parsed.data.notionalUsd,
      status: "pending",
      sizingJson: { mode: ws.botMode },
    },
  });
  await executionQueue.add("execute", { orderIntentId: intent.id }, { jobId: `${intent.id}-a1` });
  return v1DeprecatedJson({ id: intent.id, status: "pending" });
}
