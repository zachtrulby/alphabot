import type { Urgency } from "./pricing.js";

export type SignalAction = "buy" | "sell" | "hold";

export type SignalResult = {
  action: SignalAction;
  urgency: Urgency;
  /** Expected favorable move if the setup plays out, in bps of price. */
  expectedEdgeBps: number;
  /** z-score of the last 1h close vs its rolling mean. */
  z1h: number;
  /** z-score of the last daily close vs its rolling mean. */
  z24h: number;
  sigma1h: number;
  reason: string;
};

export function rollingStats(closes: number[], window: number): { mean: number; sd: number; last: number } | null {
  if (closes.length < window || window < 2) return null;
  const xs = closes.slice(-window);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  return { mean, sd, last: xs[xs.length - 1]! };
}

export function logReturnSd(closes: number[]): number {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1]! > 0) r.push(Math.log(closes[i]! / closes[i - 1]!));
  if (r.length < 2) return 0;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
}

/**
 * Std-dev mean reversion on 1h closes with a 24h trend filter, tuned for T+1 cash accounts
 * (about one round trip per day): buy when 1h price is stretched k sigma below its mean and the
 * daily trend is not collapsing; exit a held position once price has reverted to the mean or the
 * daily trend breaks down.
 */
export function computeSignal(input: {
  closes1h: number[];
  closes24h: number[];
  holding: boolean;
  entryK: number;
  sentiment?: { score: number; weight: number };
  window1h?: number;
  window24h?: number;
}): SignalResult {
  const s1 = rollingStats(input.closes1h, input.window1h ?? 20);
  const s24 = rollingStats(input.closes24h, input.window24h ?? 10);
  if (!s1 || s1.sd === 0) {
    return { action: "hold", urgency: "normal", expectedEdgeBps: 0, z1h: 0, z24h: 0, sigma1h: 0, reason: "Not enough 1h history" };
  }
  const z1h = (s1.last - s1.mean) / s1.sd;
  const z24h = s24 && s24.sd > 0 ? (s24.last - s24.mean) / s24.sd : 0;
  const sentimentTilt = input.sentiment ? input.sentiment.score * input.sentiment.weight : 0;
  const zAdj = z1h - sentimentTilt;
  const edgeBps = (Math.abs(s1.last - s1.mean) / s1.last) * 10_000 * 0.5;
  const sigma1h = logReturnSd(input.closes1h.slice(-(input.window1h ?? 20) - 1));
  const base = { z1h, z24h, sigma1h };

  if (input.holding) {
    if (z1h >= 0) {
      return { ...base, action: "sell", urgency: "normal", expectedEdgeBps: edgeBps, reason: `Price reverted to its 1h mean (z=${z1h.toFixed(2)})` };
    }
    if (z24h <= -2 * input.entryK) {
      return { ...base, action: "sell", urgency: "high", expectedEdgeBps: edgeBps, reason: `Daily trend broke down (z24h=${z24h.toFixed(2)})` };
    }
    return { ...base, action: "hold", urgency: "normal", expectedEdgeBps: 0, reason: `Holding; waiting for reversion (z=${z1h.toFixed(2)})` };
  }

  if (zAdj <= -input.entryK) {
    if (z24h <= -input.entryK) {
      return { ...base, action: "hold", urgency: "normal", expectedEdgeBps: 0, reason: `1h dip (z=${z1h.toFixed(2)}) but the daily trend is also down (z24h=${z24h.toFixed(2)})` };
    }
    const urgency: Urgency = zAdj <= -(input.entryK + 1.5) ? "high" : z24h > 0 ? "low" : "normal";
    return {
      ...base,
      action: "buy",
      urgency,
      expectedEdgeBps: edgeBps,
      reason: `1h price ${Math.abs(z1h).toFixed(2)}σ below its mean${sentimentTilt ? `, sentiment tilt ${sentimentTilt.toFixed(2)}` : ""}`,
    };
  }
  return { ...base, action: "hold", urgency: "normal", expectedEdgeBps: 0, reason: `No setup (z=${z1h.toFixed(2)}, entry at -${input.entryK})` };
}
