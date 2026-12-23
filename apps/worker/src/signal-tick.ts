import type { PrismaClient } from "@alphabot/db";
import {
  MIN_BROKER_ORDER_USD,
  PAPER_AGENT_PAUSE_LOSS_USD,
  evaluateOrderIntent,
  isLiveMode,
  recommendLossLimit,
  riskProfileSchema,
  strategyProfileSchema,
  usEquityMarketClock,
  type BotMode,
  type StrategyProfile,
} from "@alphabot/core-domain";
import { computeSignal, estimateDayRisk95, sizeOrder } from "@alphabot/quant";
import { checkQuote, quoteAgeMs, quoteMid, quoteSpreadBps, type MarketDataPort } from "@alphabot/venues";
import type { Queue } from "bullmq";
import { CardChain, json } from "./lib/cards.js";
import { getActiveBroker, getMarketData } from "./lib/connections.js";
import { emitHqEvent, hqSourceFromBotMode } from "./lib/hq-events.js";
import { BLOCKING_ORDER_STATUSES, agentPaperPnlUsd, buildPolicyContext, loadLiveState, type LiveState } from "./lib/state.js";
import { MAX_QUOTE_AGE_MS, MAX_SPREAD_BPS, getQuote, type SignalMeta } from "./execution.js";

export const STALE_PENDING_INTENT_MS = Number(process.env.STALE_PENDING_INTENT_MS ?? 5 * 60_000);

export type SignalTickInput = { workspaceId: string; botInstanceId?: string | null; symbol?: string | null };

/**
 * Safely recover stale "pending" OrderIntents for a symbol so a lost queue job never blocks a quant forever.
 * - If a BrokerOrder exists for the intent, promote the intent to "working" (reconcile owns it).
 * - If NO BrokerOrder exists, atomically expire the intent; any late queued job sees status="expired" and skips.
 */
export async function recoverStalePendingIntents(
  prisma: PrismaClient,
  workspaceId: string,
  userId: string,
  symbol: string,
  staleMs = STALE_PENDING_INTENT_MS,
): Promise<{ expired: number; promoted: number }> {
  const cutoff = new Date(Date.now() - staleMs);
  const staleRows = await prisma.orderIntent.findMany({
    where: { workspaceId, symbol, status: "pending", createdAt: { lte: cutoff } },
    orderBy: { createdAt: "asc" },
  });
  let expired = 0;
  let promoted = 0;
  for (const row of staleRows) {
    const existingBo = await prisma.brokerOrder.findFirst({
      where: { orderIntentId: row.id },
      select: { id: true },
    });
    if (existingBo) {
      const res = await prisma.orderIntent.updateMany({
        where: { id: row.id, status: "pending" },
        data: { status: "working" },
      });
      if (res.count > 0) promoted++;
      continue;
    }
    const res = await prisma.orderIntent.updateMany({
      where: { id: row.id, status: "pending", brokerOrders: { none: {} } },
      data: { status: "expired", policyReason: "STALE_PENDING_INTENT" },
    });
    if (res.count > 0) {
      expired++;
      await prisma.auditEvent.create({
        data: {
          userId,
          action: "stale_pending_intent_expired",
          metaJson: json({ orderIntentId: row.id, symbol, ageMs: Date.now() - row.createdAt.getTime() }),
        },
      });
    }
  }
  return { expired, promoted };
}


/** Resolve lookback windows for `computeSignal`, with backwards-compatible defaults. */
export function signalWindowsFromProfile(profile: { window1h?: number; window24h?: number }): {
  window1h: number;
  window24h: number;
} {
  return {
    window1h: profile.window1h ?? 20,
    window24h: profile.window24h ?? 10,
  };
}

export async function processSignalTick(prisma: PrismaClient, executionQueue: Queue, input: SignalTickInput) {
  const ws = await prisma.workspace.findUnique({ where: { id: input.workspaceId } });
  if (!ws) return { skipped: "no_workspace" };
  const user = await prisma.user.findUnique({ where: { id: ws.userId } });
  const mode = ws.botMode as BotMode;

  // Phase 2: prefer the BotInstance's bound profile/agent (concurrent quants).
  let boundBot =
    input.botInstanceId != null
      ? await prisma.botInstance.findFirst({
          where: { id: input.botInstanceId, workspaceId: ws.id },
        })
      : null;

  let profileRow = boundBot?.strategyProfileId
    ? await prisma.strategyProfile.findFirst({
        where: { id: boundBot.strategyProfileId, workspaceId: ws.id },
      })
    : null;

  const { resolveActiveAgent, ensureAgentForProfile } = await import("./lib/agent-metrics.js");
  let agentRef: { agentId: string; agentVersionId: string } | null = null;
  if (boundBot?.agentId && boundBot.agentVersionId) {
    agentRef = { agentId: boundBot.agentId, agentVersionId: boundBot.agentVersionId };
  } else if (boundBot?.agentVersionId) {
    const ver = await prisma.agentVersion.findUnique({ where: { id: boundBot.agentVersionId } });
    if (ver) agentRef = { agentId: ver.agentId, agentVersionId: ver.id };
  } else if (boundBot?.agentId) {
    // Bot bound to an agent without version id — resolve active version.
    const agent = await prisma.agent.findFirst({
      where: { id: boundBot.agentId, workspaceId: ws.id, archivedAt: null },
      select: { id: true, activeVersionId: true },
    });
    if (agent?.activeVersionId) {
      agentRef = { agentId: agent.id, agentVersionId: agent.activeVersionId };
    }
  } else if (profileRow) {
    agentRef = await ensureAgentForProfile(prisma, ws.id, profileRow.id);
  } else {
    profileRow = await prisma.strategyProfile.findFirst({ where: { workspaceId: ws.id, isActive: true } });
    agentRef = profileRow ? await resolveActiveAgent(prisma, ws.id) : null;
  }

  // Hired quants may have agentId/agentVersionId set while strategyProfileId is null —
  // recover the profile (or version config) so ticks don't silently skip with no_profile.
  let profileConfigJson: unknown = profileRow?.configJson ?? null;
  if (!profileConfigJson && agentRef) {
    const linked = await prisma.strategyProfile.findFirst({
      where: { workspaceId: ws.id, agentId: agentRef.agentId },
    });
    if (linked) {
      profileRow = linked;
      profileConfigJson = linked.configJson;
      if (boundBot && !boundBot.strategyProfileId) {
        await prisma.botInstance.update({
          where: { id: boundBot.id },
          data: { strategyProfileId: linked.id, agentVersionId: agentRef.agentVersionId },
        });
      }
    } else if (agentRef.agentVersionId) {
      const ver = await prisma.agentVersion.findUnique({ where: { id: agentRef.agentVersionId } });
      if (ver) profileConfigJson = ver.configJson;
    }
  }

  // Re-check bound bot state: fully stopped bots never tick (even if a stale job was queued).
  if (boundBot?.status === "stopped") {
    return { skipped: "stopped" };
  }

  const botInstanceId = await ensureBotInstance(prisma, ws.id, boundBot?.id ?? input.botInstanceId ?? null, agentRef);
  let botPaused = boundBot?.status === "paused";

  // Paper drawdown floor: trading autonomy — pause (exit-only) without President when agent bleed clears the floor.
  if (mode === "paper" && agentRef?.agentId) {
    const paperPnl = await agentPaperPnlUsd(prisma, ws.id, agentRef.agentId);
    if (paperPnl <= -PAPER_AGENT_PAUSE_LOSS_USD) {
      botPaused = true;
      if (boundBot?.status !== "paused") {
        await prisma.botInstance.update({
          where: { id: botInstanceId },
          data: { status: "paused", agentId: agentRef.agentId },
        });
        const openPause = await prisma.committeeTradingDecision.findFirst({
          where: {
            workspaceId: ws.id,
            agentId: agentRef.agentId,
            kind: "pause",
            status: { in: ["open", "applied"] },
            createdAt: { gte: new Date(Date.now() - 86_400_000) },
          },
        });
        if (!openPause) {
          await prisma.committeeTradingDecision.create({
            data: {
              workspaceId: ws.id,
              kind: "pause",
              status: "applied",
              agentId: agentRef.agentId,
              summary: `Auto-pause — paper P/L ${paperPnl.toFixed(2)} ≤ −${PAPER_AGENT_PAUSE_LOSS_USD}`,
              detail:
                "Ticker House risk floor: paper drawdown breached the agent pause threshold. Board trading autonomy applied exit-only pause (new buys blocked; held shares still monitored for exits; HR unchanged).",
              payloadJson: { paperPnlUsd: paperPnl, pauseLossUsd: PAPER_AGENT_PAUSE_LOSS_USD, auto: true },
              createdBy: "board",
              appliedAt: new Date(),
            },
          });
        }
        await prisma.auditEvent.create({
          data: {
            userId: ws.userId,
            action: "paper_drawdown_auto_pause",
            metaJson: { agentId: agentRef.agentId, paperPnlUsd: paperPnl, botInstanceId },
          },
        });
      }
    }
  }

  if (!profileConfigJson) {
    const chain = await CardChain.start(prisma, {
      workspaceId: ws.id,
      botInstanceId,
      symbol: null,
      agentId: agentRef?.agentId,
      agentVersionId: agentRef?.agentVersionId,
    });
    await chain.add("ErrorOrReject", "No active strategy", "Pick and activate a strategy profile so the bot knows what to trade.", json({}));
    await chain.finish("rejected");
    return { skipped: "no_profile" };
  }
  const profile = strategyProfileSchema.parse(profileConfigJson);
  const usesBroker = isLiveMode(mode) || mode === "live_shadow";
  const active = usesBroker ? await getActiveBroker(prisma, ws.id) : null;
  const md = await getMarketData(prisma, ws.id, { broker: active?.broker, allowMock: !usesBroker });

  let live: LiveState | null = null;
  let liveError: string | null = null;
  if (active) {
    try {
      live = await loadLiveState(prisma, ws, active);
    } catch (e) {
      liveError = (e as Error).message;
    }
  }

  const symbols = input.symbol ? [input.symbol] : profile.symbols;
  const results = [];
  for (const [i, symbol] of symbols.entries()) {
    results.push(
      await tickSymbol(prisma, executionQueue, {
        ws,
        killSwitch: user?.killSwitch ?? false,
        botInstanceId,
        botPaused,
        profile,
        agentId: agentRef?.agentId ?? null,
        agentVersionId: agentRef?.agentVersionId ?? null,
        symbol,
        md,
        active,
        live,
        liveError,
        withRisk: i === 0,
      }),
    );
  }
  return { mode, symbols: results };
}

async function tickSymbol(
  prisma: PrismaClient,
  executionQueue: Queue,
  c: {
    ws: NonNullable<Awaited<ReturnType<PrismaClient["workspace"]["findUnique"]>>>;
    killSwitch: boolean;
    botInstanceId: string;
    botPaused: boolean;
    profile: StrategyProfile;
    agentId: string | null;
    agentVersionId: string | null;
    symbol: string;
    md: MarketDataPort | null;
    active: Awaited<ReturnType<typeof getActiveBroker>>;
    live: LiveState | null;
    liveError: string | null;
    withRisk: boolean;
  },
) {
  const { ws, profile, symbol, md, live } = c;
  const mode = ws.botMode as BotMode;
  const chain = await CardChain.start(prisma, {
    workspaceId: ws.id,
    botInstanceId: c.botInstanceId,
    symbol,
    agentId: c.agentId,
    agentVersionId: c.agentVersionId,
    meta: {
      engine: "signal-tick-v2",
      mode,
      profile: profile.name,
      schemaVersion: 2,
      ...(c.agentId ? { agentId: c.agentId } : {}),
      ...(c.agentVersionId ? { agentVersionId: c.agentVersionId } : {}),
    },
  });
  const stop = async (title: string, detail: string, payload: unknown = {}) => {
    await chain.add("ErrorOrReject", title, detail, json(payload));
    await chain.finish("rejected");
    return { symbol, action: "none", reason: title };
  };

  await recoverStalePendingIntents(prisma, ws.id, ws.userId, symbol);

  if (!md) return stop("No market data", "Connect a market-data feed (Alpaca, Tiingo or Finnhub) in the Webull setup wizard.");
  if (c.liveError) return stop("Broker unavailable", c.liveError);

  // 1. Market snapshot
  let quote;
  let samples;
  try {
    ({ quote, samples } = await getQuote(md, symbol));
  } catch (e) {
    return stop(`No quote · ${symbol}`, (e as Error).message);
  }
  const guard = checkQuote(quote, { maxQuoteAgeMs: MAX_QUOTE_AGE_MS, maxSpreadBps: MAX_SPREAD_BPS, hasBidAsk: md.hasBidAsk });
  const clock = usEquityMarketClock();
  await chain.add(
    "MarketSnapshot",
    `${symbol} ${quote.bid.toFixed(2)} × ${quote.ask.toFixed(2)}`,
    `${quote.source} · ${quoteAgeMs(quote)} ms old · spread ${quoteSpreadBps(quote).toFixed(1)} bps · market ${clock.isOpen ? `open (${clock.minutesToClose} min to close)` : "closed"}${guard.ok ? "" : ` · ${guard.detail}`}`,
    json({ quote, samples, guard, clock }),
  );

  // 2. Features across horizons
  let bars1h, bars24h;
  try {
    [bars1h, bars24h] = await Promise.all([md.getBars(symbol, "1h", 120), md.getBars(symbol, "24h", 40)]);
  } catch (e) {
    return stop(`No bars · ${symbol}`, (e as Error).message);
  }
  const closes1h = bars1h.map((b) => b.close);
  const closes24h = bars24h.map((b) => b.close);
  const sentiment = await prisma.sentimentSnapshot.findFirst({ where: { workspaceId: ws.id, symbol }, orderBy: { ts: "desc" } });
  const holding = live
    ? (live.book.positions.find((p) => p.symbol === symbol)?.quantity ?? 0) > 0
    : await paperHolding(prisma, ws.id, symbol);
  const windows = signalWindowsFromProfile(profile);
  const sig = computeSignal({
    closes1h,
    closes24h,
    holding,
    entryK: profile.stdDevEntryMultiplier,
    sentiment: sentiment ? { score: sentiment.score, weight: profile.sentimentWeight } : undefined,
    window1h: windows.window1h,
    window24h: windows.window24h,
  });
  await chain.add(
    "FeatureVector",
    `σ-bands · z1h ${sig.z1h.toFixed(2)} · z24h ${sig.z24h.toFixed(2)}`,
    `${closes1h.length} hourly and ${closes24h.length} daily bars. Entry when 1h price is ${profile.stdDevEntryMultiplier}σ below its ${windows.window1h}-bar mean.`,
    json({
      z1h: sig.z1h,
      z24h: sig.z24h,
      sigma1h: sig.sigma1h,
      bars1h: closes1h.length,
      bars24h: closes24h.length,
      window1h: windows.window1h,
      window24h: windows.window24h,
      sentiment: sentiment?.score ?? null,
    }),
  );

  // 3. Monte Carlo risk of a fully deployed budget
  const budget = live?.effectiveBudgetUsd ?? (ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : profile.maxNotionalUsd);
  const risk = estimateDayRisk95({ closes: closes1h, barsPerDay: 7, paths: profile.monteCarloPaths, seed: profile.rngSeed });
  await chain.add(
    "MonteCarloSummary",
    `95% one-day loss ≈ ${(risk.fraction * 100).toFixed(2)}% ($${(risk.fraction * budget).toFixed(2)} on $${budget.toFixed(0)})`,
    `${risk.paths} bootstrap paths from ${risk.sampleSize} hourly returns. Mean day ${(risk.meanReturn * 100).toFixed(3)}%.`,
    json(risk),
  );
  if (c.withRisk) await maybeRiskRecommendation(prisma, chain, ws, budget, risk.fraction * budget);

  // 4. Signal
  await chain.add("Signal", `${sig.action.toUpperCase()}${sig.action === "hold" ? "" : ` · ${sig.urgency} urgency`}`, sig.reason, json(sig));
  const hqSource = hqSourceFromBotMode(mode);
  const unitId = c.agentId ?? c.botInstanceId;
  const unitLabel = profile.name;
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "decision_trace",
    stage: "quant_desk",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    correlationId: chain.runId,
    source: hqSource,
    payload: {
      unitId,
      unitLabel,
      quantId: unitId,
      marketContext: { symbol, mid: quoteMid(quote), spreadBps: quoteSpreadBps(quote) },
      inputs: { z1h: sig.z1h, z24h: sig.z24h, sigma1h: sig.sigma1h },
      thesis: sig.reason,
      signal: sig.action,
      confidence: Math.min(1, Math.max(0, Math.abs(sig.z1h) / 3)),
      action: sig.action === "hold" ? "skip" : "propose",
      skipReason: sig.action === "hold" ? sig.reason : undefined,
    },
  });
  if (sig.action === "hold") {
    // Open lots: mark-to-market so Floor/Desk PnL moves between fills (no more $0 hold spam).
    if (mode === "paper" && c.agentId && c.agentVersionId) {
      try {
        const pos = (await paperPositions(prisma, ws.id)).find((p) => p.symbol === symbol && p.qty > 0);
        if (pos) {
          const { recordPaperMarkToMarket } = await import("./lib/agent-metrics.js");
          await recordPaperMarkToMarket(prisma, {
            workspaceId: ws.id,
            agent: { agentId: c.agentId, agentVersionId: c.agentVersionId },
            symbol,
            qty: pos.qty,
            avgPx: pos.avgPx,
            mid: quoteMid(quote),
            botRunId: chain.runId,
          });
        }
      } catch (e) {
        console.warn("[worker] paper MTM dual-write failed", (e as Error).message);
      }
    }
    emitHqEvent(prisma, {
      workspaceId: ws.id,
      kind: "queue_state",
      stage: "quant_desk",
      queueStatus: "completed",
      unitId,
      unitLabel,
      botRunId: chain.runId,
      correlationId: chain.runId,
      source: hqSource,
      payload: { status: "completed", label: `Hold ${symbol}`, detail: sig.reason },
    });
    await chain.finish("completed");
    return { symbol, action: "hold", reason: sig.reason };
  }

  // Paused bots never open new buys; held shares remain monitored and sells/exits proceed.
  if (c.botPaused && sig.action === "buy") {
    await chain.add(
      "PolicyDecision",
      "Bot paused: new buy skipped",
      `Quant is paused (exit-only). New buy for ${symbol} skipped; held positions remain monitored for exits.`,
      json({ code: "BOT_PAUSED", symbol, side: "buy" }),
    );
    await chain.finish("completed");
    return { symbol, action: "skip_paused", reason: "bot paused (exits only)" };
  }

  // Block duplicates if any broker order for this symbol is open or needs manual attention.
  const blockingBrokerOrder = await prisma.brokerOrder.findFirst({
    where: { workspaceId: ws.id, symbol, status: { in: BLOCKING_ORDER_STATUSES } },
  });
  if (blockingBrokerOrder) {
    const isAttention = blockingBrokerOrder.status === "needs_attention";
    await chain.add(
      "PolicyDecision",
      isAttention ? "Order needs attention" : "Already working a broker order",
      isAttention
        ? `Broker order ${blockingBrokerOrder.id} for ${symbol} needs attention; blocking new orders to prevent duplicates.`
        : `Broker order ${blockingBrokerOrder.id} for ${symbol} is still ${blockingBrokerOrder.status}.`,
      json({ brokerOrderId: blockingBrokerOrder.id, status: blockingBrokerOrder.status }),
    );
    await chain.finish("completed");
    return { symbol, action: "skip_open", reason: isAttention ? "order needs attention" : "open broker order" };
  }

  const open = await prisma.orderIntent.findFirst({
    where: { workspaceId: ws.id, symbol, status: { in: ["pending", "working", "needs_attention"] } },
    orderBy: { createdAt: "asc" },
  });
  if (open) {
    const isStalePending =
      open.status === "pending" && Date.now() - open.createdAt.getTime() >= STALE_PENDING_INTENT_MS;
    if (isStalePending) {
      const existingBrokerOrder = await prisma.brokerOrder.findFirst({
        where: { orderIntentId: open.id },
        select: { id: true },
      });
      if (existingBrokerOrder) {
        // Execution already created a BrokerOrder (e.g. crashed before updating intent status); let reconcile own it.
        await prisma.orderIntent.updateMany({
          where: { id: open.id, status: "pending" },
          data: { status: "working" },
        });
        await chain.add(
          "PolicyDecision",
          "Recovered working order",
          `Intent ${open.id} for ${symbol} already has broker order ${existingBrokerOrder.id}; skipping new intent.`,
          json({ openIntentId: open.id, brokerOrderId: existingBrokerOrder.id }),
        );
        await chain.finish("completed");
        return { symbol, action: "skip_open", reason: "open broker order" };
      }
      // Safe recovery: no BrokerOrder exists, so atomically expiring prevents a late queued job from ever running it.
      const expired = await prisma.orderIntent.updateMany({
        where: { id: open.id, status: "pending", brokerOrders: { none: {} } },
        data: { status: "expired", policyReason: "STALE_PENDING_INTENT" },
      });
      if (expired.count > 0) {
        await prisma.auditEvent.create({
          data: {
            userId: ws.userId,
            action: "stale_pending_intent_expired",
            metaJson: json({ orderIntentId: open.id, symbol, ageMs: Date.now() - open.createdAt.getTime() }),
          },
        });
      } else {
        await chain.add("PolicyDecision", "Already working an order", `Intent ${open.id} for ${symbol} is still open.`, json({ openIntentId: open.id }));
        await chain.finish("completed");
        return { symbol, action: "skip_open", reason: "open intent" };
      }
    } else {
      await chain.add(
        "PolicyDecision",
        open.status === "needs_attention" ? "Order needs attention" : "Already working an order",
        open.status === "needs_attention"
          ? `Intent ${open.id} for ${symbol} needs attention; blocking new orders to prevent duplicates.`
          : `Intent ${open.id} for ${symbol} is still ${open.status}.`,
        json({ openIntentId: open.id, status: open.status }),
      );
      await chain.finish("completed");
      return { symbol, action: "skip_open", reason: open.status === "needs_attention" ? "order needs attention" : "open intent" };
    }
  }

  // 5. Pre-trade policy with the intended notional (execution re-checks against fresh broker state)
  const heldLive = live?.book.positions.find((p) => p.symbol === symbol);
  const paperBook = !live ? await paperPortfolioState(prisma, ws.id) : null;
  const paperPos = paperBook?.positions.find((p) => p.symbol === symbol) ?? null;
  const sellQty = live ? (heldLive?.quantity ?? 0) : (paperPos?.qty ?? 0);
  const deployedUsd = live ? (live.book.deployedCapitalUsd ?? 0) : (paperBook?.deployedUsd ?? 0);
  const paperCash = paperBook?.cashUsd ?? Number.POSITIVE_INFINITY;
  let notional =
    sig.action === "buy"
      ? Math.max(0, Math.min(profile.maxNotionalUsd, budget - deployedUsd, paperCash))
      : sellQty * quoteMid(quote);
  // Paper buys: pre-size like live so intents already respect whole-share / min-order rules.
  if (mode === "paper" && sig.action === "buy" && notional > 0) {
    const ask = quote.ask > 0 ? quote.ask : quoteMid(quote);
    const sized = sizeOrder({
      availableUsd: notional,
      limitPrice: ask,
      minOrderUsd: MIN_BROKER_ORDER_USD,
      fractionalEnabled: ws.fractionalEnabled,
    });
    notional = sized.ok ? (sized.mode === "whole" ? sized.notionalUsd : sized.amountUsd) : 0;
  }
  const ctx = await buildPolicyContext(prisma, {
    ws,
    killSwitch: c.killSwitch,
    active: c.active,
    live,
    symbol,
    price: quoteMid(quote),
    paperDeployedUsd: live ? undefined : deployedUsd,
    agentId: c.agentId,
  });
  // Paper sizing: leave headroom under the pause floor so a single fill cannot jump past −$100.
  let sizedNotional = notional;
  if (mode === "paper" && sig.action === "buy" && c.agentId) {
    const agentPnl = await agentPaperPnlUsd(prisma, ws.id, c.agentId, { [symbol]: quoteMid(quote) });
    const room = Math.max(0, PAPER_AGENT_PAUSE_LOSS_USD + agentPnl);
    sizedNotional = Math.min(notional, room > 0 ? room : 0);
  }
  const decision = evaluateOrderIntent(
    { symbol, side: sig.action, notionalUsd: sizedNotional },
    profile,
    ctx,
  );
  await chain.add(
    "PolicyDecision",
    decision.ok ? "Pre-trade policy: pass" : `Pre-trade policy: blocked (${decision.code})`,
    decision.ok
      ? `${decision.checks.length} checks passed for up to $${sizedNotional.toFixed(2)}.`
      : decision.reason,
    json({ ...decision, notionalUsd: sizedNotional, unsizedNotionalUsd: notional }),
  );
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "room_handoff",
    stage: "risk_boardroom",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    correlationId: chain.runId,
    source: hqSource,
    payload: { fromRoom: "quant_desk", toRoom: "risk_boardroom", label: "Signal → Risk / Boardroom" },
  });
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "decision_trace",
    stage: "risk_boardroom",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    correlationId: chain.runId,
    source: hqSource,
    payload: {
      unitId,
      unitLabel,
      marketContext: { symbol, notionalUsd: sizedNotional },
      riskVerdict: decision.ok ? "within_limits" : decision.code,
      policyVerdict: decision.ok ? "pass" : decision.code,
      action: decision.ok ? "approve" : "reject",
      skipReason: decision.ok ? undefined : decision.reason,
    },
  });
  if (!decision.ok) {
    // Shadow: SHADOW_MODE is not a scoring reject — resolve priors and open a would-have lot.
    if (mode === "live_shadow" && decision.code === "SHADOW_MODE" && sizedNotional > 0) {
      try {
        const { resolveShadowLotsAndOpen } = await import("./lib/agent-metrics.js");
        await resolveShadowLotsAndOpen(prisma, {
          workspaceId: ws.id,
          symbol,
          mid: quoteMid(quote),
          botRunId: chain.runId,
          next: { side: sig.action, notionalUsd: sizedNotional },
        });
        await chain.add(
          "OrderIntent",
          `Shadow would ${sig.action} · $${sizedNotional.toFixed(2)}`,
          "No broker order sent. Score resolves against later quotes.",
          json({ shadow: true, notionalUsd: sizedNotional, mid: quoteMid(quote) }),
        );
      } catch (e) {
        console.warn("[worker] shadow score dual-write failed", (e as Error).message);
      }
    }
    emitHqEvent(prisma, {
      workspaceId: ws.id,
      kind: "queue_state",
      stage: "risk_boardroom",
      queueStatus: "rejected",
      unitId,
      unitLabel,
      botRunId: chain.runId,
      correlationId: chain.runId,
      source: hqSource,
      payload: { status: "rejected", label: `${sig.action} ${symbol}`, detail: decision.code },
    });
    await chain.finish("rejected");
    return { symbol, action: sig.action, blocked: decision.code };
  }

  const signal: SignalMeta = {
    expectedEdgeBps: sig.expectedEdgeBps,
    sigma1h: sig.sigma1h,
    refMid: quoteMid(quote),
    reason: sig.reason,
  };
  const intent = await prisma.orderIntent.create({
    data: {
      workspaceId: ws.id,
      symbol,
      side: sig.action,
      notionalUsd: sizedNotional,
      status: "pending",
      urgency: sig.urgency,
      botRunId: chain.runId,
      sizingJson: json({ signal, mode }),
    },
  });
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "room_handoff",
    stage: "venue_execution",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: hqSource,
    payload: { fromRoom: "risk_boardroom", toRoom: "venue_execution", label: "Boardroom → Venue / Execution" },
  });
  emitHqEvent(prisma, {
    workspaceId: ws.id,
    kind: "queue_state",
    stage: "venue_execution",
    queueStatus: "queued",
    unitId,
    unitLabel,
    botRunId: chain.runId,
    orderIntentId: intent.id,
    correlationId: chain.runId,
    source: hqSource,
    payload: { status: "queued", label: `${sig.action} ${symbol}`, detail: "Awaiting execution worker" },
  });
  await chain.finish("working");
  await executionQueue.add("execute", { orderIntentId: intent.id }, { jobId: `${intent.id}-a1` });
  return { symbol, action: sig.action, intentId: intent.id };
}

async function ensureBotInstance(
  prisma: PrismaClient,
  workspaceId: string,
  botInstanceId: string | null,
  agentRef: { agentId: string; agentVersionId: string } | null,
): Promise<string> {
  let strategyProfileId: string | undefined;
  if (agentRef) {
    const profile = await prisma.strategyProfile.findFirst({
      where: { workspaceId, agentId: agentRef.agentId },
      select: { id: true },
    });
    strategyProfileId = profile?.id;
  }
  const bind = agentRef
    ? {
        agentId: agentRef.agentId,
        agentVersionId: agentRef.agentVersionId,
        ...(strategyProfileId ? { strategyProfileId } : {}),
      }
    : null;

  if (botInstanceId) {
    if (bind) await prisma.botInstance.update({ where: { id: botInstanceId }, data: bind });
    return botInstanceId;
  }

  if (agentRef) {
    const byAgent = await prisma.botInstance.findFirst({
      where: { workspaceId, agentId: agentRef.agentId },
    });
    if (byAgent) {
      if (bind) await prisma.botInstance.update({ where: { id: byAgent.id }, data: bind });
      return byAgent.id;
    }
  }

  const existing = await prisma.botInstance.findFirst({ where: { workspaceId }, orderBy: { createdAt: "asc" } });
  if (existing && !agentRef) {
    return existing.id;
  }
  if (existing && !existing.agentId && bind) {
    await prisma.botInstance.update({ where: { id: existing.id }, data: bind });
    return existing.id;
  }
  return (
    await prisma.botInstance.create({
      data: { workspaceId, status: "stopped", ...(bind ?? {}) },
    })
  ).id;
}

type PaperPos = { symbol: string; qty: number; avgPx: number };

async function paperPortfolioState(
  prisma: PrismaClient,
  workspaceId: string,
): Promise<{ positions: PaperPos[]; cashUsd: number; deployedUsd: number }> {
  const p = await prisma.paperPortfolio.findUnique({ where: { workspaceId } });
  const positions = (p?.positions as PaperPos[] | null) ?? [];
  return {
    positions,
    cashUsd: Number(p?.cashUsd ?? 0),
    deployedUsd: positions.reduce((a, pos) => a + pos.qty * pos.avgPx, 0),
  };
}

async function paperPositions(prisma: PrismaClient, workspaceId: string): Promise<PaperPos[]> {
  return (await paperPortfolioState(prisma, workspaceId)).positions;
}

async function paperHolding(prisma: PrismaClient, workspaceId: string, symbol: string): Promise<boolean> {
  return (await paperPositions(prisma, workspaceId)).some((p) => p.symbol === symbol && p.qty > 0);
}

/** Weekly (or first) loss-limit guidance as a card; suggestions are never applied automatically. */
async function maybeRiskRecommendation(
  prisma: PrismaClient,
  chain: CardChain,
  ws: { id: string; riskProfile: unknown; lossLimitUsd: unknown },
  budget: number,
  dayRisk95Usd: number,
) {
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  if (!rp.success) return;
  const last = await prisma.mindMapCard.findFirst({
    where: { workspaceId: ws.id, cardType: "RiskRecommendation" },
    orderBy: { createdAt: "desc" },
  });
  if (last && Date.now() - last.createdAt.getTime() < 7 * 86_400_000) return;
  const rec = recommendLossLimit({ profile: rp.data, budgetUsd: budget, dayRisk95Usd });
  const current = ws.lossLimitUsd == null ? null : Number(ws.lossLimitUsd);
  await chain.add(
    "RiskRecommendation",
    `Recommended loss limit: $${rec.recommendedUsd}${current != null ? ` (yours: $${current})` : ""}`,
    rec.reasons.join(" "),
    json({ ...rec, currentLossLimitUsd: current }),
    { edgeKind: "performance_link", edgeLabel: "informs" },
  );
}
