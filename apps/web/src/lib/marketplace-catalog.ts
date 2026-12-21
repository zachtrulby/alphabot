/**
 * Paper-safe Quants Marketplace catalog: Tonics (buffs) and Forbidden Trading Scrolls.
 * Pure module — no persistence / purchases (preview surface only).
 *
 * Scrolls encode maxima/minima strategy constraints that can also be unlocked by
 * earning specific progression badges or graduation gates (Epic #46 Phase 2+).
 */
import {
  DRAWDOWN_BADGE_MIN_TRADES,
  HOT_HAND_STREAK,
  HIRE_MIN_DECISIONS,
  HIRE_MIN_HIT_RATE,
  MARKETPLACE_MAX_DRAWDOWN_PCT,
  MARKETPLACE_MIN_HIT_RATE,
  MARKETPLACE_MIN_TRADES,
  SCORE_SAMPLE_FULL_AT,
  type BadgeId,
  type GraduationGateCode,
} from "@alphabot/core-domain";

export type MarketplaceUnlockPath = {
  kind: "badge" | "gate" | "live_readiness";
  code: BadgeId | GraduationGateCode | "PAPER_HIT_RATE";
  label: string;
  detail: string;
};

export type MarketplaceTonic = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  buff: string;
  rarity: "common" | "uncommon" | "rare";
  /** Paper preview price in fictitious desk credits — not real money. */
  priceCredits: number;
  /** Strategy-profile knobs this tonic conceptually sharpens (display only). */
  affects: string[];
};

export type MarketplaceScroll = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  /** Maxima / minima mathematics this scroll applies. */
  extrema: {
    kind: "local_max" | "local_min" | "band" | "clamp";
    label: string;
    detail: string;
  };
  rarity: "rare" | "epic" | "legendary";
  priceCredits: number;
  /** Honest achievement path — earn this instead of buying the Forbidden Scroll. */
  unlockPath: MarketplaceUnlockPath;
  /** What the scroll bypasses if purchased early (paper preview). */
  bypassNote: string;
};

/** Desk-credit tonics that buff quant skill knobs (paper preview). */
export const MARKETPLACE_TONICS: readonly MarketplaceTonic[] = [
  {
    id: "tonic-focus-lens",
    name: "Focus Lens",
    tagline: "Sharpen the short window",
    description:
      "Tightens 1h signal attention so the desk reacts faster to local tape swings without rewriting the thesis.",
    buff: "+short-window clarity · milder noise on 1h features",
    rarity: "common",
    priceCredits: 40,
    affects: ["window1h", "confidence"],
  },
  {
    id: "tonic-deep-horizon",
    name: "Deep Horizon",
    tagline: "Steady the 24h read",
    description:
      "Weights the longer horizon so mean-reversion desks stop chasing every tick and respect session structure.",
    buff: "+24h stability · slower regime flips",
    rarity: "common",
    priceCredits: 45,
    affects: ["window24h"],
  },
  {
    id: "tonic-iron-nerve",
    name: "Iron Nerve",
    tagline: "Temper size under stress",
    description:
      "Softens notional when unrealized drawdown climbs — a paper-safe courage tonic for jittery scalpers.",
    buff: "−size under stress · calmer stops",
    rarity: "uncommon",
    priceCredits: 75,
    affects: ["risk", "stopLoss"],
  },
  {
    id: "tonic-green-thumb",
    name: "Green Thumb",
    tagline: "Bias toward winners",
    description:
      "Slight expectancy tilt toward symbols that already cleared scored closes — never invents ledger hits.",
    buff: "+symbol stickiness after verified wins",
    rarity: "uncommon",
    priceCredits: 90,
    affects: ["universe", "confidence"],
  },
  {
    id: "tonic-night-owl",
    name: "Night Owl",
    tagline: "After-hours vigilance",
    description:
      "Keeps paper desks attentive across thin liquidity windows with stricter entry filters.",
    buff: "+off-peak filter discipline",
    rarity: "rare",
    priceCredits: 120,
    affects: ["session", "entry"],
  },
] as const;

/** Forbidden Trading Scrolls — extrema math that achievements can also unlock. */
export const MARKETPLACE_SCROLLS: readonly MarketplaceScroll[] = [
  {
    id: "scroll-local-extrema-entry",
    name: "Scroll of Local Extrema",
    tagline: "Enter only at verified local minima / maxima",
    description:
      "Constrains entries to rolling local extrema bounds so the quant refuses mid-range noise fills.",
    extrema: {
      kind: "band",
      label: "Local min/max entry band",
      detail: "Reject entries unless price sits near a rolling local minimum (long) or maximum (short).",
    },
    rarity: "rare",
    priceCredits: 180,
    unlockPath: {
      kind: "badge",
      code: "positive_expectancy",
      label: "Positive Expectancy",
      detail: `Earn ≥${(HIRE_MIN_HIT_RATE * 100).toFixed(0)}% hit-rate with positive PnL over ${HIRE_MIN_DECISIONS}+ scored closes.`,
    },
    bypassNote: "Forbidden bypass: apply extrema entry bounds before earning Positive Expectancy.",
  },
  {
    id: "scroll-drawdown-clamp",
    name: "Scroll of Drawdown Clamp",
    tagline: "Hard maxima on peak-to-trough pain",
    description:
      "Clamps strategy variance so cumulative equity cannot pierce a marketplace-grade drawdown ceiling.",
    extrema: {
      kind: "clamp",
      label: `Max drawdown ≤${MARKETPLACE_MAX_DRAWDOWN_PCT}%`,
      detail: `Hard stop when peak-to-trough equity drawdown would exceed ${MARKETPLACE_MAX_DRAWDOWN_PCT}%.`,
    },
    rarity: "epic",
    priceCredits: 240,
    unlockPath: {
      kind: "badge",
      code: "drawdown_disciplined",
      label: "Drawdown Disciplined",
      detail: `Keep max drawdown ≤${MARKETPLACE_MAX_DRAWDOWN_PCT}% across ${DRAWDOWN_BADGE_MIN_TRADES}+ trades.`,
    },
    bypassNote: "Forbidden bypass: install the clamp without earning Drawdown Disciplined.",
  },
  {
    id: "scroll-adaptive-tp-sl",
    name: "Scroll of Adaptive Extrema Exits",
    tagline: "Take-profit / stop-loss at dynamic extrema",
    description:
      "Adaptive TP/SL that tracks local maxima (targets) and local minima (stops) instead of fixed ticks.",
    extrema: {
      kind: "local_max",
      label: "Adaptive TP/SL extrema",
      detail: "Trail take-profit to recent local maxima; anchor stops under recent local minima.",
    },
    rarity: "epic",
    priceCredits: 260,
    unlockPath: {
      kind: "badge",
      code: "hot_hand",
      label: "Hot Hand",
      detail: `Land a verified win streak of ${HOT_HAND_STREAK}+ scored closes.`,
    },
    bypassNote: "Forbidden bypass: unlock adaptive extrema exits before Hot Hand.",
  },
  {
    id: "scroll-sample-variance",
    name: "Scroll of Sample Variance Bound",
    tagline: "Minima on decision count · maxima on noise",
    description:
      "Refuses to size up until sample minima clear, and clamps signal variance once n is rich.",
    extrema: {
      kind: "local_min",
      label: "Sample-size minima + variance maxima",
      detail: `No full size below n=${SCORE_SAMPLE_FULL_AT}; variance clamp engages afterward.`,
    },
    rarity: "legendary",
    priceCredits: 320,
    unlockPath: {
      kind: "badge",
      code: "high_sample_size",
      label: "High Sample Size",
      detail: `Accumulate ${SCORE_SAMPLE_FULL_AT}+ scored closed trades on the verified ledger.`,
    },
    bypassNote: "Forbidden bypass: variance bounds without High Sample Size.",
  },
  {
    id: "scroll-marketplace-deed",
    name: "Scroll of Marketplace Deed",
    tagline: "Graduation extrema — list-ready provenance",
    description:
      "Packages the full graduation checklist as a transferable paper deed signal for the open Quants Marketplace.",
    extrema: {
      kind: "band",
      label: "Graduation gate band",
      detail: `Trades ≥${MARKETPLACE_MIN_TRADES}, hit-rate ≥${(MARKETPLACE_MIN_HIT_RATE * 100).toFixed(0)}%, PnL>0, DD≤${MARKETPLACE_MAX_DRAWDOWN_PCT}%, version hash present.`,
    },
    rarity: "legendary",
    priceCredits: 400,
    unlockPath: {
      kind: "gate",
      code: "hit_rate",
      label: "Marketplace graduation",
      detail: `Clear all five graduation gates (n≥${MARKETPLACE_MIN_TRADES}, hit-rate ≥${(MARKETPLACE_MIN_HIT_RATE * 100).toFixed(0)}%, positive PnL, DD≤${MARKETPLACE_MAX_DRAWDOWN_PCT}%, provenance).`,
    },
    bypassNote: "Forbidden bypass: list-ready deed cosmetics without clearing graduation.",
  },
] as const;

export function getMarketplaceTonic(id: string): MarketplaceTonic | undefined {
  return MARKETPLACE_TONICS.find((t) => t.id === id);
}

export function getMarketplaceScroll(id: string): MarketplaceScroll | undefined {
  return MARKETPLACE_SCROLLS.find((s) => s.id === id);
}

/** Live-readiness PAPER_HIT_RATE path — display only; never retune the gate. */
export const LIVE_PAPER_HIT_RATE_UNLOCK: MarketplaceUnlockPath = {
  kind: "live_readiness",
  code: "PAPER_HIT_RATE",
  label: "Paper proof (live readiness)",
  detail: "Workspace live checklist: ≥50% paper hit-rate with n≥30 — independent of marketplace listing.",
};
