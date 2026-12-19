import type { Balance } from "./types.js";
import {
  BrokerError,
  TERMINAL_ORDER_STATUSES,
  type BrokerAccount,
  type BrokerOrder,
  type BrokerOrderRequest,
  type BrokerOrderStatus,
  type BrokerPort,
  type BrokerPosition,
  type CashBalances,
} from "./broker-port.js";

export type AlpacaBrokerOptions = {
  keyId: string;
  secretKey: string;
  /** sandbox → paper-api; live → api.alpaca.markets */
  environment: "sandbox" | "live";
};

type AlpacaAccount = {
  id: string;
  account_number: string;
  status: string;
  currency: string;
  cash: string;
  buying_power: string;
  equity: string;
  account_type?: string;
  /** Pending inbound transfer; treated as unsettled for budget/cash guards. */
  pending_transfer_in?: string;
  /** Cash reserved for open orders / withdrawals when exposed by Alpaca. */
  pending_transfer_out?: string;
};

type AlpacaPosition = {
  symbol: string;
  qty: string;
  avg_entry_price: string;
  current_price?: string;
};

type AlpacaOrder = {
  id: string;
  client_order_id: string;
  symbol: string;
  side: string;
  status: string;
  qty: string;
  filled_qty: string;
  limit_price?: string | null;
  filled_avg_price?: string | null;
  updated_at: string;
  reject_reason?: string | null;
};

/**
 * Native Alpaca Trading API adapter (paper or live). Used for optional onboarding
 * connect + sandbox trade tests. Does not flip workspace live mode by itself.
 */
export class AlpacaBroker implements BrokerPort {
  readonly id: string;
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;

  constructor(opts: AlpacaBrokerOptions) {
    this.baseUrl =
      opts.environment === "live" ? "https://api.alpaca.markets" : "https://paper-api.alpaca.markets";
    this.id = `alpaca-${opts.environment}`;
    this.headers = {
      "APCA-API-KEY-ID": opts.keyId,
      "APCA-API-SECRET-KEY": opts.secretKey,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
  }

  async getBalances(): Promise<Balance[]> {
    const c = await this.getCashBalances();
    return [{ asset: "USD", free: c.settledCashUsd - c.frozenCashUsd, total: c.settledCashUsd + c.unsettledCashUsd }];
  }

  async listAccounts(): Promise<BrokerAccount[]> {
    const a = await this.request<AlpacaAccount>("GET", "/v2/account");
    return [
      {
        accountId: a.id,
        accountType: a.account_type ?? "cash",
        currency: a.currency || "USD",
        label: `Alpaca ${a.account_number} · equity $${Number(a.equity || 0).toFixed(2)}`,
      },
    ];
  }

  async getCashBalances(): Promise<CashBalances> {
    const a = await this.request<AlpacaAccount>("GET", "/v2/account");
    const cash = Number(a.cash || 0);
    const buyingPower = Number(a.buying_power || 0);
    const pendingIn = Number(a.pending_transfer_in || 0);
    const pendingOut = Number(a.pending_transfer_out || 0);
    // When buying power is below cash (typical cash-account holds), treat the gap as frozen.
    // Margin accounts often report buying_power > cash; then frozen stays 0.
    const frozenFromBp = Math.max(0, cash - buyingPower);
    const frozenCashUsd = Math.max(frozenFromBp, pendingOut);
    return {
      settledCashUsd: cash,
      unsettledCashUsd: Math.max(0, pendingIn),
      frozenCashUsd,
    };
  }

  async getPositions(): Promise<BrokerPosition[]> {
    const rows = await this.request<AlpacaPosition[]>("GET", "/v2/positions");
    return rows.map((p) => ({
      symbol: p.symbol,
      quantity: Number(p.qty),
      avgCost: Number(p.avg_entry_price),
      lastPrice: p.current_price != null ? Number(p.current_price) : undefined,
    }));
  }

  async placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder> {
    if (req.clientOrderId.length === 0 || req.clientOrderId.length > 48) {
      throw new BrokerError("INVALID_REQUEST", "clientOrderId must be 1–48 chars");
    }
    const body: Record<string, unknown> = {
      client_order_id: req.clientOrderId,
      symbol: req.symbol,
      side: req.side,
      type: req.orderType,
      time_in_force: req.timeInForce,
    };
    if (req.sizing.kind === "quantity") body.qty = req.sizing.quantity;
    else body.notional = req.sizing.amountUsd;
    if (req.orderType === "limit") {
      if (!req.limitPrice) throw new BrokerError("INVALID_REQUEST", "limit orders need limitPrice");
      body.limit_price = req.limitPrice;
    }
    try {
      const o = await this.request<AlpacaOrder>("POST", "/v2/orders", body);
      return mapOrder(o);
    } catch (e) {
      if (e instanceof BrokerError && e.code === "DUPLICATE_ORDER") throw e;
      if (e instanceof BrokerError) {
        return {
          clientOrderId: req.clientOrderId,
          symbol: req.symbol,
          side: req.side,
          status: "rejected",
          quantity: req.sizing.kind === "quantity" ? req.sizing.quantity : "0",
          limitPrice: req.limitPrice,
          filledQuantity: "0",
          rejectReason: e.message,
          updatedAt: new Date().toISOString(),
        };
      }
      throw e;
    }
  }

  async getOrder(clientOrderId: string): Promise<BrokerOrder | null> {
    try {
      const o = await this.request<AlpacaOrder>("GET", `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`);
      return mapOrder(o);
    } catch (e) {
      if (e instanceof BrokerError && e.code === "ORDER_NOT_FOUND") return null;
      throw e;
    }
  }

  async cancelOrder(clientOrderId: string): Promise<BrokerOrder> {
    const existing = await this.getOrder(clientOrderId);
    if (!existing?.brokerOrderId) throw new BrokerError("ORDER_NOT_FOUND", `No order ${clientOrderId}`);
    if (TERMINAL_ORDER_STATUSES.includes(existing.status)) return existing;
    await this.request<unknown>("DELETE", `/v2/orders/${existing.brokerOrderId}`);
    const final = await this.getOrder(clientOrderId);
    return final ?? { ...existing, status: "cancelled", updatedAt: new Date().toISOString() };
  }

  async listOpenOrders(): Promise<BrokerOrder[]> {
    const rows = await this.request<AlpacaOrder[]>("GET", "/v2/orders?status=open&limit=100");
    return rows.map(mapOrder);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { message: text };
    }
    if (!res.ok) {
      const msg =
        typeof json === "object" && json && "message" in json
          ? String((json as { message: unknown }).message)
          : text || res.statusText;
      if (res.status === 401 || res.status === 403) throw new BrokerError("AUTH_FAILED", msg);
      if (res.status === 404) throw new BrokerError("ORDER_NOT_FOUND", msg);
      if (res.status === 422 && /client.order.id|already exists/i.test(msg)) {
        throw new BrokerError("DUPLICATE_ORDER", msg);
      }
      if (res.status === 429) throw new BrokerError("RATE_LIMITED", msg);
      throw new BrokerError("UNAVAILABLE", msg, res.status >= 500);
    }
    return json as T;
  }
}

function mapOrder(o: AlpacaOrder): BrokerOrder {
  return {
    clientOrderId: o.client_order_id,
    brokerOrderId: o.id,
    symbol: o.symbol,
    side: o.side === "sell" ? "sell" : "buy",
    status: mapStatus(o.status),
    quantity: o.qty,
    limitPrice: o.limit_price ?? undefined,
    filledQuantity: o.filled_qty || "0",
    avgFillPrice: o.filled_avg_price ?? undefined,
    rejectReason: o.reject_reason ?? undefined,
    updatedAt: o.updated_at,
  };
}

function mapStatus(s: string): BrokerOrderStatus {
  switch (s) {
    case "new":
    case "accepted":
    case "pending_new":
    case "accepted_for_bidding":
    case "stopped":
    case "suspended":
    case "calculated":
    case "held":
      return "submitted";
    case "partially_filled":
      return "partially_filled";
    case "filled":
      return "filled";
    case "canceled":
    case "cancelled":
    case "expired":
    case "replaced":
      return "cancelled";
    case "rejected":
      return "rejected";
    default:
      return "unknown";
  }
}
