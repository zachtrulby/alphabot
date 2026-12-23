/**
 * Trade tape helpers: first-update tracking for the SSE stream and percent formatting.
 * Pure (no Prisma / Next imports) so they are unit-testable.
 */

/**
 * Tracks the last signature sent on one SSE connection. The first snapshot is always sent,
 * even when the tape is empty (its signature is ""), so the client leaves "connecting…"
 * and can show its empty state.
 */
export class TapeSendTracker {
  private sent = false;
  private lastSig: string | null = null;

  /** True when this snapshot should be sent as a "tape" event; false means send a ping. */
  shouldSend(sig: string): boolean {
    if (this.sent && sig === this.lastSig) return false;
    this.sent = true;
    this.lastSig = sig;
    return true;
  }
}

/**
 * Percent return of a tape row: pnl / notional, rounded half-up to "digits" decimals.
 * Null when it cannot be computed (missing, non-finite, or notional <= 0), never a made-up 0.
 */
export function tapePnlPct(pnlUsd: number | null | undefined, notionalUsd: number | null | undefined, digits = 2): number | null {
  if (pnlUsd == null || notionalUsd == null) return null;
  if (!Number.isFinite(pnlUsd) || !Number.isFinite(notionalUsd) || notionalUsd <= 0) return null;
  return roundHalfUp((pnlUsd / notionalUsd) * 100, digits);
}

/** Round half away from zero, avoiding binary floating point edge cases such as 1.005 -> 1.00. */
export function roundHalfUp(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  // toPrecision trims representation noise (e.g. 1.005 * 100 = 100.49999999999999).
  const scaled = Number((abs * 10 ** digits).toPrecision(12));
  return (sign * Math.round(scaled)) / 10 ** digits;
}

/** Display form: "+1.25%", "-0.40%", or "—" when unknown. */
export function formatTapePnlPct(pct: number | null | undefined, digits = 2): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : pct < 0 ? "-" : "";
  return sign + Math.abs(pct).toFixed(digits) + "%";
}
