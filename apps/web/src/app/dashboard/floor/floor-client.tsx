"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { strategyPresets } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import {
  blankStrategyConfig,
  formatHitRate,
  formatUsd,
  metricModeLabel,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  workspaceLane,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import { ViewToggle } from "../components/view-toggle";
import { Coachmark } from "../components/coachmark";
import { TradingSafetyBar } from "../components/trading-safety-bar";
import { COACH_KEYS } from "@/lib/coachmarks";
import {
  AgentEditorSheet,
  type AgentEditorCreateSeed,
} from "../gamified/agent-editor-sheet";
import { ProgressionStrip } from "./components/progression-strip";
import { QuantAvatar } from "../components/quant-avatar";
import type { AgentProgressionSummary } from "@/lib/progression";
import { useMarketplaceSandbox } from "@/lib/use-marketplace-sandbox";

type FloorAgent = AgentSummary & {
  botStatus?: "running" | "stopped";
  botInstanceId?: string | null;
  tapePeek?: {
    id: string;
    symbol: string;
    side: string;
    pnlUsd: number;
    resolvedAt: string;
  }[];
  spark?: number[];
  sessionPnlUsd?: number;
  totalPnlUsd?: number;
  progression?: AgentProgressionSummary | null;
};

type FloorResponse = {
  botMode: string;
  tradingBudgetUsd: number | null;
  runningCount: number;
  maxConcurrent: number;
  agents: FloorAgent[];
};

const BASIC_STRATEGY_SEED: AgentEditorCreateSeed = {
  config: { ...strategyPresets.conservative, name: "Basic strategy" },
  displayName: "Basic strategy",
  origin: "preset",
  presetKey: "basic-strategy",
};

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="floor-spark floor-spark--empty" aria-hidden />;
  const w = 72;
  const h = 22;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const span = Math.max(max - min, 1e-6);
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg className="floor-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden>
      <polyline
        fill="none"
        stroke={up ? "var(--ok)" : "#f87171"}
        strokeWidth={1.5}
        points={pts}
      />
    </svg>
  );
}

export function FloorClient() {
  const router = useRouter();
  const [agents, setAgents] = useState<FloorAgent[]>([]);
  const [botMode, setBotMode] = useState("paper");
  const [runningCount, setRunningCount] = useState(0);
  const [maxConcurrent, setMaxConcurrent] = useState(20);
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const { badgesFor } = useMarketplaceSandbox();

  const lane = workspaceLane(botMode);
  const atCap = runningCount >= maxConcurrent;

  const refresh = useCallback(async () => {
    const floor = await api<FloorResponse>("/api/v1/floor");
    if (floor.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace (feature flag gamified_agents).");
      return;
    }
    setDisabled(false);
    if (!floor.ok) {
      setMsg(errText(floor.body.error));
      return;
    }
    setAgents(floor.body.agents ?? []);
    setBotMode(floor.body.botMode ?? "paper");
    setRunningCount(floor.body.runningCount ?? 0);
    setMaxConcurrent(floor.body.maxConcurrent ?? 20);
    setTradingBudgetUsd(
      typeof floor.body.tradingBudgetUsd === "number" ? floor.body.tradingBudgetUsd : null,
    );
    setMsg(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Faster poll while bots run so PnL / tape stay live for paper/mock POC.
  useEffect(() => {
    const ms = runningCount > 0 ? 3_000 : 12_000;
    const t = setInterval(() => void refresh(), ms);
    return () => clearInterval(t);
  }, [refresh, runningCount]);

  const activeAgent = useMemo(() => {
    const a = agents.find((x) => x.botStatus === "running") ?? agents.find((x) => x.isActive);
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

  function openModify(agent: FloorAgent) {
    const config =
      parseVersionConfig(agent.activeVersion?.config) ??
      blankStrategyConfig(agent.displayName);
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

  async function toggleRun(agent: FloorAgent) {
    const action = agent.botStatus === "running" ? "stop" : "start";
    if (action === "start" && atCap) {
      setMsg(`At most ${maxConcurrent} quants can trade at once. Stop one first.`);
      return;
    }
    setBusyId(agent.id);
    setMsg(null);
    const r = await api(`/api/v1/agents/${agent.id}/bot`, {
      method: "POST",
      json: { action },
    });
    setBusyId(null);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    void refresh();
  }

  async function fire(agent: FloorAgent) {
    if (
      !window.confirm(
        `Fire “${agent.displayName}”? They leave the floor and move to the Wall of Legacies (recoverable).`,
      )
    ) {
      return;
    }
    setBusyId(agent.id);
    setMsg(null);
    const r = await api(`/api/v1/agents/${agent.id}/fire`, {
      method: "POST",
      json: {},
    });
    setBusyId(null);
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
  const modeLive = botMode.startsWith("live");

  return (
    <main className="ag-shell floor-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">
            {runningCount > 0 ? <span className="mm-live-dot" aria-hidden /> : null} Alphabot · trading
            floor
          </p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Floor
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.9rem", maxWidth: "40rem" }}>
            Concurrent quants ·{" "}
            <span className={modeLive ? "warn" : undefined}>
              {metricModeLabel(lane)}
              {modeLive ? " (live)" : " (paper)"}
            </span>
            {" · "}
            {runningCount}/{maxConcurrent} running
            {atCap ? " · at cap" : ""}
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "flex-start", flexWrap: "wrap" }}>
          <ViewToggle />
          <DashboardNav includeHome={false} hideFloorBoardroom />
        </div>
      </div>

      <TradingSafetyBar compact className="floor-safety" />

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <button className="btn" type="button" onClick={() => openHire(BASIC_STRATEGY_SEED)}>
          Hire quant
        </button>
        <Link className="btn btn-ghost" href="/dashboard/campus">
          ← Campus
        </Link>
        <Link className="btn" href="/dashboard/floor/office">
          Manager’s Office
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/committee">
          Boardroom →
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/legacies">
          Wall of Legacies →
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/marketplace">
          Marketplace →
        </Link>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <Coachmark
        storageKey={COACH_KEYS.floor}
        className="floor-coach"
        title={empty ? "Welcome to the Floor" : "Open a live desk"}
        body={
          empty
            ? `Hire Basic strategy first, then Start trading (up to ${maxConcurrent} concurrent). Manager’s Office has named candidates; Boardroom is for HR clearance.`
            : "Click a card for chart + tape. Live cards pulse while running. Fire soft-archives to Legacies — never hard-deletes."
        }
        cta={empty ? "Hire Basic strategy" : "Manager’s Office"}
        onCta={
          empty
            ? () => openHire(BASIC_STRATEGY_SEED)
            : () => router.push("/dashboard/floor/office")
        }
      />

      {empty ? (
        <section className="card ag-empty floor-empty-presence">
          <h2 style={{ marginTop: 0 }}>Hire your first quant</h2>
          <p className="muted">
            Novices typically start with <strong>Basic strategy</strong> — then Start trading (up to{" "}
            {maxConcurrent} concurrent).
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
        <div className="ag-grid floor-grid floor-grid--presence">
          {agents.map((agent, index) => {
            const snap = snapshotForMode(agent.metrics, lane, "30d");
            const live = agent.botStatus === "running";
            const peek = agent.tapePeek ?? [];
            return (
              <article
                key={agent.id}
                style={{ ["--floor-stagger" as string]: `${Math.min(index, 8) * 40}ms` }}
                className={`ag-card floor-card floor-card--enter${agent.isActive ? " is-active" : ""}${
                  live ? " is-live" : " is-idle"
                }${modeLive && live ? " is-live-mode" : ""}`}
              >
                <Link href={`/dashboard/floor/${agent.id}`} className="floor-card-link">
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div className="quant-avatar-row">
                      <QuantAvatar
                        id={agent.id}
                        slug={agent.slug}
                        name={agent.displayName}
                        size={44}
                        status={live ? "live" : "idle"}
                      />
                      <div>
                        <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{agent.displayName}</h2>
                        {live ? (
                          <span className="ag-pill ag-pill--ok">
                            <span className="mm-live-dot" style={{ marginRight: 4 }} />
                            Live
                          </span>
                        ) : (
                          <span className="ag-pill">Idle</span>
                        )}
                        <span className={`ag-pill${modeLive ? " ag-pill--warm" : ""}`}>
                          {metricModeLabel(lane)}
                        </span>
                      </div>
                    </div>
                    <Spark values={agent.spark ?? []} />
                  </div>
                  <div className="ag-mini-stats muted">
                    <span className={(agent.totalPnlUsd ?? snap?.profitUsd ?? 0) >= 0 ? "ok" : "bad"}>
                      PnL {formatUsd(agent.totalPnlUsd ?? snap?.profitUsd ?? 0)}
                    </span>
                    {" · "}
                    <span>
                      today {formatUsd(agent.sessionPnlUsd ?? 0)}
                    </span>
                    {snap ? (
                      <>
                        {" · "}
                        {formatHitRate(snap.hitRate)} hit · n={snap.decisionCount}
                      </>
                    ) : (
                      " · waiting for ticks…"
                    )}
                  </div>
                  <ul className="floor-tape-peek">
                    {peek.length === 0 ? (
                      <li className="muted">No recent activity</li>
                    ) : (
                      peek.map((t) => (
                        <li key={t.id}>
                          <span
                            className={
                              t.pnlUsd > 0
                                ? "ok"
                                : t.pnlUsd < 0 || t.side === "sell"
                                  ? "bad"
                                  : "muted"
                            }
                          >
                            {t.side.toUpperCase()} {t.symbol}
                          </span>{" "}
                          <span className={t.pnlUsd >= 0 ? "ok" : "bad"}>{formatUsd(t.pnlUsd)}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </Link>
                <ProgressionStrip
                  progression={agent.progression}
                  agentId={agent.id}
                  loadoutBadges={badgesFor(agent.id)}
                />
                <div className="row ag-card-actions">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={busyId === agent.id || (actionDisabledStart(agent, atCap))}
                    onClick={() => void toggleRun(agent)}
                  >
                    {agent.botStatus === "running" ? "Stop" : "Start"}
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => openModify(agent)}>
                    Modify
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={busyId === agent.id}
                    onClick={() => void fire(agent)}
                  >
                    Fire
                  </button>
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
          if (opts?.id && (opts.watch || !editTarget)) {
            router.push(`/dashboard/floor/${opts.id}`);
          }
        }}
      />
    </main>
  );
}

function actionDisabledStart(agent: FloorAgent, atCap: boolean): boolean {
  return agent.botStatus !== "running" && atCap;
}
