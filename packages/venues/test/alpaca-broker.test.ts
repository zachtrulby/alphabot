import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { AlpacaBroker } from "../src/alpaca-broker.js";
import { BrokerError } from "../src/broker-port.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("AlpacaBroker", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("reads cash balances from the paper account endpoint", async () => {
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      assert.match(url, /paper-api\.alpaca\.markets\/v2\/account/);
      return jsonResponse({
        id: "acct-1",
        account_number: "PA123",
        status: "ACTIVE",
        currency: "USD",
        cash: "100000.5",
        buying_power: "200000",
        equity: "100000.5",
        account_type: "trading",
      });
    });

    const broker = new AlpacaBroker({ keyId: "PKTEST", secretKey: "secret", environment: "sandbox" });
    const cash = await broker.getCashBalances();
    assert.equal(cash.settledCashUsd, 100000.5);
    assert.equal(cash.frozenCashUsd, 0);
    assert.equal(cash.unsettledCashUsd, 0);
    const accounts = await broker.listAccounts();
    assert.equal(accounts[0]?.accountId, "acct-1");
    assert.match(accounts[0]?.label ?? "", /100000\.50/);
  });

  it("uses the live API host and maps frozen/unsettled cash", async () => {
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      assert.match(url, /api\.alpaca\.markets\/v2\/account/);
      assert.doesNotMatch(url, /paper-api/);
      return jsonResponse({
        id: "acct-live",
        account_number: "A1",
        status: "ACTIVE",
        currency: "USD",
        cash: "500",
        buying_power: "400",
        equity: "500",
        pending_transfer_in: "25",
        pending_transfer_out: "10",
      });
    });

    const broker = new AlpacaBroker({ keyId: "PKLIVE", secretKey: "secret", environment: "live" });
    const cash = await broker.getCashBalances();
    assert.equal(cash.settledCashUsd, 500);
    assert.equal(cash.unsettledCashUsd, 25);
    assert.equal(cash.frozenCashUsd, 100);
  });

  it("maps auth failures", async () => {
    mock.method(globalThis, "fetch", async () => jsonResponse({ message: "unauthorized" }, 401));
    const broker = new AlpacaBroker({ keyId: "bad", secretKey: "bad", environment: "sandbox" });
    await assert.rejects(() => broker.getCashBalances(), /unauthorized/);
  });

  it("places a limit order and maps status", async () => {
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      assert.match(url, /\/v2\/orders$/);
      assert.equal(init?.method, "POST");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.client_order_id, "cuid123");
      assert.equal(body.type, "limit");
      assert.equal(body.qty, "1");
      assert.equal(body.limit_price, "10.50");
      return jsonResponse({
        id: "ord-1",
        client_order_id: "cuid123",
        symbol: "F",
        side: "buy",
        status: "new",
        qty: "1",
        filled_qty: "0",
        limit_price: "10.50",
        updated_at: "2025-01-01T00:00:00Z",
      });
    });

    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    const o = await broker.placeOrder({
      clientOrderId: "cuid123",
      symbol: "F",
      side: "buy",
      sizing: { kind: "quantity", quantity: "1" },
      orderType: "limit",
      limitPrice: "10.50",
      timeInForce: "day",
      session: "core",
    });
    assert.equal(o.status, "submitted");
    assert.equal(o.brokerOrderId, "ord-1");
  });

  it("places notional market orders", async () => {
    mock.method(globalThis, "fetch", async (_input: string | URL | { url?: string }, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.notional, "25.00");
      assert.equal(body.type, "market");
      return jsonResponse({
        id: "ord-2",
        client_order_id: "amt1",
        symbol: "F",
        side: "buy",
        status: "filled",
        qty: "2",
        filled_qty: "2",
        filled_avg_price: "12.5",
        updated_at: "2025-01-01T00:00:00Z",
      });
    });

    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    const o = await broker.placeOrder({
      clientOrderId: "amt1",
      symbol: "F",
      side: "buy",
      sizing: { kind: "amount", amountUsd: "25.00" },
      orderType: "market",
      timeInForce: "day",
      session: "core",
    });
    assert.equal(o.status, "filled");
    assert.equal(o.avgFillPrice, "12.5");
  });

  it("returns rejected BrokerOrder on non-duplicate place failures", async () => {
    mock.method(globalThis, "fetch", async () => jsonResponse({ message: "insufficient buying power" }, 422));
    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    const o = await broker.placeOrder({
      clientOrderId: "rej1",
      symbol: "F",
      side: "buy",
      sizing: { kind: "quantity", quantity: "1" },
      orderType: "market",
      timeInForce: "day",
      session: "core",
    });
    assert.equal(o.status, "rejected");
    assert.match(o.rejectReason ?? "", /insufficient/);
  });

  it("throws DUPLICATE_ORDER for existing client_order_id", async () => {
    mock.method(globalThis, "fetch", async () =>
      jsonResponse({ message: "client_order_id must be unique / already exists" }, 422),
    );
    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    await assert.rejects(
      () =>
        broker.placeOrder({
          clientOrderId: "dup1",
          symbol: "F",
          side: "buy",
          sizing: { kind: "quantity", quantity: "1" },
          orderType: "market",
          timeInForce: "day",
          session: "core",
        }),
      (e: unknown) => e instanceof BrokerError && e.code === "DUPLICATE_ORDER",
    );
  });

  it("gets orders by client_order_id and cancels via broker id", async () => {
    const calls: string[] = [];
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("by_client_order_id")) {
        return jsonResponse({
          id: "brk-9",
          client_order_id: "c9",
          symbol: "F",
          side: "buy",
          status: calls.some((c) => c.startsWith("DELETE")) ? "canceled" : "new",
          qty: "1",
          filled_qty: "0",
          updated_at: "2025-01-01T00:00:00Z",
        });
      }
      if (init?.method === "DELETE") {
        assert.match(url, /\/v2\/orders\/brk-9$/);
        return new Response(null, { status: 204 });
      }
      throw new Error(`unexpected ${url}`);
    });

    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    const existing = await broker.getOrder("c9");
    assert.equal(existing?.brokerOrderId, "brk-9");
    assert.equal(existing?.status, "submitted");
    const cancelled = await broker.cancelOrder("c9");
    assert.equal(cancelled.status, "cancelled");
  });

  it("listOpenOrders maps rows", async () => {
    mock.method(globalThis, "fetch", async (input: string | URL | { url?: string }) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : String(input.url ?? "");
      assert.match(url, /status=open/);
      return jsonResponse([
        {
          id: "o1",
          client_order_id: "c1",
          symbol: "F",
          side: "buy",
          status: "partially_filled",
          qty: "2",
          filled_qty: "1",
          updated_at: "2025-01-01T00:00:00Z",
        },
      ]);
    });
    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    const open = await broker.listOpenOrders();
    assert.equal(open.length, 1);
    assert.equal(open[0]?.status, "partially_filled");
  });

  it("getOrder returns null on 404", async () => {
    mock.method(globalThis, "fetch", async () => jsonResponse({ message: "not found" }, 404));
    const broker = new AlpacaBroker({ keyId: "PK", secretKey: "s", environment: "sandbox" });
    assert.equal(await broker.getOrder("missing"), null);
  });
});
