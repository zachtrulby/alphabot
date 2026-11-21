"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { WEBULL_LINKS } from "@/lib/onboarding";

type Connection = {
  id: string;
  label: string;
  environment: string | null;
  status: string;
  statusDetail: string | null;
  tradeTestPassedAt: string | null;
};

type Account = { accountId: string; accountType: string; currency: string; label?: string; eligible: boolean };
type Step = { step: string; ok: boolean; detail: string };

type Props = {
  /** When true, hide live environment option (Getting Started is sandbox-first). */
  sandboxOnly?: boolean;
  liveAllowed?: boolean;
  onConnected?: () => void | Promise<void>;
  say?: (text: string, bad?: boolean) => void;
};

/**
 * UI path for Webull App Key + App Secret (encrypted server-side).
 * Keys are entered here — not via env files — for per-workspace connections.
 */
export function WebullApiKeyForm(props: Props) {
  const say = props.say ?? (() => undefined);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [broker, setBroker] = useState<"webull" | "mock">("webull");
  const [environment, setEnvironment] = useState("sandbox");
  const [appKey, setAppKey] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [session, setSession] = useState<{ state: string; detail?: string } | null>(null);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ connections: Connection[] }>("/api/v1/broker/connections");
    if (r.ok) setConnections(r.body.connections);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!active || session?.state === "ready" || session?.state === "error") return;
    const t = setInterval(async () => {
      const r = await api<{ state: string; detail?: string }>(`/api/v1/broker/connections/${active}/session`);
      setSession(r.body);
    }, 3000);
    return () => clearInterval(t);
  }, [active, session?.state]);

  async function connect() {
    setBusy(true);
    setSteps(null);
    setAccounts(null);
    const r = await api<{ connection: Connection; session?: { state: string; detail?: string } }>(
      "/api/v1/broker/connections",
      {
        method: "POST",
        json: {
          broker,
          environment: broker === "mock" ? "sandbox" : environment,
          appKey: broker === "webull" ? appKey : undefined,
          appSecret: broker === "webull" ? appSecret : undefined,
        },
      },
    );
    setBusy(false);
    if (!r.ok) {
      say(errText(r.body.error), true);
      return;
    }
    setActive(r.body.connection.id);
    setSession(r.body.session ?? { state: "initializing" });
    setAppSecret("");
    say(
      broker === "webull"
        ? "Keys saved (encrypted). Approve the login in your Webull app if prompted."
        : "Mock broker connected.",
    );
    await load();
    await props.onConnected?.();
  }

  async function loadAccounts(id: string) {
    setActive(id);
    const r = await api<{ accounts: Account[] }>(`/api/v1/broker/connections/${id}/accounts`);
    if (!r.ok) {
      say(errText(r.body.error), true);
      return;
    }
    setAccounts(r.body.accounts);
  }

  async function pick(accountId: string) {
    if (!active) return;
    const r = await api(`/api/v1/broker/connections/${active}/accounts`, {
      method: "POST",
      json: { accountId },
    });
    if (!r.ok) {
      say(errText(r.body.error), true);
      return;
    }
    say("Cash account selected.");
    await load();
    await props.onConnected?.();
  }

  async function validate(id: string) {
    setActive(id);
    setBusy(true);
    const r = await api<{ steps: Step[] }>(`/api/v1/broker/connections/${id}/validate`, { method: "POST" });
    setBusy(false);
    setSteps(r.body.steps ?? []);
    say(r.ok ? "Connection validated." : "Validation failed. See the steps below.", !r.ok);
    await load();
    await props.onConnected?.();
  }

  async function revoke(id: string) {
    const r = await api(`/api/v1/broker/connections/${id}`, { method: "DELETE" });
    if (!r.ok) say(errText(r.body.error), true);
    await load();
    await props.onConnected?.();
  }

  const sandboxReady = connections.some(
    (c) => c.environment === "sandbox" && c.status === "validated" && c.tradeTestPassedAt,
  );

  return (
    <div className="gs-key-form">
      <p className="muted" style={{ marginTop: 0 }}>
        Paste the <strong>App Key</strong> and <strong>App Secret</strong> from Webull’s developer portal.
        Alphabot encrypts them per workspace — you do not put broker secrets in <code>.env</code>.
      </p>
      <p className="muted" style={{ fontSize: "0.85rem" }}>
        Portal:{" "}
        <a href={WEBULL_LINKS.developerPortal} target="_blank" rel="noreferrer">
          developer.webull.com
        </a>
        {" · "}
        <a href={WEBULL_LINKS.apiApplication} target="_blank" rel="noreferrer">
          API application guide
        </a>
      </p>

      <div className="row" style={{ alignItems: "end" }}>
        <label className="label">
          Broker
          <select
            className="input"
            value={broker}
            onChange={(e) => setBroker(e.target.value as "webull" | "mock")}
          >
            <option value="webull">Webull</option>
            <option value="mock">Mock broker (no keys)</option>
          </select>
        </label>
        {broker === "webull" ? (
          <>
            {!props.sandboxOnly ? (
              <label className="label">
                Environment
                <select
                  className="input"
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                >
                  <option value="sandbox">Sandbox (paper API)</option>
                  <option value="live" disabled={!props.liveAllowed}>
                    Live{props.liveAllowed ? "" : " (needs live beta + sandbox test)"}
                  </option>
                </select>
              </label>
            ) : (
              <label className="label">
                Environment
                <input className="input" value="Sandbox (paper API)" disabled />
              </label>
            )}
            <label className="label">
              App Key
              <input
                className="input"
                autoComplete="off"
                spellCheck={false}
                value={appKey}
                onChange={(e) => setAppKey(e.target.value)}
                placeholder="From OpenAPI Management"
              />
            </label>
            <label className="label">
              App Secret
              <input
                className="input"
                type="password"
                autoComplete="off"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="Shown once when created"
              />
            </label>
          </>
        ) : null}
        <button
          className="btn"
          type="button"
          disabled={busy || (broker === "webull" && (appKey.length < 8 || appSecret.length < 8))}
          onClick={() => void connect()}
        >
          Save keys &amp; connect
        </button>
      </div>

      {session && active ? (
        <p className={session.state === "ready" ? "ok" : session.state === "error" ? "bad" : "warn"}>
          Session: {session.state}
          {session.state === "token_pending" ? " · approve the login in your Webull app" : ""}
          {session.detail ? ` · ${session.detail}` : ""}
        </p>
      ) : null}

      {sandboxReady ? (
        <p className="ok" style={{ marginBottom: 0 }}>
          Sandbox test order passed — paper trading API path is ready.
        </p>
      ) : null}

      <ul style={{ listStyle: "none", padding: 0, margin: "0.75rem 0 0" }}>
        {connections.map((c) => (
          <li key={c.id} className="gs-connection-row">
            <div>
              <strong>{c.label}</strong> ·{" "}
              <span className={c.status === "validated" ? "ok" : c.status === "error" ? "bad" : "warn"}>
                {c.status}
              </span>
              {c.tradeTestPassedAt ? <span className="ok"> · test order passed</span> : null}
              {c.statusDetail ? <span className="muted"> · {c.statusDetail}</span> : null}
            </div>
            <div className="row" style={{ marginTop: "0.35rem" }}>
              <button className="btn btn-ghost" type="button" onClick={() => void loadAccounts(c.id)}>
                Choose account
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                disabled={busy}
                onClick={() => void validate(c.id)}
              >
                {c.environment === "sandbox" ? "Validate + test order" : "Validate"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => void revoke(c.id)}>
                Disconnect
              </button>
            </div>
            {active === c.id && accounts ? (
              <ul style={{ paddingLeft: "1.1rem" }}>
                {accounts.map((a) => (
                  <li key={a.accountId}>
                    {a.label ?? a.accountId} · {a.accountType} · {a.currency}{" "}
                    {a.eligible ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => void pick(a.accountId)}
                        style={{ padding: "0 0.5rem" }}
                      >
                        use this account
                      </button>
                    ) : (
                      <span className="muted">(cash accounts only)</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {active === c.id && steps ? (
              <ul style={{ paddingLeft: "1.1rem" }}>
                {steps.map((s) => (
                  <li key={s.step} className={s.ok ? "ok" : "bad"}>
                    {s.step}: {s.detail}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
