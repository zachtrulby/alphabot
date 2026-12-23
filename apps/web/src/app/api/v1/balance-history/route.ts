import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { paperStartingCashUsd } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  LEDGER_MODE_FOR,
  buildBalanceHistory,
  parseMode,
  parseRange,
  rangeStart,
  toNullableNumber,
  type BalanceHistoryMode,
  type TradeRow,
} from "@/lib/balance-history";

export const dynamic = "force-dynamic";

const MAX_POINTS = 5000;
const MAX_TRADES = 2000;

function num(v: unknown): number | null {
  return toNullableNumber(v);
}

/**
 * GET /api/v1/balance-history?mode=paper|live&range=1d|1w|1m|all
 * Authenticated and scoped to the caller's workspace, like the neighbouring routes.
 * Paper and live are never mixed. Unknown values are null.
 */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);

  const url = new URL(req.url);
  const mode = parseMode(url.searchParams.get("mode"));
  const range = parseRange(url.searchParams.get("range"));
  if (!mode || !range) {
    return NextResponse.json({ error: "Invalid query", detail: "mode must be paper|live and range must be 1d|1w|1m|all" }, { status: 400 });
  }

  const now = new Date();
  const start = rangeStart(range, now);
  const ledgerMode = LEDGER_MODE_FOR[mode];

  try {
    const [snapshots, outcomes] = await Promise.all([
      prisma.balanceSnapshot.findMany({
        where: { workspaceId: ws.id, mode, ...(start ? { capturedAt: { gte: start } } : {}) },
        orderBy: { capturedAt: "asc" },
        take: MAX_POINTS,
      }),
      prisma.agentTradeOutcome.findMany({
        where: {
          workspaceId: ws.id,
          metricMode: ledgerMode,
          side: { in: ["buy", "sell"] },
          ...(start ? { resolvedAt: { gte: start } } : {}),
        },
        orderBy: { resolvedAt: "asc" },
        take: MAX_TRADES,
        include: { agent: { select: { id: true, displayName: true } } },
      }),
    ]);

    const intentIds = [...new Set(outcomes.map((o) => o.orderIntentId).filter((x): x is string => Boolean(x)))];
    const brokerOrderIds = [...new Set(outcomes.map((o) => o.brokerOrderId).filter((x): x is string => Boolean(x)))];

    const [brokerOrders, fillCards] = await Promise.all([
      mode === "live" && (brokerOrderIds.length > 0 || intentIds.length > 0)
        ? prisma.brokerOrder.findMany({
            where: {
              workspaceId: ws.id,
              OR: [
                ...(brokerOrderIds.length ? [{ id: { in: brokerOrderIds } }, { brokerOrderId: { in: brokerOrderIds } }] : []),
                ...(intentIds.length ? [{ orderIntentId: { in: intentIds } }] : []),
              ],
            },
            select: { id: true, brokerOrderId: true, orderIntentId: true, filledQuantity: true, avgFillPrice: true },
          })
        : Promise.resolve([]),
      mode === "paper" && intentIds.length > 0
        ? prisma.mindMapCard.findMany({
            where: { workspaceId: ws.id, cardType: "PnLUpdate", orderIntentId: { in: intentIds } },
            select: { orderIntentId: true, payloadJson: true },
          })
        : Promise.resolve([]),
    ]);

    const trades: TradeRow[] = outcomes.map((o) => {
      let quantity: number | null = null;
      let price: number | null = null;
      if (mode === "live") {
        const rows = brokerOrders.filter(
          (b) =>
            (o.brokerOrderId && (b.id === o.brokerOrderId || b.brokerOrderId === o.brokerOrderId)) ||
            (o.orderIntentId && b.orderIntentId === o.orderIntentId),
        );
        const filled = rows.filter((b) => Number(b.filledQuantity) > 0);
        if (filled.length > 0) {
          const qty = filled.reduce((a, b) => a + Number(b.filledQuantity), 0);
          const usd = filled.reduce((a, b) => a + Number(b.filledQuantity) * Number(b.avgFillPrice ?? 0), 0);
          const allPriced = filled.every((b) => b.avgFillPrice != null);
          quantity = qty > 0 ? qty : null;
          price = allPriced && qty > 0 ? usd / qty : null;
        }
      } else {
        const card = fillCards.find((c) => c.orderIntentId === o.orderIntentId);
        const p = (card?.payloadJson ?? {}) as Record<string, unknown>;
        quantity = num(p.qty);
        price = num(p.px);
      }
      const pnl = num(o.pnlUsd);
      return {
        id: o.id,
        mode: o.metricMode,
        at: o.resolvedAt,
        botId: o.agent?.id ?? o.agentId ?? null,
        botName: o.agent?.displayName ?? null,
        symbol: o.symbol,
        side: o.side,
        quantity,
        price,
        realizedPnl: o.side === "sell" ? pnl : null,
      };
    });

    const configuredStartingBalance =
      mode === "paper" ? paperStartingCashUsd(ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null) : null;

    const body = buildBalanceHistory({
      mode: mode as BalanceHistoryMode,
      range,
      now,
      snapshots: snapshots.map((s) => ({
        mode: s.mode,
        capturedAt: s.capturedAt,
        cashUsd: s.cashUsd,
        positionsValueUsd: s.positionsValueUsd,
        totalBalanceUsd: s.totalBalanceUsd,
        status: s.status,
      })),
      trades,
      configuredStartingBalance,
    });
    return NextResponse.json(body);
  } catch {
    // e.g. the snapshot table is not migrated yet: say unavailable rather than invent values.
    return NextResponse.json({
      mode,
      startingBalance: null,
      points: [],
      trades: [],
      asOf: now.toISOString(),
      status: "unavailable",
    });
  }
}
