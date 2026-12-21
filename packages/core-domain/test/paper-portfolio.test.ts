import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PAPER_CASH_USD, paperStartingCashUsd } from "../src/paper-portfolio.js";

test("paper starting cash uses trading budget when set", () => {
  assert.equal(paperStartingCashUsd(100), 100);
  assert.equal(paperStartingCashUsd(250.5), 250.5);
});

test("paper starting cash falls back to the demo default without a budget", () => {
  assert.equal(paperStartingCashUsd(null), DEFAULT_PAPER_CASH_USD);
  assert.equal(paperStartingCashUsd(undefined), DEFAULT_PAPER_CASH_USD);
  assert.equal(paperStartingCashUsd(0), DEFAULT_PAPER_CASH_USD);
  assert.equal(paperStartingCashUsd(-10), DEFAULT_PAPER_CASH_USD);
});
