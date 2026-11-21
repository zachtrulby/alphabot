import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { defineBrokerContractTests } from "../src/contract-tests/broker-contract.js";
import { SidecarBroker } from "../src/sidecar/sidecar-broker.js";

/**
 * Runs the shared contract suite through HTTP against a running sidecar.
 *   SIDECAR_URL=http://localhost:8090 SIDECAR_TOKEN=... npm test -w @alphabot/venues
 * SIDECAR_CONTRACT_BROKER=mock (default) uses the sidecar's mock; set to "webull" with
 * WEBULL_SANDBOX_APP_KEY / _APP_SECRET / _ACCOUNT_ID to run against Webull's sandbox.
 */
const url = process.env.SIDECAR_URL;
const token = process.env.SIDECAR_TOKEN;

if (!url || !token) {
  test("SidecarBroker contract (skipped: SIDECAR_URL/SIDECAR_TOKEN not set)", { skip: true }, () => {});
} else {
  const kind = process.env.SIDECAR_CONTRACT_BROKER ?? "mock";
  defineBrokerContractTests(`SidecarBroker(${kind})`, async () => {
    const broker = new SidecarBroker({
      baseUrl: url,
      token,
      connectionId: `ct-${randomBytes(6).toString("hex")}`,
      registration: async () =>
        kind === "webull"
          ? {
              broker: "webull",
              environment: "sandbox",
              credentials: {
                appKey: process.env.WEBULL_SANDBOX_APP_KEY ?? "",
                appSecret: process.env.WEBULL_SANDBOX_APP_SECRET ?? "",
              },
              accountId: process.env.WEBULL_SANDBOX_ACCOUNT_ID,
            }
          : { broker: "mock", environment: "sandbox", mockSettledCashUsd: 1000 },
    });
    for (let i = 0; i < 60; i++) {
      const s = await broker.register();
      if (s.state === "ready") break;
      if (s.state === "error") throw new Error(s.detail);
      await new Promise((r) => setTimeout(r, 5000));
    }
    const symbol = process.env.SIDECAR_CONTRACT_SYMBOL ?? "F";
    return {
      broker,
      symbol,
      marketableBuyPrice: async () => (await broker.getQuote(symbol)).ask * 1.02,
      restingBuyPrice: async () => Math.max(0.01, (await broker.getQuote(symbol)).bid * 0.6),
      advance: () => new Promise((r) => setTimeout(r, kind === "mock" ? 10 : 2000)),
    };
  });
}
