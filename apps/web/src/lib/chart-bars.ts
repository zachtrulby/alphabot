/**
 * Quant price chart bars from the workspace's real market-data feed.
 * Never reads or writes synthetic OhlcvBar rows. Pure helpers (no Prisma / Next imports) so they are unit-testable.
 */

export type ChartBarOut = {
  ts: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type RawBar = { ts: number; open: number; high: number; low: number; close: number; volume?: number };

export type ChartStatus = "ok" | "empty" | "unavailable";

export type ChartBarsResult = {
  status: ChartStatus;
  source: string | null;
  bars: ChartBarOut[];
  reason: string | null;
  cached: boolean;
  fetchedAt: string | null;
};

export type BarsSource = {
  id: string;
  getBars(symbol: string, timeframe: string, limit: number): Promise<RawBar[]>;
};

/** Short cache so the desk's 15 s poll does not hammer the feed. */
export const CHART_CACHE_TTL_MS = 15_000;

type CacheEntry = { at: number; result: ChartBarsResult };
const cache = new Map<string, CacheEntry>();

export function clearChartCache(): void {
  cache.clear();
}

/** True for the deterministic Mock feed (or a composite made only of it). */
export function isMockSourceId(id: string | null | undefined): boolean {
  if (!id) return false;
  if (id === "mock") return true;
  const m = /^composite\((.*)\)$/.exec(id);
  if (!m) return false;
  const inner = m[1]!.split(",").map((s) => s.trim()).filter(Boolean);
  return inner.length > 0 && inner.every((s) => s === "mock");
}

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Keep only well-formed bars with real prices, oldest first, at most the newest "limit" bars. */
export function normalizeBars(raw: RawBar[], limit: number): ChartBarOut[] {
  const out = raw
    .filter(
      (b) =>
        finite(b.ts) &&
        b.ts > 0 &&
        finite(b.open) &&
        finite(b.high) &&
        finite(b.low) &&
        finite(b.close) &&
        b.open > 0 &&
        b.high > 0 &&
        b.low > 0 &&
        b.close > 0,
    )
    .map((b) => ({
      ts: new Date(b.ts).toISOString(),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: finite(b.volume) && b.volume >= 0 ? b.volume : 0,
    }))
    .sort((a, b) => a.ts.localeCompare(b.ts));
  return out.length > limit ? out.slice(out.length - limit) : out;
}

export async function loadChartBars(input: {
  workspaceId: string;
  symbol: string;
  timeframe: string;
  limit: number;
  /** Resolves the workspace feed with mock disabled; null when no real feed is configured. */
  resolveSource: () => Promise<BarsSource | null>;
  now?: number;
  ttlMs?: number;
}): Promise<ChartBarsResult> {
  const now = input.now ?? Date.now();
  const ttl = input.ttlMs ?? CHART_CACHE_TTL_MS;
  const key = [input.workspaceId, input.symbol, input.timeframe, String(input.limit)].join("|");
  const hit = cache.get(key);
  if (hit && now - hit.at < ttl) return { ...hit.result, cached: true };

  let source: BarsSource | null = null;
  try {
    source = await input.resolveSource();
  } catch {
    source = null;
  }

  let result: ChartBarsResult;
  if (!source || isMockSourceId(source.id)) {
    result = {
      status: "unavailable",
      source: null,
      bars: [],
      reason: "No real market-data feed is connected for this workspace.",
      cached: false,
      fetchedAt: new Date(now).toISOString(),
    };
  } else {
    try {
      const raw = await source.getBars(input.symbol, input.timeframe, input.limit);
      const bars = normalizeBars(raw ?? [], input.limit);
      result = {
        status: bars.length > 0 ? "ok" : "empty",
        source: source.id,
        bars,
        reason: bars.length > 0 ? null : "The market-data feed returned no " + input.timeframe + " bars for " + input.symbol + ".",
        cached: false,
        fetchedAt: new Date(now).toISOString(),
      };
    } catch {
      result = {
        status: "unavailable",
        source: source.id,
        bars: [],
        reason: "The market-data feed is unavailable right now.",
        cached: false,
        fetchedAt: new Date(now).toISOString(),
      };
    }
  }

  // Cache good / empty answers and "no feed"; retry a failing feed on the next poll.
  if (!(result.status === "unavailable" && result.source !== null)) cache.set(key, { at: now, result });
  return result;
}
