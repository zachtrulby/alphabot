import type { PrismaClient } from "@alphabot/db";
import {
  BrokerError,
  TERMINAL_ORDER_STATUSES,
  type BrokerOrder,
  type BrokerOrderRequest,
  type BrokerPort,
} from "@alphabot/venues";
import { CardChain, json } from "./cards.js";
import { emitHqEvent } from "./hq-events.js";

type Row = Awaited<ReturnType<PrismaClient["brokerOrder"]["findUniqueOrThrow"]>>;

export function requestFromRow(row: Row): BrokerOrderRequest {
  return {
    clientOrderId: row.id,
    symbol: row.symbol,
    side: row.side as "buy" | "sell",
    sizing: { kind: "quantity", quantity: String(Number(row.quantity)) },
    orderType: row.orderType as "market" | "limit",
    limitPrice: row.limitPrice != null ? String(Number(row.limitPrice)) : undefined,
    timeInForce: "day",
    session: "core",
  };
}

/**
 * Places an order exactly once. On an ambiguous failure (timeout, 5xx) the order may exist at the
 * broker, so we look it up by clientOrderId instead of resending; the reconciler re-checks later.
 */
export async function submitOrder(
  prisma: PrismaClient,
  broker: BrokerPort,
  row: Row,
  req: BrokerOrderRequest,
  chain: CardChain | null,
): Promise<void> {
  const t0 = Date.now();
  emitHqEvent(prisma, {
    workspaceId: row.workspaceId,
    kind: "broker_telemetry",
    stage: "venue_execution",
    unitId: null,
    unitLabel: row.symbol,
    botRunId: chain?.runId ?? null,
    orderIntentId: row.orderIntentId,
    brokerOrderId: row.id,
    correlationId: chain?.runId ?? row.orderIntentId,
    source: "live",
    payload: { operation: "placeOrder", status: "submitting", detail: `${row.side} ${row.symbol}` },
  });
  try {
    const bo = await broker.placeOrder(req);
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "broker_telemetry",
      stage: "venue_execution",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: {
        operation: "placeOrder",
        status: bo.status,
        latencyMs: Date.now() - t0,
        detail: bo.brokerOrderId ?? row.id,
      },
    });
    await applyBrokerOrder(prisma, row, bo, chain);
  } catch (e) {
    const err = e instanceof BrokerError ? e : new BrokerError("UNAVAILABLE", (e as Error).message, true);
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "broker_telemetry",
      stage: "venue_execution",
      queueStatus: "rejected",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: {
        operation: "placeOrder",
        status: err.code,
        latencyMs: Date.now() - t0,
        detail: err.message,
      },
    });
    if (err.code === "DUPLICATE_ORDER" || err.ambiguous) {
      const existing = await broker.getOrder(row.id).catch(() => null);
      if (existing) {
        await applyBrokerOrder(prisma, row, existing, chain);
        return;
      }
      if (err.ambiguous) {
        await prisma.brokerOrder.update({ where: { id: row.id }, data: { status: "unknown", submittedAt: new Date() } });
        await chain?.add(
          "VenueResponse",
          "No confirmation from broker",
          "The request timed out. The bot will look the order up by its ID before doing anything else; it never resends blindly.",
          json({ clientOrderId: row.id, error: err.message }),
          { orderIntentId: row.orderIntentId },
        );
        return;
      }
    }
    await prisma.brokerOrder.update({
      where: { id: row.id },
      data: { status: "rejected", rejectReason: `${err.code}: ${err.message}`, closedAt: new Date() },
    });
    await prisma.orderIntent.update({ where: { id: row.orderIntentId }, data: { status: "rejected", policyReason: err.code } });
    await chain?.add("ErrorOrReject", `Broker refused the order (${err.code})`, err.message, json({ code: err.code, clientOrderId: row.id }), {
      orderIntentId: row.orderIntentId,
    });
    await chain?.finish("rejected");
  }
}

export type ApplyResult = { fillDelta: number; statusChanged: boolean; row: Row };

/** Writes broker truth into the BrokerOrder row, emits cards and settles the intent when terminal. */
export async function applyBrokerOrder(prisma: PrismaClient, row: Row, bo: BrokerOrder, chain: CardChain | null): Promise<ApplyResult> {
  const prevFilled = Number(row.filledQuantity);
  const filled = Number(bo.filledQuantity);
  const fillDelta = Math.max(0, filled - prevFilled);
  const terminal = TERMINAL_ORDER_STATUSES.includes(bo.status);
  const statusChanged = bo.status !== row.status;
  const updated = await prisma.brokerOrder.update({
    where: { id: row.id },
    data: {
      status: bo.status,
      brokerOrderId: bo.brokerOrderId ?? row.brokerOrderId,
      filledQuantity: filled,
      avgFillPrice: bo.avgFillPrice != null ? Number(bo.avgFillPrice) : row.avgFillPrice,
      feesUsd: bo.feesUsd != null ? Number(bo.feesUsd) : row.feesUsd,
      rejectReason: bo.rejectReason ?? row.rejectReason,
      submittedAt: row.submittedAt ?? new Date(),
      closedAt: terminal ? (row.closedAt ?? new Date()) : null,
    },
  });

  const quote = (row.quoteJson ?? {}) as { mid?: number; source?: string };
  if (statusChanged && (bo.status === "submitted" || row.status === "submitting" || row.status === "unknown") && bo.status !== "rejected") {
    await chain?.add(
      "VenueResponse",
      `Order accepted · ${row.side} ${Number(row.quantity)} ${row.symbol}`,
      row.limitPrice != null ? `Resting limit at $${Number(row.limitPrice).toFixed(2)} (attempt ${row.attempt}).` : "Market order accepted.",
      json({ clientOrderId: row.id, brokerOrderId: bo.brokerOrderId, status: bo.status, attempt: row.attempt }),
      { orderIntentId: row.orderIntentId },
    );
  }

  if (fillDelta > 0 && bo.avgFillPrice) {
    const px = Number(bo.avgFillPrice);
    const gapBps = quote.mid ? ((row.side === "buy" ? px - quote.mid : quote.mid - px) / quote.mid) * 10_000 : null;
    if (gapBps != null && quote.source) {
      await prisma.marketDataSample.create({
        data: { workspaceId: row.workspaceId, source: quote.source, symbol: row.symbol, lagMs: 0, spreadBps: 0, fillGapBps: gapBps },
      });
    }
    await chain?.add(
      "PnLUpdate",
      `${bo.status === "filled" ? "Filled" : "Partial fill"} · ${filled}/${Number(row.quantity)} @ $${px.toFixed(2)}`,
      gapBps != null
        ? `${row.side === "buy" ? "Bought" : "Sold"} ${Math.abs(gapBps).toFixed(1)} bps ${(gapBps >= 0) === (row.side === "buy") ? "above" : "below"} the ${quote.source} mid used for pricing (${gapBps >= 0 ? "cost" : "saving"} vs mid).`
        : "Fill recorded.",
      json({ clientOrderId: row.id, filledQuantity: filled, avgFillPrice: px, fillGapBps: gapBps, feesUsd: bo.feesUsd }),
      { orderIntentId: row.orderIntentId },
    );
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "room_handoff",
      stage: "reconcile_fill",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: { fromRoom: "venue_execution", toRoom: "reconcile_fill", label: "Venue → Reconcile / Fill" },
    });
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "broker_telemetry",
      stage: "reconcile_fill",
      queueStatus: terminal && bo.status === "filled" ? "completed" : "in_flight",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: {
        operation: "fill",
        status: bo.status,
        detail: `${filled} @ $${px.toFixed(2)}`,
      },
    });
    if (row.side === "sell") {
      try {
        await recordLiveSellScore(prisma, row, fillDelta, px, Number(bo.feesUsd ?? 0));
      } catch (e) {
        console.warn("[worker] live score dual-write failed", (e as Error).message);
      }
    }
  }

  if (bo.status === "rejected" && statusChanged) {
    await chain?.add("ErrorOrReject", "Broker rejected the order", bo.rejectReason ?? "No reason given", json({ clientOrderId: row.id }), {
      orderIntentId: row.orderIntentId,
    });
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "queue_state",
      stage: "venue_execution",
      queueStatus: "rejected",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: { status: "rejected", label: `${row.side} ${row.symbol}`, detail: bo.rejectReason ?? "rejected" },
    });
  }

  if (terminal && bo.status === "filled") {
    emitHqEvent(prisma, {
      workspaceId: row.workspaceId,
      kind: "queue_state",
      stage: "reconcile_fill",
      queueStatus: "completed",
      unitId: null,
      unitLabel: row.symbol,
      botRunId: chain?.runId ?? null,
      orderIntentId: row.orderIntentId,
      brokerOrderId: row.id,
      correlationId: chain?.runId ?? row.orderIntentId,
      source: "live",
      payload: { status: "completed", label: `${row.side} ${row.symbol}`, detail: "Broker fill settled" },
    });
  }

  if (terminal) await settleIntentAfterTerminal(prisma, updated, chain);
  return { fillDelta, statusChanged, row: updated };
}

/** Score a live/limited sell fill against bot book average cost (architecture §5.1). */
async function recordLiveSellScore(
  prisma: PrismaClient,
  row: Row,
  fillQty: number,
  fillPx: number,
  feesUsd: number,
): Promise<void> {
  const ws = await prisma.workspace.findUnique({ where: { id: row.workspaceId } });
  if (!ws) return;
  if (ws.botMode !== "live_limited" && ws.botMode !== "live_full") return;

  const { resolveActiveAgent, recordRealizedOutcome } = await import("./agent-metrics.js");
  const { realizedPnlForLongClose } = await import("@alphabot/quant");
  const { computeBotBook } = await import("@alphabot/core-domain");

  const agent = await resolveActiveAgent(prisma, row.workspaceId);
  if (!agent) return;

  const priorOrders = await prisma.brokerOrder.findMany({
    where: {
      workspaceId: row.workspaceId,
      status: { in: ["filled", "partially_filled", "cancelled"] },
      filledQuantity: { gt: 0 },
      id: { not: row.id },
    },
    orderBy: { createdAt: "asc" },
  });
  const fills = priorOrders
    .filter((o) => Number(o.filledQuantity) > 0 && o.avgFillPrice != null)
    .map((o) => ({
      symbol: o.symbol,
      side: o.side as "buy" | "sell",
      quantity: Number(o.filledQuantity),
      price: Number(o.avgFillPrice),
      feesUsd: Number(o.feesUsd ?? 0),
      at: (o.closedAt ?? o.createdAt).getTime(),
    }));
  const book = computeBotBook({ fills, brokerPositions: [], openBuys: [] });
  const avgCost = book.positions.find((p) => p.symbol === row.symbol)?.avgCost ?? fillPx;
  const pnlUsd = realizedPnlForLongClose({ qty: fillQty, exitPx: fillPx, avgCost, feesUsd });

  await recordRealizedOutcome(prisma, {
    workspaceId: row.workspaceId,
    agent,
    metricMode: "live",
    botMode: ws.botMode as "live_limited" | "live_full",
    symbol: row.symbol,
    side: "sell",
    pnlUsd,
    notionalUsd: fillQty * fillPx,
    orderIntentId: row.orderIntentId,
    brokerOrderId: row.id,
    idempotencyParts: ["live", row.id, String(fillQty), String(fillPx)],
  });
}

/** Bot-initiated re-price cancels are continued by the reconciler; everything else closes the intent. */
async function settleIntentAfterTerminal(prisma: PrismaClient, row: Row, chain: CardChain | null): Promise<void> {
  if (row.status === "cancelled" && row.cancelReason === "reprice") return;
  const rows = await prisma.brokerOrder.findMany({ where: { orderIntentId: row.orderIntentId } });
  const anyFill = rows.some((r) => Number(r.filledQuantity) > 0);
  let status: string;
  if (row.status === "filled") status = "executed";
  else if (anyFill) status = "partially_filled";
  else if (row.status === "rejected") status = "rejected";
  else status = row.cancelReason === "kill_switch" || row.cancelReason === "loss_limit" || !row.cancelReason ? "cancelled" : "expired";
  await prisma.orderIntent.update({
    where: { id: row.orderIntentId },
    data: {
      status,
      executedAt: anyFill ? new Date() : undefined,
      policyReason: status === "executed" ? undefined : (row.cancelReason ?? row.rejectReason ?? undefined),
    },
  });
  await chain?.finish(status === "executed" || status === "partially_filled" ? "completed" : "rejected");
}
