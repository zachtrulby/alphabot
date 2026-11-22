/**
 * Drop rows that should not drive Desk/Floor PnL or hit-rate:
 * - legacy flat $0 holds (pre-MTM spam)
 * - entry buys recorded at $0 PnL (open lots are tracked via MTM holds)
 */
export function isLedgerOutcome(o: { side: string; pnlUsd: unknown }): boolean {
  const pnl = Math.abs(Number(o.pnlUsd));
  if (o.side === "hold" || o.side === "buy") return pnl > 1e-9;
  return true;
}
