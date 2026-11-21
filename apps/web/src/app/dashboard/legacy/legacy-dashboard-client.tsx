"use client";

/**
 * V1 wizard-first dashboard UI (paper/venues/research/profiles/sim runs/intents).
 * Preserved for later wiring reconciliation — not linked from primary nav.
 * `/dashboard/legacy` redirects to the V2 hub; do not hard-delete this module yet.
 */
import Link from "next/link";
import { signOut } from "next-auth/react";
import { useCallback, useEffect, useState } from "react";
import { LivePanel } from "../live-panel";

type Workspace = {
  workspaceId: string;
  botMode: string;
  killSwitch: boolean;
  tradingBudgetUsd?: number | null;
  tradingBudgetConsumedUsd?: number;
  gettingStartedCompleted?: boolean;
};
type Paper = { cashUsd: number; positions: unknown[] };
type Profile = { id: string; name: string; isActive: boolean };
type SimRun = { id: string; profileHash: string; metrics: Record<string, unknown>; createdAt: string };

export function DashboardClient() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [runs, setRuns] = useState<SimRun[]>([]);
  const [venues, setVenues] = useState<{ id: string; venueKind: string; label: string }[]>([]);
  const [intents, setIntents] = useState<unknown[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("");

  const refresh = useCallback(async () => {
    const [w, p, pr, r, v, o] = await Promise.all([
      fetch("/api/v1/workspace").then((x) => x.json()),
      fetch("/api/v1/paper-portfolio").then((x) => x.json()),
      fetch("/api/v1/strategy-profiles").then((x) => x.json()),
      fetch("/api/v1/simulation-runs").then((x) => x.json()),
      fetch("/api/v1/venues").then((x) => x.json()),
      fetch("/api/v1/order-intents").then((x) => x.json()),
    ]);
    setWorkspace(w);
    setPaper(p);
    setProfiles(pr.profiles ?? []);
    setRuns(r.runs ?? []);
    setVenues(v.venues ?? []);
    setIntents(o.intents ?? []);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (workspace?.tradingBudgetUsd != null) {
      setBudgetInput(String(workspace.tradingBudgetUsd));
    } else {
      setBudgetInput("");
    }
  }, [workspace?.tradingBudgetUsd]);

  async function seedOhlcv() {
    setMsg(null);
    const res = await fetch("/api/v1/ohlcv/seed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: "BTC/USDT",
        timeframes: ["5m", "15m", "30m", "1h", "24h"],
        bars: 120,
      }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Seeded ${j.inserted} bars` : (j.error ?? "Seed failed"));
  }

  async function runBacktest() {
    setMsg(null);
    const active = profiles.find((p) => p.isActive);
    if (!active) {
      setMsg("No active profile");
      return;
    }
    const res = await fetch("/api/v1/backtest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategyProfileId: active.id }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Backtest queued: ${j.jobId}` : (j.error ?? "Queue failed"));
    setTimeout(() => void refresh(), 1500);
  }

  async function addMockVenue() {
    setMsg(null);
    const res = await fetch("/api/v1/venues", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        venueKind: "cex",
        label: "Mock CEX",
        cex: { useMock: true },
      }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Venue created: ${j.id}` : JSON.stringify(j));
    void refresh();
  }

  async function addPredictionVenue() {
    const res = await fetch("/api/v1/venues", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ venueKind: "prediction", label: "Prediction (mock)" }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Venue created: ${j.id}` : JSON.stringify(j));
    void refresh();
  }

  async function paperBuy() {
    setMsg(null);
    const res = await fetch("/api/v1/order-intents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: "BTC/USDT", side: "buy", notionalUsd: 250 }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Intent ${j.id}` : `${j.code ?? ""} ${j.error ?? ""}`);
    setTimeout(() => void refresh(), 1200);
  }

  async function toggleKill(v: boolean) {
    await fetch("/api/v1/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: v }),
    });
    void refresh();
  }

  async function setMode(mode: string) {
    const res = await fetch("/api/v1/workspace", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botMode: mode }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setMsg(`${j.error ?? "Mode change refused"}. See Connect Webull for the checklist.`);
    }
    void refresh();
  }

  async function saveTradingBudget(clear: boolean) {
    setMsg(null);
    if (clear) {
      const res = await fetch("/api/v1/workspace", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tradingBudgetUsd: null }),
      });
      const j = await res.json().catch(() => ({}));
      setMsg(res.ok ? "Budget updated" : (j.error ?? "Failed"));
      void refresh();
      return;
    }
    const n = Number(budgetInput);
    if (!Number.isFinite(n) || n <= 0) {
      setMsg("Enter a positive USD amount or clear the field");
      return;
    }
    const res = await fetch("/api/v1/workspace", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tradingBudgetUsd: n }),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Budget updated" : (j.error ?? "Failed"));
    void refresh();
  }

  return (
    <main style={{ maxWidth: 960, margin: "2rem auto", padding: "0 1.25rem" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1.5rem" }}>
        <div>
          <h1 style={{ margin: 0 }}>Dashboard</h1>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.9rem" }}>
            Quant workspace — strategy bots, objective performance, self-improvement.
          </p>
        </div>
        <button className="btn btn-ghost" type="button" onClick={() => signOut({ callbackUrl: "/" })}>
          Sign out
        </button>
      </div>

      {msg ? (
        <p style={{ color: "var(--ok)", marginTop: 0 }}>{msg}</p>
      ) : null}

      {workspace && workspace.gettingStartedCompleted === false ? (
        <section className="card gs-banner" style={{ marginBottom: "1rem" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <strong>Getting Started</strong>
              <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.9rem" }}>
                Finish the paper-trading path: Webull sandbox signup and App Key / App Secret in the UI.
              </p>
            </div>
            <Link className="btn" href="/dashboard/getting-started">
              Resume walkthrough →
            </Link>
          </div>
        </section>
      ) : null}

      <LivePanel />

      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2 style={{ marginTop: 0 }}>Workspace</h2>
        <p className="muted" style={{ margin: "0.25rem 0" }}>
          Mode: <strong>{workspace?.botMode}</strong> · Kill switch:{" "}
          <strong>{workspace?.killSwitch ? "ON" : "off"}</strong>
        </p>
        <p className="muted" style={{ margin: "0.25rem 0" }}>
          V2 trading cap:{" "}
          <strong>
            {workspace?.tradingBudgetUsd != null ? `$${workspace.tradingBudgetUsd}` : "not set"}
          </strong>{" "}
          · consumed:{" "}
          <strong>${workspace?.tradingBudgetConsumedUsd?.toFixed?.(2) ?? "0.00"}</strong>
        </p>
        <div className="row" style={{ marginTop: "0.5rem", alignItems: "center" }}>
          <input
            type="number"
            min={1}
            step={1}
            placeholder="e.g. 100"
            value={budgetInput}
            onChange={(e) => setBudgetInput(e.target.value)}
            style={{
              maxWidth: 120,
              padding: "0.35rem 0.5rem",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "#0b1018",
              color: "var(--text)",
            }}
          />
          <button className="btn btn-ghost" type="button" onClick={() => void saveTradingBudget(false)}>
            Save USD cap
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void saveTradingBudget(true)}>
            Clear cap
          </button>
          <Link className="btn btn-ghost" href="/dashboard/agents">
            Agents →
          </Link>
          <Link className="btn btn-ghost" href="/dashboard/arena">
            Arena →
          </Link>
          <Link className="btn btn-ghost" href="/dashboard/mind-map">
            Strategy mind map →
          </Link>
          <Link className="btn btn-ghost" href="/dashboard/getting-started">
            Getting Started →
          </Link>
        </div>
        <div className="row" style={{ marginTop: "0.75rem" }}>
          <button className="btn btn-ghost" type="button" onClick={() => void setMode("paper")}>
            Paper
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void setMode("live_shadow")}>
            Shadow
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void setMode("live_limited")}>
            Live limited
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void setMode("live_full")}>
            Live full
          </button>
          <button className="btn btn-danger" type="button" onClick={() => void toggleKill(true)}>
            Kill on
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void toggleKill(false)}>
            Kill off
          </button>
        </div>
      </section>

      <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))" }}>
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Paper portfolio</h2>
          <p className="muted" style={{ margin: 0 }}>
            Cash USD: <strong>{paper?.cashUsd?.toFixed?.(2) ?? "—"}</strong>
          </p>
          <pre style={{ fontSize: "0.8rem", overflow: "auto" }}>{JSON.stringify(paper?.positions ?? [], null, 2)}</pre>
          <button className="btn" type="button" onClick={() => void paperBuy()}>
            Test buy BTC/USDT ($250)
          </button>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>Venues</h2>
          <ul style={{ paddingLeft: "1.1rem", margin: "0.5rem 0" }}>
            {venues.map((v) => (
              <li key={v.id}>
                {v.label} <span className="muted">({v.venueKind})</span>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="btn btn-ghost" type="button" onClick={() => void addMockVenue()}>
              Add mock CEX
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => void addPredictionVenue()}>
              Add prediction (mock)
            </button>
          </div>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>Research</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Seed synthetic OHLCV, queue Monte Carlo backtest on the active profile.
          </p>
          <div className="row">
            <button className="btn btn-ghost" type="button" onClick={() => void seedOhlcv()}>
              Seed OHLCV
            </button>
            <button className="btn" type="button" onClick={() => void runBacktest()}>
              Queue backtest
            </button>
          </div>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>Strategy profiles</h2>
          <ul style={{ paddingLeft: "1.1rem", margin: "0.5rem 0" }}>
            {profiles.map((p) => (
              <li key={p.id}>
                {p.name} {p.isActive ? <span style={{ color: "var(--ok)" }}>(active)</span> : null}
              </li>
            ))}
          </ul>
        </section>

        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2 style={{ marginTop: 0 }}>Simulation runs</h2>
          <div style={{ display: "grid", gap: "0.5rem" }}>
            {runs.map((run) => (
              <div key={run.id} style={{ borderBottom: "1px solid var(--border)", paddingBottom: "0.5rem" }}>
                <div className="muted" style={{ fontSize: "0.85rem" }}>
                  {new Date(run.createdAt).toLocaleString()} · {run.profileHash.slice(0, 12)}…
                </div>
                <pre style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
                  {JSON.stringify(run.metrics, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        </section>

        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2 style={{ marginTop: 0 }}>Order intents</h2>
          <pre style={{ fontSize: "0.8rem", overflow: "auto", maxHeight: 240 }}>
            {JSON.stringify(intents, null, 2)}
          </pre>
        </section>
      </div>
    </main>
  );
}
