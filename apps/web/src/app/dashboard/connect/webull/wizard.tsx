"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { DocsLink } from "@/components/docs-link";
import { AlpacaApiKeyForm } from "@/components/onboarding/alpaca-api-key-form";
import { WebullApiKeyForm } from "@/components/onboarding/webull-api-key-form";
import { WEBULL_LINKS } from "@/lib/onboarding";
import { LiveModeConfirmDialog } from "../../components/live-mode-confirm-dialog";
import { TradingSafetyBar } from "../../components/trading-safety-bar";
import { DashboardNav } from "../../dashboard-nav";

type Readiness = { ready: boolean; items: { code: string; ok: boolean; label: string; detail?: string }[] };
type Workspace = {
  botMode: string;
  killSwitch: boolean;
  tradingBudgetUsd: number | null;
  lossLimitUsd: number | null;
  fractionalEnabled: boolean;
  liveTradingEnabled: boolean;
  riskLevel: string | null;
  liveReadiness: Readiness;
};
type Recommendation = {
  level: string;
  budgetUsd: number;
  dayRisk95Usd: number;
  recommendedUsd: number;
  ceilingUsd: number;
  noiseFloorUsd: number;
  suggestCalmerStrategy: boolean;
  reasons: string[];
  noviceExtras: { sandboxDaysRequired: number; firstLiveWeekBudgetFraction: number; startingPreset: string } | null;
};
type Connection = {
  id: string;
  label: string;
  environment: string | null;
  status: string;
  statusDetail: string | null;
  tradeTestPassedAt: string | null;
};
type RiskAnswers = { experience: string; lossComfortPct: number; badWeekReaction: string };
type Preset = { name: string; symbols: string[]; maxDrawdownPct: number; stdDevEntryMultiplier: number };

async function api<T = Record<string, unknown>>(url: string, init?: RequestInit & { json?: unknown }) {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; requiresConfirmation?: boolean };
  return { ok: res.ok, status: res.status, body };
}

function errText(e: unknown): string {
  if (!e) return "Request failed";
  if (typeof e === "string") return e;
  return JSON.stringify(e);
}

function Section(props: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <section className={`card ${props.done ? "step-done" : ""}`} style={{ marginBottom: "1rem" }}>
      <h2 style={{ marginTop: 0 }}>
        {props.done ? "✓ " : `${props.n}. `}
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

export function ConnectWebullClient() {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [riskSource, setRiskSource] = useState<string | null>(null);
  const [answers, setAnswers] = useState<RiskAnswers | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const refresh = useCallback(async () => {
    const [w, r] = await Promise.all([
      api<Workspace>("/api/v1/workspace"),
      api<{ recommendation: Recommendation | null; riskSource: string | null; riskProfile: { answers: RiskAnswers } | null }>("/api/v1/risk-profile"),
    ]);
    if (w.ok) setWs(w.body);
    if (r.ok) {
      setRec(r.body.recommendation);
      setRiskSource(r.body.riskSource);
      setAnswers(r.body.riskProfile?.answers ?? null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const done = (code: string) => ws?.liveReadiness.items.find((i) => i.code === code)?.ok ?? false;
  const say = (text: string, bad = false) => setMsg({ text, bad });

  return (
    <main style={{ maxWidth: 860, margin: "2rem auto", padding: "0 1.25rem" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · connect</p>
          <h1 style={{ margin: "0.2rem 0 0" }}>Connect broker</h1>
        </div>
        <DashboardNav />
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Link <strong>Alpaca</strong> (primary) or <strong>Webull</strong> sandbox keys for later Live. Paper stays the
        default; connecting never flips Live on. New accounts: use{" "}
        <Link href="/dashboard/getting-started">Getting Started</Link> — broker step is optional (skip → Campus). Live
        mode always asks <strong>Are you sure?</strong> (<code>confirm: true</code>) with kill off. Setup detail:{" "}
        <DocsLink path="accounts">Docs · broker accounts</DocsLink>.
      </p>
      <TradingSafetyBar compact className="connect-safety" />
      {msg ? <p className={msg.bad ? "bad" : "ok"}>{msg.text}</p> : null}

      <RiskStep
        done={done("RISK_PROFILE")}
        saved={answers}
        onSaved={(r, src) => {
          setRec(r);
          setRiskSource(src);
          void refresh();
        }}
        say={say}
        level={ws?.riskLevel ?? null}
      />
      <BudgetStep ws={ws} rec={rec} riskSource={riskSource} done={done("BUDGET") && done("LOSS_LIMIT")} onSaved={refresh} say={say} />
      <MarketDataStep done={done("MARKET_DATA")} onSaved={refresh} say={say} />
      <BrokerStep ws={ws} done={done("BROKER") && done("SANDBOX_TRADE_TEST")} onSaved={refresh} say={say} />
      <StrategyStep onSaved={refresh} say={say} />
      <ReadinessStep ws={ws} onSaved={refresh} say={say} />
    </main>
  );
}

type StepProps = { onSaved: () => void | Promise<void>; say: (t: string, bad?: boolean) => void };

function RiskStep(props: {
  done: boolean;
  level: string | null;
  saved: RiskAnswers | null;
  onSaved: (r: Recommendation | null, src: string | null) => void;
  say: StepProps["say"];
}) {
  const [experience, setExperience] = useState("none");
  const [lossComfortPct, setLoss] = useState(20);
  const [badWeekReaction, setReaction] = useState("wait");
  useEffect(() => {
    if (!props.saved) return;
    setExperience(props.saved.experience);
    setLoss(props.saved.lossComfortPct);
    setReaction(props.saved.badWeekReaction);
  }, [props.saved]);

  async function save() {
    const r = await api<{ recommendation: Recommendation | null; riskSource: string | null }>("/api/v1/risk-profile", {
      method: "POST",
      json: { experience, lossComfortPct, badWeekReaction },
    });
    if (!r.ok) return props.say(errText(r.body.error), true);
    props.say("Risk profile saved.");
    props.onSaved(r.body.recommendation, r.body.riskSource);
  }

  return (
    <Section n={1} title={`Risk questionnaire${props.level ? ` · ${props.level}` : ""}`} done={props.done}>
      <div style={{ display: "grid", gap: "0.75rem", maxWidth: 520 }}>
        <label className="label">
          How much have you traded stocks before?
          <select className="input" value={experience} onChange={(e) => setExperience(e.target.value)}>
            <option value="none">Never or almost never</option>
            <option value="some">Some, in the last year or two</option>
            <option value="years">Several years</option>
          </select>
        </label>
        <label className="label">
          How much of the bot budget could you lose before you would want to stop? ({lossComfortPct}%)
          <input type="range" min={5} max={100} step={5} value={lossComfortPct} onChange={(e) => setLoss(Number(e.target.value))} />
        </label>
        <label className="label">
          The bot loses money three days in a row. What do you do?
          <select className="input" value={badWeekReaction} onChange={(e) => setReaction(e.target.value)}>
            <option value="stop">Stop it</option>
            <option value="wait">Wait and watch</option>
            <option value="add">Add more money</option>
          </select>
        </label>
        <div>
          <button className="btn" type="button" onClick={() => void save()}>
            Save answers
          </button>
        </div>
      </div>
    </Section>
  );
}

function BudgetStep(props: StepProps & { ws: Workspace | null; rec: Recommendation | null; riskSource: string | null; done: boolean }) {
  const { ws, rec } = props;
  const [budget, setBudget] = useState("100");
  const [loss, setLoss] = useState("");
  const [confirmLoss, setConfirmLoss] = useState<string | null>(null);
  const [confirmFractional, setConfirmFractional] = useState<string | null>(null);

  useEffect(() => {
    if (ws?.tradingBudgetUsd != null) setBudget(String(ws.tradingBudgetUsd));
  }, [ws?.tradingBudgetUsd]);
  useEffect(() => {
    if (ws?.lossLimitUsd != null) setLoss(String(ws.lossLimitUsd));
    else if (rec) setLoss(String(rec.recommendedUsd));
  }, [ws?.lossLimitUsd, rec]);

  async function save(confirm = false) {
    const b = Number(budget);
    const l = Number(loss);
    const r1 = await api("/api/v1/workspace", { method: "PATCH", json: { tradingBudgetUsd: b } });
    if (!r1.ok) return props.say(errText(r1.body.error), true);
    if (!rec) {
      await props.onSaved();
      return props.say("Budget saved. Complete the questionnaire to set a loss limit.", true);
    }
    const r2 = await api("/api/v1/workspace", { method: "PATCH", json: { lossLimitUsd: l, confirm } });
    if (r2.status === 409 && r2.body.requiresConfirmation) {
      setConfirmLoss(errText(r2.body.error));
      return;
    }
    if (!r2.ok) return props.say(errText(r2.body.error), true);
    setConfirmLoss(null);
    props.say("Budget and loss limit saved.");
    await props.onSaved();
  }

  async function setFractional(enabled: boolean, confirm = false) {
    const r = await api("/api/v1/workspace", { method: "PATCH", json: { fractionalEnabled: enabled, confirm } });
    if (r.status === 409 && r.body.requiresConfirmation) {
      setConfirmFractional(errText(r.body.error));
      return;
    }
    if (!r.ok) return props.say(errText(r.body.error), true);
    setConfirmFractional(null);
    await props.onSaved();
  }

  return (
    <Section n={2} title="Budget and loss limit" done={props.done}>
      <div className="row" style={{ alignItems: "end" }}>
        <label className="label">
          Bot budget (USD)
          <input className="input" type="number" min={5} value={budget} onChange={(e) => setBudget(e.target.value)} style={{ width: 120 }} />
        </label>
        <label className="label">
          Loss limit (USD)
          <input className="input" type="number" min={1} value={loss} onChange={(e) => setLoss(e.target.value)} style={{ width: 120 }} />
        </label>
        <button className="btn" type="button" onClick={() => void save()}>
          Save
        </button>
      </div>
      {confirmLoss ? (
        <p className="warn">
          {confirmLoss}{" "}
          <button className="btn btn-ghost" type="button" onClick={() => void save(true)}>
            Confirm
          </button>
        </p>
      ) : null}
      {rec ? (
        <div style={{ marginTop: "0.75rem" }}>
          <p style={{ margin: "0 0 0.25rem" }}>
            Bot recommendation: <strong>${rec.recommendedUsd}</strong> (ceiling ${rec.ceilingUsd} for your {rec.level} profile; typical bad
            day ≈ ${rec.dayRisk95Usd.toFixed(2)})
          </p>
          <ul className="muted" style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.9rem" }}>
            {rec.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {props.riskSource ? <p className="muted" style={{ fontSize: "0.8rem" }}>Risk estimate from {props.riskSource}.</p> : null}
          {rec.suggestCalmerStrategy ? <p className="warn">This strategy swings more than your profile allows. Consider the Conservative preset.</p> : null}
          {rec.noviceExtras ? (
            <p className="muted" style={{ fontSize: "0.9rem" }}>
              As a new trader: {rec.noviceExtras.sandboxDaysRequired} days on the sandbox first, and only{" "}
              {Math.round(rec.noviceExtras.firstLiveWeekBudgetFraction * 100)}% of the budget in the first live week.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="muted">Answer the questionnaire to get a recommended loss limit.</p>
      )}
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <span className="muted">
          Fractional shares: <strong>{ws?.fractionalEnabled ? "on" : "off"}</strong> (off by default; whole-share limit orders only)
        </span>
        <button className="btn btn-ghost" type="button" onClick={() => void setFractional(!ws?.fractionalEnabled)}>
          {ws?.fractionalEnabled ? "Turn off" : "Turn on…"}
        </button>
      </div>
      {confirmFractional ? (
        <p className="warn">
          {confirmFractional}{" "}
          <button className="btn btn-ghost" type="button" onClick={() => void setFractional(true, true)}>
            Confirm
          </button>
        </p>
      ) : null}
    </Section>
  );
}

function MarketDataStep(props: StepProps & { done: boolean }) {
  const [vendor, setVendor] = useState("alpaca");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [feeds, setFeeds] = useState<Connection[]>([]);
  const [comparison, setComparison] = useState<{ source: string; samples: number; avgLagMs: number | null; avgSpreadBps: number | null; avgFillGapBps: number | null }[]>([]);

  const load = useCallback(async () => {
    const r = await api<{ connections: Connection[]; comparison: typeof comparison }>("/api/v1/market-data/connections");
    if (r.ok) {
      setFeeds(r.body.connections);
      setComparison(r.body.comparison);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    const json =
      vendor === "alpaca" ? { vendor, keyId: a, secretKey: b } : vendor === "mock" ? { vendor } : { vendor, apiToken: a };
    const r = await api<{ test?: { bid: number; ask: number; ageMs: number } }>("/api/v1/market-data/connections", { method: "POST", json });
    if (!r.ok) props.say(`Feed test failed: ${errText(r.body.error ?? (r.body as { connection?: Connection }).connection?.statusDetail)}`, true);
    else props.say(`Feed connected. SPLG ${r.body.test?.bid} × ${r.body.test?.ask}, ${r.body.test?.ageMs} ms old.`);
    setA("");
    setB("");
    await load();
    await props.onSaved();
  }

  async function remove(id: string) {
    await api(`/api/v1/market-data/connections/${id}`, { method: "DELETE" });
    await load();
    await props.onSaved();
  }

  return (
    <Section n={3} title="Real-time market data (free)" done={props.done}>
      <p className="muted" style={{ marginTop: 0 }}>
        Limit prices come from a free real-time feed. Add more than one: the bot uses whichever is freshest and tracks how
        close each one is to real fills.
      </p>
      <div className="row" style={{ alignItems: "end" }}>
        <label className="label">
          Vendor
          <select className="input" value={vendor} onChange={(e) => setVendor(e.target.value)}>
            <option value="alpaca">Alpaca (free IEX, bid/ask)</option>
            <option value="tiingo">Tiingo (free IEX, bid/ask)</option>
            <option value="finnhub">Finnhub (trades only, personal use)</option>
            <option value="mock">Mock (testing only)</option>
          </select>
        </label>
        {vendor !== "mock" ? (
          <label className="label">
            {vendor === "alpaca" ? "Key ID" : "API token"}
            <input className="input" value={a} onChange={(e) => setA(e.target.value)} />
          </label>
        ) : null}
        {vendor === "alpaca" ? (
          <label className="label">
            Secret key
            <input className="input" type="password" value={b} onChange={(e) => setB(e.target.value)} />
          </label>
        ) : null}
        <button className="btn" type="button" onClick={() => void add()}>
          Connect and test
        </button>
      </div>
      <ul style={{ paddingLeft: "1.1rem" }}>
        {feeds.map((f) => (
          <li key={f.id}>
            {f.label} · <span className={f.status === "validated" ? "ok" : "bad"}>{f.status}</span>
            {f.statusDetail ? <span className="muted"> · {f.statusDetail}</span> : null}{" "}
            <button className="btn btn-ghost" type="button" onClick={() => void remove(f.id)} style={{ padding: "0 0.5rem" }}>
              remove
            </button>
          </li>
        ))}
      </ul>
      {comparison.length > 0 ? (
        <table style={{ fontSize: "0.85rem", borderCollapse: "collapse" }}>
          <thead>
            <tr className="muted">
              <th align="left">Source (7 days)</th>
              <th align="right">Quotes</th>
              <th align="right">Avg lag</th>
              <th align="right">Avg spread</th>
              <th align="right">Fill gap</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map((c) => (
              <tr key={c.source}>
                <td>{c.source}</td>
                <td align="right">{c.samples}</td>
                <td align="right">{c.avgLagMs != null ? `${Math.round(c.avgLagMs)} ms` : "—"}</td>
                <td align="right">{c.avgSpreadBps != null ? `${c.avgSpreadBps.toFixed(1)} bps` : "—"}</td>
                <td align="right">{c.avgFillGapBps != null ? `${c.avgFillGapBps.toFixed(1)} bps` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  );
}

function BrokerStep(props: StepProps & { ws: Workspace | null; done: boolean }) {
  const [sandboxPassed, setSandboxPassed] = useState(false);
  const [tab, setTab] = useState<"alpaca" | "webull">("alpaca");

  useEffect(() => {
    void api<{ connections: Connection[] }>("/api/v1/broker/connections").then((r) => {
      if (r.ok) {
        setSandboxPassed(r.body.connections.some((c) => c.environment === "sandbox" && c.tradeTestPassedAt));
      }
    });
  }, [props.done]);

  const liveAllowed = !!props.ws?.liveTradingEnabled && sandboxPassed;

  const onConnected = async () => {
    const r = await api<{ connections: Connection[] }>("/api/v1/broker/connections");
    if (r.ok) {
      setSandboxPassed(r.body.connections.some((c) => c.environment === "sandbox" && c.tradeTestPassedAt));
    }
    await props.onSaved();
  };

  return (
    <Section n={4} title="Broker connection" done={props.done}>
      <div className="row" style={{ marginBottom: "0.75rem" }}>
        <button
          type="button"
          className={`btn ${tab === "alpaca" ? "" : "btn-ghost"}`}
          onClick={() => setTab("alpaca")}
        >
          Alpaca (primary)
        </button>
        <button
          type="button"
          className={`btn ${tab === "webull" ? "" : "btn-ghost"}`}
          onClick={() => setTab("webull")}
        >
          Webull
        </button>
      </div>
      {tab === "alpaca" ? (
        <AlpacaApiKeyForm liveAllowed={liveAllowed} say={props.say} onConnected={onConnected} />
      ) : (
        <>
          <div className="gs-signup-callout" style={{ marginBottom: "0.85rem" }}>
            <strong>Webull sandbox</strong>
            <ol className="gs-steps" style={{ marginBottom: 0 }}>
              <li>
                Apply for sandbox API access in{" "}
                <a href={WEBULL_LINKS.developerPortal} target="_blank" rel="noreferrer">
                  Webull OpenAPI Management
                </a>{" "}
                (
                <a href={WEBULL_LINKS.apiApplication} target="_blank" rel="noreferrer">
                  guide
                </a>
                ).
              </li>
              <li>Paste App Key and App Secret — encrypted per workspace.</li>
              <li>Approve login if prompted, pick a cash account, then Validate + test order.</li>
            </ol>
          </div>
          <WebullApiKeyForm liveAllowed={liveAllowed} say={props.say} onConnected={onConnected} />
        </>
      )}
    </Section>
  );
}

function StrategyStep(props: StepProps) {
  const [presets, setPresets] = useState<Record<string, Preset>>({});
  const [activeName, setActiveName] = useState<string | null>(null);
  const loadActive = useCallback(async () => {
    const r = await api<{ profiles: { name: string; isActive: boolean }[] }>("/api/v1/strategy-profiles");
    if (r.ok) setActiveName(r.body.profiles.find((p) => p.isActive)?.name ?? null);
  }, []);
  useEffect(() => {
    void api<{ equityPresets: Record<string, Preset> }>("/api/v1/strategy-profiles/presets").then((r) => r.ok && setPresets(r.body.equityPresets));
    void loadActive();
  }, [loadActive]);

  async function use(key: string) {
    const p = presets[key];
    if (!p) return;
    const c = await api<{ id: string }>("/api/v1/strategy-profiles", { method: "POST", json: { name: p.name, config: p } });
    if (!c.ok) return props.say(errText(c.body.error), true);
    const a = await api(`/api/v1/strategy-profiles/${c.body.id}/activate`, { method: "POST" });
    props.say(a.ok ? `${p.name} is now the active strategy.` : errText(a.body.error), !a.ok);
    await loadActive();
    await props.onSaved();
  }

  return (
    <Section n={5} title={`Strategy${activeName ? ` · ${activeName}` : ""}`} done={activeName != null}>
      <p className="muted" style={{ marginTop: 0 }}>
        Mean-reversion on liquid, low-priced US stocks and ETFs. Buys when the 1-hour price is unusually far below its
        average, sells when it recovers. One round trip per day at most (cash settlement).
      </p>
      <div className="row">
        {Object.entries(presets).map(([key, p]) => (
          <button
            key={key}
            className="btn btn-ghost"
            type="button"
            onClick={() => void use(key)}
            title={p.symbols.join(", ")}
            style={activeName === p.name ? { borderColor: "var(--ok)" } : undefined}
          >
            {p.name} · {p.symbols.join(", ")}
          </button>
        ))}
      </div>
    </Section>
  );
}

function ReadinessStep(props: StepProps & { ws: Workspace | null }) {
  const { ws } = props;
  const [livePending, setLivePending] = useState<"live_limited" | "live_full" | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [killBusy, setKillBusy] = useState(false);

  async function mode(botMode: string, confirm = false) {
    const r = await api("/api/v1/workspace", { method: "PATCH", json: { botMode, confirm } });
    if (r.status === 409 && r.body.requiresConfirmation && (botMode === "live_limited" || botMode === "live_full")) {
      setLivePending(botMode);
      return;
    }
    props.say(r.ok ? `Mode: ${botMode}` : errText(r.body.error), !r.ok);
    await props.onSaved();
  }

  async function confirmLive() {
    if (!livePending) return;
    setLiveBusy(true);
    const target = livePending;
    const r = await api("/api/v1/workspace", {
      method: "PATCH",
      json: { botMode: target, confirm: true },
    });
    setLiveBusy(false);
    setLivePending(null);
    props.say(r.ok ? `Mode: ${target}` : errText(r.body.error), !r.ok);
    await props.onSaved();
  }

  async function bot(action: "start" | "stop") {
    const r = await api("/api/v1/bot", { method: "POST", json: { action } });
    props.say(r.ok ? `Bot ${action === "start" ? "started" : "stopped"}.` : errText(r.body.error), !r.ok);
  }

  async function setKill(enabled: boolean) {
    setKillBusy(true);
    const r = await api("/api/v1/kill-switch", { method: "POST", json: { enabled } });
    setKillBusy(false);
    props.say(
      r.ok ? (enabled ? "Kill switch on." : "Kill switch off.") : errText(r.body.error),
      !r.ok,
    );
    await props.onSaved();
  }

  return (
    <Section n={6} title="Go live" done={ws?.liveReadiness.ready ?? false}>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {ws?.liveReadiness.items.map((i) => (
          <li key={i.code} className={i.ok ? "ok" : "muted"} style={{ marginBottom: "0.35rem" }}>
            {i.ok ? "✓" : "○"} {i.label}
            {i.detail ? ` (${i.detail})` : ""}
            {i.code === "KILL_SWITCH_OFF" && !i.ok ? (
              <>
                {" "}
                <button className="btn" type="button" disabled={killBusy} onClick={() => void setKill(false)}>
                  Turn kill off
                </button>
              </>
            ) : null}
            {i.code === "KILL_SWITCH_OFF" && i.ok ? (
              <>
                {" "}
                <button className="btn btn-ghost" type="button" disabled={killBusy} onClick={() => void setKill(true)}>
                  Kill on
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="muted">
        Current mode: <strong>{ws?.botMode}</strong>. Shadow runs the full pipeline on real data without sending orders.
        <strong> Live (limited)</strong> requires an explicit confirmation — Getting Started never enables it.
      </p>
      <div className="row">
        <button className="btn btn-ghost" type="button" onClick={() => void mode("paper")}>
          Paper
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => void mode("live_shadow")}>
          Shadow
        </button>
        <button
          className="btn"
          type="button"
          disabled={!ws?.liveReadiness.ready}
          onClick={() => void mode("live_limited")}
        >
          Live (limited)…
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => void bot("start")}>
          Start bot
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => void bot("stop")}>
          Stop bot
        </button>
      </div>
      <LiveModeConfirmDialog
        open={livePending != null}
        toMode={livePending ?? "live_limited"}
        budgetUsd={ws?.tradingBudgetUsd ?? null}
        lossLimitUsd={ws?.lossLimitUsd ?? null}
        brokerEnvironment={ws?.liveReadiness.items.find((i) => i.code === "LIVE_BROKER")?.ok ? "live" : null}
        brokerLabel="custodial brokerage"
        busy={liveBusy}
        onCancel={() => setLivePending(null)}
        onConfirm={() => void confirmLive()}
      />
    </Section>
  );
}
