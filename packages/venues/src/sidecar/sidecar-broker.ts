import type { Balance } from "../types.js";
import {
  BrokerError,
  type Bar,
  type BrokerAccount,
  type BrokerErrorCode,
  type BrokerOrder,
  type BrokerOrderRequest,
  type BrokerPort,
  type BrokerPosition,
  type CashBalances,
  type MarketDataPort,
  type Quote,
} from "../broker-port.js";

export type SessionToken = { token: string; expires: number; status: string };

export type SidecarRegistration = {
  broker: "webull" | "mock";
  environment: "sandbox" | "live";
  credentials?: { appKey: string; appSecret: string };
  accountId?: string;
  sessionToken?: SessionToken;
  mockSettledCashUsd?: number;
};

export type SessionStatus = {
  state: "initializing" | "token_pending" | "ready" | "error";
  detail?: string;
  sessionToken?: SessionToken;
};

export type SidecarConfig = {
  baseUrl: string;
  token: string;
  connectionId: string;
  /** Called to (re-)register the connection, e.g. after a sidecar restart. Decrypts credentials lazily. */
  registration: () => Promise<SidecarRegistration>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

const KNOWN_CODES = new Set<string>([
  "DUPLICATE_ORDER",
  "ORDER_NOT_FOUND",
  "ORDER_REJECTED",
  "AUTH_FAILED",
  "TOKEN_PENDING",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "INVALID_REQUEST",
]);

/** BrokerPort + MarketDataPort over the sidecar's broker-neutral HTTP API. */
export class SidecarBroker implements BrokerPort, MarketDataPort {
  readonly id: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: SidecarConfig) {
    this.id = `sidecar:${cfg.connectionId}`;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /** Register (idempotent) and return the session state; poll until "ready". */
  async register(): Promise<SessionStatus> {
    return this.raw<SessionStatus>("PUT", "", await this.cfg.registration(), false);
  }

  async session(): Promise<SessionStatus> {
    return this.request<SessionStatus>("GET", "/session");
  }

  async unregister(): Promise<void> {
    await this.raw("DELETE", "", undefined, false).catch(() => undefined);
  }

  async getBalances(): Promise<Balance[]> {
    const c = await this.getCashBalances();
    return [
      { asset: "USD", free: Math.max(0, c.settledCashUsd - c.frozenCashUsd), total: c.settledCashUsd + c.unsettledCashUsd },
    ];
  }

  listAccounts(): Promise<BrokerAccount[]> {
    return this.request("GET", "/accounts");
  }

  getCashBalances(): Promise<CashBalances> {
    return this.request("GET", "/balances/cash");
  }

  getPositions(): Promise<BrokerPosition[]> {
    return this.request("GET", "/positions");
  }

  placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder> {
    return this.request("POST", "/orders", req);
  }

  async getOrder(clientOrderId: string): Promise<BrokerOrder | null> {
    try {
      return await this.request<BrokerOrder>("GET", `/orders/${encodeURIComponent(clientOrderId)}`);
    } catch (e) {
      if (e instanceof BrokerError && e.code === "ORDER_NOT_FOUND") return null;
      throw e;
    }
  }

  cancelOrder(clientOrderId: string): Promise<BrokerOrder> {
    return this.request("POST", `/orders/${encodeURIComponent(clientOrderId)}/cancel`);
  }

  listOpenOrders(): Promise<BrokerOrder[]> {
    return this.request("GET", "/orders");
  }

  getQuote(symbol: string): Promise<Quote> {
    return this.request("GET", `/quotes/${encodeURIComponent(symbol)}`);
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const timer = setInterval(() => {
      for (const s of symbols) void this.getQuote(s).then(onQuote, () => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }

  getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]> {
    const q = new URLSearchParams({ timeframe, limit: String(limit) });
    return this.request("GET", `/bars/${encodeURIComponent(symbol)}?${q}`);
  }

  /** Re-registers once if the sidecar lost the connection (restart). */
  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.raw<T>(method, path, body, true);
    } catch (e) {
      if (e instanceof SidecarNotRegistered) {
        await this.register();
        return this.raw<T>(method, path, body, false);
      }
      throw e;
    }
  }

  private async raw<T>(method: string, path: string, body: unknown, allowReRegister: boolean): Promise<T> {
    const url = `${this.cfg.baseUrl.replace(/\/$/, "")}/v1/connections/${encodeURIComponent(this.cfg.connectionId)}${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: { "content-type": "application/json", "x-sidecar-token": this.cfg.token },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch (e) {
      // Network failure or timeout: a POST may or may not have reached the broker.
      throw new BrokerError("UNAVAILABLE", `Sidecar unreachable: ${(e as Error).message}`, method === "POST");
    }
    if (res.ok) return (await res.json()) as T;
    const err = (await res.json().catch(() => ({}))) as { code?: string; message?: string; ambiguous?: boolean };
    if (err.code === "CONNECTION_NOT_REGISTERED" && allowReRegister) throw new SidecarNotRegistered();
    const code = (err.code && KNOWN_CODES.has(err.code) ? err.code : res.status >= 500 ? "UNAVAILABLE" : "INVALID_REQUEST") as BrokerErrorCode;
    throw new BrokerError(code, err.message ?? `Sidecar HTTP ${res.status}`, err.ambiguous ?? (res.status >= 500 && method === "POST"));
  }
}

class SidecarNotRegistered extends Error {}
