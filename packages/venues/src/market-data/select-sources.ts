import type { MarketDataPort } from "../broker-port.js";

/** True for the deterministic Mock feed (id is always `"mock"`). */
export function isMockMarketDataSource(src: MarketDataPort): boolean {
  return src.id === "mock";
}

/**
 * Drop Mock sources whenever any real market-data provider is present.
 * Mock-only workspaces (and implicit Mock fallback) keep their Mock source.
 */
export function selectMarketDataSources(sources: MarketDataPort[]): MarketDataPort[] {
  if (sources.length <= 1) return sources;
  const real = sources.filter((s) => !isMockMarketDataSource(s));
  return real.length > 0 ? real : sources;
}
