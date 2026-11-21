import type {
  Bar,
  BrokerAccount,
  BrokerOrder,
  BrokerOrderRequest,
  BrokerPosition,
  CashBalances,
  Quote,
} from "./broker-port.js";

/**
 * Exhaustive key lists for the wire contract. `satisfies Record<keyof T, true>` makes the compiler
 * reject missing or extra keys; test/contract-drift.test.ts compares them with the sidecar's
 * services/broker-sidecar/contract.schema.json.
 */
export const contractKeys = {
  Bar: { ts: true, open: true, high: true, low: true, close: true, volume: true } satisfies Record<keyof Bar, true>,
  BrokerAccount: { accountId: true, accountType: true, currency: true, label: true } satisfies Record<keyof BrokerAccount, true>,
  BrokerOrder: {
    clientOrderId: true,
    brokerOrderId: true,
    symbol: true,
    side: true,
    status: true,
    quantity: true,
    limitPrice: true,
    filledQuantity: true,
    avgFillPrice: true,
    feesUsd: true,
    rejectReason: true,
    updatedAt: true,
  } satisfies Record<keyof BrokerOrder, true>,
  BrokerOrderRequest: {
    clientOrderId: true,
    symbol: true,
    side: true,
    sizing: true,
    orderType: true,
    limitPrice: true,
    timeInForce: true,
    session: true,
  } satisfies Record<keyof BrokerOrderRequest, true>,
  BrokerPosition: { symbol: true, quantity: true, avgCost: true, lastPrice: true } satisfies Record<keyof BrokerPosition, true>,
  CashBalances: { settledCashUsd: true, unsettledCashUsd: true, frozenCashUsd: true } satisfies Record<keyof CashBalances, true>,
  Quote: {
    symbol: true,
    bid: true,
    ask: true,
    last: true,
    bidSize: true,
    askSize: true,
    exchangeTs: true,
    receivedTs: true,
    source: true,
  } satisfies Record<keyof Quote, true>,
};
