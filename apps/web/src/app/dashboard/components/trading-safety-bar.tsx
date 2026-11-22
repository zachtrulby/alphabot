"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";

type WorkspaceSnap = {
  botMode: string;
  killSwitch?: boolean;
  gettingStartedCompleted?: boolean;
  tradingBudgetUsd?: number | null;
  lossLimitUsd?: number | null;
};

type BotSnap = {
  runningCount?: number;
  maxConcurrent?: number;
};

/**
 * Campus-era chrome: Paper / Kill / Bot status with kill toggle.
 * Paper stays the default lane; kill-on blocks trading with an inline CTA.
 */
export function TradingSafetyBar(props: { compact?: boolean; className?: string }) {
  const [ws, setWs] = useState<WorkspaceSnap | null>(null);
  const [runningCount, setRunningCount] = useState(0);
  const [maxConcurrent, setMaxConcurrent] = useState(20);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [w, b] = await Promise.all([
      api<WorkspaceSnap>("/api/v1/workspace"),
      api<BotSnap>("/api/v1/bot"),
    ]);
    if (w.ok) setWs(w.body);
    if (b.ok) {
      setRunningCount(b.body.runningCount ?? 0);
      setMaxConcurrent(b.body.maxConcurrent ?? 20);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function setKill(enabled: boolean) {
    setBusy(true);
    setMsg(null);
    const r = await api("/api/v1/kill-switch", {
      method: "POST",
      json: { enabled },
    });
    setBusy(false);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setMsg(enabled ? "Kill switch on — bots stopped; new orders blocked." : "Kill switch off — you can start paper trading.");
    await refresh();
  }

  const mode = ws?.botMode ?? "…";
  const modeLive = mode === "live_limited" || mode === "live_full";
  const killOn = Boolean(ws?.killSwitch);
  const botRunning = runningCount > 0;
  const showGuide = ws != null && ws.gettingStartedCompleted !== true;

  return (
    <div className={`safety-bar${props.compact ? " is-compact" : ""}${props.className ? ` ${props.className}` : ""}`}>
      <div className="safety-bar-chips" role="status" aria-label="Trading safety status">
        <span className={`safety-chip${modeLive ? " is-warn" : " is-ok"}`}>
          Mode · <strong>{modeLive ? "Live" : mode === "live_shadow" ? "Shadow" : "Paper"}</strong>
        </span>
        <span className={`safety-chip${killOn ? " is-danger" : " is-ok"}`}>
          Kill · <strong>{killOn ? "ON" : "off"}</strong>
        </span>
        <span className={`safety-chip${botRunning ? " is-live" : ""}`}>
          Bot · <strong>{botRunning ? `Running ${runningCount}/${maxConcurrent}` : "Stopped"}</strong>
        </span>
      </div>

      <div className="safety-bar-actions">
        {killOn ? (
          <button className="btn" type="button" disabled={busy} onClick={() => void setKill(false)}>
            Turn kill off to trade
          </button>
        ) : (
          <button className="btn btn-danger" type="button" disabled={busy} onClick={() => void setKill(true)}>
            Kill on
          </button>
        )}
        {showGuide ? (
          <Link className="btn btn-ghost" href="/dashboard/getting-started">
            Getting Started
          </Link>
        ) : null}
        <Link className="btn btn-ghost" href="/dashboard/floor">
          Floor · Hire
        </Link>
      </div>

      {msg ? <p className={killOn && !msg.includes("off") ? "warn" : "muted"} style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>{msg}</p> : null}
      {!props.compact ? (
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.8rem", maxWidth: "42rem" }}>
          Golden path: stay on <strong>Paper</strong> → turn kill <strong>off</strong> →{" "}
          <Link href="/dashboard/floor">Hire Basic</Link> on the Floor → Start trading. Live mode stays locked until
          Connect is ready and you confirm intent.
        </p>
      ) : null}
    </div>
  );
}
