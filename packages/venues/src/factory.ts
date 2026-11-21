import { venueKindSchema } from "@alphabot/core-domain";
import { CcxtCexVenue } from "./ccxt-cex.js";
import { MockCexVenue } from "./mock-cex.js";
import { MockPredictionVenue } from "./prediction-mock.js";
import type { VenuePort } from "./types.js";

export function createVenueFromPayload(
  venueKind: string,
  decryptedPayloadJson: string,
): VenuePort {
  const kind = venueKindSchema.parse(venueKind);
  if (kind === "cex") {
    const raw = JSON.parse(decryptedPayloadJson) as { useMock?: boolean };
    if (raw.useMock) {
      return new MockCexVenue();
    }
    return new CcxtCexVenue(decryptedPayloadJson);
  }
  if (kind === "prediction") {
    return new MockPredictionVenue();
  }
  if (kind === "broker" || kind === "market_data") {
    throw new Error(`${kind} connections use createBroker / createMarketData`);
  }
  if (kind === "defi") {
    return new MockCexVenue([
      { asset: "USD", free: 0, total: 0 },
    ]);
  }
  return new MockCexVenue();
}
