"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { AgentEditorSheet } from "./agent-editor-sheet";
import { ModeTrophyRow } from "./mode-trophy-row";
import {
  metricModeFromBotMode,
  pickLaneMetrics,
  type AgentListItem,
  type MetricMode,
  pct,
  usd,
} from "./types";

export function AgentsClient() {
  const [agents, setAgents] = useState<AgentListItem[]>([]);
  const [lane, setLane] = useState<MetricMode>("paper");
  const [msg, setMsg] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [edit, setEdit] = useState<{
    id: string;
    name: string;
    config: StrategyProfile;
  } | null>(null);

  const refresh = useCallback(async () => {
    const [wsRes, agRes] = await Promise.all([
      fetch("/api/v1/workspace"),
      fetch("/api/v1/agents"),
    ]);
    const ws = await wsRes.json().catch(() => ({}));
    if (ws.botMode) setLane(metricModeFromBotMode(ws.botMode));

    const j = await agRes.json().catch(() => ({}));
    if (agRes.status === 404) {
      setDisabled(true);
      setMsg(j.error ?? "Gamified agents feature flag is off for this workspace.");
      setAgents([]);
      return;
    }
    if (!agRes.ok) {
      setMsg(j.error ?? "Failed to load agents");
      return;
    }
    setDisabled(false);
    setAgents(j.agents ?? []);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activate(id: string, versionId: string) {
    setMsg(null);
    const res = await fetch(`/api/v1/agents/${id}/versions/${versionId}/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Activated" : (j.error ?? "Activate failed"));
    void refresh();
  }

  async function duplicate(id: string) {
    const res = await fetch(`/api/v1/agents/${id}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Cloned" : (j.error ?? "Clone failed"));
    void refresh();
  }

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1rem" }}>
        <div>
          <p className="ag-kicker">Your collection</p>
          <h1 style={{ margin: "0.15rem 0 0" }}>Agents</h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: 520 }}>
            Create and edit strategy bots. Headline stats stay in the current workspace lane (
            {lane}) — modes never mix.
          </p>
        </div>
        <div className="row">
          <Link className="btn btn-ghost" href="/dashboard/arena">
            Arena →
          </Link>
          <Link className="btn btn-ghost" href="/dashboard">
            ← Dashboard
          </Link>
          <button
            className="btn"
            type="button"
            disabled={disabled}
            onClick={() => {
              setEdit(null);
              setSheetOpen(true);
            }}
          >
            New agent
          </button>
        </div>
      </div>

      {msg ? <p className={disabled ? "warn" : "ok"}>{msg}</p> : null}

      {disabled ? (
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>
            Enable workspace feature flag <code>gamified_agents</code> to use Agents and Arena.
          </p>
        </section>
      ) : agents.length === 0 ? (
        <section className="card ag-empty">
          <h2 style={{ marginTop: 0 }}>Start a collection</h2>
          <p className="muted">Forge from a preset — under a minute to first custom agent.</p>
          <button
            className="btn"
            type="button"
            onClick={() => {
              setEdit(null);
              setSheetOpen(true);
            }}
          >
            Forge from preset
          </button>
        </section>
      ) : (
        <div className="ag-grid">
          {agents.map((a) => {
            const m = pickLaneMetrics(a.metrics, lane, "30d");
            return (
              <article key={a.id} className="card ag-card">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <Link
                      href={`/dashboard/agents/${a.id}`}
                      style={{ color: "inherit", textDecoration: "none" }}
                    >
                      <strong style={{ fontSize: "1.05rem" }}>{a.displayName}</strong>
                    </Link>
                    {a.isActive ? <span className="ag-running">Running</span> : null}
                    <div className="muted" style={{ fontSize: "0.78rem" }}>
                      v{a.activeVersion?.version ?? "—"} · {a.origin}
                    </div>
                  </div>
                  <ModeTrophyRow agentId={a.id} />
                </div>

                <div className="ag-mini-stats" aria-live="polite">
                  <div>
                    <div className="muted">Hit-rate ({lane})</div>
                    <strong>
                      {m ? pct(m.hitRate) : "—"}
                      {m ? (
                        <span className="muted" style={{ fontWeight: 400, marginLeft: 6 }}>
                          n={m.decisionCount}
                        </span>
                      ) : null}
                    </strong>
                  </div>
                  <div>
                    <div className="muted">Profit</div>
                    <strong className={m && m.profitUsd >= 0 ? "ok" : "bad"}>
                      {m ? usd(m.profitUsd) : "—"}
                    </strong>
                  </div>
                </div>

                <div className="row" style={{ marginTop: "0.75rem" }}>
                  {a.activeVersion ? (
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => void activate(a.id, a.activeVersion!.id)}
                    >
                      Activate
                    </button>
                  ) : null}
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => {
                      setEdit({
                        id: a.id,
                        name: a.displayName,
                        config: a.activeVersion?.config as StrategyProfile,
                      });
                      setSheetOpen(true);
                    }}
                    disabled={!a.activeVersion?.config}
                  >
                    Edit
                  </button>
                  <Link className="btn btn-ghost" href="/dashboard/mind-map">
                    Watch live
                  </Link>
                  <Link className="btn btn-ghost" href={`/dashboard/arena?highlight=${a.id}`}>
                    Arena
                  </Link>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void duplicate(a.id)}
                  >
                    Duplicate
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <AgentEditorSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onSaved={() => void refresh()}
        editAgentId={edit?.id}
        initialName={edit?.name}
        initialConfig={edit?.config ?? null}
      />
    </main>
  );
}
