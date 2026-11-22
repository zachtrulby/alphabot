import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { AlpacaBroker } from "../src/alpaca-broker.js";

describe("AlpacaBroker", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("reads cash balances from the paper account endpoint", async () => {
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      assert.match(url, /paper-api\.alpaca\.markets\/v2\/account/);
      return new Response(
        JSON.stringify({
          id: "acct-1",
          account_number: "PA123",
          status: "ACTIVE",
          currency: "USD",
          cash: "100000.5",
          buying_power: "200000",
          equity: "100000.5",
          account_type: "trading",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const broker = new AlpacaBroker({ keyId: "PKTEST", secretKey: "secret", environment: "sandbox" });
    const cash = await broker.getCashBalances();
    assert.equal(cash.settledCashUsd, 100000.5);
    const accounts = await broker.listAccounts();
    assert.equal(accounts[0]?.accountId, "acct-1");
    assert.match(accounts[0]?.label ?? "", /100000\.50/);
  });

  it("maps auth failures", async () => {
    mock.method(globalThis, "fetch", async () =>
      new Response(JSON.stringify({ message: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const broker = new AlpacaBroker({ keyId: "bad", secretKey: "bad", environment: "sandbox" });
    await assert.rejects(() => broker.getCashBalances(), /unauthorized/);
  });
});
