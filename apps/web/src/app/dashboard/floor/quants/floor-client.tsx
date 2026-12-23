"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { equityPresets } from "@alphabot/core-domain";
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
import {
  CRO_RISK_POSTURES,
  loadDay1State,
  markKillSwitchDryRunDone,
  maybeCompleteDay1,
  resetDay1State,
  type Day1OnboardingState,
} from "@/lib/day1-onboarding";
import {
  buildPathToFirstLiveTrade,
  pathGatesDoneCount,
  floorCroBrief,
  type LiveReadinessLite,
} from "@/lib/path-to-first-live-trade";
import { PAUSE_SUPPORTED } from "../../trading-hq/trading-hq-header";
import { TradingHqFrame } from "../../trading-hq/trading-hq-frame";
import { Day1OnboardingWizard } from "../../components/day1-onboarding-wizard";
import { KillSwitchDryRun } from "../../components/kill-switch-dry-run";
import { PathProgressBar } from "../../components/path-progress-bar";
import { QuantAvatar } from "../../components/quant-avatar";
import {
  AgentEditorSheet,
  type AgentEditorCreateSeed,
} from "../../gamified/agent-editor-sheet";
import { ProgressionStrip } from "../components/progression-strip";
import type { AgentProgressionSummary } from "@/lib/progression";
import { useMarketplaceSandbox } from "@/lib/use-marketplace-sandbox";
import { formatScanAge, type FloorLiveScan, type FloorTapePeek } from "@/lib/floor-live-scan";

type FloorAgent = AgentSummary & {
  botStatus?: "running" | "paused" | "stopped";
  botInstanceId?: string | null;
  tapePeek?: FloorTapePeek[];
  liveScan?: FloorLiveScan | null;
  closedTradeCount?: number;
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

type WorkspaceSnap = {
  workspaceId: string;
  botMode: string;
  killSwitch?: boolean;
  tradingBudgetUsd?: number | null;
  lossLimitUsd?: number | null;
  liveReadiness?: LiveReadinessLite;
};

const BASIC_STRATEGY_SEED: AgentEditorCreateSeed = {
  config: { ...equityPresets.conservative, name: "Basic strategy" },
  displayName: "Basic strategy",
  origin: "preset",
  presetKey: "basic-strategy",
};

function liveStateBadge(agent: FloorAgent): { label: string; className: string } {
  if (agent.botStatus === "paused") {
    return { label: "Paused · no new buys", className: "floor-state floor-state--idle" };
  }
  if (agent.botStatus !== "running") {
    return { label: "Idle", className: "floor-state floor-state--idle" };
  }
  const scan = agent.liveScan;
  if (scan && !scan.stale) {
    if (scan.kind === "error") {
      return { label: "Error", className: "floor-state floor-state--cooldown" };
    }
    if (scan.kind === "buy") {
      return { label: "Holding", className: "floor-state floor-state--holding" };
    }
    if (scan.kind === "hold") {
      return { label: "Scanning", className: "floor-state floor-state--scanning" };
    }
  }
  const session = agent.sessionPnlUsd ?? 0;
  if (session < 0) return { label: "Cooldown", className: "floor-state floor-state--cooldown" };
  const top = agent.tapePeek?.[0];
  if (top && (top.side === "buy" || top.side === "hold") && Math.abs(top.pnlUsd) > 1e-9) {
    return { label: "Holding", className: "floor-state floor-state--holding" };
  }
  return { label: "Scanning", className: "floor-state floor-state--scanning" };
}

function floorStatsLine(agent: FloorAgent, snap: { hitRate: number; decisionCount: number } | null): string {
  if (snap) {
    return `${formatHitRate(snap.hitRate)} hit · n=${snap.decisionCount}`;
  }
  const scan = agent.liveScan;
  if (scan && !scan.stale) {
    const age = formatScanAge(scan.at);
    return age ? `scanning · checked ${age}` : "scanning";
  }
  if (agent.botStatus === "running") {
    return "waiting for ticks…";
  }
  return "No closed trades yet";
}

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
  const searchParams = useSearchParams();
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
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [wsSnap, setWsSnap] = useState<WorkspaceSnap | null>(null);
  const [day1, setDay1] = useState<Day1OnboardingState | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [showKillDryRun, setShowKillDryRun] = useState(false);
  const { badgesFor } = useMarketplaceSandbox();

  const lane = workspaceLane(botMode);
  const atCap = runningCount >= maxConcurrent;

  const refreshWs = useCallback(async () => {
    const w = await api<WorkspaceSnap>("/api/v1/workspace");
    if (!w.ok) return;
    setWsSnap(w.body);
    setWorkspaceId(w.body.workspaceId);
    const state = loadDay1State(w.body.workspaceId);
    setDay1(state);
    const replay = searchParams?.get("day1") === "replay";
    if (replay) {
      const fresh = resetDay1State(w.body.workspaceId);
      setDay1(fresh);
      setShowWizard(true);
      setShowKillDryRun(false);
      router.replace("/dashboard/floor");
      return;
    }
    if (!state.charterSigned || !state.fundamentalsDeployed) {
      setShowWizard(true);
    } else {
      setShowWizard(false);
      if (!state.killSwitchDryRunDone) setShowKillDryRun(true);
    }
  }, [router, searchParams]);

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
    void refreshWs();
  }, [refresh, refreshWs]);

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

  const todayPnl = useMemo(
    () => agents.reduce((sum, a) => sum + (a.sessionPnlUsd ?? 0), 0),
    [agents],
  );

  const cashMeter = day1?.startingBudgetUsd ?? tradingBudgetUsd ?? 100;

  const paperSoakProgress = useMemo(() => {
    const item = wsSnap?.liveReadiness?.items.find((i) => i.code === "PAPER_HIT_RATE");
    if (item?.ok) return 1;
    const withProg = agents.filter((a) => a.progression);
    if (withProg.length === 0) return day1?.fundamentalsDeployed ? 0.08 : 0;
    const avg =
      withProg.reduce((s, a) => s + (a.progression?.gatesPassed ?? 0) / Math.max(a.progression?.gatesTotal ?? 1, 1), 0) /
      withProg.length;
    return Math.min(0.95, Math.max(0.08, avg));
  }, [agents, day1?.fundamentalsDeployed, wsSnap?.liveReadiness]);

  const pathGates = useMemo(() => {
    if (!day1) return [];
    return buildPathToFirstLiveTrade({
      day1,
      liveReadiness: wsSnap?.liveReadiness,
      paperSoakProgress,
      settledCashUsd: null,
      botMode,
    });
  }, [day1, wsSnap?.liveReadiness, paperSoakProgress, botMode]);

  const pathGatesDone = pathGatesDoneCount(pathGates);

  function openHire(seed?: AgentEditorCreateSeed | null) {
    setEditTarget(null);
    setCreateSeed(seed === undefined ? BASIC_STRATEGY_SEED : seed);
    setSheetOpen(true);
  }

  function openModify(agent: FloorAgent) {
    const config =
      parseVersionConfig(agent.activeVersion?.config) ?? blankStrategyConfig(agent.displayName);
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

  async function pauseQuant(agent: FloorAgent) {
    setBusyId(agent.id);
    setMsg(null);
    const r = await api(`/api/v1/agents/${agent.id}/bot`, {
      method: "POST",
      json: { action: "pause" },
    });
    setBusyId(null);
    setMsg(r.ok ? `Paused ${agent.displayName}: no new buys; it keeps watching and can sell.` : errText(r.body.error));
    void refresh();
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



  function onDay1Deployed(next: Day1OnboardingState) {
    setDay1(next);
    setShowWizard(false);
    setShowKillDryRun(!next.killSwitchDryRunDone);
  }

  function onKillDryRunComplete() {
    if (!day1 || !workspaceId) return;
    const next = maybeCompleteDay1(markKillSwitchDryRunDone(day1));
    setDay1(next);
    setShowKillDryRun(false);
  }

  function onKillDryRunSkip() {
    if (!day1) return;
    // Still mark done so Day-1 can complete; user can replay anytime.
    const next = maybeCompleteDay1(markKillSwitchDryRunDone(day1));
    setDay1(next);
    setShowKillDryRun(false);
  }

  if (disabled) {
    return (
      <TradingHqFrame><main className="ag-shell">
        <h1 style={{ marginTop: 0 }}>Trading Floor</h1>
        <p className="muted">{msg}</p>
      </main></TradingHqFrame>
    );
  }

  const empty = agents.length === 0;
  const modeLive = botMode.startsWith("live");
  const showFloorChrome = day1?.fundamentalsDeployed === true && !showWizard;

  return (
    <TradingHqFrame><main className="ag-shell floor-shell floor-shell--v3">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">
            {runningCount > 0 ? <span className="mm-live-dot" aria-hidden /> : null}{" "}
            {day1?.firmName ? `${day1.firmName} · ` : ""}Managing Partner Floor
          </p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Floor
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.9rem", maxWidth: "40rem" }}>
            Real-time desk ·{" "}
            <span className={modeLive ? "warn" : undefined}>
              {metricModeLabel(lane)}
              {modeLive ? " (live)" : " (paper)"}
            </span>
            {" · "}
            {runningCount}/{maxConcurrent} running
          </p>
        </div>
      </div>

      {showFloorChrome && day1 ? (
        <details className="thq-details floor-desk-details">
          <summary>
            Path to first live trade · {pathGatesDone}/{pathGates.length} gates · Today P&amp;L {formatUsd(todayPnl)}
            {wsSnap?.lossLimitUsd != null ? ` · Loss limit −${formatUsd(wsSnap.lossLimitUsd)}` : ""}
          </summary>
          <div className="floor-cro-banner" role="status">
            <p style={{ margin: 0 }}>{floorCroBrief(day1).replace(` CRO posture: ${CRO_RISK_POSTURES[day1.croPosture].blurb}.`, "")}</p>
            <p className="muted" style={{ margin: "0.35rem 0 0" }}>
              Day-1 CRO posture chosen at setup: {CRO_RISK_POSTURES[day1.croPosture].label} (onboarding choice, not a workspace setting).
              {" "}
              {wsSnap?.lossLimitUsd != null
                ? `Workspace loss limit: −${formatUsd(wsSnap.lossLimitUsd)} on PnL since the budget started.`
                : "No workspace loss limit is set."}
            </p>
          </div>
          <PathProgressBar gates={pathGates} className="floor-path-bar" />
          <div className="floor-meters" aria-label="Desk meters">
            <div className="floor-meter">
              <span className="muted">Today P&amp;L</span>
              <strong className={todayPnl >= 0 ? "ok" : "bad"}>{formatUsd(todayPnl)}</strong>
              <span className="muted">
                {wsSnap?.lossLimitUsd != null ? `workspace loss limit −${formatUsd(wsSnap.lossLimitUsd)}` : "no workspace loss limit set"}
              </span>
            </div>
            <div className="floor-meter">
              <span className="muted">{"$" + cashMeter} T+1 cash</span>
              <div
                className="floor-cash-meter"
                role="meter"
                aria-valuenow={cashMeter}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Settled cash meter"
              >
                <span style={{ width: `${Math.min(100, cashMeter)}%` }} />
              </div>
              <span className="muted">Whole shares · settled</span>
            </div>
          </div>
        </details>
      ) : null}

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <button className="btn" type="button" onClick={() => openHire(BASIC_STRATEGY_SEED)}>
          Hire quant
        </button>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {empty && showFloorChrome ? (
        <section className="card ag-empty floor-empty-presence">
          <h2 style={{ marginTop: 0 }}>Fundamentals Group on paper</h2>
          <p className="muted">
            Your charter is signed. Hire from Manager’s Office or deploy a Basic strategy seed, then
            Start trading — up to {maxConcurrent} concurrent.
          </p>
          <div className="ag-empty-ctas">
            <button className="btn" type="button" onClick={() => openHire(BASIC_STRATEGY_SEED)}>
              Hire Basic strategy
            </button>
            <Link className="btn btn-ghost" href="/dashboard/floor/office">
              Open Manager’s Office
            </Link>
          </div>
        </section>
      ) : null}

      {!empty ? (
        <div className="ag-grid floor-grid floor-grid--presence">
          {agents.map((agent, index) => {
            const snap = snapshotForMode(agent.metrics, lane, "30d");
            const live = agent.botStatus === "running";
            const peek = agent.tapePeek ?? [];
            const state = liveStateBadge(agent);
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
                        <span className={state.className}>{state.label}</span>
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
                    <span>today {formatUsd(agent.sessionPnlUsd ?? 0)}</span>
                    {" · "}
                    {floorStatsLine(agent, snap)}
                  </div>
                  <ul className="floor-tape-peek">
                    {peek.length === 0 ? (
                      <li className="muted">
                        {agent.botStatus === "running" ? "No closed trades yet" : "No recent activity"}
                      </li>
                    ) : (
                      peek.map((t) => (
                        <li key={t.id}>
                          <span
                            className={
                              t.side === "error"
                                ? "bad"
                                : t.pnlUsd > 0
                                  ? "ok"
                                  : t.pnlUsd < 0 || t.side === "sell"
                                    ? "bad"
                                    : "muted"
                            }
                          >
                            {t.side.toUpperCase()} {t.symbol}
                          </span>{" "}
                          {t.live && t.detail ? (
                            <span className="muted floor-tape-detail" title={t.detail}>
                              {t.detail.length > 48 ? `${t.detail.slice(0, 48)}…` : t.detail}
                            </span>
                          ) : (
                            <span className={t.pnlUsd >= 0 ? "ok" : "bad"}>{formatUsd(t.pnlUsd)}</span>
                          )}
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
                    disabled={busyId === agent.id || actionDisabledStart(agent, atCap)}
                    onClick={() => void toggleRun(agent)}
                  >
                    {agent.botStatus === "running" ? "Stop" : agent.botStatus === "paused" ? "Resume" : "Start"}
                  </button>
                  {PAUSE_SUPPORTED && agent.botStatus === "running" ? (
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={busyId === agent.id}
                      onClick={() => void pauseQuant(agent)}
                      title="Pause: no new buys; the quant keeps watching and can sell what it holds."
                    >
                      Pause
                    </button>
                  ) : null}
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
      ) : null}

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

      {day1 ? (
        <Day1OnboardingWizard
          open={showWizard}
          state={day1}
          onChange={setDay1}
          onDeployed={onDay1Deployed}
        />
      ) : null}

      <KillSwitchDryRun
        open={showKillDryRun && !showWizard}
        onComplete={onKillDryRunComplete}
        onSkip={onKillDryRunSkip}
      />
    </main></TradingHqFrame>
  );
}

function actionDisabledStart(agent: FloorAgent, atCap: boolean): boolean {
  return agent.botStatus !== "running" && atCap;
}
