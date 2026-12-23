"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  metricModes,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../../gamified/agent-editor-sheet";
import { TradingHqFrame } from "../../trading-hq/trading-hq-frame";
import { Coachmark } from "../../components/coachmark";
import { COACH_KEYS } from "@/lib/coachmarks";
import { DecisionStrip } from "../components/decision-strip";
import { PnlHeader } from "../components/pnl-header";
import { ProgressionPanel } from "../components/progression-panel";
import { PriceChart, type ChartBar, type ChartMarker } from "../components/price-chart";
import { TradeTape, type TapeOutcome } from "../components/trade-tape";
import { QuantAvatar } from "../../components/quant-avatar";
import { LoadoutBadges } from "../../components/loadout-badges";
import type { AgentProgression } from "@/lib/progression";
import { useMarketplaceSandbox } from "@/lib/use-marketplace-sandbox";

type AgentDetail = AgentSummary & {
  archivedAt?: string | null;
  metrics?: AgentSummary["metrics"];
  progression?: AgentProgression | null;
};

type PnlSummary = {
  totalPnlUsd: number;
  todayPnlUsd: number;
  dailyAveragePnlUsd: number;
  daysWithTrades: number;
  tradeCount: number;
  dayBasis: string;
};

export function DeskClient({ agentId }: { agentId: string }) {
  const router = useRouter();
  const { badgesFor } = useMarketplaceSandbox();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [mode, setMode] = useState<MetricMode>("paper");
  const [modeReady, setModeReady] = useState(false);
  const [outcomes, setOutcomes] = useState<TapeOutcome[]>([]);
  const [pnl, setPnl] = useState<PnlSummary | null>(null);
  const [bars, setBars] = useState<ChartBar[]>([]);
  const [markers, setMarkers] = useState<ChartMarker[]>([]);
  const [chartStatus, setChartStatus] = useState<string | null>(null);
  const [chartReason, setChartReason] = useState<string | null>(null);
  const [chartSource, setChartSource] = useState<string | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [symbol, setSymbol] = useState<string>("");
  const [timeframe, setTimeframe] = useState<string>("1h");
  const [botRunning, setBotRunning] = useState(false);
  const [runningCount, setRunningCount] = useState(0);
  const [maxConcurrent, setMaxConcurrent] = useState(20);
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progression, setProgression] = useState<AgentProgression | null>(null);
  const [progressionLoading, setProgressionLoading] = useState(false);

  const refreshCore = useCallback(async () => {
    const [a, w, bot] = await Promise.all([
      api<AgentDetail>(`/api/v1/agents/${agentId}`),
      api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace"),
      api<{
        bot: { status?: string } | null;
        runningCount?: number;
        maxConcurrent?: number;
      }>(`/api/v1/agents/${agentId}/bot`),
    ]);

    if (a.status === 404) {
      setMsg(errText(a.body.error) || "Not found");
      setAgent(null);
      return;
    }
    if (!a.ok) {
      setMsg(errText(a.body.error));
      return;
    }
    if (a.body.archivedAt) {
      router.replace(`/dashboard/legacies`);
      return;
    }

    const lane = w.ok ? workspaceLane(w.body.botMode) : "paper";
    setAgent(a.body);
    if (w.ok && !modeReady) {
      setMode(lane);
      setModeReady(true);
    }
    setTradingBudgetUsd(
      w.ok && typeof w.body.tradingBudgetUsd === "number" ? w.body.tradingBudgetUsd : null,
    );
    if (bot.ok) {
      setBotRunning(bot.body.bot?.status === "running");
      setRunningCount(bot.body.runningCount ?? 0);
      setMaxConcurrent(bot.body.maxConcurrent ?? 20);
    }

    const cfg = parseVersionConfig(a.body.activeVersion?.config);
    if (cfg?.symbols?.length) {
      setSymbol((prev) => (prev && cfg.symbols.includes(prev) ? prev : cfg.symbols[0]!));
      if (cfg.timeframes?.length) {
        setTimeframe((prev) =>
          cfg.timeframes.includes(prev as never) ? prev : (cfg.timeframes[0] as string),
        );
      }
    }
    if (a.body.progression) setProgression(a.body.progression);
    setMsg(null);
  }, [agentId, router, modeReady]);

  const refreshChart = useCallback(async () => {
    if (!symbol) return;
    setChartLoading(true);
    const tf = timeframe || "1h";
    const [ohlcv, marks] = await Promise.all([
      api<{ bars: ChartBar[]; status?: string; reason?: string | null; source?: string | null }>(
        `/api/v1/agents/${agentId}/ohlcv?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(tf)}&limit=120`,
      ),
      api<{ markers: ChartMarker[] }>(
        `/api/v1/agents/${agentId}/chart-markers?symbol=${encodeURIComponent(symbol)}&limit=40`,
      ),
    ]);
    if (ohlcv.ok) {
      setBars(ohlcv.body.bars ?? []);
      setChartStatus(ohlcv.body.status ?? (ohlcv.body.bars?.length ? "ok" : "empty"));
      setChartReason(ohlcv.body.reason ?? null);
      setChartSource(ohlcv.body.source ?? null);
    } else {
      // Do not keep showing old bars when the chart source fails.
      setBars([]);
      setChartStatus("unavailable");
      setChartReason("Real price data is unavailable right now.");
      setChartSource(null);
    }
    if (marks.ok) setMarkers(marks.body.markers ?? []);
    setChartLoading(false);
  }, [agentId, symbol, timeframe]);

  useEffect(() => {
    void refreshCore();
    const t = setInterval(() => void refreshCore(), 20_000);
    return () => clearInterval(t);
  }, [refreshCore]);

  useEffect(() => {
    void refreshChart();
    const t = setInterval(() => void refreshChart(), 15_000);
    return () => clearInterval(t);
  }, [refreshChart]);

  // Keep pnl summary + progression aligned with selected mode lane.
  useEffect(() => {
    void (async () => {
      setProgressionLoading(true);
      const [summary, tape, prog] = await Promise.all([
        api<PnlSummary>(
          `/api/v1/agents/${agentId}/pnl-summary?mode=${encodeURIComponent(mode)}`,
        ),
        api<{ outcomes: TapeOutcome[] }>(
          `/api/v1/agents/${agentId}/outcomes?mode=${encodeURIComponent(mode)}&limit=40`,
        ),
        api<{ progression: AgentProgression }>(
          `/api/v1/agents/${agentId}/progression?mode=${encodeURIComponent(mode)}`,
        ),
      ]);
      if (summary.ok) setPnl(summary.body);
      if (tape.ok) setOutcomes(tape.body.outcomes ?? []);
      if (prog.ok) setProgression(prog.body.progression);
      setProgressionLoading(false);
    })();
  }, [agentId, mode]);

  async function toggleRun() {
    const action = botRunning ? "stop" : "start";
    if (action === "start" && runningCount >= maxConcurrent) {
      setMsg(`At most ${maxConcurrent} quants can trade at once. Stop one first.`);
      return;
    }
    setBusy(true);
    const r = await api(`/api/v1/agents/${agentId}/bot`, { method: "POST", json: { action } });
    setBusy(false);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setBotRunning(action === "start");
    void refreshCore();
  }

  async function fire() {
    if (!agent) return;
    if (
      !window.confirm(`Fire “${agent.displayName}”? Moves to Wall of Legacies (recoverable).`)
    ) {
      return;
    }
    setBusy(true);
    const r = await api(`/api/v1/agents/${agentId}/fire`, { method: "POST", json: {} });
    setBusy(false);
    if (r.ok) {
      router.push("/dashboard/legacies");
      return;
    }
    setMsg(errText(r.body.error));
  }

  const config = parseVersionConfig(agent?.activeVersion?.config);
  const live = botRunning;
  const snap = agent ? snapshotForMode(agent.metrics, mode, "30d") : null;
  const symbols = config?.symbols ?? [];
  const timeframes = (config?.timeframes as string[] | undefined) ?? ["1h", "24h"];

  const chartMarkers = useMemo(
    () =>
      markers.map((m) => ({
        id: m.id,
        kind: m.kind,
        ts: m.ts,
        side: m.side,
        price: m.price,
        label: m.label,
      })),
    [markers],
  );

  if (!agent && !msg) {
    return (
      <TradingHqFrame><main className="ag-shell">
        <p className="muted">Loading desk…</p>
      </main></TradingHqFrame>
    );
  }

  if (!agent) {
    return (
      <TradingHqFrame><main className="ag-shell">
        <p className="bad">{msg ?? "Not found"}</p>
        <Link href="/dashboard/floor">← Floor</Link>
      </main></TradingHqFrame>
    );
  }

  return (
    <TradingHqFrame><main className="ag-shell desk-shell">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <Link href="/dashboard/floor" className="muted" style={{ fontSize: "0.85rem" }}>
            ← Floor
          </Link>
          <div className="quant-avatar-row" style={{ marginTop: "0.35rem" }}>
            <QuantAvatar
              id={agent.id}
              slug={agent.slug}
              name={agent.displayName}
              size={64}
              status={live ? "live" : "idle"}
            />
            <div>
              <h1 style={{ margin: 0 }}>
                {agent.displayName}{" "}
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
                {agent.activeVersion ? (
                  <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 400 }}>
                    {" "}
                    v{agent.activeVersion.version}
                  </span>
                ) : null}
              </h1>
              <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
                Live desk · chart, tape, decision strip
                {" · "}
                <Link href={`/dashboard/marketplace?agentId=${encodeURIComponent(agent.id)}`}>
                  Marketplace
                </Link>
              </p>
              <div style={{ marginTop: "0.35rem" }}>
                <LoadoutBadges badges={badgesFor(agent.id)} />
              </div>
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <button
            className="btn"
            type="button"
            disabled={busy || (!botRunning && runningCount >= maxConcurrent)}
            onClick={() => void toggleRun()}
          >
            {botRunning ? "Stop" : "Start"}
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => setSheetOpen(true)}
            disabled={!config || busy}
          >
            Modify
          </button>
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void fire()}>
            Fire
          </button>
          <Link className="btn btn-ghost" href={`/dashboard/mind-map?agentId=${agent.id}`}>
            Execution Trace
          </Link>
        </div>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <Coachmark
        storageKey={COACH_KEYS.desk}
        className="desk-coach"
        title="Watch the tape"
        body={
          botRunning
            ? "Fills appear on the tape as this quant trades. Use Why (decision chain) for the forensic mind-map — not the main floor path."
            : "Start this quant to see live fills. Chart markers and the decision strip explain entries; full mind-map stays under Why."
        }
        cta={botRunning ? undefined : "Start trading"}
        onCta={botRunning ? undefined : () => void toggleRun()}
      />

      <div style={{ marginTop: "1rem" }}>
        <PnlHeader
          mode={mode}
          modes={metricModes}
          onMode={setMode}
          snap={snap}
          summary={pnl}
        />
      </div>

      <div style={{ marginTop: "0.75rem" }}>
        <ProgressionPanel
          progression={progression}
          loading={progressionLoading}
          agentId={agent.id}
          loadoutBadges={badgesFor(agent.id)}
        />
      </div>

      <div className="row" style={{ marginTop: "0.75rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <label className="mm-filter-select">
          <span className="muted">Symbol</span>
          <select value={symbol} onChange={(e) => setSymbol(e.target.value)}>
            {symbols.length === 0 ? <option value="">—</option> : null}
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="mm-filter-select">
          <span className="muted">TF</span>
          <select value={timeframe} onChange={(e) => setTimeframe(e.target.value)}>
            {timeframes.map((tf) => (
              <option key={tf} value={tf}>
                {tf}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="desk-layout" style={{ marginTop: "0.75rem" }}>
        <PriceChart
          bars={bars}
          markers={chartMarkers}
          symbol={symbol || "—"}
          timeframe={timeframe}
          status={chartStatus}
          reason={chartReason}
          source={chartSource}
          loading={chartLoading}
        />
        <TradeTape agentId={agentId} mode={mode} initial={outcomes} />
      </div>

      <div style={{ marginTop: "1rem" }}>
        <DecisionStrip agentId={agentId} symbol={symbol || null} />
      </div>

      <AgentEditorSheet
        open={sheetOpen}
        initial={
          config
            ? {
                id: agent.id,
                displayName: agent.displayName,
                config,
                activeVersionId: agent.activeVersion?.id,
                isActive: agent.isActive,
              }
            : null
        }
        tradingBudgetUsd={tradingBudgetUsd}
        onClose={() => setSheetOpen(false)}
        onSaved={() => {
          void refreshCore();
          void refreshChart();
        }}
      />
    </main></TradingHqFrame>
  );
}
