import ccxt from "ccxt";
import { cexCredentialsSchema } from "@alphabot/core-domain";
import type { Balance, VenuePort } from "./types.js";

/** Structural type — CCXT's published typings do not expose a `ccxt` namespace reliably under ESM. */
type CcxtExchangeLike = {
  fetchBalance(): Promise<Record<string, unknown>>;
};

type ExchangeCtor = new (opts: Record<string, unknown>) => CcxtExchangeLike;

export class CcxtCexVenue implements VenuePort {
  readonly id: string;
  private exchange: CcxtExchangeLike;

  constructor(payloadJson: string) {
    const creds = cexCredentialsSchema.parse(JSON.parse(payloadJson));
    const map = ccxt as unknown as Record<string, ExchangeCtor>;
    const Ctor = map[creds.exchangeId];
    if (!Ctor || typeof Ctor !== "function") {
      throw new Error(`Unknown CCXT exchange id: ${creds.exchangeId}`);
    }
    this.exchange = new Ctor({
      apiKey: creds.apiKey,
      secret: creds.apiSecret,
      password: creds.passphrase,
      enableRateLimit: true,
      options: { defaultType: "spot" },
    });
    this.id = `ccxt:${creds.exchangeId}`;
  }

  async getBalances(): Promise<Balance[]> {
    const bal = await this.exchange.fetchBalance();
    const out: Balance[] = [];
    for (const [asset, entry] of Object.entries(bal)) {
      if (asset === "info" || asset === "free" || asset === "used" || asset === "total") continue;
      const row = entry as { free?: number; total?: number };
      const free = row.free ?? 0;
      const total = row.total ?? free;
      if (total > 0 || free > 0) {
        out.push({ asset, free, total });
      }
    }
    return out.sort((a, b) => b.total - a.total).slice(0, 50);
  }
}
