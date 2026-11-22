"use client";

import Link from "next/link";
import { signOut } from "next-auth/react";
import { useCallback, useEffect, useState } from "react";
import { DashboardNav, DASHBOARD_PRIMARY_NAV } from "./dashboard-nav";
import { LivePanel } from "./live-panel";

type Workspace = {
  workspaceId: string;
  botMode: string;
  killSwitch: boolean;
  tradingBudgetUsd?: number | null;
  tradingBudgetConsumedUsd?: number;
  gettingStartedCompleted?: boolean;
};

const SURFACE_BLURBS: Record<(typeof DASHBOARD_PRIMARY_NAV)[number]["href"], string> = {
  "/dashboard/campus": "Ticker House campus — click a wing to enter.",
  "/dashboard/floor": "Live trading floor — Hire, Modify, Fire quants.",
  "/dashboard/committee": "Boardroom — you are Board President on HR.",
  "/dashboard/legacies": "Wall of Legacies — retired quants (recoverable).",
  "/dashboard/arena": "Mode-honest leaderboards by hit-rate and profit volume.",
  "/dashboard/connect/webull": "Broker onboarding — risk, budget, market data, Webull.",
};

export function DashboardClient() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("");

  const refresh = useCallback(async () => {
    const w = await fetch("/api/v1/workspace").then((x) => x.json());
    setWorkspace(w);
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
      setMsg(`${j.error ?? "Mode change refused"}. See Connect for the checklist.`);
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
    <main className="dash-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1.25rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · V2</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Dashboard
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.9rem", maxWidth: "36rem" }}>
            Campus HQ, Floor, Boardroom, and Legacies — Connect for broker onboarding. Mind-map lives
            under each desk as the forensic “why” chain.
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "flex-start" }}>
          <DashboardNav includeHome={false} />
          <button className="btn btn-ghost" type="button" onClick={() => signOut({ callbackUrl: "/" })}>
            Sign out
          </button>
        </div>
      </div>

      {msg ? <p style={{ color: "var(--ok)", marginTop: 0 }}>{msg}</p> : null}

      {workspace && workspace.gettingStartedCompleted === false ? (
        <section className="card gs-banner" style={{ marginBottom: "1rem" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <strong>Getting Started</strong>
              <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.9rem" }}>
                First-run paper path: Webull sandbox signup and App Key / App Secret in the UI.
              </p>
            </div>
            <Link className="btn" href="/dashboard/getting-started">
              Resume walkthrough →
            </Link>
          </div>
        </section>
      ) : null}

      <section className="dash-ia" aria-label="Primary surfaces">
        {DASHBOARD_PRIMARY_NAV.map((item) => (
          <Link key={item.href} className="dash-ia-card" href={item.href}>
            <span className="dash-ia-label">{item.label}</span>
            <span className="muted dash-ia-blurb">{SURFACE_BLURBS[item.href]}</span>
          </Link>
        ))}
      </section>

      <LivePanel />

      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2 style={{ marginTop: 0 }}>Workspace</h2>
        <p className="muted" style={{ margin: "0.25rem 0" }}>
          Mode: <strong>{workspace?.botMode}</strong> · Kill switch:{" "}
          <strong>{workspace?.killSwitch ? "ON" : "off"}</strong>
        </p>
        <p className="muted" style={{ margin: "0.25rem 0" }}>
          Trading cap:{" "}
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
    </main>
  );
}
