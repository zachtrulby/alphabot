import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { paperStartingCashUsd } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  LEDGER_MODE_FOR,
  buildBalanceHistory,
  liveFillsFromBrokerOrders,
  liveSells,
  mergeTrades,
  paperBuysFromIntents,
  parseMode,
  parseRange,
  rangeStart,
  sellsFromOutcomes,
  type BalanceHistoryMode,
  type BotRef,
  type BrokerFillInput,
  type TradeRow,
} from "@/lib/balance-history";

export const dynamic = "force-dynamic";

const MAX_POINTS = 5000;
const MAX_TRADES = 2000;

/**
 * GET /api/v1/balance-history?mode=paper|live&range=1d|1w|1m|all
 * Authenticated and scoped to the caller's workspace, like the neighbouring routes.
 * Paper and live are never mixed. Unknown values are null.
 * Trades include filled buys and sells:
 * - paper buys: executed paper buy intents (permanent), quantity/price from the recorded paper fill card.
 * - live buys: broker orders on live connections with filledQuantity > 0, one row per filled attempt.
 * - sells: ledger sell rows (realized PnL), plus filled live sell broker orders that have no ledger row.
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
    const [snapshots, sellOutcomes] = await Promise.all([
      prisma.balanceSnapshot.findMany({
        where: { workspaceId: ws.id, mode, ...(start ? { capturedAt: { gte: start } } : {}) },
        orderBy: { capturedAt: "asc" },
        take: MAX_POINTS,
      }),
      prisma.agentTradeOutcome.findMany({
        where: {
          workspaceId: ws.id,
          metricMode: ledgerMode,
          side: "sell",
          ...(start ? { resolvedAt: { gte: start } } : {}),
        },
        orderBy: { resolvedAt: "asc" },
        take: MAX_TRADES,
        include: { agent: { select: { id: true, displayName: true } } },
      }),
    ]);

    const botForRun = async (runIds: (string | null)[]): Promise<Map<string, BotRef>> => {
      const ids = [...new Set(runIds.filter((x): x is string => Boolean(x)))];
      const map = new Map<string, BotRef>();
      if (ids.length === 0) return map;
      const runs = await prisma.botRun.findMany({
        where: { id: { in: ids }, workspaceId: ws.id },
        select: { id: true, agent: { select: { id: true, displayName: true } } },
      });
      for (const r of runs) map.set(r.id, r.agent ? { id: r.agent.id, name: r.agent.displayName } : null);
      return map;
    };

    let trades: TradeRow[] = [];

    if (mode === "paper") {
      const buyIntents = await prisma.orderIntent.findMany({
        where: {
          workspaceId: ws.id,
          side: "buy",
          status: "executed",
          brokerOrders: { none: {} },
          ...(start ? { OR: [{ executedAt: { gte: start } }, { executedAt: null, updatedAt: { gte: start } }] } : {}),
        },
        orderBy: { createdAt: "asc" },
        take: MAX_TRADES,
        select: { id: true, side: true, symbol: true, status: true, executedAt: true, updatedAt: true, botRunId: true },
      });
      const intentIds = [
        ...new Set([
          ...buyIntents.map((i) => i.id),
          ...sellOutcomes.map((o) => o.orderIntentId).filter((x): x is string => Boolean(x)),
        ]),
      ];
      const fillCards =
        intentIds.length > 0
          ? await prisma.mindMapCard.findMany({
              where: { workspaceId: ws.id, cardType: "PnLUpdate", orderIntentId: { in: intentIds }, title: { startsWith: "Paper fill" } },
              orderBy: { createdAt: "asc" },
              select: { id: true, orderIntentId: true, payloadJson: true },
            })
          : [];
      const bots = await botForRun(buyIntents.map((i) => i.botRunId));
      const buys = paperBuysFromIntents({
        intents: buyIntents.map((i) => ({
          id: i.id,
          side: i.side,
          symbol: i.symbol,
          status: i.status,
          executedAt: i.executedAt,
          updatedAt: i.updatedAt,
          brokerOrderCount: 0,
          bot: i.botRunId ? (bots.get(i.botRunId) ?? null) : null,
        })),
        paperFillCards: fillCards,
      });
      const sells = sellsFromOutcomes({
        mode,
        outcomes: sellOutcomes.map((o) => ({
          id: o.id,
          metricMode: o.metricMode,
          side: o.side,
          resolvedAt: o.resolvedAt,
          symbol: o.symbol,
          pnlUsd: o.pnlUsd,
          orderIntentId: o.orderIntentId,
          brokerOrderId: o.brokerOrderId,
          bot: o.agent ? { id: o.agent.id, name: o.agent.displayName } : null,
        })),
        brokerOrders: [],
        paperFillCards: fillCards,
      });
      trades = mergeTrades(buys, sells);
    } else {
      const brokerRows = await prisma.brokerOrder.findMany({
        where: { workspaceId: ws.id, venueConnection: { environment: "live" } },
        orderBy: { createdAt: "asc" },
        take: MAX_TRADES * 2,
        select: {
          id: true,
          orderIntentId: true,
          side: true,
          symbol: true,
          status: true,
          filledQuantity: true,
          avgFillPrice: true,
          closedAt: true,
          updatedAt: true,
          venueConnection: { select: { environment: true } },
          orderIntent: { select: { botRunId: true } },
        },
      });
      const bots = await botForRun(brokerRows.map((b) => b.orderIntent.botRunId));
      const brokerOrders: BrokerFillInput[] = brokerRows.map((b) => ({
        id: b.id,
        orderIntentId: b.orderIntentId,
        side: b.side,
        symbol: b.symbol,
        status: b.status,
        filledQuantity: b.filledQuantity,
        avgFillPrice: b.avgFillPrice,
        closedAt: b.closedAt,
        updatedAt: b.updatedAt,
        connectionEnvironment: b.venueConnection.environment,
        bot: b.orderIntent.botRunId ? (bots.get(b.orderIntent.botRunId) ?? null) : null,
      }));
      const sells = sellsFromOutcomes({
        mode,
        outcomes: sellOutcomes.map((o) => ({
          id: o.id,
          metricMode: o.metricMode,
          side: o.side,
          resolvedAt: o.resolvedAt,
          symbol: o.symbol,
          pnlUsd: o.pnlUsd,
          orderIntentId: o.orderIntentId,
          brokerOrderId: o.brokerOrderId,
          bot: o.agent ? { id: o.agent.id, name: o.agent.displayName } : null,
        })),
        brokerOrders,
        paperFillCards: [],
      });
      const refs = new Map(sellOutcomes.map((o) => [o.id, o.brokerOrderId]));
      trades = mergeTrades(liveFillsFromBrokerOrders(brokerOrders, ["buy"]), liveSells(sells, brokerOrders, refs));
    }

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
