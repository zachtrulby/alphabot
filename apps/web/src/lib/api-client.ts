export async function api<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit & { json?: unknown },
) {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const body = (await res.json().catch(() => ({}))) as T & {
    error?: unknown;
    requiresConfirmation?: boolean;
  };
  return { ok: res.ok, status: res.status, body };
}

export function errText(e: unknown): string {
  if (!e) return "Request failed";
  if (typeof e === "string") return e;
  return JSON.stringify(e);
}
