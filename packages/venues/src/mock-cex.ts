import type { Balance, VenuePort } from "./types.js";

/** Deterministic read-only balances for onboarding without real keys. */
export class MockCexVenue implements VenuePort {
  readonly id = "mock-cex";

  constructor(private readonly seedBalances: Balance[] = defaultMockBalances()) {
    this.seedBalances = seedBalances;
  }

  async getBalances(): Promise<Balance[]> {
    return this.seedBalances.map((b) => ({ ...b }));
  }
}

function defaultMockBalances(): Balance[] {
  return [
    { asset: "USDT", free: 10_000, total: 10_000 },
    { asset: "BTC", free: 0.25, total: 0.25 },
    { asset: "ETH", free: 4, total: 4 },
  ];
}
