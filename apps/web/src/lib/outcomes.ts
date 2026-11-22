/** Drop legacy paper POC rows: flat holds with $0 PnL that poisoned Desk hit-rate. */
export function isLedgerOutcome(o: { side: string; pnlUsd: number | string }): boolean {
  if (o.side !== "hold") return true;
  return Math.abs(Number(o.pnlUsd)) > 1e-9;
}
