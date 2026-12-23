/**
 * Floor live-scan helpers — surface HOLD / quote errors without waiting for closed trades.
 * Display-only; does not alter live-preflight or broker execution.
 */

export const FLOOR_SCAN_STALE_MS = 3 * 60_000;

export type FloorTapePeek = {
  id: string;
  symbol: string;
  side: string;
  pnlUsd: number;
  resolvedAt: string;
  metricMode?: string;
  /** True when this row is a live scan / error card, not a closed ledger fill. */
  live?: boolean;
  detail?: string | null;
};

export type FloorLiveScan = {
  at: string;
  stale: boolean;
  kind: "hold" | "buy" | "sell" | "error" | "signal" | "none";
  symbol: string | null;
  title: string;
  detail: string | null;
  runStatus: string | null;
};

export type MindMapCardLite = {
  id: string;
  cardType: string;
  title: string;
  summary: string | null;
  createdAt: Date | string;
};

export type BotRunLite = {
  id: string;
  agentId: string | null;
  symbol: string | null;
  status: string;
  createdAt: Date | string;
  completedAt: Date | string | null;
  cards: MindMapCardLite[];
};

function asDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

/** Pick the latest BotRun per agentId (runs must already be newest-first). */
export function latestRunByAgent(runs: BotRunLite[]): Map<string, BotRunLite> {
  const map = new Map<string, BotRunLite>();
  for (const run of runs) {
    if (!run.agentId) continue;
    if (!map.has(run.agentId)) map.set(run.agentId, run);
  }
  return map;
}

export function buildLiveScanFromRun(
  run: BotRunLite | null | undefined,
  nowMs = Date.now(),
): FloorLiveScan | null {
  if (!run) return null;
  const at = asDate(run.completedAt ?? run.createdAt);
  const stale = nowMs - at.getTime() > FLOOR_SCAN_STALE_MS;
  const signal = run.cards.find((c) => c.cardType === "Signal");
  const error = run.cards.find((c) => c.cardType === "ErrorOrReject");

  if (error) {
    return {
      at: at.toISOString(),
      stale,
      kind: "error",
      symbol: run.symbol,
      title: error.title,
      detail: error.summary,
      runStatus: run.status,
    };
  }

  if (signal) {
    const upper = signal.title.toUpperCase();
    let kind: FloorLiveScan["kind"] = "signal";
    if (upper.startsWith("HOLD")) kind = "hold";
    else if (upper.startsWith("BUY")) kind = "buy";
    else if (upper.startsWith("SELL")) kind = "sell";
    return {
      at: at.toISOString(),
      stale,
      kind,
      symbol: run.symbol,
      title: signal.title,
      detail: signal.summary,
      runStatus: run.status,
    };
  }

  return {
    at: at.toISOString(),
    stale,
    kind: "none",
    symbol: run.symbol,
    title: run.status === "rejected" ? "Tick rejected" : "Scan completed",
    detail: null,
    runStatus: run.status,
  };
}

/** Merge ledger peek with a live scan row so Floor cards aren't blank during HOLD soaks. */
export function mergeTapePeekWithLiveScan(
  ledgerPeek: FloorTapePeek[],
  liveScan: FloorLiveScan | null,
): FloorTapePeek[] {
  if (!liveScan || liveScan.stale) return ledgerPeek;
  if (liveScan.kind === "none") return ledgerPeek;

  const liveRow: FloorTapePeek = {
    id: `live-scan:${liveScan.at}:${liveScan.symbol ?? "—"}`,
    symbol: liveScan.symbol ?? "—",
    side: liveScan.kind === "error" ? "error" : liveScan.kind,
    pnlUsd: 0,
    resolvedAt: liveScan.at,
    live: true,
    detail: liveScan.detail ?? liveScan.title,
  };

  // Prefer live scan first; keep distinct ledger fills after.
  const rest = ledgerPeek.filter(
    (p) => !(p.live && p.symbol === liveRow.symbol && p.side === liveRow.side),
  );
  return [liveRow, ...rest].slice(0, 5);
}

/**
 * Ledger filter: keep sells; keep open/closed buys; keep hold only when MTM ≠ 0.
 * HOLD scans without lots are surfaced via liveScan, not the ledger.
 */
export function isFloorLedgerRow(side: string, pnlUsd: number): boolean {
  const pnl = Math.abs(pnlUsd);
  if (side === "hold") return pnl > 1e-9;
  if (side === "buy" || side === "sell") return true;
  return true;
}

/** Relative “checked Xs ago” label for Floor cards. */
export function formatScanAge(iso: string | null | undefined, nowMs = Date.now()): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  const sec = Math.max(0, Math.round((nowMs - t) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  return `${hr}h ago`;
}
