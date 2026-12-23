import type { PrismaClient } from "@alphabot/db";
import { usEquityMarketClock, type BotMode } from "@alphabot/core-domain";
import { nextUrgency, type Urgency } from "@alphabot/quant";
import { BrokerError, quoteMid, type BrokerPort } from "@alphabot/venues";
import type { Queue } from "bullmq";
import { CardChain, json } from "./lib/cards.js";
import { getActiveBroker, getMarketData, persistSessionToken, type ActiveBroker } from "./lib/connections.js";
import { emitHqEvent } from "./lib/hq-events.js";
import { applyBrokerOrder } from "./lib/orders.js";
import { loadLiveState, OPEN_ORDER_STATUSES } from "./lib/state.js";
import { MAX_ATTEMPTS, getQuote, type ExecutionJob, type SignalMeta } from "./execution.js";

export const UNCONFIRMED_ATTENTION_AFTER_MS = Number(process.env.UNCONFIRMED_ATTENTION_AFTER_MS ?? 60_000);
const CANCEL_MINUTES_BEFORE_CLOSE = 2;

type Row = Awaited<ReturnType<PrismaClient["brokerOrder"]["findUniqueOrThrow"]>>;

export async function processReconcile(
  prisma: PrismaClient,
  executionQueue: Queue,
  workspaceId: string,
  opts?: { activeBroker?: ActiveBroker },
) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
  if (!ws) return { skipped: "no_workspace" };
  const active = opts?.activeBroker ?? (await getActiveBroker(prisma, ws.id));
  if (!active) return { skipped: "no_broker" };
  const user = await prisma.user.findUnique({ where: { id: ws.userId } });
  const clock = usEquityMarketClock();
  const summary = { synced: 0, cancelled: 0, repriced: 0, needsAttention: 0, lossLimitTripped: false };

  const rows = await prisma.brokerOrder.findMany({
    where: { workspaceId: ws.id, venueConnectionId: active.connectionId, status: { in: OPEN_ORDER_STATUSES } },
    orderBy: { createdAt: "asc" },
  });

  for (let row of rows) {
    const intent = await prisma.orderIntent.findUnique({ where: { id: row.orderIntentId } });
    const chain = intent?.botRunId ? await CardChain.resume(prisma, intent.botRunId) : null;
    let bo;
    try {
      bo = await active.broker.getOrder(row.id);
    } catch (e) {
      if (e instanceof BrokerError && !e.ambiguous && e.code !== "UNAVAILABLE" && e.code !== "RATE_LIMITED") throw e;
      continue;
    }

    if (!bo) {
      await handleMissing(prisma, active.broker, ws.userId, row, chain, summary);
      continue;
    }
    row = (await applyBrokerOrder(prisma, row, bo, chain)).row;
    summary.synced++;
    if (!OPEN_ORDER_STATUSES.includes(row.status) || row.cancelReason) continue;

    const reason =
      user?.killSwitch
        ? "kill_switch"
        : !clock.isOpen || clock.minutesToClose <= CANCEL_MINUTES_BEFORE_CLOSE
          ? "market_close"
          : row.deadlineAt && row.deadlineAt.getTime() < Date.now()
            ? await deadlineDecision(prisma, ws.id, row, intent, active.broker)
            : null;
    if (reason) {
      await cancelForReason(prisma, active.broker, row, reason, chain);
      summary.cancelled++;
    }
  }

  // Silently re-check orders marked needs_attention: if the broker later reports them, apply truth (never resend).
  const attentionRows = await prisma.brokerOrder.findMany({
    where: { workspaceId: ws.id, venueConnectionId: active.connectionId, status: "needs_attention" },
    orderBy: { createdAt: "asc" },
  });
  for (const row of attentionRows) {
    let bo = null;
    try {
      bo = await active.broker.getOrder(row.id);
    } catch {
      continue;
    }
    if (!bo) continue;
    const intent = await prisma.orderIntent.findUnique({ where: { id: row.orderIntentId } });
    const chain = intent?.botRunId ? await CardChain.resume(prisma, intent.botRunId) : null;
    await applyBrokerOrder(prisma, row, bo, chain);
    summary.synced++;
  }

  // Continue intents whose previous attempt was cancelled for a re-price.
  const repriceRows = await prisma.brokerOrder.findMany({
    where: { workspaceId: ws.id, status: "cancelled", cancelReason: "reprice" },
  });
  for (const row of repriceRows) {
    const successor = await prisma.brokerOrder.findFirst({ where: { orderIntentId: row.orderIntentId, attempt: { gt: row.attempt } } });
    if (successor) continue;
    const intent = await prisma.orderIntent.findUnique({ where: { id: row.orderIntentId } });
    if (!intent || intent.status !== "working") continue;
    const next = nextUrgency(row.urgency as Urgency) ?? "high";
    const job: ExecutionJob = { orderIntentId: row.orderIntentId, attempt: row.attempt + 1, urgency: next };
    await executionQueue.add("execute", job, { jobId: `${row.orderIntentId}-a${row.attempt + 1}` });
    summary.repriced++;
  }

  // Refresh balances, deployed capital and PnL from broker truth.
  try {
    const live = await loadLiveState(prisma, ws, active);
    await persistSessionToken(prisma, active.connectionId, active.broker);
    await prisma.workspace.update({
      where: { id: ws.id },
      data: { tradingBudgetConsumedUsd: live.book.deployedCapitalUsd, pnlSinceBudgetStartUsd: live.book.pnlUsd },
    });
    const lossLimit = ws.lossLimitUsd == null ? null : Number(ws.lossLimitUsd);
    if (lossLimit != null && live.book.pnlUsd <= -lossLimit && !user?.killSwitch) {
      summary.lossLimitTripped = true;
      await tripLossLimit(prisma, active.broker, ws, live.book.pnlUsd, lossLimit);
    }
  } catch (e) {
    return { ...summary, stateError: (e as Error).message };
  }
  return summary;
}

/** Re-price only when the setup still holds; sells always continue (they are exits). */
async function deadlineDecision(
  prisma: PrismaClient,
  workspaceId: string,
  row: Row,
  intent: { sizingJson: unknown } | null,
  broker: BrokerPort,
): Promise<string> {
  if (Number(row.filledQuantity) > 0) return "deadline";
  if (row.attempt >= MAX_ATTEMPTS || nextUrgency(row.urgency as Urgency) === null) return "deadline";
  if (row.side === "sell") return "reprice";
  const signal = ((intent?.sizingJson ?? {}) as { signal?: SignalMeta }).signal;
  if (!signal) return "reprice";
  const md = await getMarketData(prisma, workspaceId, { broker, allowMock: false });
  if (!md) return "deadline";
  try {
    const { quote } = await getQuote(md, row.symbol);
    const moved = ((quoteMid(quote) - signal.refMid) / signal.refMid) * 10_000;
    return moved > signal.expectedEdgeBps * 0.5 ? "signal_decayed" : "reprice";
  } catch {
    return "deadline";
  }
}

async function cancelForReason(prisma: PrismaClient, broker: BrokerPort, row: Row, reason: string, chain: CardChain | null) {
  await prisma.brokerOrder.update({ where: { id: row.id }, data: { cancelReason: reason } });
  const explain: Record<string, string> = {
    reprice: "Not filled by the deadline and the setup still holds: cancelling to re-price one step more aggressive.",
    deadline: "Deadline reached; no more re-prices for this order.",
    signal_decayed: "Price already moved past half the expected edge without us; the trade is no longer worth chasing.",
    market_close: "Market is closing; open day orders are cancelled.",
    kill_switch: "Kill switch is on; cancelling all bot orders.",
    loss_limit: "Loss limit reached; cancelling all bot orders.",
  };
  await chain?.add(
    reason === "reprice" ? "Reprice" : "ErrorOrReject",
    reason === "reprice" ? `Re-pricing (attempt ${row.attempt} → ${row.attempt + 1})` : `Cancelled: ${reason.replace("_", " ")}`,
    explain[reason] ?? reason,
    json({ clientOrderId: row.id, reason, attempt: row.attempt }),
    { orderIntentId: row.orderIntentId },
  );
  try {
    const bo = await broker.cancelOrder(row.id);
    const fresh = await prisma.brokerOrder.findUniqueOrThrow({ where: { id: row.id } });
    await applyBrokerOrder(prisma, fresh, bo, chain);
  } catch {
    // Reconciled on the next pass.
  }
}

/**
 * When broker.getOrder returns null for an open order, NEVER auto re-send placeOrder.
 * Wait through the grace window, re-check once more, and if still missing mark as
 * needs_attention so it is surfaced and blocks duplicate orders for this symbol.
 */
async function handleMissing(
  prisma: PrismaClient,
  broker: BrokerPort,
  userId: string,
  row: Row,
  chain: CardChain | null,
  summary: { synced: number; needsAttention: number },
) {
  const age = Date.now() - (row.submittedAt ?? row.createdAt).getTime();
  if (age < UNCONFIRMED_ATTENTION_AFTER_MS) return;

  // Confirm with one more lookup before escalating — never re-send placeOrder.
  try {
    const retry = await broker.getOrder(row.id);
    if (retry) {
      await applyBrokerOrder(prisma, row, retry, chain);
      summary.synced++;
      return;
    }
  } catch (e) {
    if (e instanceof BrokerError && !e.ambiguous && e.code !== "UNAVAILABLE" && e.code !== "RATE_LIMITED") throw e;
    return;
  }

  const reason = "ORDER_NOT_FOUND: broker lookup returned not found after submission; manual review required (never auto-resent)";
  await prisma.brokerOrder.update({
    where: { id: row.id },
    data: { status: "needs_attention", rejectReason: reason },
  });
  await prisma.orderIntent.update({
    where: { id: row.orderIntentId },
    data: { status: "needs_attention", policyReason: "ORDER_NOT_FOUND" },
  });
  await prisma.auditEvent.create({
    data: {
      userId,
      action: "order_needs_attention",
      metaJson: json({
        brokerOrderId: row.id,
        orderIntentId: row.orderIntentId,
        symbol: row.symbol,
        side: row.side,
        reason: "ORDER_NOT_FOUND",
      }),
    },
  });
  await chain?.add(
    "ErrorOrReject",
    `Order needs attention · ${row.side} ${row.symbol}`,
    "Broker lookup returned not found after submission. The order was NOT re-sent to avoid duplicates, and new orders for this symbol are blocked until reviewed.",
    json({ clientOrderId: row.id, symbol: row.symbol, side: row.side, reason: "ORDER_NOT_FOUND" }),
    { orderIntentId: row.orderIntentId },
  );
  emitHqEvent(prisma, {
    workspaceId: row.workspaceId,
    kind: "broker_telemetry",
    stage: "reconcile_fill",
    queueStatus: "rejected",
    unitId: null,
    unitLabel: row.symbol,
    botRunId: chain?.runId ?? null,
    orderIntentId: row.orderIntentId,
    brokerOrderId: row.id,
    correlationId: chain?.runId ?? row.orderIntentId,
    source: "live",
    payload: {
      operation: "reconcile",
      status: "needs_attention",
      detail: `Order ${row.id} (${row.side} ${row.symbol}) not found at broker — blocked duplicates, manual review required`,
    },
  });
  summary.needsAttention++;
}

async function tripLossLimit(
  prisma: PrismaClient,
  broker: BrokerPort,
  ws: { id: string; userId: string; botMode: string },
  pnl: number,
  limit: number,
) {
  await prisma.user.update({ where: { id: ws.userId }, data: { killSwitch: true } });
  await prisma.botInstance.updateMany({ where: { workspaceId: ws.id }, data: { status: "stopped" } });
  await prisma.auditEvent.create({
    data: { userId: ws.userId, action: "loss_limit_tripped", metaJson: json({ pnl, limit, mode: ws.botMode as BotMode }) },
  });
  const { resolveActiveAgent } = await import("./lib/agent-metrics.js");
  const agentRef = await resolveActiveAgent(prisma, ws.id);
  const chain = await CardChain.start(prisma, {
    workspaceId: ws.id,
    botInstanceId: null,
    symbol: null,
    agentId: agentRef?.agentId,
    agentVersionId: agentRef?.agentVersionId,
    meta: { engine: "reconciler" },
  });
  await chain.add(
    "ErrorOrReject",
    "Loss limit reached: bot stopped",
    `PnL since the budget started is -$${(-pnl).toFixed(2)}, at or beyond your -$${limit.toFixed(2)} limit. The kill switch is on and open bot orders are being cancelled. Review the cards before restarting.`,
    json({ pnl, limit }),
  );
  await chain.finish("rejected");
  await cancelAllBotOrders(prisma, broker, ws.id, "loss_limit");
}

export async function cancelAllBotOrders(prisma: PrismaClient, broker: BrokerPort, workspaceId: string, reason: string): Promise<number> {
  const rows = await prisma.brokerOrder.findMany({ where: { workspaceId, status: { in: OPEN_ORDER_STATUSES } } });
  for (const row of rows) {
    const intent = await prisma.orderIntent.findUnique({ where: { id: row.orderIntentId } });
    const chain = intent?.botRunId ? await CardChain.resume(prisma, intent.botRunId) : null;
    await cancelForReason(prisma, broker, row, reason, chain);
  }
  return rows.length;
}
