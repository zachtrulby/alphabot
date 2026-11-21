import type { Balance } from "./types.js";
import {
  BrokerError,
  TERMINAL_ORDER_STATUSES,
  type BrokerAccount,
  type BrokerOrder,
  type BrokerOrderRequest,
  type BrokerPort,
  type BrokerPosition,
  type CashBalances,
} from "./broker-port.js";

export type MockBrokerOptions = {
  settledCashUsd?: number;
  /** Mid price per symbol; default 20. */
  priceOf?: (symbol: string) => number;
  /** Half-spread as a fraction of mid; default 0.0005 (5 bps). */
  halfSpread?: number;
  /** Fraction of quantity filled when an order first becomes marketable (0–1]; default 1. */
  fillRatio?: number;
};

type Lot = { quantity: number; avgCost: number };

/**
 * In-memory cash-account broker with the same semantics the contract tests require:
 * unique clientOrderId, settled-cash buying power, sale proceeds unsettled until settle(),
 * whole-quantity limit fills when marketable, cancel of open orders.
 */
export class MockBroker implements BrokerPort {
  readonly id = "mock-broker";
  private settled: number;
  private unsettled = 0;
  private readonly orders = new Map<string, BrokerOrder>();
  private readonly positions = new Map<string, Lot>();
  private seq = 0;
  private readonly priceOf: (symbol: string) => number;
  private readonly halfSpread: number;
  private readonly fillRatio: number;

  constructor(opts: MockBrokerOptions = {}) {
    this.settled = opts.settledCashUsd ?? 100;
    this.priceOf = opts.priceOf ?? (() => 20);
    this.halfSpread = opts.halfSpread ?? 0.0005;
    this.fillRatio = opts.fillRatio ?? 1;
  }

  async getBalances(): Promise<Balance[]> {
    const c = await this.getCashBalances();
    return [{ asset: "USD", free: c.settledCashUsd - c.frozenCashUsd, total: c.settledCashUsd + c.unsettledCashUsd }];
  }

  async listAccounts(): Promise<BrokerAccount[]> {
    return [{ accountId: "MOCK-CASH-1", accountType: "cash", currency: "USD", label: "Mock cash account" }];
  }

  async getCashBalances(): Promise<CashBalances> {
    return { settledCashUsd: this.settled, unsettledCashUsd: this.unsettled, frozenCashUsd: this.frozen() };
  }

  async getPositions(): Promise<BrokerPosition[]> {
    return [...this.positions.entries()]
      .filter(([, l]) => l.quantity > 0)
      .map(([symbol, l]) => ({ symbol, quantity: l.quantity, avgCost: l.avgCost, lastPrice: this.priceOf(symbol) }));
  }

  async placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder> {
    if (req.clientOrderId.length === 0 || req.clientOrderId.length > 32) {
      throw new BrokerError("INVALID_REQUEST", "clientOrderId must be 1–32 chars");
    }
    if (this.orders.has(req.clientOrderId)) {
      throw new BrokerError("DUPLICATE_ORDER", `clientOrderId ${req.clientOrderId} already used`);
    }
    if (req.orderType === "limit" && !req.limitPrice) {
      throw new BrokerError("INVALID_REQUEST", "limit orders need limitPrice");
    }
    const mid = this.priceOf(req.symbol);
    const quantity =
      req.sizing.kind === "quantity" ? Number(req.sizing.quantity) : Number(req.sizing.amountUsd) / mid;
    const order: BrokerOrder = {
      clientOrderId: req.clientOrderId,
      brokerOrderId: `MB${++this.seq}`,
      symbol: req.symbol,
      side: req.side,
      status: "submitted",
      quantity: String(quantity),
      limitPrice: req.limitPrice,
      filledQuantity: "0",
      updatedAt: new Date().toISOString(),
    };
    const refPrice = req.orderType === "limit" ? Number(req.limitPrice) : mid * (1 + this.halfSpread);
    if (!(quantity > 0)) {
      order.status = "rejected";
      order.rejectReason = "Quantity must be positive";
    } else if (req.side === "buy" && quantity * refPrice > this.settled - this.frozen() + 1e-9) {
      order.status = "rejected";
      order.rejectReason = "Insufficient settled cash";
    } else if (req.side === "sell" && quantity > this.sellable(req.symbol) + 1e-9) {
      order.status = "rejected";
      order.rejectReason = "Insufficient position";
    }
    this.orders.set(req.clientOrderId, order);
    if (order.status === "submitted") this.tryFill(order, req.orderType);
    return { ...order };
  }

  async getOrder(clientOrderId: string): Promise<BrokerOrder | null> {
    const o = this.orders.get(clientOrderId);
    return o ? { ...o } : null;
  }

  async cancelOrder(clientOrderId: string): Promise<BrokerOrder> {
    const o = this.orders.get(clientOrderId);
    if (!o) throw new BrokerError("ORDER_NOT_FOUND", `No order ${clientOrderId}`);
    if (!TERMINAL_ORDER_STATUSES.includes(o.status)) {
      o.status = "cancelled";
      o.updatedAt = new Date().toISOString();
    }
    return { ...o };
  }

  async listOpenOrders(): Promise<BrokerOrder[]> {
    return [...this.orders.values()].filter((o) => !TERMINAL_ORDER_STATUSES.includes(o.status)).map((o) => ({ ...o }));
  }

  /** Re-check open limit orders against current prices (call after changing priceOf). */
  tick(): void {
    for (const o of this.orders.values()) {
      if (!TERMINAL_ORDER_STATUSES.includes(o.status)) this.tryFill(o, o.limitPrice ? "limit" : "market");
    }
  }

  /** T+1: move unsettled proceeds into settled cash. */
  settle(): void {
    this.settled += this.unsettled;
    this.unsettled = 0;
  }

  private frozen(): number {
    let f = 0;
    for (const o of this.orders.values()) {
      if (o.side !== "buy" || TERMINAL_ORDER_STATUSES.includes(o.status)) continue;
      const remaining = Number(o.quantity) - Number(o.filledQuantity);
      f += remaining * Number(o.limitPrice ?? this.priceOf(o.symbol));
    }
    return f;
  }

  private sellable(symbol: string): number {
    let pendingSells = 0;
    for (const o of this.orders.values()) {
      if (o.symbol === symbol && o.side === "sell" && !TERMINAL_ORDER_STATUSES.includes(o.status)) {
        pendingSells += Number(o.quantity) - Number(o.filledQuantity);
      }
    }
    return (this.positions.get(symbol)?.quantity ?? 0) - pendingSells;
  }

  private tryFill(o: BrokerOrder, orderType: "limit" | "market"): void {
    const mid = this.priceOf(o.symbol);
    const ask = mid * (1 + this.halfSpread);
    const bid = mid * (1 - this.halfSpread);
    const limit = o.limitPrice ? Number(o.limitPrice) : undefined;
    let px: number | null = null;
    if (o.side === "buy") {
      if (orderType === "market") px = ask;
      else if (limit !== undefined && limit >= ask) px = ask;
    } else {
      if (orderType === "market") px = bid;
      else if (limit !== undefined && limit <= bid) px = bid;
    }
    if (px === null) return;

    const total = Number(o.quantity);
    const already = Number(o.filledQuantity);
    const remaining = total - already;
    const qty = Math.min(remaining, already === 0 ? total * this.fillRatio : remaining);
    if (qty <= 0) return;

    const lot = this.positions.get(o.symbol) ?? { quantity: 0, avgCost: 0 };
    if (o.side === "buy") {
      this.settled -= qty * px;
      const nq = lot.quantity + qty;
      lot.avgCost = (lot.avgCost * lot.quantity + px * qty) / nq;
      lot.quantity = nq;
    } else {
      this.unsettled += qty * px;
      lot.quantity -= qty;
    }
    this.positions.set(o.symbol, lot);

    const filled = already + qty;
    const prevAvg = o.avgFillPrice ? Number(o.avgFillPrice) : 0;
    o.avgFillPrice = String((prevAvg * already + px * qty) / filled);
    o.filledQuantity = String(filled);
    o.status = filled >= total - 1e-9 ? "filled" : "partially_filled";
    o.feesUsd = "0";
    o.updatedAt = new Date().toISOString();
  }
}
