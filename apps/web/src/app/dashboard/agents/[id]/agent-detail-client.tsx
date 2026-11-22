"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  deriveTrophies,
  formatHitRate,
  formatUsd,
  metricModeLabel,
  metricModes,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  type AgentVersionSummary,
  type ArenaRow,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../../gamified/agent-editor-sheet";
import { ModeTrophyRow } from "../../gamified/mode-trophy-row";

type AgentDetail = AgentSummary & {
  versions?: AgentVersionSummary[];
  metrics?: AgentSummary["metrics"];
};

export function AgentDetailClient() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [mode, setMode] = useState<MetricMode>("paper");
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
  const [boards, setBoards] = useState<Partial<Record<MetricMode, ArenaRow[]>>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [a, w] = await Promise.all([
      api<AgentDetail>(`/api/v1/agents/${id}`),
      api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace"),
    ]);
    if (a.status === 404) {
      setMsg(errText(a.body.error) || "Not found or feature disabled");
      return;
    }
    if (!a.ok) {
      setMsg(errText(a.body.error));
      return;
    }
    const lane = w.ok ? workspaceLane(w.body.botMode) : "paper";
    setAgent(a.body);
    setMode(lane);
    setTradingBudgetUsd(
      w.ok && typeof w.body.tradingBudgetUsd === "number" ? w.body.tradingBudgetUsd : null,
    );
    setMsg(null);

    const lb = await api<{ rows: ArenaRow[] }>(`/api/v1/leaderboard?mode=${lane}&window=30d`);
    if (lb.ok) {
      setBoards((b) => ({ ...b, [lane]: lb.body.rows ?? [] }));
    }
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activateVersion(versionId: string) {
    const r = await api(`/api/v1/agents/${id}/versions/${versionId}/activate`, {
      method: "POST",
      json: {},
    });
    setMsg(r.ok ? "Activated" : errText(r.body.error));
    void refresh();
  }

  async function duplicate() {
    const r = await api<{ id: string; displayName?: string }>(`/api/v1/agents/${id}/clone`, {
      method: "POST",
      json: {},
    });
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setMsg(`Duplicated as ${r.body.displayName ?? "inactive copy"}`);
    router.push(`/dashboard/agents/${r.body.id}`);
  }

  const config = parseVersionConfig(agent?.activeVersion?.config);
  const versions = agent?.versions?.length
    ? agent.versions
    : agent?.activeVersion
      ? [agent.activeVersion]
      : [];

  if (!agent && !msg) {
    return (
      <main className="ag-shell">
        <p className="muted">Loading agent…</p>
      </main>
    );
  }

  if (!agent) {
    return (
      <main className="ag-shell">
        <p className="bad">{msg ?? "Not found"}</p>
        <Link href="/dashboard/agents">← Agents</Link>
      </main>
    );
  }

  const snap = snapshotForMode(agent.metrics, mode, "30d");
  const trophies = deriveTrophies(agent.id, boards);

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <Link href="/dashboard/agents" className="muted" style={{ fontSize: "0.85rem" }}>
            ← Agents
          </Link>
          <h1 style={{ margin: "0.25rem 0 0" }}>
            {agent.displayName}{" "}
            {agent.isActive ? <span className="ag-pill ag-pill--ok">Active</span> : null}
            {agent.activeVersion ? (
              <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 400 }}>
                {" "}
                v{agent.activeVersion.version}
              </span>
            ) : null}
          </h1>
          {agent.origin ? (
            <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
              {agent.origin}
            </p>
          ) : null}
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "center" }}>
          <ModeTrophyRow trophies={trophies} />
          <button
            className="btn"
            type="button"
            onClick={() => setSheetOpen(true)}
            disabled={!config}
          >
            Edit
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void duplicate()}>
            Duplicate
          </button>
          <Link className="btn btn-ghost" href={`/dashboard/mind-map?agentId=${agent.id}`}>
            Watch live
          </Link>
          <Link className="btn btn-ghost" href={`/dashboard/arena?highlight=${agent.id}`}>
            Arena
          </Link>
        </div>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Mode metrics</h2>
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
            <div className="muted">
              Profit{snap?.metricMode === "backtest" ? " (sim)" : ""}
            </div>
            <strong className={(snap?.profitUsd ?? 0) >= 0 ? "ok" : "bad"}>
              {snap ? formatUsd(snap.profitUsd) : "—"}
            </strong>
          </div>
          <div>
            <div className="muted">Profit volume</div>
            <strong>{snap ? formatUsd(snap.profitVolumeUsd) : "—"}</strong>
          </div>
          <div>
            <div className="muted">Composite score</div>
            <strong>{snap ? snap.score.toFixed(1) : "—"}</strong>
          </div>
        </div>
        <p className="muted" style={{ fontSize: "0.8rem", marginBottom: 0 }}>
          Lane: <strong>{metricModeLabel(mode)}</strong>
          {snap?.eligibility === "insufficient_samples" ? " · warming up" : null}
          {!snap ? " · no snapshot yet" : null}
        </p>
      </section>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Config</h2>
        {config ? (
          <div className="kv">
            <span className="muted">Symbols</span>
            <span>{config.symbols.join(", ")}</span>
            <span className="muted">Timeframes</span>
            <span>{config.timeframes.join(", ")}</span>
            <span className="muted">Max notional</span>
            <span>${config.maxNotionalUsd}</span>
            <span className="muted">Max daily orders</span>
            <span>{config.maxDailyOrders}</span>
            <span className="muted">Max drawdown</span>
            <span>{config.maxDrawdownPct}%</span>
          </div>
        ) : (
          <p className="muted">No active version config.</p>
        )}
      </section>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Versions</h2>
        {versions.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No versions yet.
          </p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {versions.map((v) => (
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
                    <span className="ag-pill ag-pill--ok">Active</span>
                  ) : null}
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {v.changeSummary ?? "—"}
                    {v.createdAt ? ` · ${new Date(v.createdAt).toLocaleString()}` : ""}
                    {v.createdBy ? ` · ${v.createdBy}` : ""}
                  </div>
                </div>
                {v.id !== agent.activeVersion?.id ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void activateVersion(v.id)}
                  >
                    Activate
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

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
        onSaved={(opts) => {
          void refresh();
          if (opts?.watch) router.push(`/dashboard/mind-map?agentId=${agent.id}`);
        }}
      />
    </main>
  );
}
