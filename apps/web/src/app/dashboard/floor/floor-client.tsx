"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { strategyPresets } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import {
  formatHitRate,
  formatUsd,
  metricModeLabel,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  workspaceLane,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import {
  AgentEditorSheet,
  type AgentEditorCreateSeed,
} from "../gamified/agent-editor-sheet";

type AgentsResponse = { agents: AgentSummary[] };

const BASIC_STRATEGY_SEED: AgentEditorCreateSeed = {
  config: { ...strategyPresets.conservative, name: "Basic strategy" },
  displayName: "Basic strategy",
  origin: "preset",
  presetKey: "basic-strategy",
};

export function FloorClient() {
  const router = useRouter();
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [botMode, setBotMode] = useState("paper");
  const [botRunning, setBotRunning] = useState(false);
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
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
  const [firingId, setFiringId] = useState<string | null>(null);

  const lane = workspaceLane(botMode);

  const refresh = useCallback(async () => {
    const [w, bot, a] = await Promise.all([
      api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace"),
      api<{ bot: { status?: string } | null }>("/api/v1/bot"),
      api<AgentsResponse>("/api/v1/agents"),
    ]);

    if (w.ok) {
      setBotMode(w.body.botMode ?? "paper");
      setTradingBudgetUsd(
        typeof w.body.tradingBudgetUsd === "number" ? w.body.tradingBudgetUsd : null,
      );
    }
    if (bot.ok) setBotRunning(bot.body.bot?.status === "running");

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
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  const activeAgent = useMemo(() => {
    const a = agents.find((x) => x.isActive);
    if (!a) return null;
    const config = parseVersionConfig(a.activeVersion?.config);
    if (!config) return null;
    return { id: a.id, displayName: a.displayName, config };
  }, [agents]);

  function openHire(seed?: AgentEditorCreateSeed | null) {
    setEditTarget(null);
    setCreateSeed(seed === undefined ? BASIC_STRATEGY_SEED : seed);
    setSheetOpen(true);
  }

  function openModify(agent: AgentSummary) {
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

  async function fire(agent: AgentSummary) {
    if (
      !window.confirm(
        `Fire “${agent.displayName}”? They leave the floor and move to the Wall of Legacies (recoverable).`,
      )
    ) {
      return;
    }
    setFiringId(agent.id);
    setMsg(null);
    const r = await api(`/api/v1/agents/${agent.id}/fire`, {
      method: "POST",
      json: {},
    });
    setFiringId(null);
    setMsg(r.ok ? `Fired · moved to Legacies` : errText(r.body.error));
    void refresh();
  }

  if (disabled) {
    return (
      <main className="ag-shell">
        <h1 style={{ marginTop: 0 }}>Trading Floor</h1>
        <p className="muted">{msg}</p>
        <DashboardNav />
      </main>
    );
  }

  const empty = agents.length === 0;

  return (
    <main className="ag-shell floor-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">
            {botRunning ? <span className="mm-live-dot" aria-hidden /> : null} Alphabot · trading floor
          </p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Floor
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.9rem", maxWidth: "36rem" }}>
            AI quants on rules-based contracts. Mode {metricModeLabel(lane)}
            {botRunning ? " · bot running" : " · bot idle"}.
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "flex-start" }}>
          <DashboardNav includeHome={false} />
        </div>
      </div>

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem" }}>
        <button className="btn" type="button" onClick={() => openHire(BASIC_STRATEGY_SEED)}>
          Hire quant
        </button>
        <Link className="btn btn-ghost" href="/dashboard/legacies">
          Wall of Legacies →
        </Link>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {empty ? (
        <section className="card ag-empty">
          <h2 style={{ marginTop: 0 }}>Hire your first quant</h2>
          <p className="muted">
            Novices typically start with <strong>Basic strategy</strong> — one card on the floor, then open its
            live desk.
          </p>
          <div className="ag-empty-ctas">
            <button className="btn" type="button" onClick={() => openHire(BASIC_STRATEGY_SEED)}>
              Hire Basic strategy
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => openHire(null)}>
              Hire custom…
            </button>
          </div>
        </section>
      ) : (
        <div className="ag-grid floor-grid">
          {agents.map((agent) => {
            const snap = snapshotForMode(agent.metrics, lane, "30d");
            const live = botRunning && agent.isActive;
            return (
              <article
                key={agent.id}
                className={`ag-card floor-card${agent.isActive ? " is-active" : ""}${live ? " is-live" : " is-idle"}`}
              >
                <Link href={`/dashboard/floor/${agent.id}`} className="floor-card-link">
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{agent.displayName}</h2>
                      {live ? (
                        <span className="ag-pill ag-pill--ok">
                          <span className="mm-live-dot" style={{ marginRight: 4 }} />
                          Live
                        </span>
                      ) : agent.isActive ? (
                        <span className="ag-pill ag-pill--warm">Active · idle</span>
                      ) : (
                        <span className="ag-pill">Idle</span>
                      )}
                      <span className="ag-pill">{metricModeLabel(lane)}</span>
                    </div>
                  </div>
                  <div className="ag-mini-stats muted">
                    {snap ? (
                      <>
                        {formatHitRate(snap.hitRate)} hit-rate · {formatUsd(snap.profitUsd)} · n=
                        {snap.decisionCount}
                      </>
                    ) : (
                      "No stats yet"
                    )}
                  </div>
                  <p className="muted floor-card-hint">Open live desk →</p>
                </Link>
                <div className="row ag-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button className="btn btn-ghost" type="button" onClick={() => openModify(agent)}>
                    Modify
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={firingId === agent.id}
                    onClick={() => void fire(agent)}
                  >
                    Fire
                  </button>
                  <Link className="btn btn-ghost" href={`/dashboard/mind-map?agentId=${agent.id}`}>
                    Decision chain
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
          // After Hire (or Hire/Modify & open desk), land on the Live Desk.
          if (opts?.id && (opts.watch || !editTarget)) {
            router.push(`/dashboard/floor/${opts.id}`);
          }
        }}
      />
    </main>
  );
}
