import type { BotMode, StrategyProfile } from "./strategy-profile.js";

export type PolicyCheck = {
  code: string;
  ok: boolean;
  detail: string;
};

export type PolicyDecision =
  | { ok: true; checks: PolicyCheck[] }
  | { ok: false; reason: string; code: string; checks: PolicyCheck[] };

export type OrderIntentInput = {
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
};

export const LIVE_MODES: readonly BotMode[] = ["live_limited", "live_full"];

export function isLiveMode(mode: BotMode): boolean {
  return LIVE_MODES.includes(mode);
}

/** Webull fractional minimum; applied to every broker order so tiny orders never reach the venue. */
export const MIN_BROKER_ORDER_USD = 5;

export type PolicyContext = {
  killSwitch: boolean;
  mode: BotMode;
  ordersToday: number;
  currentDrawdownPct: number;
  openNotionalUsd: number;
  /** Live modes only: a validated broker connection exists and the workspace is allowed to trade live. */
  broker?: {
    configured: boolean;
    liveTradingEnabled: boolean;
  };
  /** Deployed-capital budget. Null budget means "no workspace cap" (paper only; live requires a budget). */
  budget?: {
    tradingBudgetUsd: number | null;
    /** Cost basis of open positions + pending buys, from reconciled broker state. */
    deployedCapitalUsd: number;
  };
  /** Cash-account balances from the broker. */
  cash?: {
    settledCashUsd: number;
    frozenCashUsd: number;
  };
  lossLimit?: {
    lossLimitUsd: number | null;
    /** Realized + unrealized PnL since the budget started. */
    pnlSinceBudgetStartUsd: number;
  };
  /** Held notional of `intent.symbol` at the current price, for the no-shorting rule. */
  heldNotionalUsd?: number;
  market?: {
    isOpen: boolean;
    minutesToClose: number;
    noNewBuysMinutesBeforeClose: number;
  };
};

type Rule = (
  intent: OrderIntentInput,
  profile: StrategyProfile,
  ctx: PolicyContext,
) => PolicyCheck | null;

const rules: { name: string; reason: string; rule: Rule }[] = [
  {
    name: "KILL_SWITCH",
    reason: "Kill switch is enabled",
    rule: (_i, _p, c) => ({ code: "KILL_SWITCH", ok: !c.killSwitch, detail: c.killSwitch ? "on" : "off" }),
  },
  {
    name: "SHADOW_MODE",
    reason: "Shadow mode does not execute",
    rule: (_i, _p, c) => ({
      code: "SHADOW_MODE",
      ok: c.mode !== "live_shadow",
      detail: `mode=${c.mode}`,
    }),
  },
  {
    name: "BROKER_NOT_CONFIGURED",
    reason: "Live trading requires a validated broker connection",
    rule: (_i, _p, c) =>
      isLiveMode(c.mode)
        ? {
            code: "BROKER_NOT_CONFIGURED",
            ok: c.broker?.configured === true,
            detail: c.broker?.configured ? "broker connected" : "no validated broker connection",
          }
        : null,
  },
  {
    name: "LIVE_TRADING_DISABLED",
    reason: "Live trading is not enabled for this workspace",
    rule: (_i, _p, c) =>
      isLiveMode(c.mode)
        ? {
            code: "LIVE_TRADING_DISABLED",
            ok: c.broker?.liveTradingEnabled === true,
            detail: c.broker?.liveTradingEnabled ? "enabled" : "workspace not in live beta",
          }
        : null,
  },
  {
    name: "INVALID_NOTIONAL",
    reason: "Notional must be positive",
    rule: (i) => ({
      code: "INVALID_NOTIONAL",
      ok: Number.isFinite(i.notionalUsd) && i.notionalUsd > 0,
      detail: `$${i.notionalUsd}`,
    }),
  },
  {
    name: "SYMBOL_NOT_ALLOWED",
    reason: "Symbol not allowed by strategy profile",
    rule: (i, p) => ({
      code: "SYMBOL_NOT_ALLOWED",
      ok: p.symbols.includes(i.symbol),
      detail: i.symbol,
    }),
  },
  {
    name: "MARKET_CLOSED",
    reason: "Market is closed or too close to the close for new buys",
    rule: (i, _p, c) => {
      if (!c.market) return null;
      const lateBuy =
        i.side === "buy" && c.market.minutesToClose < c.market.noNewBuysMinutesBeforeClose;
      return {
        code: "MARKET_CLOSED",
        ok: c.market.isOpen && !lateBuy,
        detail: !c.market.isOpen
          ? "outside core session"
          : lateBuy
            ? `${c.market.minutesToClose} min to close`
            : "core session",
      };
    },
  },
  {
    name: "DAILY_ORDER_CAP",
    reason: "Daily order limit reached",
    rule: (i, p, c) =>
      i.side === "buy"
        ? {
            code: "DAILY_ORDER_CAP",
            ok: c.ordersToday < p.maxDailyOrders,
            detail: `${c.ordersToday}/${p.maxDailyOrders}`,
          }
        : null,
  },
  {
    name: "MAX_DRAWDOWN",
    reason: "Max drawdown exceeded",
    rule: (i, p, c) =>
      i.side === "buy"
        ? {
            code: "MAX_DRAWDOWN",
            ok: c.currentDrawdownPct < p.maxDrawdownPct,
            detail: `${c.currentDrawdownPct.toFixed(2)}% < ${p.maxDrawdownPct}%`,
          }
        : null,
  },
  {
    name: "LOSS_LIMIT",
    reason: "Loss limit reached",
    rule: (i, _p, c) => {
      if (i.side !== "buy" || !c.lossLimit || c.lossLimit.lossLimitUsd == null) return null;
      return {
        code: "LOSS_LIMIT",
        ok: c.lossLimit.pnlSinceBudgetStartUsd > -c.lossLimit.lossLimitUsd,
        detail: `PnL ${c.lossLimit.pnlSinceBudgetStartUsd.toFixed(2)} vs limit -${c.lossLimit.lossLimitUsd.toFixed(2)}`,
      };
    },
  },
  {
    name: "NO_SHORTING",
    reason: "Cannot sell more than is held (cash account)",
    rule: (i, _p, c) => {
      if (i.side !== "sell" || c.heldNotionalUsd === undefined) return null;
      return {
        code: "NO_SHORTING",
        ok: i.notionalUsd <= c.heldNotionalUsd + 1e-9,
        detail: `sell $${i.notionalUsd.toFixed(2)} of $${c.heldNotionalUsd.toFixed(2)} held`,
      };
    },
  },
  {
    name: "BELOW_MINIMUM",
    reason: `Order below $${MIN_BROKER_ORDER_USD} minimum`,
    rule: (i, _p, c) =>
      isLiveMode(c.mode)
        ? {
            code: "BELOW_MINIMUM",
            ok: i.notionalUsd >= MIN_BROKER_ORDER_USD,
            detail: `$${i.notionalUsd.toFixed(2)}`,
          }
        : null,
  },
  {
    name: "BUDGET_REQUIRED",
    reason: "Live trading requires a trading budget",
    rule: (_i, _p, c) =>
      isLiveMode(c.mode)
        ? {
            code: "BUDGET_REQUIRED",
            ok: c.budget?.tradingBudgetUsd != null && c.budget.tradingBudgetUsd > 0,
            detail: c.budget?.tradingBudgetUsd != null ? `$${c.budget.tradingBudgetUsd}` : "not set",
          }
        : null,
  },
  {
    name: "BUDGET_EXCEEDED",
    reason: "Would exceed the trading budget",
    rule: (i, _p, c) => {
      if (i.side !== "buy" || !c.budget || c.budget.tradingBudgetUsd == null) return null;
      const after = c.budget.deployedCapitalUsd + i.notionalUsd;
      return {
        code: "BUDGET_EXCEEDED",
        ok: after <= c.budget.tradingBudgetUsd + 1e-9,
        detail: `$${after.toFixed(2)} of $${c.budget.tradingBudgetUsd.toFixed(2)}`,
      };
    },
  },
  {
    name: "INSUFFICIENT_SETTLED_CASH",
    reason: "Not enough settled cash (avoids good-faith violations)",
    rule: (i, _p, c) => {
      if (i.side !== "buy" || !c.cash) return null;
      const available = c.cash.settledCashUsd - c.cash.frozenCashUsd;
      return {
        code: "INSUFFICIENT_SETTLED_CASH",
        ok: i.notionalUsd <= available + 1e-9,
        detail: `need $${i.notionalUsd.toFixed(2)}, settled available $${available.toFixed(2)}`,
      };
    },
  },
  {
    name: "MAX_NOTIONAL",
    reason: "Would exceed max notional",
    rule: (i, p, c) =>
      i.side === "buy"
        ? {
            code: "MAX_NOTIONAL",
            ok: c.openNotionalUsd + i.notionalUsd <= p.maxNotionalUsd,
            detail: `$${(c.openNotionalUsd + i.notionalUsd).toFixed(2)} of $${p.maxNotionalUsd}`,
          }
        : null,
  },
  {
    name: "LIMITED_ORDER_CAP",
    reason: "Single order exceeds live_limited cap (25% of max)",
    // With a workspace budget set, the budget (BUDGET_EXCEEDED) is the user's chosen cap instead.
    rule: (i, p, c) =>
      c.mode === "live_limited" && c.budget?.tradingBudgetUsd == null
        ? {
            code: "LIMITED_ORDER_CAP",
            ok: i.notionalUsd <= p.maxNotionalUsd * 0.25,
            detail: `$${i.notionalUsd.toFixed(2)} of $${(p.maxNotionalUsd * 0.25).toFixed(2)}`,
          }
        : null,
  },
];

/**
 * Pure policy gate. Every applicable rule is evaluated so the mind map can show the full checklist;
 * the first failing rule (in declaration order) is the reported reason.
 */
export function evaluateOrderIntent(
  intent: OrderIntentInput,
  profile: StrategyProfile,
  context: PolicyContext,
): PolicyDecision {
  const checks: PolicyCheck[] = [];
  let firstFail: { code: string; reason: string } | null = null;
  for (const r of rules) {
    const check = r.rule(intent, profile, context);
    if (!check) continue;
    checks.push(check);
    if (!check.ok && !firstFail) firstFail = { code: r.name, reason: r.reason };
  }
  if (firstFail) return { ok: false, ...firstFail, checks };
  return { ok: true, checks };
}
