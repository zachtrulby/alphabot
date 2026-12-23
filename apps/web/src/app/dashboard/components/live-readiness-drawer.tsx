"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { resetDay1State } from "@/lib/day1-onboarding";
import {
  countPreflightGates,
  liveReadinessPillLabel,
  type LiveReadinessLite,
} from "@/lib/path-to-first-live-trade";

type WorkspaceSnap = {
  workspaceId: string;
  botMode: string;
  killSwitch?: boolean;
  tradingBudgetUsd?: number | null;
  lossLimitUsd?: number | null;
  liveReadiness?: LiveReadinessLite;
};

type BotSnap = {
  runningCount?: number;
  maxConcurrent?: number;
};

export function LiveReadinessDrawer(props: {
  open: boolean;
  onClose: () => void;
  onReplayDay1?: () => void;
}) {
  const [ws, setWs] = useState<WorkspaceSnap | null>(null);
  const [runningCount, setRunningCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [w, b] = await Promise.all([
      api<WorkspaceSnap>("/api/v1/workspace"),
      api<BotSnap>("/api/v1/bot"),
    ]);
    if (w.ok) setWs(w.body);
    if (b.ok) setRunningCount(b.body.runningCount ?? 0);
  }, []);

  useEffect(() => {
    if (!props.open) return;
    void refresh();
  }, [props.open, refresh]);

  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.open, props.onClose]);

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
    setMsg(enabled ? "Kill switch on — bots stopped." : "Kill switch off.");
    await refresh();
  }

  function replayDay1() {
    if (!ws?.workspaceId) return;
    if (
      !window.confirm(
        "Replay Day-1 Onboarding? This resets local Day-1 progress for this workspace (not broker or live guards).",
      )
    ) {
      return;
    }
    resetDay1State(ws.workspaceId);
    props.onReplayDay1?.();
    props.onClose();
  }

  if (!props.open) return null;

  const killOn = Boolean(ws?.killSwitch);
  const readiness = ws?.liveReadiness ?? null;
  const { passed, total } = countPreflightGates(readiness);
  const modeLive = ws?.botMode === "live_limited" || ws?.botMode === "live_full";
  const brokerItem = readiness?.items.find((i) => i.code === "BROKER" || i.code === "LIVE_BROKER");
  const marketItem = readiness?.items.find((i) => i.code === "MARKET_DATA");
  const lossItem = readiness?.items.find((i) => i.code === "LOSS_LIMIT");

  return (
    <div className="lr-drawer-root" role="presentation">
      <button
        type="button"
        className="lr-drawer-backdrop"
        aria-label="Close live readiness"
        onClick={props.onClose}
      />
      <aside className="lr-drawer" role="dialog" aria-modal="true" aria-labelledby="lr-drawer-title">
        <div className="lr-drawer-head">
          <div>
            <p className="ag-kicker" style={{ margin: 0 }}>
              Live readiness
            </p>
            <h2 id="lr-drawer-title" style={{ margin: "0.2rem 0 0", fontSize: "1.25rem" }}>
              {liveReadinessPillLabel({
                botMode: ws?.botMode,
                killSwitch: killOn,
                liveReadiness: readiness,
              })}
            </h2>
          </div>
          <button className="btn btn-ghost" type="button" onClick={props.onClose}>
            Close
          </button>
        </div>

        <p className="muted" style={{ margin: "0.5rem 0 1rem", fontSize: "0.85rem" }}>
          Webull connection runs in parallel — non-blocking. Live guards and live-preflight stay
          untouched.
        </p>

        <ul className="lr-drawer-list">
          <li>
            <strong>Broker (Webull)</strong>
            <span className={brokerItem?.ok ? "ok" : "muted"}>
              {brokerItem?.ok ? "Connected" : brokerItem?.detail ?? "Not validated yet"}
            </span>
          </li>
          <li>
            <strong>Clean market data</strong>
            <span className={marketItem?.ok ? "ok" : "muted"}>
              {marketItem?.ok ? "Validated feed" : marketItem?.detail ?? "Pending"}
            </span>
          </li>
          <li>
            <strong>Hard loss caps</strong>
            <span className={lossItem?.ok || (ws?.lossLimitUsd != null) ? "ok" : "muted"}>
              {ws?.lossLimitUsd != null
                ? `Loss limit $${Number(ws.lossLimitUsd).toFixed(0)}`
                : lossItem?.detail ?? "Set in Connect"}
              {ws?.tradingBudgetUsd != null
                ? ` · budget $${Number(ws.tradingBudgetUsd).toFixed(0)}`
                : ""}
            </span>
          </li>
          <li>
            <strong>Preflight gates</strong>
            <span>
              {passed}/{total} green
              {readiness?.ready ? " · ready" : ""}
            </span>
          </li>
          <li>
            <strong>Bots</strong>
            <span>{runningCount > 0 ? `${runningCount} running` : "Stopped"}</span>
          </li>
        </ul>

        {readiness?.items?.length ? (
          <details className="lr-drawer-details">
            <summary>Full live-preflight checklist</summary>
            <ul className="lr-drawer-checklist">
              {readiness.items.map((item) => (
                <li key={item.code} className={item.ok ? "is-ok" : "is-todo"}>
                  <span aria-hidden>{item.ok ? "✓" : "○"}</span>
                  <span>
                    {item.label}
                    {item.detail ? (
                      <span className="muted" style={{ display: "block", fontSize: "0.78rem" }}>
                        {item.detail}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <div className="lr-drawer-actions">
          {killOn ? (
            <button className="btn" type="button" disabled={busy} onClick={() => void setKill(false)}>
              Turn kill off
            </button>
          ) : (
            <button
              className="btn btn-danger"
              type="button"
              disabled={busy}
              onClick={() => void setKill(true)}
            >
              Kill Switch
            </button>
          )}
          <Link className="btn" href="/dashboard/connect/webull" onClick={props.onClose}>
            {modeLive ? "Connect settings" : "Connect Webull →"}
          </Link>
          <button className="btn btn-ghost" type="button" onClick={replayDay1}>
            Replay Day-1 Onboarding
          </button>
          <Link className="btn btn-ghost" href="/dashboard/mind-map" onClick={props.onClose}>
            Execution Trace
          </Link>
        </div>

        {msg ? (
          <p className="muted" style={{ marginTop: "0.75rem", fontSize: "0.85rem" }} role="status">
            {msg}
          </p>
        ) : null}
      </aside>
    </div>
  );
}
