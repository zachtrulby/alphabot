"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { readWorkflow, workflowHref } from "@/lib/strategy-workflow";
import { api } from "@/lib/api-client";
import {
  type ArenaRow,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import { AgentChip } from "../gamified/agent-chip";
import { AgentEditorSheet } from "../gamified/agent-editor-sheet";
import { ArenaSnapshot } from "../gamified/arena-snapshot";
import type { StrategyProfile } from "@alphabot/core-domain";
import { MindMapCanvas } from "./canvas";
import { fillNotionalUsd, type CardRow } from "./card-view";
import type { EdgeRow } from "./layout-graph";
import { ReasoningDrawer } from "./reasoning-drawer";

type RunRow = {
  id: string;
  symbol: string | null;
  status: string;
  createdAt: string;
  cardCount: number;
  edgeCount: number;
  agentId?: string | null;
  agentVersionId?: string | null;
  agentDisplayName?: string | null;
  agentSlug?: string | null;
  version?: number | null;
};

type RunDetail = {
  metaJson?: { engine?: string; source?: string; scenario?: string; seed?: number; dataHash?: string };
  agentVersionId?: string;
  cards: CardRow[];
  edges: EdgeRow[];
  status?: string;
  symbol?: string | null;
  agentId?: string | null;
  agentDisplayName?: string | null;
  version?: number | null;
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

type Props = {
  initialRunId?: string | null;
  initialFocus?: string | null;
  initialAgentId?: string | null;
  initialSymbol?: string | null;
};

export function MindMapClient({
  initialRunId = null,
  initialFocus = null,
  initialAgentId = null,
  initialSymbol = null,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => { if (searchParams.get("workflow") === "1") setSelectedId(searchParams.get("runId")); }, [searchParams]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialRunId);
  const [focusId, setFocusId] = useState<string | null>(initialFocus);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const workflow = searchParams.get("workflow") === "1";
  const [live, setLive] = useState(!workflow);
  const [streamMode, setStreamMode] = useState<"sse" | "poll" | "off">("off");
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
  const [tradingBudgetUsd, setTradingBudgetUsd] = useState<number | null>(null);
  const [arenaMode, setArenaMode] = useState<MetricMode>("paper");
  const [arenaRow, setArenaRow] = useState<ArenaRow | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [filterActiveAgent, setFilterActiveAgent] = useState(Boolean(initialAgentId));
  const [symbolFilter, setSymbolFilter] = useState<string>(initialSymbol ?? "");
  const [allSymbols, setAllSymbols] = useState<string[]>([]);
  const urlAgentId = searchParams.get("agentId") ?? initialAgentId;

  const syncUrl = useCallback(
    (next: { runId?: string | null; focus?: string | null; agentId?: string | null; symbol?: string | null }) => {
      const params = new URLSearchParams(searchParams.toString());
      const setOrDel = (key: string, value: string | null | undefined) => {
        if (value) params.set(key, value);
        else params.delete(key);
      };
      if ("runId" in next) setOrDel("runId", next.runId);
      if ("focus" in next) setOrDel("focus", next.focus);
      if ("agentId" in next) setOrDel("agentId", next.agentId);
      if ("symbol" in next) setOrDel("symbol", next.symbol);
      const q = params.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const loadRuns = useCallback(async () => {
    const params = new URLSearchParams();
    const agentFilter = filterActiveAgent
      ? (urlAgentId || activeAgent?.id || null)
      : null;
    if (agentFilter) params.set("agentId", agentFilter);
    if (symbolFilter) params.set("symbol", symbolFilter);
    const qs = params.toString();
    const res = await fetch(`/api/v1/mind-map/runs${qs ? `?${qs}` : ""}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(j.error ?? "Failed to load runs");
      return;
    }
    const list: RunRow[] = j.runs ?? [];
    setRuns(list);
    if (!symbolFilter) {
      const syms = Array.from(
        new Set(list.map((r) => r.symbol).filter((s): s is string => Boolean(s))),
      ).sort();
      setAllSymbols(syms);
    }
  }, [filterActiveAgent, urlAgentId, activeAgent?.id, symbolFilter]);

  const applyDetailPayload = useCallback((runId: string, j: {
    cards?: CardRow[];
    edges?: EdgeRow[];
    run?: {
      metaJson?: RunDetail["metaJson"];
      agentVersionId?: string;
      status?: string;
      symbol?: string | null;
      agentId?: string | null;
      agentDisplayName?: string | null;
      version?: number | null;
    };
  }) => {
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
        agentId: j.run?.agentId,
        agentDisplayName: j.run?.agentDisplayName,
        version: j.run?.version,
        metaJson: j.run?.metaJson,
        agentVersionId: j.run?.agentVersionId,
      };
    });
    return cards;
  }, []);

  const loadDetail = useCallback(
    async (runId: string, opts?: { quiet?: boolean }) => {
      const res = await fetch(`/api/v1/mind-map/runs/${runId}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!opts?.quiet) setMsg(j.error ?? "Load failed");
        return null;
      }
      return applyDetailPayload(runId, j);
    },
    [applyDetailPayload],
  );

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
      api<{ botMode: string; tradingBudgetUsd: number | null }>("/api/v1/workspace"),
    ]);
    const lane = ws.ok ? workspaceLane(ws.body.botMode) : "paper";
    setArenaMode(lane);
    setTradingBudgetUsd(
      ws.ok && typeof ws.body.tradingBudgetUsd === "number" ? ws.body.tradingBudgetUsd : null,
    );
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
      if (urlAgentId === active.id || initialAgentId === active.id) {
        setFilterActiveAgent(true);
      }
    } else {
      setArenaRow(null);
    }
  }, [urlAgentId, initialAgentId]);

  useEffect(() => {
    void loadGamified();
  }, [loadGamified]);

  // Default: filter to the active agent once known (roadmap: per-bot canvas).
  useEffect(() => {
    if (!activeAgent) return;
    if (initialAgentId || urlAgentId) {
      setFilterActiveAgent(true);
      return;
    }
    setFilterActiveAgent(true);
  }, [activeAgent?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      primedRun.current = null;
      setFocusId(null);
      return;
    }
    primedRun.current = null;
    seenFills.current = new Set();
    void (async () => {
      const cards = await loadDetail(selectedId);
      if (cards) {
        for (const c of cards) {
          if (c.cardType === "PnLUpdate") seenFills.current.add(c.id);
        }
        if (focusId && !cards.some((c) => c.id === focusId)) {
          setFocusId(null);
        }
      }
      primedRun.current = selectedId;
    })();
  }, [selectedId, loadDetail]); // eslint-disable-line react-hooks/exhaustive-deps -- focus validated after load

  // Prefer SSE for the selected run; fall back to 2s poll.
  useEffect(() => {
    if (workflow || detail?.metaJson?.engine === "ux-001-synthetic" || !live || !selectedId) {
      setStreamMode("off");
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;
    let pollId: number | null = null;

    const startPoll = () => {
      setStreamMode("poll");
      pollId = window.setInterval(() => {
        void loadRuns();
        void loadDetail(selectedId, { quiet: true });
      }, 2000);
    };

    try {
      es = new EventSource(`/api/v1/mind-map/runs/${selectedId}/stream`);
      es.addEventListener("open", () => {
        if (!cancelled) setStreamMode("sse");
      });
      es.addEventListener("run", (ev) => {
        if (cancelled) return;
        try {
          const j = JSON.parse((ev as MessageEvent).data) as {
            cards?: CardRow[];
            edges?: EdgeRow[];
            run?: RunDetail & { id?: string };
          };
          applyDetailPayload(selectedId, j);
          void loadRuns();
        } catch {
          /* ignore malformed frames */
        }
      });
      es.onerror = () => {
        es?.close();
        es = null;
        if (!cancelled && !pollId) startPoll();
      };
      // Safety: if SSE never opens cleanly, poll after a short wait.
      window.setTimeout(() => {
        if (!cancelled && streamMode === "off" && !pollId) {
          // still waiting — keep SSE; runs list still refreshes via poll fallback on error only
        }
      }, 2500);
    } catch {
      startPoll();
    }

    // Always refresh the runs rail on an interval even under SSE.
    const runsPoll = window.setInterval(() => void loadRuns(), 4000);

    return () => {
      cancelled = true;
      es?.close();
      if (pollId) window.clearInterval(pollId);
      window.clearInterval(runsPoll);
    };
  }, [live, workflow, detail?.metaJson?.engine, selectedId, loadRuns, loadDetail, applyDetailPayload]); // eslint-disable-line react-hooks/exhaustive-deps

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

  function selectRun(runId: string) {
    setSelectedId(runId);
    setFocusId(null);
    syncUrl({
      runId,
      focus: null,
      agentId: filterActiveAgent ? (urlAgentId || activeAgent?.id || null) : null,
      symbol: symbolFilter || null,
    });
  }

  function selectFocus(cardId: string | null) {
    setFocusId(cardId);
    syncUrl({
      runId: selectedId,
      focus: cardId,
      agentId: filterActiveAgent ? (urlAgentId || activeAgent?.id || null) : null,
      symbol: symbolFilter || null,
    });
  }

  function toggleFilterActive(next: boolean) {
    setFilterActiveAgent(next);
    const agentId = next ? (activeAgent?.id ?? urlAgentId) : null;
    syncUrl({
      runId: selectedId,
      focus: focusId,
      agentId,
      symbol: symbolFilter || null,
    });
  }

  function changeSymbol(sym: string) {
    setSymbolFilter(sym);
    syncUrl({
      runId: selectedId,
      focus: focusId,
      agentId: filterActiveAgent ? (urlAgentId || activeAgent?.id || null) : null,
      symbol: sym || null,
    });
  }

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
  const focusCard = useMemo(
    () => detail?.cards.find((c) => c.id === focusId) ?? null,
    [detail, focusId],
  );

  const symbolOptions = useMemo(() => {
    if (symbolFilter && !allSymbols.includes(symbolFilter)) {
      return [...allSymbols, symbolFilter].sort();
    }
    return allSymbols;
  }, [allSymbols, symbolFilter]);

  if (workflow || detail?.metaJson?.engine === "ux-001-synthetic") {
    const synthetic = detail?.metaJson?.engine === "ux-001-synthetic";
    const context = { ...readWorkflow(searchParams), ...(synthetic ? { agentId: detail.agentId ?? undefined, versionId: detail.agentVersionId, runId: selectedId ?? undefined } : {}) };
    return <main style={{ maxWidth: 1200, margin: "2rem auto", padding: "0 1.25rem" }}>
      <DashboardNav />
      <h1>Decision Chain · saved evidence</h1>
      {msg && <p role="alert">{msg}</p>}
      {!selectedId ? <p>No experiment selected. <Link href={workflowHref("/ux-lab/experiments", context)}>Build an experiment</Link>.</p> : !detail ? <p role="status">Loading exact saved record…</p> : <>
        <p><strong>{synthetic ? "Synthetic simulation — no bot execution or broker order." : "Saved record — verify its source before interpreting outcomes."}</strong></p>
        <p>{detail.agentDisplayName} · v{detail.version} · {detail.metaJson?.scenario} · seed {detail.metaJson?.seed}</p>
        {synthetic && <p>The signal and policy are final-sample diagnostics. Model outcomes branch independently from generated inputs. No path-level trade replay or missing causal relationship is implied.</p>}
        <div className={`mm-layout${focusCard ? " mm-layout--drawer" : ""}`}><section className="card mm-canvas-panel"><h2>Exact saved input and decision records</h2><MindMapCanvas cards={detail.cards} edges={detail.edges} focusId={focusId} enteringIds={enteringIds} onSelectCard={selectFocus} /><div className="row">{detail.cards.map(c => <button className="btn btn-ghost" key={c.id} onClick={() => selectFocus(c.id)}>{c.cardType === "MarketSnapshot" ? "Inspect inputs" : c.cardType === "Signal" ? "Inspect decision" : c.cardType === "PolicyDecision" ? "Inspect policy" : "Inspect outcomes"}</button>)}</div></section>{focusCard && <ReasoningDrawer card={focusCard} onClose={() => selectFocus(null)} />}</div>
      </>}
    </main>;
  }

  return (
    <main style={{ maxWidth: 1200, margin: "2rem auto", padding: "0 1.25rem", position: "relative" }}>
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
              Decision chain
            </h1>
          </div>
          <DashboardNav />
        </div>

        <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
          Forensic “why” layer for a quant — open from a Live Desk. Follow each decision chain live,
          rate fills against the model, and feed outcomes back. Primary trading home is the Floor.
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
            title={live ? `Live · ${streamMode}` : "Paused"}
          >
            {live ? (
              <>
                <span className="mm-live-dot" style={{ marginRight: 8, verticalAlign: "middle" }} />
                Live following{streamMode === "sse" ? " · SSE" : streamMode === "poll" ? " · poll" : ""}
              </>
            ) : (
              "Live paused"
            )}
          </button>
        </div>

        <div className="row" style={{ gap: "0.5rem", marginBottom: "1rem", flexWrap: "wrap" }}>
          <button
            className="btn"
            type="button"
            onClick={() => void triggerTick()}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}
          >
            Run strategy tick
          </button>
          <label className="mm-filter-toggle">
            <input
              type="checkbox"
              checked={filterActiveAgent}
              onChange={(e) => toggleFilterActive(e.target.checked)}
              disabled={!activeAgent && !urlAgentId}
            />
            Active agent only
          </label>
          <label className="mm-filter-select">
            <span className="muted">Symbol</span>
            <select value={symbolFilter} onChange={(e) => changeSymbol(e.target.value)}>
              <option value="">All</option>
              {symbolOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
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

        <div className={`mm-layout${focusCard ? " mm-layout--drawer" : ""}`}>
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
                      onClick={() => selectRun(r.id)}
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
                      {r.agentDisplayName ? (
                        <div className="mm-run-agent">
                          {r.agentDisplayName}
                          {r.version != null ? ` · v${r.version}` : ""}
                        </div>
                      ) : null}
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

          <section className="card mm-canvas-panel" style={{ position: "relative" }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem", gap: "0.5rem", flexWrap: "wrap" }}>
              <h2 style={{ marginTop: 0, marginBottom: 0, fontSize: "1.05rem" }}>
                {selectedId
                  ? `Decision canvas${detail?.symbol ? ` · ${detail.symbol}` : ""}`
                  : "Decision canvas"}
              </h2>
              <div className="row" style={{ gap: "0.65rem", alignItems: "center" }}>
                {detail?.agentDisplayName ? (
                  <span className="muted" style={{ fontSize: "0.8rem" }}>
                    {detail.agentDisplayName}
                    {detail.version != null ? ` · v${detail.version}` : ""}
                  </span>
                ) : null}
                {detail?.status ? (
                  <span className="muted" style={{ fontSize: "0.8rem" }}>
                    {detail.status}
                  </span>
                ) : null}
              </div>
            </div>

            {!selectedId ? (
              <p className="muted">Select a run to follow the bot’s reasoning and fills in real time.</p>
            ) : !detail ? (
              <p className="muted">Loading decision canvas…</p>
            ) : (
              <>
                <div className="mm-pipeline" style={{ marginBottom: "0.85rem" }}>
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

                {detail.cards.length === 0 ? (
                  <p className="muted">This run has no cards yet — keep live following on.</p>
                ) : (
                  <MindMapCanvas
                    cards={detail.cards}
                    edges={detail.edges}
                    focusId={focusId}
                    enteringIds={enteringIds}
                    onSelectCard={selectFocus}
                  />
                )}
              </>
            )}
          </section>

          {focusCard ? <ReasoningDrawer card={focusCard} onClose={() => selectFocus(null)} /> : null}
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
        activeAgent={
          activeAgent
            ? {
                id: activeAgent.id,
                displayName: activeAgent.displayName,
                config: activeAgent.config,
              }
            : null
        }
        tradingBudgetUsd={tradingBudgetUsd}
        onClose={() => setSheetOpen(false)}
        onSaved={() => void loadGamified()}
      />
    </main>
  );
}
