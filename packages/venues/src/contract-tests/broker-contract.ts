import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { BrokerError, TERMINAL_ORDER_STATUSES, type BrokerOrder, type BrokerPort } from "../broker-port.js";

export type BrokerContractHarness = {
  broker: BrokerPort;
  /** A cheap symbol the account can afford at least one share of. */
  symbol: string;
  /** Limit price that should fill immediately (at or above the ask). */
  marketableBuyPrice(): Promise<number>;
  /** Limit price far enough below the market that it will not fill. */
  restingBuyPrice(): Promise<number>;
  /** Give the broker time to process (mock: tick; real: sleep). */
  advance(): Promise<void>;
};

function newClientOrderId(): string {
  return `ct${randomBytes(10).toString("hex")}`;
}

async function waitFor(
  h: BrokerContractHarness,
  id: string,
  done: (o: BrokerOrder) => boolean,
  attempts = 20,
): Promise<BrokerOrder> {
  let last: BrokerOrder | null = null;
  for (let i = 0; i < attempts; i++) {
    last = await h.broker.getOrder(id);
    if (last && done(last)) return last;
    await h.advance();
  }
  throw new Error(`Order ${id} did not reach expected state; last=${JSON.stringify(last)}`);
}

/**
 * Scenarios every BrokerPort adapter must pass: mock, sidecar (sandbox) and any future native adapter.
 * Real-broker runs must use a sandbox account.
 */
export function defineBrokerContractTests(name: string, makeHarness: () => Promise<BrokerContractHarness>) {
  test(`${name}: lists a cash account`, async () => {
    const h = await makeHarness();
    const accounts = await h.broker.listAccounts();
    assert.ok(accounts.length > 0);
    assert.ok(accounts.some((a) => a.accountType === "cash"));
  });

  test(`${name}: cash balances are non-negative numbers`, async () => {
    const h = await makeHarness();
    const c = await h.broker.getCashBalances();
    for (const v of [c.settledCashUsd, c.unsettledCashUsd, c.frozenCashUsd]) {
      assert.equal(typeof v, "number");
      assert.ok(v >= 0);
    }
  });

  test(`${name}: unknown clientOrderId returns null`, async () => {
    const h = await makeHarness();
    assert.equal(await h.broker.getOrder(newClientOrderId()), null);
  });

  test(`${name}: resting limit order can be listed and cancelled`, async () => {
    const h = await makeHarness();
    const id = newClientOrderId();
    const placed = await h.broker.placeOrder({
      clientOrderId: id,
      symbol: h.symbol,
      side: "buy",
      sizing: { kind: "quantity", quantity: "1" },
      orderType: "limit",
      limitPrice: (await h.restingBuyPrice()).toFixed(2),
      timeInForce: "day",
      session: "core",
    });
    assert.equal(placed.clientOrderId, id);
    assert.notEqual(placed.status, "rejected", placed.rejectReason);
    const open = await h.broker.listOpenOrders();
    assert.ok(open.some((o) => o.clientOrderId === id));
    await h.broker.cancelOrder(id);
    const cancelled = await waitFor(h, id, (o) => o.status === "cancelled");
    assert.equal(cancelled.filledQuantity, "0");
  });

  test(`${name}: duplicate clientOrderId is refused and creates no second order`, async () => {
    const h = await makeHarness();
    const id = newClientOrderId();
    const req = {
      clientOrderId: id,
      symbol: h.symbol,
      side: "buy" as const,
      sizing: { kind: "quantity" as const, quantity: "1" },
      orderType: "limit" as const,
      limitPrice: (await h.restingBuyPrice()).toFixed(2),
      timeInForce: "day" as const,
      session: "core" as const,
    };
    await h.broker.placeOrder(req);
    await assert.rejects(h.broker.placeOrder(req), (e: unknown) => e instanceof BrokerError && e.code === "DUPLICATE_ORDER");
    const open = (await h.broker.listOpenOrders()).filter((o) => o.clientOrderId === id);
    assert.equal(open.length, 1);
    await h.broker.cancelOrder(id);
  });

  test(`${name}: marketable limit buy fills and shows up as a position`, async () => {
    const h = await makeHarness();
    const before = (await h.broker.getPositions()).find((p) => p.symbol === h.symbol)?.quantity ?? 0;
    const id = newClientOrderId();
    await h.broker.placeOrder({
      clientOrderId: id,
      symbol: h.symbol,
      side: "buy",
      sizing: { kind: "quantity", quantity: "1" },
      orderType: "limit",
      limitPrice: (await h.marketableBuyPrice()).toFixed(2),
      timeInForce: "day",
      session: "core",
    });
    const filled = await waitFor(h, id, (o) => TERMINAL_ORDER_STATUSES.includes(o.status));
    assert.equal(filled.status, "filled");
    assert.equal(Number(filled.filledQuantity), 1);
    assert.ok(Number(filled.avgFillPrice) > 0);
    const after = (await h.broker.getPositions()).find((p) => p.symbol === h.symbol)?.quantity ?? 0;
    assert.equal(after - before, 1);
  });

  test(`${name}: selling more than held is rejected (no shorting)`, async () => {
    const h = await makeHarness();
    const held = (await h.broker.getPositions()).find((p) => p.symbol === h.symbol)?.quantity ?? 0;
    const id = newClientOrderId();
    const res = await h.broker
      .placeOrder({
        clientOrderId: id,
        symbol: h.symbol,
        side: "sell",
        sizing: { kind: "quantity", quantity: String(Math.floor(held) + 1000) },
        orderType: "limit",
        limitPrice: (await h.marketableBuyPrice()).toFixed(2),
        timeInForce: "day",
        session: "core",
      })
      .catch((e: unknown) => e);
    const rejected =
      (res instanceof BrokerError && res.code === "ORDER_REJECTED") ||
      (!(res instanceof Error) && (res as BrokerOrder).status === "rejected");
    assert.ok(rejected, `expected rejection, got ${JSON.stringify(res)}`);
  });
}
