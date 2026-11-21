"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import {
  type ArenaRow,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentChip } from "../gamified/agent-chip";
import { AgentEditorSheet } from "../gamified/agent-editor-sheet";
import { ArenaSnapshot } from "../gamified/arena-snapshot";
import type { StrategyProfile } from "@alphabot/core-domain";
import { CardView, fillNotionalUsd, type CardRow } from "./card-view";

type RunRow = {
  id: string;
  symbol: string | null;
  status: string;
  createdAt: string;
  cardCount: number;
  edgeCount: number;
};

type EdgeRow = {
  id: string;
  fromCardId: string;
  toCardId: string;
  kind: string;
  label: string | null;
  weight: number | null;
};

type FillBurst = {
  id: string;
  label: string;
  left: string;
  top: string;
};

const PIPELINE = [
  { key: "MarketSnapshot", label: "Market" },
  { key: "FeatureVector", label: "Features" },
  { key: "Signal", label: "Signal" },
  { key: "PolicyDecision", label: "Policy" },
  { key: "OrderIntent", label: "Order" },
  { key: "VenueResponse", label: "Venue" },
  { key: "PnLUpdate", label: "Fill" },
] as const;

function formatUsd(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function stageState(types: Set<string>, key: string): "done" | "current" | "idle" {
  if (!types.has(key)) {
    const idx = PIPELINE.findIndex((s) => s.key === key);
    const anyLater = PIPELINE.slice(idx + 1).some((s) => types.has(s.key));
    return anyLater ? "done" : "idle";
  }
  const idx = PIPELINE.findIndex((s) => s.key === key);
  const later = PIPELINE.slice(idx + 1).some((s) => types.has(s.key));
  return later ? "done" : "current";
}

export function MindMapClient() {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    cards: CardRow[];
    edges: EdgeRow[];
    status?: string;
    symbol?: string | null;
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [bursts, setBursts] = useState<FillBurst[]>([]);
  const [enteringIds, setEnteringIds] = useState<Set<string>>(new Set());
  const seenFills = useRef<Set<string>>(new Set());
  const primedRun = useRef<string | null>(null);
  const [activeAgent, setActiveAgent] = useState<{
    id: string;
    displayName: string;
    config: StrategyProfile;
    activeVersionId: string;
    isActive: boolean;
  } | null>(null);
  const [arenaMode, setArenaMode] = useState<MetricMode>("paper");
  const [arenaRow, setArenaRow] = useState<ArenaRow | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const loadRuns = useCallback(async () => {
    const res = await fetch("/api/v1/mind-map/runs");
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(j.error ?? "Failed to load runs");
      return;
    }
    setRuns(j.runs ?? []);
  }, []);

  const loadDetail = useCallback(async (runId: string, opts?: { quiet?: boolean }) => {
    const res = await fetch(`/api/v1/mind-map/runs/${runId}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (!opts?.quiet) setMsg(j.error ?? "Load failed");
      return null;
    }
    const cards: CardRow[] = j.cards ?? [];
    setDetail((prev) => {
      if (prev && primedRun.current === runId) {
        const prevIds = new Set(prev.cards.map((c) => c.id));
        const fresh = cards.filter((c) => !prevIds.has(c.id)).map((c) => c.id);
        if (fresh.length) {
          queueMicrotask(() => {
            setEnteringIds((s) => {
              const n = new Set(s);
              for (const id of fresh) n.add(id);
              return n;
            });
            window.setTimeout(() => {
              setEnteringIds((s) => {
                const n = new Set(s);
                for (const id of fresh) n.delete(id);
                return n;
              });
            }, 500);
          });
        }
      }
      return {
        cards,
        edges: j.edges ?? [],
        status: j.run?.status,
        symbol: j.run?.symbol,
      };
    });
    return cards;
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const loadGamified = useCallback(async () => {
    const [agents, ws] = await Promise.all([
      api<{
        agents: {
          id: string;
          displayName: string;
          isActive: boolean;
          activeVersion: { id: string; config: StrategyProfile } | null;
        }[];
      }>("/api/v1/agents"),
      api<{ botMode: string }>("/api/v1/workspace"),
    ]);
    const lane = ws.ok ? workspaceLane(ws.body.botMode) : "paper";
    setArenaMode(lane);
    if (!agents.ok) {
      setActiveAgent(null);
      setArenaRow(null);
      return;
    }
    const active = (agents.body.agents ?? []).find((a) => a.isActive) ?? null;
    const cfg = active?.activeVersion?.config;
    setActiveAgent(
      active && cfg && active.activeVersion
        ? {
            id: active.id,
            displayName: active.displayName,
            config: cfg,
            activeVersionId: active.activeVersion.id,
            isActive: true,
          }
        : null,
    );
    if (active) {
      const lb = await api<{ rows: ArenaRow[] }>(`/api/v1/leaderboard?mode=${lane}&window=30d`);
      if (lb.ok) {
        setArenaRow((lb.body.rows ?? []).find((r) => r.agentId === active.id) ?? null);
      }
    } else {
      setArenaRow(null);
    }
  }, []);

  useEffect(() => {
    void loadGamified();
  }, [loadGamified]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      primedRun.current = null;
      return;
    }
    primedRun.current = null;
    seenFills.current = new Set();
    void (async () => {
      const cards = await loadDetail(selectedId);
      // Seed existing fills so only *new* fills after watch starts animate.
      if (cards) {
        for (const c of cards) {
          if (c.cardType === "PnLUpdate") seenFills.current.add(c.id);
        }
      }
      primedRun.current = selectedId;
    })();
  }, [selectedId, loadDetail]);

  // Live poll: refresh runs + selected run so fills appear as the worker appends cards.
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => {
      void loadRuns();
      if (selectedId) void loadDetail(selectedId, { quiet: true });
    }, 2000);
    return () => window.clearInterval(id);
  }, [live, selectedId, loadRuns, loadDetail]);

  // Animate +amount when a new PnLUpdate lands on the watched run.
  useEffect(() => {
    if (!detail || !selectedId || primedRun.current !== selectedId) return;
    for (const card of detail.cards) {
      if (card.cardType !== "PnLUpdate") continue;
      if (seenFills.current.has(card.id)) continue;
      seenFills.current.add(card.id);
      const notional = fillNotionalUsd(card);
      if (notional == null || notional <= 0) continue;
      const burstId = `${card.id}-${Date.now()}`;
      const left = `${12 + Math.random() * 56}%`;
      const top = `${18 + Math.random() * 40}%`;
      setBursts((b) => [...b, { id: burstId, label: `+$${formatUsd(notional)}`, left, top }]);
      window.setTimeout(() => {
        setBursts((b) => b.filter((x) => x.id !== burstId));
      }, 1900);
    }
  }, [detail, selectedId]);

  async function triggerTick() {
    setMsg(null);
    setLive(true);
    const res = await fetch("/api/v1/mind-map/tick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Tick queued · job ${j.jobId}` : (j.error ?? "Queue failed"));
    setTimeout(() => void loadRuns(), 800);
  }

  const typeSet = useMemo(() => new Set(detail?.cards.map((c) => c.cardType) ?? []), [detail]);
  const fillCards = useMemo(
    () => detail?.cards.filter((c) => c.cardType === "PnLUpdate") ?? [],
    [detail],
  );
  const sessionNotional = useMemo(
    () =>
      fillCards.reduce((sum, c) => {
        const n = fillNotionalUsd(c);
        return sum + (n ?? 0);
      }, 0),
    [fillCards],
  );

  return (
    <main style={{ maxWidth: 1100, margin: "2rem auto", padding: "0 1.25rem", position: "relative" }}>
      <div
        aria-hidden
        style={{
          position: "absolute",
          inset: "-2rem -1rem auto",
          height: 220,
          background:
            "radial-gradient(ellipse 70% 80% at 15% 0%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 70%), radial-gradient(ellipse 50% 60% at 85% 10%, color-mix(in srgb, var(--ok) 12%, transparent), transparent 65%)",
          pointerEvents: "none",
          zIndex: 0,
        }}
      />

      <div style={{ position: "relative", zIndex: 1 }}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
          <div>
            <p
              className="muted"
              style={{
                margin: 0,
                fontSize: "0.72rem",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
              }}
            >
              Alphabot · algorithmic trading
            </p>
            <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
              Strategy mind map
            </h1>
          </div>
          <div className="row" style={{ gap: "0.5rem" }}>
            <Link className="btn btn-ghost" href="/dashboard/agents">
              Agents
            </Link>
            <Link className="btn btn-ghost" href="/dashboard/arena">
              Arena
            </Link>
            <Link className="btn btn-ghost" href="/dashboard">
              ← Dashboard
            </Link>
          </div>
        </div>

        <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
          Build custom trading strategy bots at scale. Follow each decision chain live, rate fills
          objectively against your model, and feed outcomes back so the bot can improve.
        </p>

        <div className="row" style={{ justifyContent: "space-between", alignItems: "stretch", gap: "0.75rem", marginBottom: "0.35rem" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <AgentChip
              name={activeAgent?.displayName ?? null}
              isActive={Boolean(activeAgent)}
              onEdit={() => setSheetOpen(true)}
            />
          </div>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => setLive((v) => !v)}
            style={{
              alignSelf: "center",
              borderColor: live ? "color-mix(in srgb, var(--ok) 50%, var(--border))" : undefined,
            }}
          >
            {live ? (
              <>
                <span className="mm-live-dot" style={{ marginRight: 8, verticalAlign: "middle" }} />
                Live following
              </>
            ) : (
              "Live paused"
            )}
          </button>
        </div>

        <div className="row" style={{ gap: "0.5rem", marginBottom: "1rem" }}>
          <button
            className="btn"
            type="button"
            onClick={() => void triggerTick()}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}
          >
            Run strategy tick
          </button>
        </div>

        {msg ? (
          <p style={{ color: "var(--ok)", marginTop: 0 }} className="muted">
            {msg}
          </p>
        ) : null}

        <section
          className="card"
          style={{
            marginBottom: "1rem",
            background:
              "linear-gradient(120deg, color-mix(in srgb, var(--panel) 88%, #0b1018), var(--panel))",
            position: "relative",
            overflow: "hidden",
            minHeight: 72,
          }}
        >
          {bursts.map((b) => (
            <span key={b.id} className="mm-fill-burst" style={{ left: b.left, top: b.top, fontSize: "1.35rem" }}>
              {b.label}
            </span>
          ))}
          <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <div
                className="muted"
                style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase" }}
              >
                Live fills
              </div>
              <div style={{ fontSize: "0.95rem", marginTop: "0.15rem" }}>
                {fillCards.length === 0
                  ? "Waiting for the bot to secure a trade…"
                  : `${fillCards.length} fill${fillCards.length === 1 ? "" : "s"} on this run`}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="muted" style={{ fontSize: "0.72rem" }}>
                Notional secured
              </div>
              <div className="mm-amount ok" style={{ fontSize: "1.45rem" }}>
                {sessionNotional > 0 ? `+$${formatUsd(sessionNotional)}` : "$0.00"}
              </div>
            </div>
          </div>
        </section>

        <ArenaSnapshot
          mode={arenaMode}
          row={arenaRow}
          cold={!arenaRow || arenaRow.rank == null}
          onQueueTick={() => void triggerTick()}
        />

        <div className="mm-layout">
          <section className="card" style={{ padding: "0.85rem" }}>
            <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Strategy runs</h2>
            <p className="muted" style={{ marginTop: 0, fontSize: "0.8rem" }}>
              One run = one symbol tick through signal → policy → execution.
            </p>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {runs.map((r) => {
                const selected = selectedId === r.id;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`mm-run-btn${selected ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <div className="row" style={{ justifyContent: "space-between", marginBottom: 2 }}>
                        <strong style={{ fontSize: "0.95rem" }}>{r.symbol ?? "—"}</strong>
                        <span
                          className="muted"
                          style={{
                            fontSize: "0.7rem",
                            textTransform: "uppercase",
                            letterSpacing: "0.04em",
                          }}
                        >
                          {r.status}
                        </span>
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                        {new Date(r.createdAt).toLocaleString()}
                      </div>
                      <div style={{ fontSize: "0.78rem", marginTop: 2 }}>
                        {r.cardCount} steps · {r.edgeCount} links
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            {runs.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.85rem" }}>
                No runs yet. Queue a strategy tick to watch the first decision chain.
              </p>
            ) : null}
          </section>

          <section className="card" style={{ position: "relative" }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
              <h2 style={{ marginTop: 0, marginBottom: 0, fontSize: "1.05rem" }}>
                {selectedId
                  ? `Decision chain${detail?.symbol ? ` · ${detail.symbol}` : ""}`
                  : "Decision chain"}
              </h2>
              {detail?.status ? (
                <span className="muted" style={{ fontSize: "0.8rem" }}>
                  {detail.status}
                </span>
              ) : null}
            </div>

            {!selectedId ? (
              <p className="muted">Select a run to follow the bot’s reasoning and fills in real time.</p>
            ) : !detail ? (
              <p className="muted">Loading decision chain…</p>
            ) : (
              <>
                <div className="mm-pipeline" style={{ marginBottom: "1rem" }}>
                  {PIPELINE.map((step, i) => {
                    const st = stageState(typeSet, step.key);
                    return (
                      <span key={step.key} style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        {i > 0 ? <span className="mm-pipeline-arrow">→</span> : null}
                        <span
                          className={`mm-pipeline-step${st === "done" ? " is-done" : ""}${
                            st === "current" ? " is-current mm-stage-active" : ""
                          }`}
                        >
                          {step.label}
                        </span>
                      </span>
                    );
                  })}
                </div>

                {detail.edges.length > 0 ? (
                  <details style={{ marginBottom: "0.85rem" }}>
                    <summary className="muted" style={{ fontSize: "0.8rem", cursor: "pointer" }}>
                      Causal transitions ({detail.edges.length})
                    </summary>
                    <ul style={{ paddingLeft: "1.1rem", margin: "0.4rem 0 0", fontSize: "0.85rem" }}>
                      {detail.edges.map((e) => {
                        const from =
                          detail.cards.find((c) => c.id === e.fromCardId)?.title ?? e.fromCardId.slice(0, 8);
                        const to =
                          detail.cards.find((c) => c.id === e.toCardId)?.title ?? e.toCardId.slice(0, 8);
                        return (
                          <li key={e.id} style={{ marginBottom: "0.2rem" }}>
                            <span className="muted">{e.kind}</span> · {from} → {to}
                            {e.label ? ` (${e.label})` : ""}
                            {e.weight != null ? ` · p=${e.weight}` : ""}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                ) : null}

                <div className="mm-chain">
                  {detail.cards.map((c, i) => (
                    <div key={c.id}>
                      {i > 0 ? <div className="mm-chain-connector" aria-hidden /> : null}
                      <CardView
                        card={c}
                        enter={enteringIds.has(c.id)}
                        emphasize={c.cardType === "PnLUpdate" && enteringIds.has(c.id)}
                      />
                    </div>
                  ))}
                </div>
                {detail.cards.length === 0 ? (
                  <p className="muted">This run has no cards yet — keep live following on.</p>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>

      <AgentEditorSheet
        open={sheetOpen}
        initial={
          activeAgent
            ? {
                id: activeAgent.id,
                displayName: activeAgent.displayName,
                config: activeAgent.config,
                activeVersionId: activeAgent.activeVersionId,
                isActive: activeAgent.isActive,
              }
            : null
        }
        onClose={() => setSheetOpen(false)}
        onSaved={() => void loadGamified()}
      />
    </main>
  );
}
