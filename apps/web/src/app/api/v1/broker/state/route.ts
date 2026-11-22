import { auth } from "@/auth";
import { usEquityMarketClock } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { publicConnection } from "@/lib/broker";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

/** Live panel: reconciled broker state as last written by the worker (no broker calls on page load). */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const active = await prisma.venueConnection.findFirst({
    where: { workspaceId: ws.id, venueKind: "broker", status: "validated" },
    orderBy: { updatedAt: "desc" },
    include: { accountState: true },
  });
  const orders = await prisma.brokerOrder.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 25,
  });
  const st = active?.accountState;
  return v1DeprecatedJson({
    connection: active ? publicConnection(active) : null,
    market: usEquityMarketClock(),
    account: st
      ? {
          settledCashUsd: Number(st.settledCashUsd),
          unsettledCashUsd: Number(st.unsettledCashUsd),
          frozenCashUsd: Number(st.frozenCashUsd),
          positions: st.positionsJson,
          refreshedAt: st.refreshedAt,
        }
      : null,
    budget: {
      tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
      deployedCapitalUsd: Number(ws.tradingBudgetConsumedUsd),
      lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
      pnlSinceBudgetStartUsd: Number(ws.pnlSinceBudgetStartUsd),
      budgetStartedAt: ws.budgetStartedAt,
    },
    orders: orders.map((o) => ({
      id: o.id,
      symbol: o.symbol,
      side: o.side,
      status: o.status,
      orderType: o.orderType,
      quantity: Number(o.quantity),
      limitPrice: o.limitPrice != null ? Number(o.limitPrice) : null,
      filledQuantity: Number(o.filledQuantity),
      avgFillPrice: o.avgFillPrice != null ? Number(o.avgFillPrice) : null,
      attempt: o.attempt,
      urgency: o.urgency,
      cancelReason: o.cancelReason,
      rejectReason: o.rejectReason,
      createdAt: o.createdAt,
    })),
  });
}
