import type { VenuePort } from "./types.js";

/**
 * Broker-neutral trading contract. Mirrored by services/broker-sidecar/app/contract.py;
 * any adapter (sidecar, mock, future native TypeScript) must pass src/contract-tests.
 */

export type BrokerOrderSizing =
  | { kind: "quantity"; quantity: string }
  /** Dollar amount, for fractional market buys under one share. */
  | { kind: "amount"; amountUsd: string };

export type BrokerOrderRequest = {
  /** Unique per account, at most 32 chars (Webull limit). We use BrokerOrder.id (cuid, 25 chars). */
  clientOrderId: string;
  symbol: string;
  side: "buy" | "sell";
  sizing: BrokerOrderSizing;
  orderType: "market" | "limit";
  limitPrice?: string;
  timeInForce: "day";
  session: "core";
};

export const brokerOrderStatuses = [
  "submitted",
  "partially_filled",
  "filled",
  "cancelled",
  "rejected",
  "unknown",
] as const;
export type BrokerOrderStatus = (typeof brokerOrderStatuses)[number];

export const TERMINAL_ORDER_STATUSES: readonly BrokerOrderStatus[] = ["filled", "cancelled", "rejected"];

export type BrokerOrder = {
  clientOrderId: string;
  brokerOrderId?: string;
  symbol: string;
  side: "buy" | "sell";
  status: BrokerOrderStatus;
  quantity: string;
  limitPrice?: string;
  filledQuantity: string;
  avgFillPrice?: string;
  feesUsd?: string;
  rejectReason?: string;
  updatedAt: string;
};

export type CashBalances = {
  settledCashUsd: number;
  unsettledCashUsd: number;
  frozenCashUsd: number;
};

export type BrokerPosition = {
  symbol: string;
  quantity: number;
  avgCost: number;
  lastPrice?: number;
};

export type BrokerAccount = {
  accountId: string;
  /** "cash" | "margin" | other broker-specific values passed through. */
  accountType: string;
  currency: string;
  label?: string;
};

export type BrokerErrorCode =
  | "DUPLICATE_ORDER"
  | "ORDER_NOT_FOUND"
  | "ORDER_REJECTED"
  | "AUTH_FAILED"
  | "TOKEN_PENDING"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "INVALID_REQUEST";

export class BrokerError extends Error {
  constructor(
    readonly code: BrokerErrorCode,
    message: string,
    /** True when the request may or may not have reached the broker (timeouts, 5xx). */
    readonly ambiguous = false,
  ) {
    super(message);
    this.name = "BrokerError";
  }
}

export type BrokerPort = VenuePort & {
  listAccounts(): Promise<BrokerAccount[]>;
  getCashBalances(): Promise<CashBalances>;
  getPositions(): Promise<BrokerPosition[]>;
  /** Throws BrokerError("DUPLICATE_ORDER") if clientOrderId was already used. */
  placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder>;
  /** Returns null when the broker has no order with this clientOrderId. */
  getOrder(clientOrderId: string): Promise<BrokerOrder | null>;
  cancelOrder(clientOrderId: string): Promise<BrokerOrder>;
  listOpenOrders(): Promise<BrokerOrder[]>;
};

export function isBrokerPort(v: VenuePort): v is BrokerPort {
  return typeof (v as Partial<BrokerPort>).placeOrder === "function";
}

/* ---------------- Market data ---------------- */

export type Quote = {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  bidSize?: number;
  askSize?: number;
  /** Feed/exchange timestamp (ms). */
  exchangeTs: number;
  /** When Alphabot received it (ms). Freshness = receivedTs - exchangeTs. */
  receivedTs: number;
  source: string;
};

export type Bar = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type MarketDataPort = {
  readonly id: string;
  /** False for feeds that only report trades (bid = ask = last); such sources never set limit prices. */
  readonly hasBidAsk?: boolean;
  getQuote(symbol: string): Promise<Quote>;
  subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void>;
  /** timeframe: "1m" | "5m" | "15m" | "30m" | "1h" | "24h" */
  getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]>;
};

export function quoteMid(q: Pick<Quote, "bid" | "ask">): number {
  return (q.bid + q.ask) / 2;
}

export function quoteSpreadBps(q: Pick<Quote, "bid" | "ask">): number {
  const mid = quoteMid(q);
  return mid > 0 ? ((q.ask - q.bid) / mid) * 10_000 : Number.POSITIVE_INFINITY;
}

export function quoteAgeMs(q: Pick<Quote, "exchangeTs">, now = Date.now()): number {
  return Math.max(0, now - q.exchangeTs);
}
