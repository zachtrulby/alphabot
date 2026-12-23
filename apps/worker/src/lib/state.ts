import type { PrismaClient } from "@alphabot/db";
import {
  computeBotBook,
  easternDayStart,
  isLiveMode,
  riskProfileSchema,
  usEquityMarketClock,
  type BotBook,
  type BotMode,
  type PolicyContext,
} from "@alphabot/core-domain";

type PaperPos = { symbol: string; qty: number; avgPx: number };
import type { BrokerPosition, CashBalances } from "@alphabot/venues";
import type { ActiveBroker } from "./connections.js";

export const OPEN_ORDER_STATUSES = ["submitting", "submitted", "partially_filled", "unknown"];
export const BLOCKING_ORDER_STATUSES = [...OPEN_ORDER_STATUSES, "needs_attention"];
export const NO_NEW_BUYS_MINUTES_BEFORE_CLOSE = 15;

type Workspace = {
  id: string;
  userId: string;
  botMode: string;
  tradingBudgetUsd: unknown;
  lossLimitUsd: unknown;
  budgetStartedAt: Date | null;
  riskProfile: unknown;
  liveTradingEnabled: boolean;
};

export type LiveState = {
  cash: CashBalances;
  brokerPositions: BrokerPosition[];
  book: BotBook;
  /** Budget after novice first-live-week halving. */
  effectiveBudgetUsd: number | null;
  budgetNote: string | null;
};

/** Reads balances/positions from the broker and the bot's own fills from Postgres. */
export async function loadLiveState(
  prisma: PrismaClient,
  ws: Workspace,
  active: ActiveBroker,
  prices: Record<string, number> = {},
): Promise<LiveState> {
  const [cash, brokerPositions] = await Promise.all([active.broker.getCashBalances(), active.broker.getPositions()]);
  const orders = await prisma.brokerOrder.findMany({
    where: {
      workspaceId: ws.id,
      venueConnectionId: active.connectionId,
      ...(ws.budgetStartedAt ? { createdAt: { gte: ws.budgetStartedAt } } : {}),
    },
  });
  const fills = orders
    .filter((o) => Number(o.filledQuantity) > 0 && o.avgFillPrice != null)
    .map((o) => ({
      symbol: o.symbol,
      side: o.side as "buy" | "sell",
      quantity: Number(o.filledQuantity),
      price: Number(o.avgFillPrice),
      feesUsd: Number(o.feesUsd ?? 0),
      at: (o.closedAt ?? o.updatedAt).getTime(),
    }));
  const openBuys = orders
    .filter((o) => o.side === "buy" && BLOCKING_ORDER_STATUSES.includes(o.status))
    .map((o) => ({
      symbol: o.symbol,
      remainingQuantity: Number(o.quantity) - Number(o.filledQuantity),
      limitPrice: Number(o.limitPrice ?? 0),
    }));
  const book = computeBotBook({ fills, brokerPositions, openBuys, prices });

  await prisma.brokerAccountState.upsert({
    where: { venueConnectionId: active.connectionId },
    create: {
      workspaceId: ws.id,
      venueConnectionId: active.connectionId,
      settledCashUsd: cash.settledCashUsd,
      unsettledCashUsd: cash.unsettledCashUsd,
      frozenCashUsd: cash.frozenCashUsd,
      positionsJson: brokerPositions,
    },
    update: {
      settledCashUsd: cash.settledCashUsd,
      unsettledCashUsd: cash.unsettledCashUsd,
      frozenCashUsd: cash.frozenCashUsd,
      positionsJson: brokerPositions,
      refreshedAt: new Date(),
    },
  });

  const { budget, note } = effectiveBudget(ws, active);
  return { cash, brokerPositions, book, effectiveBudgetUsd: budget, budgetNote: note };
}

/** Novices trade half the budget during their first live week (WEBULL_PLAN 8.1). */
export function effectiveBudget(ws: Workspace, active: ActiveBroker | null): { budget: number | null; note: string | null } {
  const raw = ws.tradingBudgetUsd == null ? null : Number(ws.tradingBudgetUsd);
  if (raw == null || !active || active.environment !== "live") return { budget: raw, note: null };
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  const weekMs = 7 * 86_400_000;
  if (rp.success && rp.data.level === "novice" && Date.now() - active.createdAt.getTime() < weekMs) {
    return { budget: raw * 0.5, note: "Novice first live week: half budget" };
  }
  return { budget: raw, note: null };
}

const UNFILLED_EXCLUDED_INTENT_STATUSES = new Set(["cancelled", "rejected", "expired"]);

function modeBucket(mode: string): "paper" | "live_shadow" | "live" {
  if (mode === "paper") return "paper";
  if (mode === "live_shadow") return "live_shadow";
  return "live";
}

function inferIntentModeBucket(intent: {
  sizingJson: unknown;
  policyJson: unknown;
  brokerOrders: { filledQuantity: unknown }[];
}): "paper" | "live_shadow" | "live" {
  const sizingMode = (intent.sizingJson as { mode?: unknown } | null)?.mode;
  if (typeof sizingMode === "string" && sizingMode.length > 0) {
    return modeBucket(sizingMode);
  }
  const checks = (intent.policyJson as { checks?: { code?: string; detail?: string }[] } | null)?.checks;
  const shadowCheck = Array.isArray(checks) ? checks.find((c) => c.code === "SHADOW_MODE") : undefined;
  if (shadowCheck?.detail?.startsWith("mode=")) {
    return modeBucket(shadowCheck.detail.slice("mode=".length));
  }
  return intent.brokerOrders.length > 0 ? "live" : "paper";
}

/**
 * Daily order count for the US Eastern trading day in the current mode.
 * Ignores cancelled/rejected/expired orders that never filled.
 */
export async function ordersToday(
  prisma: PrismaClient,
  workspaceId: string,
  mode?: BotMode,
  opts?: { excludeIntentId?: string; now?: Date },
): Promise<number> {
  const startOfDay = easternDayStart(opts?.now);
  const rows = await prisma.orderIntent.findMany({
    where: {
      workspaceId,
      createdAt: { gte: startOfDay },
      ...(opts?.excludeIntentId ? { id: { not: opts.excludeIntentId } } : {}),
    },
    select: {
      id: true,
      status: true,
      sizingJson: true,
      policyJson: true,
      brokerOrders: { select: { filledQuantity: true } },
    },
  });
  const targetBucket = mode ? modeBucket(mode) : null;
  let count = 0;
  for (const row of rows) {
    const hasFill = row.brokerOrders.some((bo) => Number(bo.filledQuantity) > 0);
    if (UNFILLED_EXCLUDED_INTENT_STATUSES.has(row.status) && !hasFill) continue;
    if (targetBucket && inferIntentModeBucket(row) !== targetBucket) continue;
    count++;
  }
  return count;
}

/** Realized paper sells + mark-to-market on open lots (workspace paper book). */
export async function paperBookPnlUsd(
  prisma: PrismaClient,
  workspaceId: string,
  marks: Record<string, number> = {},
): Promise<number> {
  const [sellAgg, paper] = await Promise.all([
    prisma.agentTradeOutcome.aggregate({
      where: { workspaceId, metricMode: "paper", side: "sell" },
      _sum: { pnlUsd: true },
    }),
    prisma.paperPortfolio.findUnique({ where: { workspaceId } }),
  ]);
  const realized = Number(sellAgg._sum.pnlUsd ?? 0);
  const positions = ((paper?.positions as PaperPos[] | null) ?? []) as PaperPos[];
  const unrealized = positions.reduce((sum, p) => {
    const mark = marks[p.symbol] ?? p.avgPx;
    return sum + p.qty * (mark - p.avgPx);
  }, 0);
  return realized + unrealized;
}

/** Agent-scoped paper P/L from scored sells (+ mark on symbols this agent recently bought). */
export async function agentPaperPnlUsd(
  prisma: PrismaClient,
  workspaceId: string,
  agentId: string,
  marks: Record<string, number> = {},
): Promise<number> {
  const [sellAgg, recentBuys, paper] = await Promise.all([
    prisma.agentTradeOutcome.aggregate({
      where: { workspaceId, agentId, metricMode: "paper", side: "sell" },
      _sum: { pnlUsd: true },
    }),
    prisma.agentTradeOutcome.findMany({
      where: { workspaceId, agentId, metricMode: "paper", side: "buy" },
      select: { symbol: true },
      distinct: ["symbol"],
      take: 20,
    }),
    prisma.paperPortfolio.findUnique({ where: { workspaceId } }),
  ]);
  const realized = Number(sellAgg._sum.pnlUsd ?? 0);
  const owned = new Set(recentBuys.map((b) => b.symbol));
  const positions = ((paper?.positions as PaperPos[] | null) ?? []) as PaperPos[];
  const unrealized = positions.reduce((sum, p) => {
    if (!owned.has(p.symbol)) return sum;
    const mark = marks[p.symbol] ?? p.avgPx;
    return sum + p.qty * (mark - p.avgPx);
  }, 0);
  return realized + unrealized;
}

export async function buildPolicyContext(
  prisma: PrismaClient,
  input: {
    ws: Workspace;
    killSwitch: boolean;
    active: ActiveBroker | null;
    live: LiveState | null;
    symbol: string;
    price: number | null;
    paperDeployedUsd?: number;
    excludeIntentId?: string;
    /** Optional agent scope for paper drawdown / loss-limit (concurrent quants). */
    agentId?: string | null;
  },
): Promise<PolicyContext> {
  const mode = input.ws.botMode as BotMode;
  const clock = usEquityMarketClock();
  const count = await ordersToday(prisma, input.ws.id, mode, {
    excludeIntentId: input.excludeIntentId,
  });
  const base: PolicyContext = {
    killSwitch: input.killSwitch,
    mode,
    ordersToday: count,
    currentDrawdownPct: 0,
    openNotionalUsd: input.paperDeployedUsd ?? 0,
  };
  if (!isLiveMode(mode) && mode !== "live_shadow") {
    const budget = input.ws.tradingBudgetUsd == null ? null : Number(input.ws.tradingBudgetUsd);
    const marks = input.price != null ? { [input.symbol]: input.price } : {};
    const [paperPnl, paper] = await Promise.all([
      input.agentId
        ? agentPaperPnlUsd(prisma, input.ws.id, input.agentId, marks)
        : paperBookPnlUsd(prisma, input.ws.id, marks),
      prisma.paperPortfolio.findUnique({ where: { workspaceId: input.ws.id }, select: { positions: true } }),
    ]);
    const positions = ((paper?.positions as PaperPos[] | null) ?? []) as PaperPos[];
    const heldPaper = positions.find((p) => p.symbol === input.symbol);
    const heldNotionalUsd = heldPaper ? heldPaper.qty * (input.price ?? heldPaper.avgPx) : 0;
    const budgetForDd = budget != null && budget > 0 ? budget : Math.max(input.paperDeployedUsd ?? 0, 1);
    const currentDrawdownPct = Math.max(0, (-paperPnl / budgetForDd) * 100);
    const lossLimit = input.ws.lossLimitUsd == null ? null : Number(input.ws.lossLimitUsd);
    return {
      ...base,
      currentDrawdownPct,
      heldNotionalUsd,
      ...(budget == null ? {} : { budget: { tradingBudgetUsd: budget, deployedCapitalUsd: input.paperDeployedUsd ?? 0 } }),
      ...(lossLimit == null ? {} : { lossLimit: { lossLimitUsd: lossLimit, pnlSinceBudgetStartUsd: paperPnl } }),
    };
  }

  const ctx: PolicyContext = {
    ...base,
    broker: {
      configured: input.active !== null && input.live !== null,
      liveTradingEnabled: input.ws.liveTradingEnabled,
    },
    market: {
      isOpen: clock.isOpen,
      minutesToClose: clock.minutesToClose,
      noNewBuysMinutesBeforeClose: NO_NEW_BUYS_MINUTES_BEFORE_CLOSE,
    },
  };
  if (!input.live) return ctx;

  const { book, cash, effectiveBudgetUsd } = input.live;
  const held = book.positions.find((p) => p.symbol === input.symbol);
  const lossLimit = input.ws.lossLimitUsd == null ? null : Number(input.ws.lossLimitUsd);
  const budgetForDrawdown = effectiveBudgetUsd ?? 0;
  return {
    ...ctx,
    openNotionalUsd: book.deployedCapitalUsd,
    currentDrawdownPct: budgetForDrawdown > 0 ? Math.max(0, (-book.pnlUsd / budgetForDrawdown) * 100) : 0,
    budget: { tradingBudgetUsd: effectiveBudgetUsd, deployedCapitalUsd: book.deployedCapitalUsd },
    cash: { settledCashUsd: cash.settledCashUsd, frozenCashUsd: cash.frozenCashUsd },
    lossLimit: { lossLimitUsd: lossLimit, pnlSinceBudgetStartUsd: book.pnlUsd },
    heldNotionalUsd: held ? held.quantity * (input.price ?? held.avgCost) : 0,
  };
}
