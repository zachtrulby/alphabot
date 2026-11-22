"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { equityPresets, strategyPresets } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import {
  blankStrategyConfig,
  deriveTrophies,
  formatHitRate,
  formatUsd,
  metricModeLabel,
  parseVersionConfig,
  snapshotForMode,
  suggestAgentName,
  type AgentSummary,
  type ArenaRow,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import {
  AgentEditorSheet,
  type AgentEditorCreateSeed,
} from "../gamified/agent-editor-sheet";
import { ModeTrophyRow } from "../gamified/mode-trophy-row";

type AgentsResponse = { agents: AgentSummary[] };

const EMPTY_PRESETS: {
  key: string;
  label: string;
  config: StrategyProfile;
}[] = [
  {
    key: "eq-conservative",
    label: equityPresets.conservative.name,
    config: equityPresets.conservative,
  },
  {
    key: "eq-balanced",
    label: equityPresets.balanced.name,
    config: equityPresets.balanced,
  },
  {
    key: "cr-balanced",
    label: `Crypto · ${strategyPresets.balanced.name}`,
    config: strategyPresets.balanced,
  },
];

export function AgentsClient() {
  const router = useRouter();
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [botMode, setBotMode] = useState("paper");
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
  const [boards, setBoards] = useState<Partial<Record<MetricMode, ArenaRow[]>>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [createSeed, setCreateSeed] = useState<AgentEditorCreateSeed | null>(null);
  const [editTarget, setEditTarget] = useState<{
    id: string;
    displayName: string;
    config: StrategyProfile;
    activeVersionId?: string | null;
    isActive?: boolean;
  } | null>(null);

  const lane = workspaceLane(botMode);

  const refresh = useCallback(async () => {
    const w = await api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace");
    const mode = w.ok ? workspaceLane(w.body.botMode) : "paper";
    if (w.ok) {
      setBotMode(w.body.botMode ?? "paper");
      setTradingBudgetUsd(
        typeof w.body.tradingBudgetUsd === "number" ? w.body.tradingBudgetUsd : null,
      );
    }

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

  const activeAgent = useMemo(() => {
    const a = agents.find((x) => x.isActive);
    if (!a) return null;
    const config = parseVersionConfig(a.activeVersion?.config);
    if (!config) return null;
    return { id: a.id, displayName: a.displayName, config };
  }, [agents]);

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
    const r = await api<{ id: string; displayName?: string }>(`/api/v1/agents/${id}/clone`, {
      method: "POST",
      json: {},
    });
    setMsg(
      r.ok
        ? `Duplicated as inactive copy${r.body.displayName ? ` (${r.body.displayName})` : ""}`
        : errText(r.body.error),
    );
    void refresh();
  }

  function openCreate(seed?: AgentEditorCreateSeed | null) {
    setEditTarget(null);
    setCreateSeed(seed ?? null);
    setSheetOpen(true);
  }

  function openBlank() {
    openCreate({
      config: blankStrategyConfig(),
      displayName: "",
      origin: "custom",
      presetKey: "blank",
    });
  }

  function openPreset(p: (typeof EMPTY_PRESETS)[number]) {
    openCreate({
      config: { ...p.config },
      displayName: suggestAgentName(p.label, p.config.symbols),
      origin: "preset",
      presetKey: p.key,
    });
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
    setCreateSeed(null);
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
        <DashboardNav />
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
        <DashboardNav />
      </div>

      <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
        Create and tune strategy bots in under a minute — presets, dials, no JSON on the default path.
        Stats show your current workspace lane ({metricModeLabel(lane)}). Rankings never mix modes.
      </p>

      <div className="row" style={{ marginBottom: "1rem" }}>
        <button className="btn" type="button" onClick={() => openCreate(null)}>
          New agent
        </button>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {empty ? (
        <section className="card ag-empty">
          <h2 style={{ marginTop: 0 }}>Start your collection</h2>
          <p className="muted">Three presets or a blank agent — under a minute to first save.</p>
          <div className="ag-empty-ctas">
            {EMPTY_PRESETS.map((p) => (
              <button key={p.key} className="btn" type="button" onClick={() => openPreset(p)}>
                {p.label}
              </button>
            ))}
            <button className="btn btn-ghost" type="button" onClick={() => openBlank()}>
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
                    <span className="ag-pill">{metricModeLabel(lane)}</span>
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
                  <Link className="btn btn-ghost" href={`/dashboard/mind-map?agentId=${agent.id}`}>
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
        createSeed={editTarget ? null : createSeed}
        activeAgent={activeAgent}
        tradingBudgetUsd={tradingBudgetUsd}
        onClose={() => {
          setSheetOpen(false);
          setCreateSeed(null);
        }}
        onSaved={(opts) => {
          void refresh();
          if (opts?.watch) {
            router.push(
              opts.id ? `/dashboard/mind-map?agentId=${opts.id}` : "/dashboard/mind-map",
            );
          }
        }}
      />
    </main>
  );
}
