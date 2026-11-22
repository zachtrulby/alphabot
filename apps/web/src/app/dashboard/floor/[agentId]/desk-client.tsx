"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  formatHitRate,
  formatUsd,
  metricModeLabel,
  metricModes,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../../gamified/agent-editor-sheet";
import { DashboardNav } from "../../dashboard-nav";

type AgentDetail = AgentSummary & {
  archivedAt?: string | null;
  metrics?: AgentSummary["metrics"];
};

type Outcome = {
  id: string;
  symbol: string;
  side: string;
  hit: boolean;
  pnlUsd: number;
  notionalUsd: number;
  resolvedAt: string;
  metricMode: string;
};

export function DeskClient({ agentId }: { agentId: string }) {
  const router = useRouter();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [mode, setMode] = useState<MetricMode>("paper");
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [botRunning, setBotRunning] = useState(false);
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [a, w, bot, tape] = await Promise.all([
      api<AgentDetail>(`/api/v1/agents/${agentId}`),
      api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace"),
      api<{ bot: { status?: string } | null }>("/api/v1/bot"),
      api<{ outcomes: Outcome[] }>(`/api/v1/agents/${agentId}/outcomes?limit=40`),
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
    setMode(lane);
    setTradingBudgetUsd(
      w.ok && typeof w.body.tradingBudgetUsd === "number" ? w.body.tradingBudgetUsd : null,
    );
    if (bot.ok) setBotRunning(bot.body.bot?.status === "running");
    if (tape.ok) setOutcomes(tape.body.outcomes ?? []);
    setMsg(null);
  }, [agentId, router]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function fire() {
    if (!agent) return;
    if (
      !window.confirm(
        `Fire “${agent.displayName}”? Moves to Wall of Legacies (recoverable).`,
      )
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
  const live = Boolean(botRunning && agent?.isActive);
  const snap = agent ? snapshotForMode(agent.metrics, mode, "30d") : null;

  if (!agent && !msg) {
    return (
      <main className="ag-shell">
        <p className="muted">Loading desk…</p>
      </main>
    );
  }

  if (!agent) {
    return (
      <main className="ag-shell">
        <p className="bad">{msg ?? "Not found"}</p>
        <Link href="/dashboard/floor">← Floor</Link>
      </main>
    );
  }

  return (
    <main className="ag-shell desk-shell">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <Link href="/dashboard/floor" className="muted" style={{ fontSize: "0.85rem" }}>
            ← Floor
          </Link>
          <h1 style={{ margin: "0.25rem 0 0" }}>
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
            Live desk · Phase 0 shell (chart in Phase 1)
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <DashboardNav includeHome={false} />
          <button
            className="btn"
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
            Decision chain
          </Link>
        </div>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>PnL &amp; metrics</h2>
          <div className="ar-tabs" role="tablist" aria-label="Mode lane">
            {metricModes.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                className={`ar-tab${mode === m ? " is-active" : ""}`}
                onClick={() => setMode(m)}
              >
                {metricModeLabel(m)}
              </button>
            ))}
          </div>
        </div>
        <div
          className="ag-mini-stats"
          style={{
            marginTop: "0.85rem",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
            gap: "0.75rem",
          }}
        >
          <div>
            <div className="muted">Hit-rate</div>
            <strong>
              {snap ? formatHitRate(snap.hitRate) : "—"}{" "}
              <span className="muted" style={{ fontWeight: 400 }}>
                n={snap?.decisionCount ?? 0}
              </span>
            </strong>
          </div>
          <div>
            <div className="muted">PnL total</div>
            <strong className={(snap?.profitUsd ?? 0) >= 0 ? "ok" : "bad"}>
              {snap ? formatUsd(snap.profitUsd) : "—"}
            </strong>
          </div>
          <div>
            <div className="muted">Profit volume</div>
            <strong>{snap ? formatUsd(snap.profitVolumeUsd) : "—"}</strong>
          </div>
          <div>
            <div className="muted">Score</div>
            <strong>{snap ? snap.score.toFixed(1) : "—"}</strong>
          </div>
        </div>
      </section>

      <div className="desk-layout" style={{ marginTop: "1rem" }}>
        <section className="card desk-chart-stub">
          <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Chart</h2>
          <p className="muted" style={{ marginBottom: 0 }}>
            Live price chart ships in Phase 1. For now, follow fills on the tape and open the decision chain for
            Market → Signal → Fill.
          </p>
          {config ? (
            <p className="muted" style={{ marginTop: "0.75rem", fontSize: "0.85rem" }}>
              Universe: {config.symbols.join(", ")}
            </p>
          ) : null}
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Trade tape</h2>
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              outcomes · refreshes
            </span>
          </div>
          {outcomes.length === 0 ? (
            <p className="muted" style={{ marginBottom: 0 }}>
              No fills yet for this quant. Start the bot from Connect, or run a tick on the mind map.
            </p>
          ) : (
            <table className="desk-tape" style={{ width: "100%", fontSize: "0.85rem", marginTop: "0.75rem", borderCollapse: "collapse" }}>
              <thead>
                <tr className="muted">
                  <th align="left">Time</th>
                  <th align="left">Trade</th>
                  <th align="right">PnL</th>
                  <th align="left">Mode</th>
                </tr>
              </thead>
              <tbody>
                {outcomes.map((o) => (
                  <tr key={o.id} style={{ borderTop: "1px solid var(--border)" }}>
                    <td>{new Date(o.resolvedAt).toLocaleString()}</td>
                    <td>
                      {o.side.toUpperCase()} {o.symbol}
                      <span className="muted"> · {formatUsd(o.notionalUsd)}</span>
                    </td>
                    <td align="right" className={o.pnlUsd >= 0 ? "ok" : "bad"}>
                      {formatUsd(o.pnlUsd)}
                      {o.hit ? "" : " · miss"}
                    </td>
                    <td className="muted">{o.metricMode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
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
          void refresh();
        }}
      />
    </main>
  );
}
