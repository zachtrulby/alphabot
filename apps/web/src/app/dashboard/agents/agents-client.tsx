"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import {
  deriveTrophies,
  formatHitRate,
  formatUsd,
  metricModeLabel,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  type ArenaRow,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../gamified/agent-editor-sheet";
import { ModeTrophyRow } from "../gamified/mode-trophy-row";

type AgentsResponse = { agents: AgentSummary[] };

export function AgentsClient() {
  const router = useRouter();
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [botMode, setBotMode] = useState("paper");
  const [boards, setBoards] = useState<Partial<Record<MetricMode, ArenaRow[]>>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<{
    id: string;
    displayName: string;
    config: StrategyProfile;
    activeVersionId?: string | null;
    isActive?: boolean;
  } | null>(null);

  const lane = workspaceLane(botMode);

  const refresh = useCallback(async () => {
    const w = await api<{ botMode: string }>("/api/v1/workspace");
    const mode = w.ok ? workspaceLane(w.body.botMode) : "paper";
    if (w.ok) setBotMode(w.body.botMode ?? "paper");

    const [a, lb] = await Promise.all([
      api<AgentsResponse>("/api/v1/agents"),
      api<{ rows: ArenaRow[] }>(`/api/v1/leaderboard?mode=${mode}&window=30d`),
    ]);

    if (a.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace (feature flag gamified_agents).");
      return;
    }
    setDisabled(false);
    if (a.ok) {
      setAgents(a.body.agents ?? []);
      setMsg(null);
    } else {
      setMsg(errText(a.body.error));
    }
    if (lb.ok) {
      setBoards((b) => ({ ...b, [mode]: lb.body.rows ?? [] }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const empty = agents.length === 0;

  async function activate(agent: AgentSummary) {
    const versionId = agent.activeVersion?.id;
    if (!versionId) {
      setMsg("Agent has no version to activate");
      return;
    }
    setMsg(null);
    const r = await api(`/api/v1/agents/${agent.id}/versions/${versionId}/activate`, {
      method: "POST",
      json: {},
    });
    setMsg(r.ok ? "Agent activated" : errText(r.body.error));
    void refresh();
  }

  async function clone(id: string) {
    setMsg(null);
    const r = await api<{ id: string }>(`/api/v1/agents/${id}/clone`, {
      method: "POST",
      json: {},
    });
    setMsg(r.ok ? "Duplicated as inactive copy" : errText(r.body.error));
    void refresh();
  }

  function openCreate() {
    setEditTarget(null);
    setSheetOpen(true);
  }

  function openEdit(agent: AgentSummary) {
    const config =
      parseVersionConfig(agent.activeVersion?.config) ??
      ({
        version: 1,
        name: agent.displayName,
        symbols: ["BTC/USDT"],
        timeframes: ["1h"],
        monteCarloPaths: 2000,
        maxNotionalUsd: 1000,
        maxDailyOrders: 40,
        maxDrawdownPct: 15,
      } as StrategyProfile);
    setEditTarget({
      id: agent.id,
      displayName: agent.displayName,
      config,
      activeVersionId: agent.activeVersion?.id,
      isActive: agent.isActive,
    });
    setSheetOpen(true);
  }

  if (disabled) {
    return (
      <main className="ag-shell">
        <h1 style={{ marginTop: 0 }}>Agents</h1>
        <p className="muted">{msg}</p>
        <p className="muted" style={{ fontSize: "0.9rem" }}>
          Enable the <code>gamified_agents</code> feature flag for this workspace, then refresh.
        </p>
        <Link className="btn btn-ghost" href="/dashboard">
          ← Dashboard
        </Link>
      </main>
    );
  }

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · collection</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Agents
          </h1>
        </div>
        <div className="row" style={{ gap: "0.5rem" }}>
          <Link className="btn btn-ghost" href="/dashboard/arena">
            Arena
          </Link>
          <Link className="btn btn-ghost" href="/dashboard">
            ← Dashboard
          </Link>
        </div>
      </div>

      <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
        Create and tune strategy bots. Stats show your current workspace lane (
        {metricModeLabel(lane)}). Rankings never mix modes.
      </p>

      <div className="row" style={{ marginBottom: "1rem" }}>
        <button className="btn" type="button" onClick={() => openCreate()}>
          New agent
        </button>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {empty ? (
        <section className="card ag-empty">
          <h2 style={{ marginTop: 0 }}>Start your collection</h2>
          <p className="muted">Pick a preset or start blank — under a minute to first agent.</p>
          <div className="row">
            <button className="btn" type="button" onClick={() => openCreate()}>
              Equities / Crypto presets
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => openCreate()}>
              Blank agent
            </button>
          </div>
        </section>
      ) : (
        <div className="ag-grid">
          {agents.map((agent) => {
            const snap = snapshotForMode(agent.metrics, lane, "30d");
            const trophies = deriveTrophies(agent.id, boards);
            return (
              <article key={agent.id} className={`ag-card${agent.isActive ? " is-active" : ""}`}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                      <Link href={`/dashboard/agents/${agent.id}`}>{agent.displayName}</Link>
                    </h2>
                    {agent.isActive ? <span className="ag-pill ag-pill--ok">Active</span> : null}
                    {agent.activeVersion ? (
                      <span className="muted" style={{ fontSize: "0.75rem", marginLeft: 6 }}>
                        v{agent.activeVersion.version}
                      </span>
                    ) : null}
                  </div>
                  <ModeTrophyRow trophies={trophies} />
                </div>
                <div className="ag-mini-stats muted">
                  {snap ? (
                    <>
                      {formatHitRate(snap.hitRate)} hit-rate · {formatUsd(snap.profitUsd)} · n=
                      {snap.decisionCount}
                      {snap.metricMode === "backtest" ? " · sim" : ""}
                    </>
                  ) : (
                    "No stats yet"
                  )}
                </div>
                <div className="row ag-card-actions">
                  {!agent.isActive ? (
                    <button className="btn btn-ghost" type="button" onClick={() => void activate(agent)}>
                      Activate
                    </button>
                  ) : null}
                  <button className="btn btn-ghost" type="button" onClick={() => openEdit(agent)}>
                    Edit
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => void clone(agent.id)}>
                    Duplicate
                  </button>
                  <Link className="btn btn-ghost" href="/dashboard/mind-map">
                    Watch live
                  </Link>
                  <Link className="btn btn-ghost" href={`/dashboard/arena?highlight=${agent.id}`}>
                    Arena
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <AgentEditorSheet
        open={sheetOpen}
        initial={editTarget}
        onClose={() => setSheetOpen(false)}
        onSaved={(opts) => {
          void refresh();
          if (opts?.watch) router.push("/dashboard/mind-map");
        }}
      />
    </main>
  );
}
