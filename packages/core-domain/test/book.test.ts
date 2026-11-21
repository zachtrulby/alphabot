import { test } from "node:test";
import assert from "node:assert/strict";
import { computeBotBook } from "../src/book.js";

test("average cost, realized and unrealized PnL", () => {
  const b = computeBotBook({
    fills: [
      { symbol: "F", side: "buy", quantity: 2, price: 10, feesUsd: 0, at: 1 },
      { symbol: "F", side: "buy", quantity: 2, price: 12, feesUsd: 0, at: 2 },
      { symbol: "F", side: "sell", quantity: 1, price: 13, feesUsd: 0, at: 3 },
    ],
    brokerPositions: [{ symbol: "F", quantity: 3, lastPrice: 12 }],
    openBuys: [],
  });
  assert.equal(b.positions[0]!.quantity, 3);
  assert.equal(b.positions[0]!.avgCost, 11);
  assert.equal(b.realizedPnlUsd, 2);
  assert.equal(b.unrealizedPnlUsd, 3);
  assert.equal(b.deployedCapitalUsd, 33);
});

test("user's own holdings never count; manual sales shrink the bot book", () => {
  const b = computeBotBook({
    fills: [{ symbol: "F", side: "buy", quantity: 4, price: 10, feesUsd: 0, at: 1 }],
    brokerPositions: [{ symbol: "F", quantity: 1 }, { symbol: "AAPL", quantity: 10 }],
    openBuys: [{ symbol: "T", remainingQuantity: 2, limitPrice: 20 }],
  });
  assert.deepEqual(b.positions, [{ symbol: "F", quantity: 1, avgCost: 10, costUsd: 10 }]);
  assert.deepEqual(b.reconciledAway, [{ symbol: "F", quantity: 3 }]);
  assert.equal(b.deployedCapitalUsd, 50);
});

test("fees are part of cost and realized PnL", () => {
  const b = computeBotBook({
    fills: [
      { symbol: "F", side: "buy", quantity: 1, price: 10, feesUsd: 1, at: 1 },
      { symbol: "F", side: "sell", quantity: 1, price: 12, feesUsd: 1, at: 2 },
    ],
    brokerPositions: [],
    openBuys: [],
  });
  assert.equal(b.realizedPnlUsd, 0);
  assert.equal(b.positions.length, 0);
  assert.equal(b.feesUsd, 2);
});
