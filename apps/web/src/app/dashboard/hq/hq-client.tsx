"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  eventsVisibleAt,
  generateSyntheticHqSession,
  HQ_REPLAY_SPEEDS,
  replayDurationMs,
  stepReplayIndex,
  type HqEvent,
  type HqReplaySpeed,
} from "@alphabot/core-domain";
import { api } from "@/lib/api-client";
import { DashboardNav } from "../dashboard-nav";
import { TradingSafetyBar } from "../components/trading-safety-bar";
import { HqEventQueue } from "./components/hq-event-queue";
import { HqTraceInspector } from "./components/hq-trace-inspector";
import { HqAnimation } from "./components/hq-animation";
import { HqSimControls } from "./components/hq-sim-controls";

type ViewMode = "live" | "sim";

export function HqClient() {
  const [viewMode, setViewMode] = useState<ViewMode>("sim");
  const [liveEvents, setLiveEvents] = useState<HqEvent[]>([]);
  const [simEvents, setSimEvents] = useState<HqEvent[]>([]);
  const [botMode, setBotMode] = useState("paper");
  const [msg, setMsg] = useState<string | null>(null);
  const [latestSeq, setLatestSeq] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<HqReplaySpeed>(1);
  const [atMs, setAtMs] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const loadBuiltin = useCallback(() => {
    const { events } = generateSyntheticHqSession({ seed: 42, sessionId: "builtin-42" });
    setSimEvents(events);
    setAtMs(0);
    setPlaying(true);
    setMsg(null);
  }, []);

  const loadNewSeed = useCallback(async () => {
    const seed = Math.floor(Math.random() * 10_000);
    const res = await api<{
      events?: HqEvent[];
      error?: unknown;
      session?: { id: string };
    }>("/api/v1/hq/sim", { method: "POST", json: { seed, persist: false } });
    if (!res.ok || !res.body.events) {
      // Client-side fallback so Sim Lab always works offline of DB.
      const { events } = generateSyntheticHqSession({ seed, sessionId: `ephemeral-${seed}` });
      setSimEvents(events);
      setAtMs(0);
      setPlaying(true);
      setMsg("Loaded local synthetic session (API unavailable).");
      return;
    }
    setSimEvents(res.body.events);
    setAtMs(0);
    setPlaying(true);
    setMsg(null);
  }, []);

  const refreshLiveHistory = useCallback(async () => {
    const res = await api<{
      events?: HqEvent[];
      latestSeq?: number;
      botMode?: string;
      error?: unknown;
    }>("/api/v1/hq/events?liveOnly=1&limit=200");
    if (res.status === 404) {
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    if (!res.ok) {
      setMsg(typeof res.body.error === "string" ? res.body.error : "HQ events unavailable");
      return;
    }
    setLiveEvents(res.body.events ?? []);
    setLatestSeq(res.body.latestSeq ?? 0);
    if (res.body.botMode) setBotMode(res.body.botMode);
    setMsg(null);
  }, []);

  useEffect(() => {
    loadBuiltin();
  }, [loadBuiltin]);

  useEffect(() => {
    if (viewMode !== "live") {
      esRef.current?.close();
      esRef.current = null;
      return;
    }
    void refreshLiveHistory();
    const es = new EventSource("/api/v1/hq/events/stream?liveOnly=1");
    esRef.current = es;
    es.addEventListener("meta", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { botMode?: string };
        if (data.botMode) setBotMode(data.botMode);
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("hq", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          events?: HqEvent[];
          latestSeq?: number;
          botMode?: string;
        };
        if (data.botMode) setBotMode(data.botMode);
        if (data.events?.length) {
          setLiveEvents((prev) => {
            const map = new Map(prev.map((e) => [e.id, e]));
            for (const e of data.events!) map.set(e.id, e);
            return [...map.values()].sort((a, b) => a.seq - b.seq).slice(-400);
          });
        }
        if (data.latestSeq != null) setLatestSeq(data.latestSeq);
      } catch {
        /* ignore */
      }
    });
    es.onerror = () => {
      es.close();
      esRef.current = null;
      // Poll fallback like TradeTape.
      void refreshLiveHistory();
    };
    const poll = setInterval(() => {
      if (!esRef.current) void refreshLiveHistory();
    }, 4000);
    return () => {
      clearInterval(poll);
      es.close();
      esRef.current = null;
    };
  }, [viewMode, refreshLiveHistory]);

  // Simulation Lab clock
  useEffect(() => {
    if (viewMode !== "sim" || !playing || reducedMotion) return;
    const duration = replayDurationMs(simEvents);
    if (duration <= 0) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) * speed;
      last = now;
      setAtMs((prev) => {
        const next = prev + dt;
        if (next >= duration) {
          setPlaying(false);
          return duration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [viewMode, playing, speed, simEvents, reducedMotion]);

  const visibleSim = useMemo(() => eventsVisibleAt(simEvents, atMs), [simEvents, atMs]);
  const displayEvents = viewMode === "live" ? liveEvents : visibleSim;
  const liveBanner = botMode.startsWith("live") ? "live_trade_api" : "paper";

  const onStep = (delta: number) => {
    setPlaying(false);
    if (simEvents.length === 0) return;
    const idx = stepReplayIndex(
      simEvents,
      Math.max(
        0,
        visibleSim.length - 1,
      ),
      delta,
    );
    const t0 = Date.parse(simEvents[0]!.createdAt);
    setAtMs(Date.parse(simEvents[idx]!.createdAt) - t0);
  };

  return (
    <main className={`hq-shell${viewMode === "sim" ? " hq-shell--sim" : " hq-shell--live"}`}>
      <header className="hq-header">
        <div>
          <p className="campus-kicker">Alphabot · Trading HQ</p>
          <h1 className="campus-display">HQ Live & Simulation Lab</h1>
          <p className="campus-lede muted">
            Watch the event bus, decision traces, and room handoffs. Simulation Lab drives the same
            dashboard over paper/synthetic runs — Live Trade API stays gated by Connect readiness.
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
          <DashboardNav />
          <Link className="btn btn-ghost" href="/dashboard/campus">
            ← Campus
          </Link>
        </div>
      </header>

      <TradingSafetyBar className="campus-safety" />

      <div
        className={`hq-mode-banner${viewMode === "sim" ? " is-sim" : liveBanner === "live_trade_api" ? " is-live" : " is-paper"}`}
        role="status"
      >
        {viewMode === "sim" ? (
          <>
            <strong>Simulation Lab / Paper</strong>
            <span>Deterministic replay · no live broker keys · cannot place real orders</span>
          </>
        ) : liveBanner === "live_trade_api" ? (
          <>
            <strong>Live Trade API</strong>
            <span>
              Workspace mode {botMode} · LIVE_BROKER readiness still enforced on the execution path
            </span>
          </>
        ) : (
          <>
            <strong>Live HQ · Paper lane</strong>
            <span>Observing paper/workspace events · not Simulation Lab playback</span>
          </>
        )}
      </div>

      <div className="hq-mode-toggle view-toggle" role="tablist" aria-label="HQ view mode">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "live"}
          className={`view-toggle-btn${viewMode === "live" ? " is-active" : ""}`}
          onClick={() => setViewMode("live")}
        >
          Live HQ
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "sim"}
          className={`view-toggle-btn${viewMode === "sim" ? " is-active" : ""}`}
          onClick={() => setViewMode("sim")}
        >
          Simulation Lab
        </button>
      </div>

      {msg ? <p className="warn">{msg}</p> : null}

      {viewMode === "sim" ? (
        <HqSimControls
          events={simEvents}
          playing={playing}
          speed={speed}
          atMs={atMs}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onStep={onStep}
          onSpeed={(s) => {
            if ((HQ_REPLAY_SPEEDS as readonly number[]).includes(s)) setSpeed(s);
          }}
          onScrub={(ms) => {
            setPlaying(false);
            setAtMs(ms);
          }}
          onLoadBuiltin={loadBuiltin}
          onGenerate={() => void loadNewSeed()}
        />
      ) : (
        <p className="hq-live-meta muted">
          Streaming HQ bus · latest seq {latestSeq} · {liveEvents.length} events in window
          {liveEvents.length === 0
            ? " — hire a paper quant on the Floor or open Simulation Lab for an instant demo."
            : ""}
        </p>
      )}

      <div className="hq-grid">
        <HqAnimation events={displayEvents} reducedMotion={reducedMotion} />
        <HqEventQueue events={displayEvents} />
        <HqTraceInspector events={displayEvents} />
      </div>
    </main>
  );
}
