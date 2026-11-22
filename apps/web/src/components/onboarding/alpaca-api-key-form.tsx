"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { ALPACA_LINKS } from "@/lib/onboarding";

type Connection = {
  id: string;
  label: string;
  environment: string | null;
  status: string;
  statusDetail: string | null;
  tradeTestPassedAt: string | null;
};

type Account = { accountId: string; accountType: string; currency: string; label?: string };
type Step = { step: string; ok: boolean; detail: string };
type Cash = { settledCashUsd: number; unsettledCashUsd: number; frozenCashUsd: number };

type Props = {
  sandboxOnly?: boolean;
  liveAllowed?: boolean;
  onConnected?: () => void | Promise<void>;
  say?: (text: string, bad?: boolean) => void;
};

/**
 * Alpaca Key ID + Secret (encrypted server-side). Paper is the default onboarding path.
 * Connecting stores broker state for later Live — never enables live mode by itself.
 */
export function AlpacaApiKeyForm(props: Props) {
  const say = props.say ?? (() => undefined);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [environment, setEnvironment] = useState("sandbox");
  const [keyId, setKeyId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [balance, setBalance] = useState<Cash | null>(null);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ connections: Connection[] }>("/api/v1/broker/connections");
    if (r.ok) setConnections(r.body.connections.filter((c) => /alpaca/i.test(c.label)));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function connect() {
    setBusy(true);
    setSteps(null);
    setAccounts(null);
    setBalance(null);
    const r = await api<{
      connection: Connection;
      session?: { state: string; detail?: string };
      balance?: Cash;
      accounts?: Account[];
      error?: unknown;
    }>("/api/v1/broker/connections", {
      method: "POST",
      json: {
        broker: "alpaca",
        environment: props.sandboxOnly ? "sandbox" : environment,
        keyId,
        secretKey,
      },
    });
    setBusy(false);
    if (!r.ok) {
      say(errText(r.body.error), true);
      return;
    }
    setActive(r.body.connection.id);
    setBalance(r.body.balance ?? null);
    setAccounts(r.body.accounts ?? null);
    setSecretKey("");
    const cashLine =
      r.body.balance != null ? ` Cash $${r.body.balance.settledCashUsd.toFixed(2)}.` : "";
    say(`Alpaca keys saved (encrypted).${cashLine} Validate + test order when ready — Live stays off.`);
    await load();
    await props.onConnected?.();
  }

  async function validate(id: string) {
    setActive(id);
    setBusy(true);
    const r = await api<{ steps: Step[] }>(`/api/v1/broker/connections/${id}/validate`, { method: "POST" });
    setBusy(false);
    setSteps(r.body.steps ?? []);
    const bal = r.body.steps?.find((s) => s.step === "balances");
    say(
      r.ok
        ? `Validated.${bal ? ` ${bal.detail}.` : ""} Stored for later Live (confirm still required).`
        : "Validation failed. See steps below.",
      !r.ok,
    );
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
      <div className="gs-signup-callout gs-signup-callout--brass" style={{ marginBottom: "0.85rem" }}>
        <strong>Alpaca paper account</strong>
        <ol className="gs-steps" style={{ marginBottom: 0 }}>
          <li>
            Create a free account at{" "}
            <a href={ALPACA_LINKS.signup} target="_blank" rel="noreferrer">
              app.alpaca.markets/signup
            </a>
            .
          </li>
          <li>
            Open the{" "}
            <a href={ALPACA_LINKS.paperDashboard} target="_blank" rel="noreferrer">
              Paper Trading dashboard
            </a>{" "}
            — note your paper equity / buying power.
          </li>
          <li>
            Generate{" "}
            <a href={ALPACA_LINKS.apiKeys} target="_blank" rel="noreferrer">
              Paper API keys
            </a>{" "}
            (Key ID + Secret Key). Paste them below — encrypted per workspace, not in <code>.env</code>.
          </li>
        </ol>
        <p className="muted" style={{ fontSize: "0.85rem", marginBottom: 0 }}>
          Docs:{" "}
          <a href={ALPACA_LINKS.docs} target="_blank" rel="noreferrer">
            Getting started with Alpaca
          </a>
          . This path never enables Live; Connect still needs confirm + kill switch off.
        </p>
      </div>

      <div className="row" style={{ alignItems: "end" }}>
        {!props.sandboxOnly ? (
          <label className="label">
            Environment
            <select className="input" value={environment} onChange={(e) => setEnvironment(e.target.value)}>
              <option value="sandbox">Paper API</option>
              <option value="live" disabled={!props.liveAllowed}>
                Live{props.liveAllowed ? "" : " (needs live beta + paper test)"}
              </option>
            </select>
          </label>
        ) : (
          <label className="label">
            Environment
            <input className="input" value="Paper API" disabled />
          </label>
        )}
        <label className="label">
          Key ID
          <input
            className="input"
            autoComplete="off"
            spellCheck={false}
            value={keyId}
            onChange={(e) => setKeyId(e.target.value)}
            placeholder="PK…"
          />
        </label>
        <label className="label">
          Secret Key
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={secretKey}
            onChange={(e) => setSecretKey(e.target.value)}
            placeholder="Shown once when created"
          />
        </label>
        <button
          className="btn"
          type="button"
          disabled={busy || keyId.length < 4 || secretKey.length < 4}
          onClick={() => void connect()}
        >
          Save keys &amp; read balance
        </button>
      </div>

      {balance ? (
        <p className="ok">
          Account cash ${balance.settledCashUsd.toFixed(2)}
          {accounts?.[0]?.label ? ` · ${accounts[0].label}` : ""}
        </p>
      ) : null}

      {sandboxReady ? (
        <p className="ok" style={{ marginBottom: 0 }}>
          Paper test order passed — connection stored for later Live readiness.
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
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void validate(c.id)}>
                Validate + test order
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => void revoke(c.id)}>
                Disconnect
              </button>
            </div>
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
