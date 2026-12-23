/**
 * Floor Chief + Advisory Committee Quants Marketplace catalog.
 *
 * Tonics, Trait-Enhancing Abilities, Forbidden Scrolls, and Legacy Provenance
 * Valuation Cues — grounded in alphabot primitives (sizeOrder, entryK, T+1
 * settled cash, live-preflight). Pure display / sandbox preview module.
 *
 * Does NOT alter live-preflight, PAPER_HIT_RATE, lossLimitUsd, settledCashUsd,
 * GFV guards, or broker execution.
 */
import {
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  PAPER_AGENT_PAUSE_LOSS_USD,
  SCORE_SAMPLE_FULL_AT,
  type BadgeId,
  type GraduationGateCode,
} from "@alphabot/core-domain";

export type MarketplaceRarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export type MarketplaceUnlockPath = {
  kind: "badge" | "gate" | "live_readiness" | "achievement" | "paper_access";
  code: BadgeId | GraduationGateCode | "PAPER_HIT_RATE" | string;
  label: string;
  detail: string;
};

/** Temporary session buff (trading-day duration). */
export type MarketplaceTonic = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  buff: string;
  rarity: Extract<MarketplaceRarity, "common" | "uncommon" | "rare">;
  /** Paper preview price in fictitious desk credits — not real money. */
  priceCredits: number;
  /** Duration in trading days while equipped. */
  durationTradingDays: number;
  /** Strategy-profile / execution knobs this tonic conceptually sharpens. */
  affects: string[];
  /** Mechanistic note for sandbox impact preview. */
  mechanic: string;
};

/** Slotted quant trait — persistent while equipped (one slot per trait). */
export type MarketplaceTrait = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  rarity: Extract<MarketplaceRarity, "uncommon" | "rare" | "epic">;
  priceCredits: number;
  affects: string[];
  mechanic: string;
};

/** Forbidden Trading Scroll — maxima/minima math; achievement OR scroll bypass. */
export type MarketplaceScroll = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  /** Maxima / minima mathematics this scroll applies. */
  extrema: {
    kind: "local_max" | "local_min" | "band" | "clamp" | "kelly" | "minimax" | "ratchet";
    label: string;
    detail: string;
  };
  rarity: Extract<MarketplaceRarity, "epic" | "legendary">;
  priceCredits: number;
  /** Honest achievement path — earn this instead of buying the Forbidden Scroll. */
  unlockPath: MarketplaceUnlockPath;
  /** What the scroll bypasses if purchased / equipped early (paper preview). */
  bypassNote: string;
  mechanic: string;
};

/** Legacy Provenance Valuation Cue — drives marketplace listing tier. */
export type MarketplaceValuationCueDef = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  formula: string;
  gates: string[];
};

/** Desk-credit tonics that buff quant skill knobs (sandbox + paper preview). */
export const MARKETPLACE_TONICS: readonly MarketplaceTonic[] = [
  {
    id: "tonic-volatility-calibrated",
    name: "Volatility-Calibrated Draught",
    tagline: "Inverse-vol scale inside sizeOrder",
    description:
      "Scales order size by min(1, targetSigma / sigma1h) so high-vol regimes shrink notional — never inflate past the desk cap.",
    buff: "Inverse-vol sizing · scales down only",
    rarity: "uncommon",
    priceCredits: 85,
    durationTradingDays: 5,
    affects: ["sizeOrder", "maxNotionalUsd", "settledCashUsd"],
    mechanic:
      "sizeMultiplier = min(1, targetSigma/sigma1h); notional capped at maxNotionalUsd and settledCashUsd−frozenCashUsd; $5 min; whole-share safe.",
  },
  {
    id: "tonic-spread-tightener",
    name: "Spread-Tightener Elixir",
    tagline: "Microstructure cost discipline",
    description:
      "Requires expectedEdgeBps ≥ 3 × quoteSpreadBps and tightens MAX_SPREAD_BPS before a buy OrderIntent clears the desk.",
    buff: "Edge ≥ 3× spread · tighter MAX_SPREAD_BPS",
    rarity: "common",
    priceCredits: 55,
    durationTradingDays: 5,
    affects: ["expectedEdgeBps", "quoteSpreadBps", "MAX_SPREAD_BPS"],
    mechanic: "Buy gate: expectedEdgeBps >= 3 * quoteSpreadBps; MAX_SPREAD_BPS tightened (preview −8 bps).",
  },
  {
    id: "tonic-regime-clarity",
    name: "Regime-Clarity Tonic",
    tagline: "Daily breakdown filter + vol pause",
    description:
      "Tightens the daily buy filter (z24h ≤ −0.75 × entryK) and pauses new buys when sigma1h exceeds its 20-day 90th percentile.",
    buff: "z24h ≤ −0.75·entryK · vol-percentile pause",
    rarity: "rare",
    priceCredits: 130,
    durationTradingDays: 10,
    affects: ["entryK", "z24h", "sigma1h"],
    mechanic: "Daily buy filter z24h <= -0.75 * entryK; pause buys if sigma1h > P90(sigma1h, 20d).",
  },
  {
    id: "tonic-volume-proof",
    name: "Volume-Proof Infusion",
    tagline: "Relative volume confirmation",
    description:
      "Requires barVolume ≥ 1.25 × rollingAvgVolume on buy triggers so thin prints cannot fake conviction.",
    buff: "barVolume ≥ 1.25 × rolling avg",
    rarity: "uncommon",
    priceCredits: 80,
    durationTradingDays: 5,
    affects: ["barVolume", "rollingAvgVolume"],
    mechanic: "Buy trigger requires barVolume >= 1.25 * rollingAvgVolume.",
  },
  {
    id: "tonic-t1-cash-velocity",
    name: "T+1 Cash-Velocity Serum",
    tagline: "Rank buys inside settled cash",
    description:
      "Ranks concurrent buy intents by expectedEdgeBps / wholeShareCostUsd strictly inside settled cash — zero good-faith violation risk.",
    buff: "Rank by edge / whole-share cost · settled only",
    rarity: "rare",
    priceCredits: 140,
    durationTradingDays: 10,
    affects: ["settledCashUsd", "expectedEdgeBps", "wholeShareCostUsd"],
    mechanic:
      "Sort concurrent buys by expectedEdgeBps / wholeShareCostUsd; fill only while settledCashUsd covers whole shares (GFV-safe).",
  },
] as const;

/** Trait-Enhancing Abilities — slotted per quant. */
export const MARKETPLACE_TRAITS: readonly MarketplaceTrait[] = [
  {
    id: "trait-asymmetric-mean-reversion",
    name: "Asymmetric Mean-Reversion Discipline",
    tagline: "Split entryK from bounded exitZ",
    description:
      "Splits entryK from a bounded exitZ (0.0–0.35) so winners carry past the mean without weakening the daily breakdown stop.",
    rarity: "rare",
    priceCredits: 160,
    affects: ["entryK", "exitZ"],
    mechanic: "exitZ ∈ [0.0, 0.35] independent of entryK; daily breakdown stop unchanged.",
  },
  {
    id: "trait-adaptive-lookback",
    name: "Adaptive Lookback Calibration",
    tagline: "Shift window1h / window24h with vol",
    description:
      "Shifts window1h (10/20/30) and window24h (10/20) across the pre-validated grid as realized volatility changes.",
    rarity: "epic",
    priceCredits: 220,
    affects: ["window1h", "window24h", "sigma1h"],
    mechanic: "window1h ∈ {10,20,30}, window24h ∈ {10,20}; pick grid cell from realized vol regime.",
  },
  {
    id: "trait-passive-limit-patience",
    name: "Passive Limit-Book Patience",
    tagline: "Near-bid/mid limits on normal urgency",
    description:
      "Uses near-bid/mid passive limits on normal-urgency buys while keeping risk exits marketable.",
    rarity: "uncommon",
    priceCredits: 95,
    affects: ["OrderIntent", "urgency", "limitPrice"],
    mechanic: "normal-urgency buys → passive near-bid/mid; high-urgency / risk exits stay marketable.",
  },
  {
    id: "trait-drawdown-aware-throttle",
    name: "Drawdown-Aware Throttle",
    tagline: "Step down maxNotional under DD",
    description:
      "Linearly steps down maxNotionalUsd once drawdown hits 50% of maxDrawdownPct until high-water recovery.",
    rarity: "rare",
    priceCredits: 175,
    affects: ["maxNotionalUsd", "maxDrawdownPct"],
    mechanic:
      "If DD ≥ 0.5·maxDrawdownPct, scale maxNotionalUsd linearly toward floor until high-water mark recovers.",
  },
] as const;

/** Forbidden Trading Scrolls — extrema math with achievement unlock & scroll bypass. */
export const MARKETPLACE_SCROLLS: readonly MarketplaceScroll[] = [
  {
    id: "scroll-saddle-point-fraction",
    name: "Scroll of the Saddle-Point Fraction",
    tagline: "Constrained quarter-Kelly sizing",
    description:
      "Constrained quarter-Kelly sizing (argmax_f E[log(1 + f·R)], capped at 0.25·f*, maxNotionalUsd, settled cash).",
    extrema: {
      kind: "kelly",
      label: "Quarter-Kelly saddle (f ≤ 0.25·f*)",
      detail: "argmax_f E[log(1+f·R)] with hard caps: 0.25·f*, maxNotionalUsd, settledCashUsd; whole-share safe.",
    },
    rarity: "legendary",
    priceCredits: 360,
    unlockPath: {
      kind: "achievement",
      code: "saddle_kelly_proof",
      label: `≥${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hit rate · n≥${SCORE_SAMPLE_FULL_AT} · DD≤10%`,
      detail: `Achievement: ≥${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hit rate across ≥${SCORE_SAMPLE_FULL_AT} scored decisions (SCORE_SAMPLE_FULL_AT) with max DD ≤10%.`,
    },
    bypassNote: `Scroll bypass: early access at ≥${HIRE_MIN_DECISIONS} decisions (HIRE_MIN_DECISIONS).`,
    mechanic: "f = min(0.25 * fStar, maxNotionalUsd/equity, settledCash/equity); sizeOrder whole-share safe.",
  },
  {
    id: "scroll-local-extrema-bounds",
    name: "Scroll of Local Extrema Bounds",
    tagline: "Rolling argmin/argmax support-resistance gate",
    description:
      "Rolling argmin/argmax support-resistance gate (f'(t)=0, f''(t)>0 on smoothed rolling bars) confirming entries sit near a verified local floor with resistance headroom.",
    extrema: {
      kind: "band",
      label: "Local floor + resistance headroom",
      detail: "Confirm local minimum (f'=0, f''>0) on smoothed bars; require resistance headroom above entry.",
    },
    rarity: "epic",
    priceCredits: 250,
    unlockPath: {
      kind: "achievement",
      code: "local_extrema_proof",
      label: "PF≥2.0 · 30 decisions · 0 daily-breakdown stopouts / 14d",
      detail:
        "Achievement: 30 decisions with Profit Factor ≥ 2.0 and zero daily-breakdown stopouts over 14 trading days.",
    },
    bypassNote: "Scroll bypass: immediate paper/backtest access.",
    mechanic: "Buy only near verified local floor with resistance headroom on smoothed rolling bars.",
  },
  {
    id: "scroll-peak-to-trough-ratchet",
    name: "Scroll of the Peak-to-Trough Ratchet",
    tagline: "Running-supremum trailing stop",
    description:
      "Running-supremum trailing stop (M_t = max_{s≤t} P_s) triggering a high-urgency sell on volatility-scaled giveback δ(sigma1h).",
    extrema: {
      kind: "ratchet",
      label: "M_t = max_{s≤t} P_s · δ(sigma1h) giveback",
      detail: "Trail from running supremum; high-urgency sell when giveback exceeds vol-scaled δ(sigma1h).",
    },
    rarity: "epic",
    priceCredits: 270,
    unlockPath: {
      kind: "achievement",
      code: "ratchet_streak_proof",
      label: "10 consecutive winning round-trips · ≤50% peak giveback",
      detail:
        "Achievement: 10 consecutive winning round-trips without giving back >50% of peak unrealized gain.",
    },
    bypassNote: "Scroll bypass: immediate trailing-extrema exit access.",
    mechanic: "On giveback > δ(sigma1h) from M_t, emit high-urgency sell OrderIntent.",
  },
  {
    id: "scroll-convex-risk-budgeting",
    name: "Scroll of Convex Risk Budgeting",
    tagline: "Minimax shared-pool allocator",
    description:
      "Minimax shared-pool allocator (min_w max_i w_i·sigma_i, sum(w_i)≤B, whole-share & settled-cash safe) so no single quant locks 90%+ of a $100 pool.",
    extrema: {
      kind: "minimax",
      label: "min_w max_i w_i·σ_i · sum w ≤ B",
      detail: "Shared $100 pool; no quant may claim ≥90% of B; whole-share and settled-cash safe.",
    },
    rarity: "legendary",
    priceCredits: 380,
    unlockPath: {
      kind: "achievement",
      code: "convex_pool_proof",
      label: "5+ quant floor · 30d · combined DD≤8% · zero GFV/loss_limit",
      detail:
        "Achievement: 5+ quant floor for 30 trading days with combined max DD ≤8% and zero loss_limit_tripped / GFV events.",
    },
    bypassNote: "Scroll bypass: immediate minimax pool coordination.",
    mechanic: "Allocate w_i under minimax risk; cap any single quant at <90% of $100 pool.",
  },
] as const;

/** Four Legacy Provenance Valuation Cues — listing-tier drivers. */
export const MARKETPLACE_VALUATION_CUES: readonly MarketplaceValuationCueDef[] = [
  {
    id: "cue-oos-survival",
    name: "Out-of-Sample Survival Ratio",
    tagline: "OOS / IS Expectancy",
    description:
      "Paper/live expectancy versus backtest expectancy — gated at n ≥ 20, full weight at n = 50.",
    formula: "OOS_expectancy / IS_expectancy · sampleWeight(n)",
    gates: [`n ≥ ${HIRE_MIN_DECISIONS} (partial)`, `n = ${SCORE_SAMPLE_FULL_AT} (full weight)`],
  },
  {
    id: "cue-shrinkage-hit-pf",
    name: "Shrinkage-Adjusted Hit Rate & Profit Factor",
    tagline: "Bayesian shrinkage toward 50% + gross wins / gross losses",
    description:
      "Bayesian shrinkage of hit rate toward 50% combined with profit factor (gross wins / gross losses).",
    formula: `shrink(hitRate → 0.5) · PF; floor HIRE_MIN_HIT_RATE=${HIRE_MIN_HIT_RATE}`,
    gates: [`HIRE_MIN_HIT_RATE ${HIRE_MIN_HIT_RATE}`, `full weight at n = ${SCORE_SAMPLE_FULL_AT}`],
  },
  {
    id: "cue-calmar-velocity",
    name: "Drawdown-Adjusted Velocity",
    tagline: "Calmar / Return per Max DD",
    description:
      "Compounding speed per max drawdown, penalized for PAPER_AGENT_PAUSE_LOSS_USD / loss_limit_tripped.",
    formula: `return / maxDD · pausePenalty(PAPER_AGENT_PAUSE_LOSS_USD=${PAPER_AGENT_PAUSE_LOSS_USD})`,
    gates: ["loss_limit_tripped penalty", "pause-loss hygiene"],
  },
  {
    id: "cue-execution-fidelity",
    name: "Execution Fidelity & Clean-Feed Provenance",
    tagline: "Slippage vs mid · zero mock-feed · T+1 hygiene",
    description:
      "Realized slippage versus mid, zero mock-feed contamination, clean T+1 hygiene, verified Clean Live/Paper Feed badge.",
    formula: "1 − |slippageBps|/cap · cleanFeed · t1Hygiene",
    gates: ["Clean Live/Paper Feed badge", "zero mock-feed contamination", "T+1 settled-cash hygiene"],
  },
] as const;

export function getMarketplaceTonic(id: string): MarketplaceTonic | undefined {
  return MARKETPLACE_TONICS.find((t) => t.id === id);
}

export function getMarketplaceTrait(id: string): MarketplaceTrait | undefined {
  return MARKETPLACE_TRAITS.find((t) => t.id === id);
}

export function getMarketplaceScroll(id: string): MarketplaceScroll | undefined {
  return MARKETPLACE_SCROLLS.find((s) => s.id === id);
}

export function getMarketplaceValuationCue(id: string): MarketplaceValuationCueDef | undefined {
  return MARKETPLACE_VALUATION_CUES.find((c) => c.id === id);
}

/** Live-readiness PAPER_HIT_RATE path — display only; never retune the gate. */
export const LIVE_PAPER_HIT_RATE_UNLOCK: MarketplaceUnlockPath = {
  kind: "live_readiness",
  code: "PAPER_HIT_RATE",
  label: "Paper proof (live readiness)",
  detail:
    "Workspace live checklist: ≥50% paper hit-rate with n≥30 — independent of marketplace listing.",
};

/** Catalog kind helpers for sandbox loadouts. */
export type MarketplaceItemKind = "tonic" | "trait" | "scroll";

export function catalogItemKind(id: string): MarketplaceItemKind | null {
  if (MARKETPLACE_TONICS.some((t) => t.id === id)) return "tonic";
  if (MARKETPLACE_TRAITS.some((t) => t.id === id)) return "trait";
  if (MARKETPLACE_SCROLLS.some((s) => s.id === id)) return "scroll";
  return null;
}

export function catalogPriceCredits(id: string): number | null {
  return (
    getMarketplaceTonic(id)?.priceCredits ??
    getMarketplaceTrait(id)?.priceCredits ??
    getMarketplaceScroll(id)?.priceCredits ??
    null
  );
}
