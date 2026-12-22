import { z } from "zod";

export const timeframeSchema = z.enum(["5m", "15m", "30m", "1h", "24h"]);
export type Timeframe = z.infer<typeof timeframeSchema>;

export const botModeSchema = z.enum([
  "paper",
  "live_shadow",
  "live_limited",
  "live_full",
]);
export type BotMode = z.infer<typeof botModeSchema>;

export const strategyProfileSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  symbols: z.array(z.string().min(1)),
  timeframes: z.array(timeframeSchema).min(1),
  monteCarloPaths: z.number().int().min(100).max(100_000).default(2000),
  rngSeed: z.number().int().optional(),
  maxNotionalUsd: z.number().positive(),
  maxDailyOrders: z.number().int().positive(),
  maxDrawdownPct: z.number().min(0).max(100),
  stdDevEntryMultiplier: z.number().positive().default(1.5),
  sentimentWeight: z.number().min(0).max(1).default(0),
  /** 1h mean-reversion lookback (bars). */
  window1h: z.number().int().min(5).max(100).default(20),
  /** 24h trend lookback (bars). */
  window24h: z.number().int().min(5).max(100).default(10),
  slippageBps: z.number().int().min(0).max(10_000).default(10),
  feeBps: z.number().int().min(0).max(10_000).default(5),
});

export type StrategyProfile = z.infer<typeof strategyProfileSchema>;

export const strategyPresets = {
  conservative: {
    version: 1 as const,
    name: "Conservative",
    symbols: ["BTC/USDT", "ETH/USDT"],
    timeframes: ["1h", "24h"] as Timeframe[],
    monteCarloPaths: 1500,
    maxNotionalUsd: 500,
    maxDailyOrders: 20,
    maxDrawdownPct: 5,
    stdDevEntryMultiplier: 2,
    sentimentWeight: 0.1,
    window1h: 20,
    window24h: 10,
    slippageBps: 8,
    feeBps: 5,
  } satisfies StrategyProfile,
  balanced: {
    version: 1 as const,
    name: "Balanced",
    symbols: ["BTC/USDT", "ETH/USDT", "SOL/USDT"],
    timeframes: ["15m", "30m", "1h", "24h"] as Timeframe[],
    monteCarloPaths: 2500,
    maxNotionalUsd: 2000,
    maxDailyOrders: 50,
    maxDrawdownPct: 12,
    stdDevEntryMultiplier: 1.5,
    sentimentWeight: 0.25,
    window1h: 20,
    window24h: 10,
    slippageBps: 12,
    feeBps: 5,
  } satisfies StrategyProfile,
  experimental: {
    version: 1 as const,
    name: "Experimental",
    symbols: ["BTC/USDT", "ETH/USDT", "SOL/USDT", "AVAX/USDT"],
    timeframes: ["5m", "15m", "30m", "1h", "24h"] as Timeframe[],
    monteCarloPaths: 4000,
    maxNotionalUsd: 5000,
    maxDailyOrders: 120,
    maxDrawdownPct: 25,
    stdDevEntryMultiplier: 1.2,
    sentimentWeight: 0.4,
    window1h: 20,
    window24h: 10,
    slippageBps: 20,
    feeBps: 8,
  } satisfies StrategyProfile,
};

/**
 * US equity presets for a ~$100 cash account: liquid symbols where whole shares usually fit the budget,
 * 1h/24h horizons (T+1 settlement allows about one round trip per day), spreads sized for free IEX quotes.
 * Prices drift: sizing skips symbols that no longer fit (PRICE_ABOVE_BUDGET).
 */
export const equityPresets = {
  conservative: {
    version: 1 as const,
    name: "Equities · Conservative",
    symbols: ["SPLG", "SCHD", "XLF"],
    timeframes: ["1h", "24h"] as Timeframe[],
    monteCarloPaths: 2000,
    maxNotionalUsd: 100,
    maxDailyOrders: 4,
    maxDrawdownPct: 10,
    stdDevEntryMultiplier: 2,
    sentimentWeight: 0,
    window1h: 20,
    window24h: 10,
    slippageBps: 15,
    feeBps: 1,
  } satisfies StrategyProfile,
  balanced: {
    version: 1 as const,
    name: "Equities · Balanced",
    symbols: ["SPLG", "SCHD", "XLF", "F", "T", "PFE", "BAC"],
    timeframes: ["1h", "24h"] as Timeframe[],
    monteCarloPaths: 2500,
    maxNotionalUsd: 100,
    maxDailyOrders: 6,
    maxDrawdownPct: 20,
    stdDevEntryMultiplier: 1.5,
    sentimentWeight: 0.1,
    window1h: 20,
    window24h: 10,
    slippageBps: 20,
    feeBps: 1,
  } satisfies StrategyProfile,
  experimental: {
    version: 1 as const,
    name: "Equities · Experimental",
    symbols: ["SPLG", "XLF", "F", "T", "PFE", "BAC", "SOFI", "INTC"],
    timeframes: ["1h", "24h"] as Timeframe[],
    monteCarloPaths: 3000,
    maxNotionalUsd: 100,
    maxDailyOrders: 8,
    maxDrawdownPct: 35,
    stdDevEntryMultiplier: 1.2,
    sentimentWeight: 0.2,
    window1h: 20,
    window24h: 10,
    slippageBps: 30,
    feeBps: 1,
  } satisfies StrategyProfile,
};

/**
 * Detect CEX-style crypto pairs that US-equity IEX / Alpaca feeds reject
 * (`BTC/USDT`, `ETH-USD`, etc.). Plain equity tickers (F, SOFI, SPLG) pass.
 */
export function isCryptoTradingSymbol(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (!s) return false;
  if (s.includes("/")) {
    const quote = s.split("/")[1] ?? "";
    return (
      quote === "USDT" ||
      quote === "USDC" ||
      quote === "USD" ||
      quote === "BTC" ||
      quote === "ETH" ||
      quote === "EUR" ||
      quote === "PERP"
    );
  }
  // Hyphenated crypto pairs (e.g. BTC-USD) — not US equity tickers.
  if (s.includes("-")) {
    const quote = s.split("-")[1] ?? "";
    return quote === "USDT" || quote === "USDC" || quote === "USD" || quote === "BTC" || quote === "ETH";
  }
  return false;
}

/** Drop crypto pairs; if none remain, fall back to equity preset symbols. */
export function ensureUsEquitySymbols(
  symbols: readonly string[],
  fallback: readonly string[] = equityPresets.conservative.symbols,
): string[] {
  const cleaned = [
    ...new Set(symbols.map((s) => s.trim()).filter((s) => s && !isCryptoTradingSymbol(s))),
  ];
  return cleaned.length > 0 ? cleaned : [...fallback];
}

/** Rewrite a strategy profile onto US-equity symbols (Office / Floor hire safety). */
export function toUsEquityStrategyProfile(
  profile: StrategyProfile,
  fallbackSymbols: readonly string[] = equityPresets.conservative.symbols,
): StrategyProfile {
  return {
    ...profile,
    symbols: ensureUsEquitySymbols(profile.symbols, fallbackSymbols),
  };
}

export const venueKindSchema = z.enum(["cex", "prediction", "defi", "broker", "market_data"]);
export type VenueKind = z.infer<typeof venueKindSchema>;

export const cexCredentialsSchema = z.object({
  exchangeId: z.string(),
  apiKey: z.string(),
  apiSecret: z.string(),
  passphrase: z.string().optional(),
});
export type CexCredentials = z.infer<typeof cexCredentialsSchema>;
