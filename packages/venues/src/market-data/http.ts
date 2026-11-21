export class MarketDataError extends Error {
  constructor(
    readonly source: string,
    message: string,
    readonly status?: number,
  ) {
    super(`[${source}] ${message}`);
    this.name = "MarketDataError";
  }
}

export async function getJson<T>(source: string, url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new MarketDataError(source, `request failed: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new MarketDataError(source, `HTTP ${res.status} ${body.slice(0, 200)}`, res.status);
  }
  return (await res.json()) as T;
}

export function toMs(v: string | number | undefined | null): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v > 1e12 ? v : v * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

type WsLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};

/** Reconnecting WebSocket using the global WebSocket (Node 22+). */
export function openSocket(opts: {
  url: string;
  onOpen: (send: (msg: unknown) => void) => void;
  onMessage: (data: unknown) => void;
  onError?: (e: unknown) => void;
}): () => void {
  const Ctor = (globalThis as unknown as { WebSocket?: new (url: string) => WsLike }).WebSocket;
  if (!Ctor) throw new Error("WebSocket is not available in this runtime (Node 22+ required)");
  let ws: WsLike | null = null;
  let closed = false;
  let backoff = 1000;
  const connect = () => {
    if (closed) return;
    ws = new Ctor(opts.url);
    ws.onopen = () => {
      backoff = 1000;
      opts.onOpen((m) => ws?.send(JSON.stringify(m)));
    };
    ws.onmessage = (ev) => {
      try {
        opts.onMessage(JSON.parse(String(ev.data)));
      } catch (e) {
        opts.onError?.(e);
      }
    };
    ws.onerror = (e) => opts.onError?.(e);
    ws.onclose = () => {
      if (closed) return;
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 60_000);
    };
  };
  connect();
  return () => {
    closed = true;
    ws?.close();
  };
}
