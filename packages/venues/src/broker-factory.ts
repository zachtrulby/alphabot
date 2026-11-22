import { brokerPayloadSchema, type BrokerPayload } from "@alphabot/core-domain";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { AlpacaBroker } from "./alpaca-broker.js";
import type { BrokerPort } from "./broker-port.js";
import { MockBroker } from "./mock-broker.js";
import { MockMarketData } from "./market-data/mock-market-data.js";
import { SidecarBroker, type SessionToken, type SidecarRegistration } from "./sidecar/sidecar-broker.js";

export type BrokerConnectionInput = {
  connectionId: string;
  /** VenueConnection.adapter: "sidecar" (default for real brokers) or "inprocess" (mock only). */
  adapter: string;
  /** Decrypted payload JSON. */
  payloadJson: string;
  sessionToken?: SessionToken | null;
};

export type SidecarEnv = { baseUrl: string; token: string };

export function sidecarEnvFromProcess(env: Record<string, string | undefined> = process.env): SidecarEnv | null {
  if (!env.SIDECAR_URL || !env.SIDECAR_TOKEN) return null;
  return { baseUrl: env.SIDECAR_URL, token: env.SIDECAR_TOKEN };
}

export function registrationFor(payload: BrokerPayload, sessionToken?: SessionToken | null): SidecarRegistration {
  if (payload.broker === "mock") {
    return { broker: "mock", environment: "sandbox", mockSettledCashUsd: payload.settledCashUsd, accountId: payload.accountId };
  }
  if (payload.broker === "alpaca") {
    throw new Error("Alpaca runs in-process; it is not registered with the sidecar");
  }
  return {
    broker: "webull",
    environment: payload.environment,
    credentials: { appKey: payload.appKey, appSecret: payload.appSecret },
    accountId: payload.accountId,
    sessionToken: sessionToken ?? undefined,
  };
}

/** Structural subset of the Prisma VenueConnection row. */
export type BrokerConnectionRow = {
  id: string;
  adapter: string;
  encryptedPayload: string;
  encryptedSessionToken: string | null;
};

export function decodeBrokerConnection(row: BrokerConnectionRow, encryptionKey: string): {
  payload: BrokerPayload;
  input: BrokerConnectionInput;
} {
  const payloadJson = decryptSecret(row.encryptedPayload, encryptionKey);
  const sessionToken = row.encryptedSessionToken
    ? (JSON.parse(decryptSecret(row.encryptedSessionToken, encryptionKey)) as SessionToken)
    : null;
  const payload = brokerPayloadSchema.parse(JSON.parse(payloadJson));
  const adapter =
    row.adapter === "default"
      ? payload.broker === "mock" || payload.broker === "alpaca"
        ? "inprocess"
        : "sidecar"
      : row.adapter;
  return { payload, input: { connectionId: row.id, adapter, payloadJson, sessionToken } };
}

export function brokerFromConnectionRow(row: BrokerConnectionRow, encryptionKey: string, sidecar: SidecarEnv | null): BrokerPort {
  return createBroker(decodeBrokerConnection(row, encryptionKey).input, sidecar);
}

const inprocessMocks = new Map<string, MockBroker>();

/**
 * Picks the BrokerPort implementation per connection, so a future native adapter can run side by side
 * with the sidecar during a migration (set VenueConnection.adapter).
 */
export function createBroker(input: BrokerConnectionInput, sidecar: SidecarEnv | null): BrokerPort {
  const payload = brokerPayloadSchema.parse(JSON.parse(input.payloadJson));
  if (payload.broker === "alpaca") {
    return new AlpacaBroker({
      keyId: payload.keyId,
      secretKey: payload.secretKey,
      environment: payload.environment,
    });
  }
  if (input.adapter === "inprocess") {
    if (payload.broker !== "mock") throw new Error("Only the mock broker can run in-process");
    let m = inprocessMocks.get(input.connectionId);
    if (!m) {
      // Trades at the mock feed's mid (no spread of its own): limits at or through the mid fill, passive ones rest.
      const feed = new MockMarketData();
      m = new MockBroker({ settledCashUsd: payload.settledCashUsd, halfSpread: 0, priceOf: (s) => feed.priceAt(s, Date.now()) });
      inprocessMocks.set(input.connectionId, m);
    }
    m.tick();
    return m;
  }
  if (!sidecar) throw new Error("SIDECAR_URL and SIDECAR_TOKEN must be set to use broker connections");
  return new SidecarBroker({
    baseUrl: sidecar.baseUrl,
    token: sidecar.token,
    connectionId: input.connectionId,
    registration: async () => registrationFor(payload, input.sessionToken),
  });
}
