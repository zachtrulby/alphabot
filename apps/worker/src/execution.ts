import { createHash } from "node:crypto";
import type { PrismaClient } from "@alphabot/db";
import {
  MIN_BROKER_ORDER_USD,
  evaluateOrderIntent,
  isLiveMode,
  strategyProfileSchema,
  type BotMode,
  type StrategyProfile,
} from "@alphabot/core-domain";
import {
  edgeCoversCosts,
  estimateFillProbability,
  fractionalAllowed,
  limitPriceFor,
  sizeOrder,
  sizePaperOrder,
  type Urgency,
} from "@alphabot/quant";
import {
  CompositeMarketData,
  checkQuote,
  quoteAgeMs,
  quoteMid,
  quoteSpreadBps,
  type BrokerOrderRequest,
  type MarketDataPort,
  type Quote,
  type QuoteSample,
} from "@alphabot/venues";
import { CardChain, json } from "./lib/cards.js";
import { getActiveBroker, getMarketData, persistSessionToken, type ActiveBroker } from "./lib/connections.js";
import { emitHqEvent, hqSourceFromBotMode } from "./lib/hq-events.js";
import { applyBrokerOrder, submitOrder } from "./lib/orders.js";
import { buildPolicyContext, loadLiveState, type LiveState } from "./lib/state.js";

export const MAX_QUOTE_AGE_MS = Number(process.env.MAX_QUOTE_AGE_MS ?? 2000);
export const MAX_SPREAD_BPS = Number(process.env.MAX_SPREAD_BPS ?? 30);
export const MAX_ATTEMPTS = 3;

export type SignalMeta = { expectedEdgeBps: number; sigma1h: number; refMid: number; reason: string };

export type ExecutionJob = { orderIntentId: string; attempt?: number; urgency?: Urgency };

export async function getQuote(md: MarketDataPort, symbol: string): Promise<{ quote: Quote; samples: QuoteSample[] }> {
  if (md instanceof CompositeMarketData) return md.getQuoteDetailed(symbol);
  const quote = await md.getQuote(symbol);
  return { quote, samples: [] };
}

/**
 * Deterministic broker clientOrderId for (orderIntentId, attempt), <= 32 chars for Webull/Alpaca/MockBroker.
 * Ensures crash-and-retry can never generate a second BrokerOrder row or second clientOrderId for the same attempt.
 */
export function deterministicClientOrderId(orderIntentId: string, attempt: number): string {
  const direct = `${orderIntentId}a${attempt}`;
  if (direct.length <= 32) return direct;
  return createHash("sha256").update(`${orderIntentId}:a${attempt}`).digest("hex").slice(0, 25);
}

export function deadlineMinutes(u: Urgency): number {
  return u === "high" ? 5 : 10;
}

export async function processExecution(
  prisma: PrismaClient,
  job: ExecutionJob,
  opts?: { activeBroker?: ActiveBroker },
) {
  const attempt = job.attempt ?? 1;
  const intent = await prisma.orderIntent.findUnique({ where: { id: job.orderIntentId } });
  if (!intent) return { skipped: "not_found" };
  const existingAttemptOrder = await prisma.brokerOrder.findFirst({
    where: { orderIntentId: intent.id, attempt },
  });
  if (existingAttemptOrder && existingAttemptOrder.status !== "submitting") {
    return { skipped: "already_submitted", brokerOrderId: existingAttemptOrder.id, status: existingAttemptOrder.status };
  }
  const recoveringUnsent =
    attempt === 1 &&
    intent.status === "working" &&
    existingAttemptOrder?.status === "submitting" &&
    existingAttemptOrder.submittedAt == null;
  if (attempt === 1 && intent.status !== "pending" && !recoveringUnsent) return { skipped: intent.status };
  if (attempt > 1 && intent.status !== "working") return { skipped: intent.status };

  const ws = await prisma.workspace.findUnique({ where: { id: intent.workspaceId } });
  if (!ws) return { skipped: "no_workspace" };
  const user = await prisma.user.findUnique({ where: { id: ws.userId } });
  const { resolveActiveAgent } = await import("./lib/agent-metrics.js");
  const priorRun = intent.botRunId
    ? await prisma.botRun.findFirst({
        where: { id: intent.botRunId, workspaceId: ws.id },
        select: { agentId: true, agentVersionId: true, botInstanceId: true },
      })
    : null;
  let agentRef =
    priorRun?.agentId && priorRun.agentVersionId
      ? { agentId: priorRun.agentId, agentVersionId: priorRun.agentVersionId }
      : await resolveActiveAgent(prisma, ws.id);
  const chain =
    (intent.botRunId ? await CardChain.resume(prisma, intent.botRunId) : null) ??
    (await CardChain.start(prisma, {
      workspaceId: ws.id,
      botInstanceId: priorRun?.botInstanceId ?? null,
      symbol: intent.symbol,
      agentId: agentRef?.agentId,
      agentVersionId: agentRef?.agentVersionId,
      meta: { engine: "manual-intent" },
    }));
  if (!intent.botRunId) await prisma.orderIntent.update({ where: { id: intent.id }, data: { botRunId: chain.runId } });

  const prior = attempt > 1 ? await prisma.brokerOrder.findMany({ where: { orderIntentId: intent.id } }) : [];
  const priorFilledQty = prior.reduce((a, o) => a + Number(o.filledQuantity), 0);
  const priorFilledUsd = prior.reduce((a, o) => a + Number(o.filledQuantity) * Number(o.avgFillPrice ?? 0), 0);

  const hqSource = hqSourceFromBotMode(ws.botMode);
  const unitId = agentRef?.agentId ?? null;
  const unitLabel = agentRef?.agentId ?? intent.symbol;

  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "queue_state",
    stage: "venue_execution",
    queueStatus: "in_flight",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: hqSource,
    payload: { status: "in_flight", label: `${intent.side} ${intent.symbol}`, detail: `attempt ${attempt}` },
  });

  const reject = async (code: string, title: string, detail: string, payload: unknown = {}) => {
    // A later attempt that cannot proceed keeps what earlier attempts already filled.
    const status = priorFilledQty > 0 ? "partially_filled" : "rejected";
    await prisma.orderIntent.update({ where: { id: intent.id }, data: { status, policyReason: code } });
    await prisma.auditEvent.create({
      data: { userId: ws.userId, action: "order_rejected", metaJson: json({ orderIntentId: intent.id, code, detail }) },
    });
    await chain.add("ErrorOrReject", title, detail, json({ code, ...(payload as object) }), { orderIntentId: intent.id });
    await chain.finish("rejected");
    emitHqEvent(prisma, {
      workspaceId: ws.id,
      kind: "queue_state",
      stage: "venue_execution",
      queueStatus: "rejected",
      unitId,
      unitLabel,
      botRunId: chain.runId,
      orderIntentId: intent.id,
      correlationId: chain.runId,
      source: hqSource,
      payload: { status: "rejected", label: `${intent.side} ${intent.symbol}`, detail: code },
    });
    return { rejected: code };
  };

  let profileRow =
    agentRef?.agentId != null
      ? await prisma.strategyProfile.findFirst({
          where: { workspaceId: ws.id, agentId: agentRef.agentId },
        })
      : null;
  if (!profileRow) {
    profileRow = await prisma.strategyProfile.findFirst({ where: { workspaceId: ws.id, isActive: true } });
  }
  if (!profileRow) return reject("NO_ACTIVE_PROFILE", "No active strategy", "Activate a strategy profile first.");
  const profile = strategyProfileSchema.parse(profileRow.configJson);
  const mode = ws.botMode as BotMode;
  const side = intent.side as "buy" | "sell";
  const urgency = (job.urgency ?? intent.urgency) as Urgency;
  const prevSizing = (intent.sizingJson ?? {}) as { signal?: SignalMeta; requestedNotionalUsd?: number };
  const signal = prevSizing.signal;
  // notionalUsd is overwritten with the sized amount; re-price attempts size against the original request.
  const requestedNotionalUsd = prevSizing.requestedNotionalUsd ?? Number(intent.notionalUsd);

  // Re-check bot state for queued bot-driven jobs: stopped blocks all orders; paused blocks buys while allowing exits.
  // Only orders that belong to a bot run bound to a bot instance are gated. Manual intents get a
  // "manual-intent" run with no botInstanceId on their first attempt, so a re-price attempt must not
  // be attributed to the agent's bot (which signal ticks may have auto-created as "stopped").
  const boundBot = priorRun?.botInstanceId
    ? await prisma.botInstance.findUnique({ where: { id: priorRun.botInstanceId } })
    : null;
  if (boundBot?.status === "stopped") {
    return reject("BOT_STOPPED", "Bot is stopped", "Queued order skipped because the quant is stopped.");
  }
  if (boundBot?.status === "paused" && side === "buy") {
    return reject("BOT_PAUSED", "Bot is paused", "Queued buy skipped because the quant is paused (exits remain active).");
  }

  if (mode === "paper") {
    return executePaper(prisma, {
      intent,
      ws,
      profile,
      chain,
      killSwitch: user?.killSwitch ?? false,
      agentRef,
    });
  }

  // ---- live / shadow ----
  const active = isLiveMode(mode) || mode === "live_shadow" ? (opts?.activeBroker ?? (await getActiveBroker(prisma, ws.id))) : null;
  // Fail closed: live_limited / live_full must target a live brokerage API, never paper/sandbox.
  if (isLiveMode(mode) && active && active.environment !== "live") {
    return reject(
      "LIVE_BROKER_REQUIRED",
      "Live mode needs a live brokerage connection",
      `Active broker environment is "${active.environment}". Connect and validate live API keys before placing live orders.`,
    );
  }
  if (isLiveMode(mode) && !active) {
    return reject("BROKER_NOT_CONFIGURED", "No broker", "No validated live broker connection.");
  }

  // Crash recovery: if a BrokerOrder row for (orderIntentId, attempt) already exists, check broker truth
  // before re-running sizing/policy so an already-accepted order is recovered instead of rejected or re-sent.
  if (existingAttemptOrder && active) {
    const existingAtBroker = await active.broker.getOrder(existingAttemptOrder.id).catch(() => null);
    if (existingAtBroker) {
      await prisma.orderIntent.updateMany({
        where: { id: intent.id, status: "pending" },
        data: { status: "working" },
      });
      await applyBrokerOrder(prisma, existingAttemptOrder, existingAtBroker, chain);
      return { recovered: existingAttemptOrder.id, status: existingAtBroker.status, attempt };
    }
    if (existingAttemptOrder.submittedAt != null) {
      await prisma.brokerOrder.updateMany({
        where: { id: existingAttemptOrder.id, status: "submitting" },
        data: { status: "unknown" },
      });
      await prisma.orderIntent.updateMany({
        where: { id: intent.id, status: "pending" },
        data: { status: "working" },
      });
      return { skipped: "already_claimed", brokerOrderId: existingAttemptOrder.id, attempt };
    }
  }
  let live: LiveState | null = null;
  if (active) {
    try {
      live = await loadLiveState(prisma, ws, active);
      await persistSessionToken(prisma, active.connectionId, active.broker);
    } catch (e) {
      return reject("BROKER_UNAVAILABLE", "Could not read the broker account", (e as Error).message);
    }
  }

  const md = await getMarketData(prisma, ws.id, { broker: active?.broker, allowMock: false });
  let quote: Quote | null = null;
  let samples: QuoteSample[] = [];
  if (md) {
    try {
      ({ quote, samples } = await getQuote(md, intent.symbol));
    } catch (e) {
      samples = [];
      await chain.add("MarketSnapshot", `No quote · ${intent.symbol}`, (e as Error).message, json({ symbol: intent.symbol }), {
        orderIntentId: intent.id,
      });
    }
  }
  const guard = quote
    ? checkQuote(quote, { maxQuoteAgeMs: MAX_QUOTE_AGE_MS, maxSpreadBps: MAX_SPREAD_BPS, hasBidAsk: md?.hasBidAsk })
    : ({ ok: false, code: "NO_MARKET_DATA", detail: "No market-data feed configured or reachable" } as const);
  if (quote) {
    await chain.add(
      "MarketSnapshot",
      `Quote at execution · ${intent.symbol} ${quote.bid.toFixed(2)} × ${quote.ask.toFixed(2)}`,
      `${quote.source}, ${quoteAgeMs(quote)} ms old, spread ${quoteSpreadBps(quote).toFixed(1)} bps${guard.ok ? "" : ` · ${guard.detail}`}`,
      json({ quote, samples, guard }),
      { orderIntentId: intent.id },
    );
  }

  // Sizing needs a usable quote; without one the policy still runs so the checklist is visible.
  const price = quote && guard.ok ? limitPriceFor({ side, urgency, quote, slippageBps: profile.slippageBps }) : null;
  const held = live?.book.positions.find((p) => p.symbol === intent.symbol);
  let request: BrokerOrderRequest | null = null;
  let notional = Math.max(0, requestedNotionalUsd - priorFilledUsd);
  let sizingDetail: Record<string, unknown> = {};
  let sizingFailure: { code: string; detail: string } | null = null;

  if (price && quote && live) {
    const fracOk =
      ws.fractionalEnabled && fractionalAllowed({ spreadBps: quoteSpreadBps(quote), quoteAgeMs: quoteAgeMs(quote) });
    if (side === "buy") {
      const budgetLeft = (live.effectiveBudgetUsd ?? 0) - live.book.deployedCapitalUsd;
      const cashLeft = live.cash.settledCashUsd - live.cash.frozenCashUsd;
      const available = Math.max(0, Math.min(requestedNotionalUsd - priorFilledUsd, budgetLeft, cashLeft));
      const s = sizeOrder({ availableUsd: available, limitPrice: price.price, minOrderUsd: MIN_BROKER_ORDER_USD, fractionalEnabled: fracOk });
      sizingDetail = { available, budgetLeft, cashLeft, result: s, budgetNote: live.budgetNote };
      if (!s.ok) sizingFailure = { code: s.code, detail: s.detail };
      else if (s.mode === "whole") {
        notional = s.notionalUsd;
        request = order(intent.symbol, side, { kind: "quantity", quantity: String(s.quantity) }, "limit", price.price);
      } else {
        notional = s.amountUsd;
        request = order(intent.symbol, side, { kind: "amount", amountUsd: s.amountUsd.toFixed(2) }, "market");
      }
    } else {
      const qty = held?.quantity ?? 0;
      const whole = Math.floor(qty + 1e-9);
      if (whole >= 1) {
        notional = whole * price.price;
        request = order(intent.symbol, side, { kind: "quantity", quantity: String(whole) }, "limit", price.price);
      } else if (qty > 0 && fracOk) {
        notional = qty * quoteMid(quote);
        request = order(intent.symbol, side, { kind: "quantity", quantity: qty.toFixed(5) }, "market");
      } else {
        sizingFailure = { code: "NOTHING_TO_SELL", detail: `Bot holds ${qty} ${intent.symbol}` };
      }
      sizingDetail = { heldQuantity: qty };
    }
  }

  const ctx = await buildPolicyContext(prisma, {
    ws,
    killSwitch: user?.killSwitch ?? false,
    active,
    live,
    symbol: intent.symbol,
    price: quote ? quoteMid(quote) : null,
    excludeIntentId: intent.id,
  });
  const decision = evaluateOrderIntent({ symbol: intent.symbol, side, notionalUsd: notional }, profile, ctx);
  await prisma.orderIntent.update({ where: { id: intent.id }, data: { policyJson: json(decision) } });
  await chain.add(
    "PolicyDecision",
    decision.ok ? "Policy: all checks passed" : `Policy: blocked (${decision.code})`,
    decision.ok
      ? `${decision.checks.length} checks passed for $${notional.toFixed(2)}.`
      : `${decision.reason}. ${decision.checks.find((c) => !c.ok)?.detail ?? ""}`,
    json({ ...decision, notionalUsd: notional, attempt }),
    { orderIntentId: intent.id },
  );
  if (!decision.ok) return reject(decision.code, `Blocked by policy: ${decision.code}`, decision.reason, { checks: decision.checks });
  if (!guard.ok) return reject(guard.code, "Market data not good enough to price", guard.detail);
  if (sizingFailure) return reject(sizingFailure.code, "Order could not be sized", sizingFailure.detail, sizingDetail);
  if (!price || !request || !active || !quote) return reject("BROKER_NOT_CONFIGURED", "No broker", "No validated broker connection.");

  if (side === "buy" && signal && !edgeCoversCosts({ expectedEdgeBps: signal.expectedEdgeBps, costVsMidBps: price.costVsMidBps, feeBps: profile.feeBps })) {
    return reject(
      "EDGE_TOO_SMALL",
      "Expected edge does not cover costs",
      `Edge ${signal.expectedEdgeBps.toFixed(1)} bps vs cost ${price.costVsMidBps.toFixed(1)} bps + fees ${profile.feeBps} bps at this price.`,
    );
  }

  const horizon = deadlineMinutes(urgency);
  const history = await fillHistory(prisma, ws.id);
  const fill =
    request.orderType === "limit"
      ? estimateFillProbability({
          side,
          limitPrice: price.price,
          quote,
          sigmaPerMinute: (signal?.sigma1h ?? 0.01) / Math.sqrt(60),
          horizonMinutes: horizon,
          history,
        })
      : { probability: 1, modelProbability: 1, sampleSize: history.total };

  const sizing = {
    ...(intent.sizingJson as object | null),
    requestedNotionalUsd,
    attempt,
    urgency,
    limitPrice: request.orderType === "limit" ? price.price : null,
    orderType: request.orderType,
    sizing: request.sizing,
    notionalUsd: notional,
    fill,
    price,
    ...sizingDetail,
  };
  await chain.add(
    attempt === 1 ? "OrderIntent" : "Reprice",
    request.orderType === "limit"
      ? `${side === "buy" ? "Buy" : "Sell"} ${request.sizing.kind === "quantity" ? request.sizing.quantity : "?"} ${intent.symbol} @ $${price.price.toFixed(2)} limit`
      : `${side === "buy" ? "Buy" : "Sell"} $${notional.toFixed(2)} of ${intent.symbol} (fractional market order)`,
    `${urgency} urgency${price.capped ? " (capped by slippage limit)" : ""}. Estimated fill chance in ${horizon} min: ${Math.round(fill.probability * 100)}%${fill.sampleSize ? ` (based on ${fill.sampleSize} past orders)` : " (model only, no fills yet)"}.`,
    json(sizing),
    { orderIntentId: intent.id },
  );

  // Block duplicates if another order for this symbol needs manual attention.
  const attentionForSymbol = await prisma.brokerOrder.findFirst({
    where: {
      workspaceId: ws.id,
      symbol: intent.symbol,
      status: "needs_attention",
      orderIntentId: { not: intent.id },
    },
  });
  if (attentionForSymbol) {
    return reject(
      "SYMBOL_NEEDS_ATTENTION",
      "Symbol blocked pending order review",
      `Broker order ${attentionForSymbol.id} for ${intent.symbol} needs attention; blocking new orders to prevent duplicates.`,
      { brokerOrderId: attentionForSymbol.id },
    );
  }

  // Crash-safe & idempotent order creation: atomic BrokerOrder + OrderIntent transition with deterministic clientOrderId.
  const clientOrderId = deterministicClientOrderId(intent.id, attempt);
  const row = await prisma.$transaction(async (tx) => {
    const existing = await tx.brokerOrder.findFirst({
      where: { OR: [{ id: clientOrderId }, { orderIntentId: intent.id, attempt }] },
    });
    if (existing) {
      await tx.orderIntent.updateMany({
        where: { id: intent.id, status: "pending" },
        data: { status: "working", urgency, sizingJson: json(sizing), notionalUsd: notional },
      });
      return existing;
    }
    const created = await tx.brokerOrder.create({
      data: {
        id: clientOrderId,
        workspaceId: ws.id,
        orderIntentId: intent.id,
        venueConnectionId: active.connectionId,
        attempt,
        status: "submitting",
        orderType: request.orderType,
        side,
        symbol: intent.symbol,
        urgency,
        quantity: request.sizing.kind === "quantity" ? Number(request.sizing.quantity) : Number(request.sizing.amountUsd) / quoteMid(quote),
        limitPrice: request.orderType === "limit" ? price.price : null,
        quoteJson: json({ source: quote.source, bid: quote.bid, ask: quote.ask, mid: quoteMid(quote), lagMs: quoteAgeMs(quote) }),
        deadlineAt: new Date(Date.now() + horizon * 60_000),
      },
    });
    await tx.orderIntent.update({
      where: { id: intent.id },
      data: { status: "working", urgency, sizingJson: json(sizing), notionalUsd: notional },
    });
    return created;
  });

  if (row.status !== "submitting") {
    return { skipped: "already_submitted", brokerOrderId: row.id, status: row.status };
  }

  // Before calling placeOrder, check if the broker already has this clientOrderId (e.g. crash right after broker accepted).
  const alreadyAtBroker = await active.broker.getOrder(row.id).catch(() => null);
  if (alreadyAtBroker) {
    await applyBrokerOrder(prisma, row, alreadyAtBroker, chain);
    return { recovered: row.id, status: alreadyAtBroker.status, attempt };
  }

  // Atomic CAS claim: only one worker may ever call placeOrder for this BrokerOrder row.
  const claimedAt = new Date();
  const claimed = await prisma.brokerOrder.updateMany({
    where: { id: row.id, status: "submitting", submittedAt: null },
    data: { submittedAt: claimedAt },
  });
  if (claimed.count === 0) {
    // Another run already claimed submission (or crashed mid-placeOrder); mark unknown so reconcile resolves it without resending.
    await prisma.brokerOrder.updateMany({
      where: { id: row.id, status: "submitting" },
      data: { status: "unknown" },
    });
    return { skipped: "already_claimed", brokerOrderId: row.id, attempt };
  }

  await chain.finish("working");
  await submitOrder(prisma, active.broker, { ...row, submittedAt: claimedAt }, { ...request, clientOrderId: row.id }, chain);
  return { submitted: row.id, attempt };
}

function order(
  symbol: string,
  side: "buy" | "sell",
  sizing: BrokerOrderRequest["sizing"],
  orderType: "limit" | "market",
  limitPrice?: number,
): BrokerOrderRequest {
  return {
    clientOrderId: "",
    symbol,
    side,
    sizing,
    orderType,
    limitPrice: limitPrice != null ? limitPrice.toFixed(limitPrice >= 1 ? 2 : 4) : undefined,
    timeInForce: "day",
    session: "core",
  };
}

/** How often the bot's own limit orders filled before their deadline (calibrates the fill model). */
async function fillHistory(prisma: PrismaClient, workspaceId: string): Promise<{ filled: number; total: number }> {
  const rows = await prisma.brokerOrder.findMany({
    where: { workspaceId, orderType: "limit", status: { in: ["filled", "cancelled", "partially_filled"] } },
    select: { status: true, closedAt: true, deadlineAt: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const filled = rows.filter((r) => r.status === "filled" && (!r.deadlineAt || !r.closedAt || r.closedAt <= r.deadlineAt)).length;
  return { filled, total: rows.length };
}

/* ---------------- paper ---------------- */

type PaperPos = { symbol: string; qty: number; avgPx: number };

async function executePaper(
  prisma: PrismaClient,
  input: {
    intent: { id: string; symbol: string; side: string; notionalUsd: unknown };
    ws: {
      id: string;
      userId: string;
      tradingBudgetUsd: unknown;
      botMode: string;
      lossLimitUsd: unknown;
      budgetStartedAt: Date | null;
      riskProfile: unknown;
      liveTradingEnabled: boolean;
      fractionalEnabled: boolean;
    };
    profile: StrategyProfile;
    chain: CardChain;
    killSwitch: boolean;
    agentRef: { agentId: string; agentVersionId: string } | null;
  },
) {
  const { intent, ws, profile, chain } = input;
  const md = (await getMarketData(prisma, ws.id, { allowMock: true }))!;
  const { quote } = await getQuote(md, intent.symbol);
  const side = intent.side as "buy" | "sell";
  const px = side === "buy" ? quote.ask : quote.bid;
  const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } });
  const positions = ((paper?.positions as PaperPos[] | null) ?? []).slice();
  const deployed = positions.reduce((a, p) => a + p.qty * p.avgPx, 0);
  const idx = positions.findIndex((p) => p.symbol === intent.symbol);
  const heldQty = idx >= 0 ? positions[idx]!.qty : 0;
  const cashUsd = Number(paper?.cashUsd ?? 0);
  const budget = ws.tradingBudgetUsd == null ? null : Number(ws.tradingBudgetUsd);
  const sizing = sizePaperOrder({
    side,
    requestedNotionalUsd: Number(intent.notionalUsd),
    fillPrice: px,
    cashUsd,
    tradingBudgetUsd: budget,
    deployedCapitalUsd: deployed,
    heldQty,
    fractionalEnabled: ws.fractionalEnabled,
    minOrderUsd: MIN_BROKER_ORDER_USD,
  });

  const rejectPaper = async (code: string, decision: unknown = null) => {
    await prisma.orderIntent.update({
      where: { id: intent.id },
      data: { status: "rejected", policyReason: code, ...(decision ? { policyJson: json(decision) } : {}) },
    });
    await chain.finish("rejected");
    emitHqEvent(prisma, {
      workspaceId: ws.id,
      kind: "queue_state",
      stage: "venue_execution",
      queueStatus: "rejected",
      unitId: input.agentRef?.agentId ?? null,
      unitLabel: input.agentRef?.agentId ?? intent.symbol,
      botRunId: chain.runId,
      orderIntentId: intent.id,
      correlationId: chain.runId,
      source: "paper",
      payload: { status: "rejected", label: `${side} ${intent.symbol}`, detail: code },
    });
    return { rejected: code };
  };

  if (!paper) {
    await chain.add("ErrorOrReject", "No paper portfolio", "Create a paper portfolio before paper trading.", json({}), {
      orderIntentId: intent.id,
    });
    return rejectPaper("NO_PAPER_PORTFOLIO");
  }
  if (!sizing.ok) {
    await chain.add("ErrorOrReject", "Order could not be sized (paper)", sizing.detail, json({ sizing }), {
      orderIntentId: intent.id,
    });
    return rejectPaper(sizing.code);
  }

  const notional = sizing.notionalUsd;
  const qty = sizing.quantity;

  const ctx = await buildPolicyContext(prisma, {
    ws,
    killSwitch: input.killSwitch,
    active: null,
    live: null,
    symbol: intent.symbol,
    price: px,
    paperDeployedUsd: deployed,
    excludeIntentId: intent.id,
    agentId: input.agentRef?.agentId ?? null,
  });
  const decision = evaluateOrderIntent({ symbol: intent.symbol, side, notionalUsd: notional }, profile, ctx);
  await chain.add(
    "PolicyDecision",
    decision.ok ? "Policy: all checks passed (paper)" : `Policy: blocked (${decision.code})`,
    decision.ok ? `${decision.checks.length} checks passed.` : decision.reason,
    json({ ...decision, notionalUsd: notional, sizing }),
    { orderIntentId: intent.id },
  );
  if (!decision.ok) return rejectPaper(decision.code, decision);

  let cash = cashUsd;
  let realizedPnlUsd: number | null = null;
  if (side === "buy") {
    cash -= notional;
    if (idx >= 0) {
      const p = positions[idx]!;
      const nq = p.qty + qty;
      positions[idx] = { symbol: p.symbol, qty: nq, avgPx: (p.avgPx * p.qty + px * qty) / nq };
    } else positions.push({ symbol: intent.symbol, qty, avgPx: px });
  } else {
    cash += notional;
    const p = positions[idx]!;
    realizedPnlUsd = qty * (px - p.avgPx);
    const nq = p.qty - qty;
    if (nq <= 1e-9) positions.splice(idx, 1);
    else positions[idx] = { ...p, qty: nq };
  }
  const committed = await prisma.$transaction(async (tx) => {
    const claimed = await tx.orderIntent.updateMany({
      where: { id: intent.id, status: "pending" },
      data: { status: "executed", executedAt: new Date(), policyJson: json(decision), notionalUsd: notional },
    });
    if (claimed.count === 0) return false;
    await tx.paperPortfolio.update({ where: { id: paper.id }, data: { cashUsd: cash, positions: json(positions) } });
    return true;
  });
  if (!committed) return { skipped: "already_executed" };
  await chain.add(
    "PnLUpdate",
    `Paper fill · ${side} ${sizing.mode === "whole" ? qty.toFixed(0) : qty.toFixed(4)} ${intent.symbol} @ $${px.toFixed(2)}`,
    `Filled at the ${side === "buy" ? "ask" : "bid"} from ${quote.source} (${sizing.mode}). Paper cash now $${cash.toFixed(2)}.`,
    json({ px, qty, cash, source: quote.source, realizedPnlUsd, sizing }),
    { orderIntentId: intent.id },
  );
  await chain.finish("completed");
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "room_handoff",
    stage: "reconcile_fill",
    unitId: input.agentRef?.agentId ?? null,
    unitLabel: input.agentRef?.agentId ?? intent.symbol,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: "paper",
    payload: { fromRoom: "venue_execution", toRoom: "reconcile_fill", label: "Venue → Reconcile / Fill" },
  });
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "broker_telemetry",
    stage: "reconcile_fill",
    queueStatus: "completed",
    unitId: input.agentRef?.agentId ?? null,
    unitLabel: input.agentRef?.agentId ?? intent.symbol,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: "paper",
    payload: {
      adapter: "paper",
      environment: "paper",
      operation: "fill",
      status: "filled",
      detail: `Paper ${side} ${qty.toFixed(4)} ${intent.symbol} @ $${px.toFixed(2)}`,
    },
  });
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "queue_state",
    stage: "reconcile_fill",
    queueStatus: "completed",
    unitId: input.agentRef?.agentId ?? null,
    unitLabel: input.agentRef?.agentId ?? intent.symbol,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: "paper",
    payload: { status: "completed", label: `${side} ${intent.symbol}`, detail: "Paper fill recorded" },
  });
  await prisma.auditEvent.create({
    data: { userId: ws.userId, action: "order_executed", metaJson: json({ orderIntentId: intent.id, mode: "paper", px, qty }) },
  });
  // Floor/Desk ledger: sells = realized; open lots get a standing MTM row (updated on holds).
  try {
    const {
      resolveActiveAgent,
      recordRealizedOutcome,
      recordPaperMarkToMarket,
      clearPaperMarkToMarket,
    } = await import("./lib/agent-metrics.js");
    const agent = input.agentRef ?? (await resolveActiveAgent(prisma, ws.id));
    if (agent) {
      if (side === "sell") {
        const stillOpen = positions.find((p) => p.symbol === intent.symbol && p.qty > 1e-9);
        if (!stillOpen) {
          await clearPaperMarkToMarket(prisma, { agentId: agent.agentId, symbol: intent.symbol });
        }
        await recordRealizedOutcome(prisma, {
          workspaceId: ws.id,
          agent,
          metricMode: "paper",
          botMode: "paper",
          symbol: intent.symbol,
          side: "sell",
          pnlUsd: realizedPnlUsd ?? 0,
          notionalUsd: notional,
          orderIntentId: intent.id,
          botRunId: chain.runId,
          idempotencyParts: ["paper", intent.id],
        });
        if (stillOpen) {
          await recordPaperMarkToMarket(prisma, {
            workspaceId: ws.id,
            agent,
            symbol: intent.symbol,
            qty: stillOpen.qty,
            avgPx: stillOpen.avgPx,
            mid: px,
            botRunId: chain.runId,
          });
        }
      } else {
        // Buy: seed MTM so Desk/Floor leave $0 immediately after entry.
        const open = positions.find((p) => p.symbol === intent.symbol && p.qty > 0);
        if (open) {
          await recordPaperMarkToMarket(prisma, {
            workspaceId: ws.id,
            agent,
            symbol: intent.symbol,
            qty: open.qty,
            avgPx: open.avgPx,
            mid: quoteMid(quote),
            botRunId: chain.runId,
          });
        }
      }
    }
  } catch (e) {
    console.warn("[worker] paper score dual-write failed", (e as Error).message);
  }
  return { executed: intent.id };
}
