"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { AgentEditorSheet } from "../agent-editor-sheet";
import { ModeTrophyRow } from "../mode-trophy-row";
import {
  MODE_LANES,
  pickLaneMetrics,
  type AgentMetrics,
  type AgentVersion,
  type MetricMode,
  pct,
  usd,
} from "../types";

type AgentDetail = {
  id: string;
  displayName: string;
  origin: string;
  isActive: boolean;
  activeVersion: AgentVersion | null;
  versions: AgentVersion[];
  metrics: AgentMetrics[];
};

export function AgentDetailClient({ agentId }: { agentId: string }) {
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [mode, setMode] = useState<MetricMode>("paper");
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/v1/agents/${agentId}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(j.error ?? "Load failed");
      return;
    }
    setAgent(j as AgentDetail);
  }, [agentId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activate(versionId: string) {
    const res = await fetch(`/api/v1/agents/${agentId}/versions/${versionId}/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Activated" : (j.error ?? "Failed"));
    void refresh();
  }

  if (!agent) {
    return (
      <main className="ag-shell">
        <p className="muted">{msg ?? "Loading…"}</p>
      </main>
    );
  }

  const m = pickLaneMetrics(agent.metrics, mode, "30d");

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <Link href="/dashboard/agents" className="muted" style={{ fontSize: "0.85rem" }}>
            ← Agents
          </Link>
          <h1 style={{ margin: "0.25rem 0 0" }}>{agent.displayName}</h1>
          <p className="muted" style={{ margin: "0.25rem 0 0" }}>
            {agent.origin}
            {agent.isActive ? <span className="ag-running">Running</span> : null} · active v
            {agent.activeVersion?.version ?? "—"}
          </p>
        </div>
        <div className="row">
          <ModeTrophyRow agentId={agentId} />
          <button className="btn" type="button" onClick={() => setSheetOpen(true)}>
            Edit
          </button>
          <Link className="btn btn-ghost" href="/dashboard/mind-map">
            Watch live
          </Link>
          <Link className="btn btn-ghost" href={`/dashboard/arena?highlight=${agentId}`}>
            Arena
          </Link>
        </div>
      </div>

      {msg ? <p className="ok">{msg}</p> : null}

      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Mode metrics</h2>
          <div className="ar-mode-tabs">
            {MODE_LANES.map((lane) => (
              <button
                key={lane.id}
                type="button"
                className={`ar-mode-tab${mode === lane.id ? " is-on" : ""}`}
                onClick={() => setMode(lane.id)}
              >
                {lane.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ag-mini-stats" style={{ marginTop: "0.85rem" }}>
          <div>
            <div className="muted">Hit-rate</div>
            <strong>
              {m ? pct(m.hitRate) : "—"}{" "}
              <span className="muted" style={{ fontWeight: 400 }}>
                n={m?.decisionCount ?? 0}
              </span>
            </strong>
          </div>
          <div>
            <div className="muted">Profit {m?.unit === "simulated" ? "(sim)" : ""}</div>
            <strong className={(m?.profitUsd ?? 0) >= 0 ? "ok" : "bad"}>
              {m ? usd(m.profitUsd) : "—"}
            </strong>
          </div>
          <div>
            <div className="muted">Profit volume</div>
            <strong>{m ? usd(m.profitVolumeUsd) : "—"}</strong>
          </div>
          <div>
            <div className="muted">Score</div>
            <strong>{m ? m.score.toFixed(1) : "—"}</strong>
          </div>
        </div>
        <p className="muted" style={{ fontSize: "0.8rem", marginBottom: 0 }}>
          Lane: <strong>{mode}</strong>
          {m?.eligibility === "insufficient_samples" ? " · warming up (n&lt;10)" : null}
          {!m ? " · no snapshot yet" : null}
        </p>
      </section>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Versions</h2>
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {agent.versions.map((v) => (
            <li
              key={v.id}
              className="row"
              style={{
                justifyContent: "space-between",
                borderBottom: "1px solid var(--border)",
                padding: "0.55rem 0",
              }}
            >
              <div>
                <strong>v{v.version}</strong>{" "}
                {v.id === agent.activeVersion?.id ? (
                  <span className="ag-running">Active</span>
                ) : null}
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  {v.changeSummary ?? "—"} · {new Date(v.createdAt).toLocaleString()} · {v.createdBy}
                </div>
              </div>
              {v.id !== agent.activeVersion?.id ? (
                <button className="btn btn-ghost" type="button" onClick={() => void activate(v.id)}>
                  Activate
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <AgentEditorSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onSaved={() => void refresh()}
        editAgentId={agentId}
        initialName={agent.displayName}
        initialConfig={
          (agent.activeVersion?.config as StrategyProfile | undefined) ??
          (agent.versions[0]?.config as StrategyProfile | undefined) ??
          null
        }
      />
    </main>
  );
}
