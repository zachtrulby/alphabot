import type { Balance, VenuePort } from "./types.js";

/** P3: prediction-market style adapter (mock positions + USDC). */
export class MockPredictionVenue implements VenuePort {
  readonly id = "mock-prediction";

  async getBalances(): Promise<Balance[]> {
    return [
      { asset: "USDC", free: 2500, total: 2500 },
      { asset: "YES-TOKEN-MOCK", free: 120, total: 120 },
    ];
  }
}
