import { marketDataPayloadSchema } from "@alphabot/core-domain";
import type { MarketDataPort } from "../broker-port.js";
import { AlpacaMarketData } from "./alpaca.js";
import { FinnhubMarketData } from "./finnhub.js";
import { MockMarketData } from "./mock-market-data.js";
import { TiingoMarketData } from "./tiingo.js";

export function createMarketData(decryptedPayloadJson: string): MarketDataPort {
  const p = marketDataPayloadSchema.parse(JSON.parse(decryptedPayloadJson));
  switch (p.vendor) {
    case "alpaca":
      return new AlpacaMarketData({ keyId: p.keyId, secretKey: p.secretKey });
    case "tiingo":
      return new TiingoMarketData(p.apiToken);
    case "finnhub":
      return new FinnhubMarketData(p.apiToken);
    case "mock":
      return new MockMarketData({ source: "mock" });
  }
}
