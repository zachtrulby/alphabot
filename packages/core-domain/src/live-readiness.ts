/**
 * Pure live-trading readiness checklist (Connect wizard + workspace PATCH).
 * DB gathering stays in the web/worker layers; this module only evaluates facts.
 */

export type LiveReadinessItem = {
  code: string;
  ok: boolean;
  label: string;
  detail?: string;
};

export type BrokerConnectionFact = {
  status: string;
  environment: string | null;
  tradeTestPassedAt: Date | string | null;
  updatedAt?: Date | string;
};

export type LiveReadinessInput = {
  liveTradingEnabled: boolean;
  riskProfileOk: boolean;
  brokers: BrokerConnectionFact[];
  marketDataFeedsValidated: number;
  tradingBudgetUsd: number | null;
  lossLimitUsd: number | null;
  killSwitch: boolean;
  /** Paper proof meeting LIVE_MIN_PAPER_* thresholds, if any. */
  paperProof: { hitRate: number; decisionCount: number; displayName: string } | null;
  paperHitRateLabel: string;
  novice: boolean;
  noviceSandboxDaysRequired?: number;
  nowMs?: number;
};

export const DEFAULT_NOVICE_SANDBOX_DAYS = 7;

/** Prefer a validated live brokerage over sandbox/paper when both exist. */
export function pickPreferredBrokerConnection<T extends BrokerConnectionFact>(
  rows: T[],
): T | null {
  const validated = rows.filter((r) => r.status === "validated");
  if (validated.length === 0) return null;
  const live = validated.find((r) => r.environment === "live");
  if (live) return live;
  return [...validated].sort((a, b) => {
    const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return tb - ta;
  })[0]!;
}

/** Everything that must be true before a workspace may switch to live_limited / live_full. */
export function evaluateLiveReadiness(input: LiveReadinessInput): {
  ready: boolean;
  items: LiveReadinessItem[];
} {
  const now = input.nowMs ?? Date.now();
  const noviceDays = input.noviceSandboxDaysRequired ?? DEFAULT_NOVICE_SANDBOX_DAYS;
  const validated = input.brokers.filter((b) => b.status === "validated");
  const liveValidated = validated.some((b) => b.environment === "live");
  const sandboxPassedTimes = input.brokers
    .filter((b) => b.environment === "sandbox" && b.tradeTestPassedAt)
    .map((b) => new Date(b.tradeTestPassedAt!).getTime())
    .sort((a, b) => a - b);
  const sandboxPassed = sandboxPassedTimes[0];
  const sandboxDays = sandboxPassed != null ? (now - sandboxPassed) / 86_400_000 : 0;

  const items: LiveReadinessItem[] = [
    {
      code: "LIVE_BETA",
      ok: input.liveTradingEnabled,
      label: "Workspace is in the live beta",
      detail: input.liveTradingEnabled ? undefined : "An operator enables this",
    },
    { code: "RISK_PROFILE", ok: input.riskProfileOk, label: "Risk questionnaire completed" },
    {
      code: "BROKER",
      ok: validated.length > 0,
      label: "Broker connection validated",
    },
    {
      code: "SANDBOX_TRADE_TEST",
      ok: sandboxPassed != null,
      label: "Sandbox test order placed and cancelled",
    },
    {
      code: "LIVE_BROKER",
      ok: liveValidated,
      label: "Live brokerage connection validated",
      detail: liveValidated
        ? "Orders will target the live brokerage API"
        : "Connect and validate live API keys (paper/sandbox alone is not enough)",
    },
    {
      code: "MARKET_DATA",
      ok: input.marketDataFeedsValidated > 0,
      label: "Real-time market data feed connected",
    },
    {
      code: "BUDGET",
      ok: input.tradingBudgetUsd != null && input.tradingBudgetUsd > 0,
      label: "Trading budget set",
    },
    { code: "LOSS_LIMIT", ok: input.lossLimitUsd != null, label: "Loss limit set" },
    {
      code: "KILL_SWITCH_OFF",
      ok: !input.killSwitch,
      label: "Kill switch is off",
    },
    {
      code: "PAPER_HIT_RATE",
      ok: input.paperProof != null,
      label: input.paperHitRateLabel,
      detail: input.paperProof
        ? `${input.paperProof.displayName}: ${(input.paperProof.hitRate * 100).toFixed(1)}% · n=${input.paperProof.decisionCount}`
        : "No quant clears the paper floor yet — stay paper-first",
    },
  ];

  if (input.novice) {
    items.push({
      code: "NOVICE_SANDBOX_DAYS",
      ok: sandboxDays >= noviceDays,
      label: `${noviceDays} days on sandbox before live (new traders)`,
      detail: `${Math.floor(sandboxDays)} of ${noviceDays} days`,
    });
  }

  return { ready: items.every((i) => i.ok), items };
}
