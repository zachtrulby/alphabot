import { test } from "node:test";
import assert from "node:assert/strict";
import { defineBrokerContractTests } from "../src/contract-tests/broker-contract.js";
import { MockBroker } from "../src/mock-broker.js";

defineBrokerContractTests("MockBroker", async () => {
  const broker = new MockBroker({ settledCashUsd: 100, priceOf: () => 20 });
  return {
    broker,
    symbol: "F",
    marketableBuyPrice: async () => 21,
    restingBuyPrice: async () => 10,
    advance: async () => broker.tick(),
  };
});

test("MockBroker: sale proceeds stay unsettled until settle()", async () => {
  const broker = new MockBroker({ settledCashUsd: 100, priceOf: () => 20, halfSpread: 0 });
  await broker.placeOrder({
    clientOrderId: "b1",
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "2" },
    orderType: "limit",
    limitPrice: "20",
    timeInForce: "day",
    session: "core",
  });
  await broker.placeOrder({
    clientOrderId: "s1",
    symbol: "F",
    side: "sell",
    sizing: { kind: "quantity", quantity: "2" },
    orderType: "limit",
    limitPrice: "20",
    timeInForce: "day",
    session: "core",
  });
  assert.deepEqual(await broker.getCashBalances(), { settledCashUsd: 60, unsettledCashUsd: 40, frozenCashUsd: 0 });
  broker.settle();
  assert.equal((await broker.getCashBalances()).settledCashUsd, 100);
});

test("MockBroker: open buy orders freeze cash", async () => {
  const broker = new MockBroker({ settledCashUsd: 100, priceOf: () => 20 });
  await broker.placeOrder({
    clientOrderId: "b1",
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "3" },
    orderType: "limit",
    limitPrice: "15",
    timeInForce: "day",
    session: "core",
  });
  assert.equal((await broker.getCashBalances()).frozenCashUsd, 45);
  const second = await broker.placeOrder({
    clientOrderId: "b2",
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "4" },
    orderType: "limit",
    limitPrice: "15",
    timeInForce: "day",
    session: "core",
  });
  assert.equal(second.status, "rejected");
});

test("MockBroker: partial fills", async () => {
  const broker = new MockBroker({ settledCashUsd: 100, priceOf: () => 10, fillRatio: 0.5 });
  const o = await broker.placeOrder({
    clientOrderId: "p1",
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "4" },
    orderType: "limit",
    limitPrice: "11",
    timeInForce: "day",
    session: "core",
  });
  assert.equal(o.status, "partially_filled");
  assert.equal(o.filledQuantity, "2");
  broker.tick();
  assert.equal((await broker.getOrder("p1"))?.status, "filled");
});
