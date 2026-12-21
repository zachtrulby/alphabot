/**
 * Sandbox Impact Preview — pure math showing how equipped Tonics / Traits /
 * Scrolls adjust effective desk knobs on a $100 whole-share cash account.
 *
 * Display / playtest only. Does NOT wire into live-preflight, broker execution,
 * settledCashUsd guards, or lossLimitUsd.
 */
import type { QuantSandboxLoadout } from "./marketplace-sandbox.js";

export const SANDBOX_IMPACT_CASH_USD = 100;
export const SANDBOX_DEFAULT_MAX_NOTIONAL_USD = 100;
export const SANDBOX_DEFAULT_MAX_SPREAD_BPS = 30;
export const SANDBOX_DEFAULT_ENTRY_K = 1.5;
export const SANDBOX_DEFAULT_EXIT_Z = 0;
export const SANDBOX_TARGET_SIGMA = 0.01;
/** Illustrative realized 1h vol for preview when not provided. */
export const SANDBOX_DEFAULT_SIGMA_1H = 0.015;
export const SANDBOX_POOL_BUDGET_USD = 100;
export const SANDBOX_POOL_QUANT_COUNT = 5;

export type SandboxImpactInput = {
  loadout: QuantSandboxLoadout;
  /** Illustrative sigma1h for vol-scaling preview. */
  sigma1h?: number;
  /** Current drawdown as fraction of maxDrawdownPct (0–1+). */
  drawdownFractionOfMax?: number;
  /** Base max notional before traits/scrolls. */
  maxNotionalUsd?: number;
  /** Base max spread bps. */
  maxSpreadBps?: number;
  entryK?: number;
  /** Settled cash available (defaults to $100 sandbox account). */
  settledCashUsd?: number;
  frozenCashUsd?: number;
  /** Per-quant sigmas for minimax pool preview. */
  poolSigmas?: number[];
};

export type SandboxImpactPreview = {
  cashAccountUsd: number;
  settledCashUsd: number;
  frozenCashUsd: number;
  availableCashUsd: number;
  /** Effective order sizing cap after tonics/traits/scrolls. */
  effectiveMaxNotionalUsd: number;
  /** Vol-calibrated size multiplier (≤1). */
  volSizeMultiplier: number;
  /** Effective max spread gate (bps). */
  effectiveMaxSpreadBps: number;
  /** Spread gate requires expectedEdgeBps ≥ this multiple of quoteSpreadBps (null if inactive). */
  edgeSpreadMultiple: number | null;
  /** Effective entry threshold multiplier on z24h / entryK. */
  effectiveEntryK: number;
  /** Daily buy z24h threshold factor (e.g. -0.75 with regime tonic). */
  dailyBuyZ24hFactor: number | null;
  /** Pause buys when sigma exceeds P90 — flag only. */
  volPercentilePause: boolean;
  /** Relative volume confirmation multiple (null if inactive). */
  relativeVolumeMultiple: number | null;
  /** Rank buys by edge / whole-share cost inside settled cash. */
  cashVelocityRank: boolean;
  /** Bounded exitZ when asymmetric MR trait equipped. */
  exitZ: number | null;
  /** Lookback grid when adaptive trait equipped. */
  lookbackGrid: { window1h: number[]; window24h: number[] } | null;
  /** Passive limits on normal-urgency buys. */
  passiveLimitBuys: boolean;
  /** Drawdown throttle factor applied to maxNotional (1 = full). */
  drawdownThrottleFactor: number;
  /** Quarter-Kelly fraction cap when scroll equipped. */
  quarterKellyCap: number | null;
  /** Local extrema entry gate. */
  localExtremaGate: boolean;
  /** Peak-to-trough ratchet trailing stop. */
  peakToTroughRatchet: boolean;
  /** Minimax shared-pool slice for this quant on a $100 pool. */
  sharedPoolMinimaxSliceUsd: number | null;
  /** Human-readable adjustment lines. */
  lines: string[];
};

function has(ids: readonly string[], id: string): boolean {
  return ids.includes(id);
}

/**
 * Equal-risk minimax slice: min_w max_i w_i·σ_i s.t. sum w ≤ B, w≥0.
 * For positive σ, optimum is w_i ∝ 1/σ_i scaled to budget (equalizes w_i·σ_i).
 * Cap any single quant below 90% of B.
 */
export function minimaxPoolSlices(
  sigmas: number[],
  budgetUsd: number = SANDBOX_POOL_BUDGET_USD,
): number[] {
  const n = sigmas.length;
  if (n === 0 || !(budgetUsd > 0)) return [];
  const safe = sigmas.map((s) => (Number.isFinite(s) && s > 0 ? s : 1e-6));
  const inv = safe.map((s) => 1 / s);
  const sumInv = inv.reduce((a, b) => a + b, 0);
  let slices = inv.map((v) => (v / sumInv) * budgetUsd);
  const cap = 0.9 * budgetUsd;
  // Soft-cap any slice ≥90% and redistribute (iterative, small n).
  for (let iter = 0; iter < n; iter++) {
    const over = slices.findIndex((w) => w > cap + 1e-9);
    if (over < 0) break;
    const excess = slices[over]! - cap;
    slices[over] = cap;
    const others = slices.map((w, i) => (i === over ? 0 : w));
    const otherSum = others.reduce((a, b) => a + b, 0);
    if (otherSum <= 0) {
      const share = excess / Math.max(1, n - 1);
      slices = slices.map((w, i) => (i === over ? cap : w + share));
    } else {
      slices = slices.map((w, i) => (i === over ? cap : w + excess * (w / otherSum)));
    }
  }
  return slices.map((w) => Math.round(w * 100) / 100);
}

/** Drawdown throttle: linear step-down once DD hits 50% of max DD. */
export function drawdownThrottleFactor(drawdownFractionOfMax: number): number {
  const f = Number.isFinite(drawdownFractionOfMax) ? Math.max(0, drawdownFractionOfMax) : 0;
  if (f < 0.5) return 1;
  // At 50% → 1.0, at 100% → 0.25 floor, beyond → floor.
  const t = Math.min(1, (f - 0.5) / 0.5);
  return Math.max(0.25, 1 - 0.75 * t);
}

export function computeSandboxImpact(input: SandboxImpactInput): SandboxImpactPreview {
  const lo = input.loadout;
  const sigma1h = input.sigma1h ?? SANDBOX_DEFAULT_SIGMA_1H;
  const settled = input.settledCashUsd ?? SANDBOX_IMPACT_CASH_USD;
  const frozen = Math.max(0, input.frozenCashUsd ?? 0);
  const available = Math.max(0, settled - frozen);
  let maxNotional = input.maxNotionalUsd ?? SANDBOX_DEFAULT_MAX_NOTIONAL_USD;
  let maxSpread = input.maxSpreadBps ?? SANDBOX_DEFAULT_MAX_SPREAD_BPS;
  let entryK = input.entryK ?? SANDBOX_DEFAULT_ENTRY_K;
  const lines: string[] = [];

  // --- Tonics ---
  let volMult = 1;
  if (has(lo.tonicIds, "tonic-volatility-calibrated")) {
    volMult = Math.min(1, SANDBOX_TARGET_SIGMA / Math.max(sigma1h, 1e-9));
    lines.push(
      `Vol draught: size × ${volMult.toFixed(3)} (min(1, ${SANDBOX_TARGET_SIGMA}/σ1h)) — scales down only.`,
    );
  }

  let edgeSpreadMultiple: number | null = null;
  if (has(lo.tonicIds, "tonic-spread-tightener")) {
    edgeSpreadMultiple = 3;
    maxSpread = Math.max(5, maxSpread - 8);
    lines.push(`Spread elixir: edge ≥ 3× quote spread; MAX_SPREAD_BPS → ${maxSpread}.`);
  }

  let dailyBuyZ24hFactor: number | null = null;
  let volPercentilePause = false;
  if (has(lo.tonicIds, "tonic-regime-clarity")) {
    dailyBuyZ24hFactor = -0.75;
    volPercentilePause = true;
    lines.push(`Regime tonic: z24h ≤ ${dailyBuyZ24hFactor}·entryK; pause buys if σ1h > 20d P90.`);
  }

  let relativeVolumeMultiple: number | null = null;
  if (has(lo.tonicIds, "tonic-volume-proof")) {
    relativeVolumeMultiple = 1.25;
    lines.push("Volume infusion: require barVolume ≥ 1.25 × rollingAvgVolume.");
  }

  let cashVelocityRank = false;
  if (has(lo.tonicIds, "tonic-t1-cash-velocity")) {
    cashVelocityRank = true;
    lines.push("T+1 serum: rank buys by edge/wholeShareCost inside settled cash (GFV-safe).");
  }

  // --- Traits ---
  let exitZ: number | null = null;
  if (has(lo.traitIds, "trait-asymmetric-mean-reversion")) {
    exitZ = 0.2; // midpoint of [0, 0.35] as preview default
    lines.push(`AMR trait: exitZ=${exitZ} (bounded 0–0.35); entryK=${entryK} unchanged for breakdown stop.`);
  }

  let lookbackGrid: SandboxImpactPreview["lookbackGrid"] = null;
  if (has(lo.traitIds, "trait-adaptive-lookback")) {
    lookbackGrid = { window1h: [10, 20, 30], window24h: [10, 20] };
    lines.push("Adaptive lookback: window1h∈{10,20,30}, window24h∈{10,20} by realized vol.");
  }

  let passiveLimitBuys = false;
  if (has(lo.traitIds, "trait-passive-limit-patience")) {
    passiveLimitBuys = true;
    lines.push("Passive patience: near-bid/mid limits on normal-urgency buys; risk exits marketable.");
  }

  const ddFrac = input.drawdownFractionOfMax ?? 0;
  let ddFactor = 1;
  if (has(lo.traitIds, "trait-drawdown-aware-throttle")) {
    ddFactor = drawdownThrottleFactor(ddFrac);
    maxNotional = maxNotional * ddFactor;
    lines.push(
      `DD throttle: maxNotional × ${ddFactor.toFixed(2)} at ${(ddFrac * 100).toFixed(0)}% of max DD.`,
    );
  }

  // --- Scrolls ---
  let quarterKellyCap: number | null = null;
  if (has(lo.scrollIds, "scroll-saddle-point-fraction")) {
    quarterKellyCap = 0.25;
    lines.push("Saddle-point scroll: quarter-Kelly cap f≤0.25·f* inside maxNotional & settled cash.");
  }

  let localExtremaGate = false;
  if (has(lo.scrollIds, "scroll-local-extrema-bounds")) {
    localExtremaGate = true;
    lines.push("Local extrema scroll: entries near verified local floor with resistance headroom.");
  }

  let peakToTroughRatchet = false;
  if (has(lo.scrollIds, "scroll-peak-to-trough-ratchet")) {
    peakToTroughRatchet = true;
    lines.push("Peak-to-trough ratchet: high-urgency sell on vol-scaled giveback from M_t.");
  }

  let sharedPoolMinimaxSliceUsd: number | null = null;
  if (has(lo.scrollIds, "scroll-convex-risk-budgeting")) {
    const sigmas =
      input.poolSigmas && input.poolSigmas.length >= 2
        ? input.poolSigmas
        : Array.from({ length: SANDBOX_POOL_QUANT_COUNT }, (_, i) => 0.01 * (1 + i * 0.15));
    const slices = minimaxPoolSlices(sigmas, SANDBOX_POOL_BUDGET_USD);
    sharedPoolMinimaxSliceUsd = slices[0] ?? SANDBOX_POOL_BUDGET_USD / sigmas.length;
    lines.push(
      `Convex pool scroll: minimax slice ≈ $${sharedPoolMinimaxSliceUsd.toFixed(2)} of $${SANDBOX_POOL_BUDGET_USD} (no ≥90% lock).`,
    );
  }

  // Compose effective notional: vol scale, then cash/notional caps, $5 floor awareness.
  let effectiveMax = Math.min(maxNotional, available) * volMult;
  if (quarterKellyCap != null) {
    // Preview: treat quarter-Kelly as further cap at 25% of cash account.
    effectiveMax = Math.min(effectiveMax, settled * quarterKellyCap);
  }
  if (sharedPoolMinimaxSliceUsd != null) {
    effectiveMax = Math.min(effectiveMax, sharedPoolMinimaxSliceUsd);
  }
  // Whole-share safe: do not invent fractional; leave as dollar cap for preview.
  effectiveMax = Math.max(0, Math.round(effectiveMax * 100) / 100);

  if (lines.length === 0) {
    lines.push("No tonics, traits, or scrolls equipped — baseline $100 whole-share desk.");
  }

  return {
    cashAccountUsd: SANDBOX_IMPACT_CASH_USD,
    settledCashUsd: settled,
    frozenCashUsd: frozen,
    availableCashUsd: available,
    effectiveMaxNotionalUsd: effectiveMax,
    volSizeMultiplier: volMult,
    effectiveMaxSpreadBps: maxSpread,
    edgeSpreadMultiple,
    effectiveEntryK: entryK,
    dailyBuyZ24hFactor,
    volPercentilePause,
    relativeVolumeMultiple,
    cashVelocityRank,
    exitZ,
    lookbackGrid,
    passiveLimitBuys,
    drawdownThrottleFactor: ddFactor,
    quarterKellyCap,
    localExtremaGate,
    peakToTroughRatchet,
    sharedPoolMinimaxSliceUsd,
    lines,
  };
}
