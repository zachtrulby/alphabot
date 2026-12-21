/** Product default when the workspace has no trading budget set (Getting Started / demo). */
export const DEFAULT_PAPER_CASH_USD = 100_000;

/**
 * Starting paper cash mirrors the workspace trading budget when set, so paper
 * results reflect the same cash constraint the user will face live.
 */
export function paperStartingCashUsd(tradingBudgetUsd: number | null | undefined): number {
  if (tradingBudgetUsd != null && Number.isFinite(tradingBudgetUsd) && tradingBudgetUsd > 0) {
    return tradingBudgetUsd;
  }
  return DEFAULT_PAPER_CASH_USD;
}
