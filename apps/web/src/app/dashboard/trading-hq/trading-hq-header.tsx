"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { subscribeLiveReadinessOpen } from "@/lib/live-readiness-ui";
import { LiveReadinessDrawer } from "../components/live-readiness-drawer";
import { hqModeForBotMode, parseHqMode, type HqMode } from "@/lib/hq-balance-view";

export type HqStatusSnap = {
  botMode: string;
  killSwitch: boolean | null;
  lossLimitUsd: number | null;
  tradingBudgetUsd: number | null;
  quants: { id: string; name: string; status: string }[];
  runningCount: number;
  pausedCount: number;
  needsAttention: { id: string; symbol: string; side: string; at: string; reason: string | null }[];
  pendingHrCount: number;
  openTradingCount: number;
  boardReportsSent: number;
  db: "up" | "down";
  asOf: string;
};

/**
 * Per-quant pause exists only once the trading safety changes (draft PR #53) are merged:
 * POST /api/v1/agents/[id]/bot accepts action "pause" there. On this branch the route accepts
 * only start/stop, so the Pause / Resume buttons stay hidden. Flip to true when #53 is merged.
 */
export const PAUSE_SUPPORTED = false;

/** Polls the read-only HQ status. */
export function useHqStatus(intervalMs = 15_000) {
  const [status, setStatus] = useState<HqStatusSnap | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    const r = await api<HqStatusSnap>("/api/v1/hq-status");
    if (r.ok) {
      setStatus(r.body);
      setFailed(false);
    } else {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(t);
  }, [refresh, intervalMs]);
  return { status, failed, refresh };
}

/** Viewed ledger (paper|live). Defaults to the workspace's trading mode. Viewing never switches trading mode. */
export function useHqViewMode(botMode: string | null | undefined): [HqMode | null, (m: HqMode) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const fromUrl = parseHqMode(params?.get("mode"));
  const mode = fromUrl ?? (botMode ? hqModeForBotMode(botMode) : null);
  const setMode = useCallback(
    (m: HqMode) => {
      const next = new URLSearchParams(params?.toString() ?? "");
      next.set("mode", m);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );
  return [mode, setMode];
}

const ROOMS = [
  { href: "/dashboard/floor", label: "Overview", short: "Overview", key: "overview" },
  { href: "/dashboard/floor/quants", label: "Quants Floor", short: "Floor", key: "floor" },
  { href: "/dashboard/floor/office", label: "Manager's Office", short: "Office", key: "office" },
  { href: "/dashboard/committee", label: "Boardroom", short: "Board", key: "board" },
  { href: "/dashboard/president", label: "President's Room", short: "President", key: "president" },
] as const;

const MORE = [
  { href: "/dashboard/marketplace", label: "Marketplace" },
  { href: "/dashboard/mind-map", label: "Execution Trace" },
  { href: "/dashboard/legacies", label: "Wall of Legacies" },
  { href: "/dashboard/getting-started", label: "Getting Started" },
  { href: "/dashboard/connect/webull", label: "Connect broker" },
  { href: "/dashboard/campus", label: "Campus" },
  { href: "/dashboard/arena", label: "Arena" },
  { href: "/dashboard/agents", label: "Agents" },
  { href: "/dashboard/hq", label: "HQ simulation" },
  { href: "/dashboard/feedback", label: "Feedback" },
] as const;

function activeRoom(pathname: string): string | null {
  if (pathname.startsWith("/dashboard/floor/office")) return "office";
  if (pathname.startsWith("/dashboard/floor/quants") || /^\/dashboard\/floor\/[^/]+$/.test(pathname)) return "floor";
  if (pathname === "/dashboard/floor") return "overview";
  if (pathname.startsWith("/dashboard/committee")) return "board";
  if (pathname.startsWith("/dashboard/president")) return "president";
  return null;
}

function usd(v: number | null | undefined) {
  return v == null ? "Unknown" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function modeName(botMode: string | undefined) {
  if (!botMode) return "Unknown";
  if (botMode === "paper") return "Paper";
  if (botMode === "live_shadow") return "Shadow (no real orders)";
  if (botMode === "live_limited") return "Live (limited)";
  if (botMode === "live_full") return "Live (full)";
  return botMode;
}

export function TradingHqHeader(props: {
  status: HqStatusSnap | null;
  statusFailed?: boolean;
  onChanged?: () => void;
  statusOpen: boolean;
  onStatusOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { status } = props;
  const [viewMode, setViewMode] = useHqViewMode(status?.botMode);
  const [moreOpen, setMoreOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [killBusy, setKillBusy] = useState(false);
  const [killMsg, setKillMsg] = useState<string | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeLiveReadinessOpen(() => setDrawerOpen(true)), []);
  useEffect(() => {
    if (!moreOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  async function toggleKill() {
    if (!status || status.killSwitch == null) return;
    const enable = !status.killSwitch;
    if (enable && !window.confirm("Turn the kill switch ON? Running quants stop and new orders are blocked.")) return;
    setKillBusy(true);
    const r = await api("/api/v1/kill-switch", { method: "POST", json: { enabled: enable } });
    setKillBusy(false);
    setKillMsg(r.ok ? (enable ? "Kill switch on." : "Kill switch off.") : errText(r.body.error));
    props.onChanged?.();
  }

  const active = activeRoom(pathname);
  const pending = status?.pendingHrCount ?? 0;
  const attention = status?.needsAttention.length ?? 0;
  const killOn = status?.killSwitch === true;
  const tradingLive = status ? hqModeForBotMode(status.botMode) === "live" : false;
  const problems: string[] = [];
  if (props.statusFailed) problems.push("status unavailable");
  if (killOn) problems.push("kill switch on");
  if (attention > 0) problems.push(`${attention} order${attention === 1 ? "" : "s"} need attention`);
  const statusLabel = !status ? (props.statusFailed ? "Status · ?" : "Status…") : problems.length ? `⚠ ${problems.length}` : "Status · OK";
  const modeQuery = viewMode ? `?mode=${viewMode}` : "";

  return (
    <header className={`thq-header${viewMode === "live" ? " is-live-view" : ""}`}>
      <div className="thq-header-in">
        <Link href="/dashboard/floor" className="thq-brand">Trading HQ</Link>
        <nav className="thq-nav" aria-label="Rooms">
          {ROOMS.map((r) => (
            <Link
              key={r.key}
              href={`${r.href}${modeQuery}`}
              className={`thq-nav-link${active === r.key ? " is-active" : ""}`}
              aria-current={active === r.key ? "page" : undefined}
            >
              <span className="thq-long">{r.label}</span>
              <span className="thq-short">{r.short}</span>
              {r.key === "president" && pending > 0 ? <span className="thq-count"> · {pending}</span> : null}
            </Link>
          ))}
          <div className="thq-more" ref={moreRef}>
            <button
              type="button"
              className="thq-nav-link thq-more-btn"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => {
                if (!moreOpen) props.onStatusOpenChange(false);
                setMoreOpen(!moreOpen);
              }}
            >
              More ▾
            </button>
            {moreOpen ? (
              <div className="thq-menu" role="menu">
                {MORE.map((m) => (
                  <Link key={m.href} role="menuitem" href={m.href} onClick={() => setMoreOpen(false)}>
                    {m.label}
                  </Link>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    setDrawerOpen(true);
                  }}
                >
                  Live readiness
                </button>
              </div>
            ) : null}
          </div>
        </nav>
        <div className="thq-right">
          <div className={`thq-modes ${viewMode ?? ""}`} role="radiogroup" aria-label={`Showing ${viewMode ?? "…"} history`}>
            <button type="button" role="radio" aria-checked={viewMode === "paper"} className={viewMode === "paper" ? "is-active" : ""} onClick={() => setViewMode("paper")}>
              ◇ Paper
            </button>
            <button type="button" role="radio" aria-checked={viewMode === "live"} className={viewMode === "live" ? "is-active" : ""} onClick={() => setViewMode("live")}>
              ▲ Live{viewMode === "live" ? <span className="thq-long"> · real money</span> : null}
            </button>
          </div>
          <button
            type="button"
            className={`thq-status${problems.length ? " is-problem" : ""}`}
            aria-expanded={props.statusOpen}
            onClick={() => {
              if (!props.statusOpen) setMoreOpen(false);
              props.onStatusOpenChange(!props.statusOpen);
            }}
          >
            <span className="thq-long">{statusLabel}</span>
            <span className="thq-short">{!status ? "…" : problems.length ? `⚠ ${problems.length}` : "OK"}</span>
          </button>
          <button
            type="button"
            className={`thq-kill${killOn ? " is-on" : ""}`}
            disabled={killBusy || !status || status.killSwitch == null}
            onClick={() => void toggleKill()}
            title={killOn ? "Kill switch is on. Click to turn it off." : "Turn the kill switch on"}
          >
            <span className="thq-long">Kill switch · {status?.killSwitch == null ? "?" : killOn ? "ON" : "off"}</span>
            <span className="thq-short">Kill · {status?.killSwitch == null ? "?" : killOn ? "ON" : "off"}</span>
          </button>
        </div>
      </div>
      {status && viewMode && hqModeForBotMode(status.botMode) !== viewMode ? (
        <p className="thq-viewnote" role="status">
          Viewing {viewMode === "live" ? "live (real money)" : "paper"} history. The account is trading in {modeName(status.botMode)} mode.
        </p>
      ) : null}
      {tradingLive && viewMode === "live" ? <div className="thq-livebar" aria-hidden /> : null}
      {killMsg ? <p className="thq-viewnote" role="status">{killMsg}</p> : null}
      <LiveReadinessDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onReplayDay1={() => {
          setDrawerOpen(false);
          router.push("/dashboard/floor?day1=replay");
          router.refresh();
        }}
      />
    </header>
  );
}

export function TradingHqStatusPanel(props: {
  status: HqStatusSnap | null;
  failed?: boolean;
  updatesPaused: boolean;
  onToggleUpdates: () => void;
  onChanged?: () => void;
}) {
  const s = props.status;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function quantAction(id: string, action: "pause" | "start" | "stop") {
    setBusyId(id);
    setMsg(null);
    const r = await api<{ error?: unknown }>(`/api/v1/agents/${id}/bot`, { method: "POST", json: { action } });
    setBusyId(null);
    setMsg(r.ok ? (action === "pause" ? "Paused: no new buys; it keeps watching and can sell." : action === "start" ? "Started." : "Stopped.") : errText(r.body.error));
    props.onChanged?.();
  }

  return (
    <section className="thq-panel" aria-label="Status details">
      <dl className="thq-kv">
        <div><dt>Trading mode</dt><dd>{s ? modeName(s.botMode) : "Unknown"}</dd></div>
        <div><dt>Kill switch</dt><dd>{s?.killSwitch == null ? "Unknown" : s.killSwitch ? "ON" : "Off"}</dd></div>
        <div><dt>Loss limit</dt><dd>{s ? (s.lossLimitUsd == null ? "Not set" : `${usd(s.lossLimitUsd)} down`) : "Unknown"}</dd></div>
        <div><dt>Trading budget</dt><dd>{s ? (s.tradingBudgetUsd == null ? "Not set" : usd(s.tradingBudgetUsd)) : "Unknown"}</dd></div>
        <div><dt>Quants</dt><dd>{s ? `${s.runningCount} running${s.pausedCount ? `, ${s.pausedCount} paused` : ""} of ${s.quants.length}` : "Unknown"}</dd></div>
        <div><dt>Orders needing attention</dt><dd>{s ? s.needsAttention.length : "Unknown"}</dd></div>
        <div><dt>Database</dt><dd>{s ? s.db : props.failed ? "Unavailable" : "Unknown"}</dd></div>
        <div><dt>Board</dt><dd>{s ? `${s.pendingHrCount} awaiting you · ${s.openTradingCount} open board decisions` : "Unknown"}</dd></div>
      </dl>
      {s && s.quants.length > 0 ? (
        <div className="thq-quants-ctl">
          <h3>Quants</h3>
          <ul>
            {s.quants.map((q) => (
              <li key={q.id}>
                <Link href={`/dashboard/floor/${q.id}`}>{q.name}</Link>
                <span className={`thq-qstate is-${q.status}`}>{q.status === "running" ? "Running" : q.status === "paused" ? "Paused · no new buys, sells allowed" : "Stopped"}</span>
                {PAUSE_SUPPORTED && q.status === "running" ? (
                  <button type="button" className="btn btn-ghost" disabled={busyId === q.id} onClick={() => void quantAction(q.id, "pause")} title="Pause: no new buys; the quant keeps watching and can sell what it holds.">
                    Pause
                  </button>
                ) : null}
                {PAUSE_SUPPORTED && q.status === "paused" ? (
                  <button type="button" className="btn btn-ghost" disabled={busyId === q.id} onClick={() => void quantAction(q.id, "start")}>
                    Resume
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {PAUSE_SUPPORTED ? (
            <p className="muted thq-small">Pause stops new buys only; a paused quant keeps watching its shares and can sell them. Stop halts the quant.</p>
          ) : (
            <p className="muted thq-small">Start and stop are on each quant card on the Quants Floor.</p>
          )}
          {msg ? <p className="muted thq-small" role="status">{msg}</p> : null}
        </div>
      ) : null}
      <div className="thq-panel-actions">
        <button type="button" className="btn btn-ghost" aria-pressed={props.updatesPaused} onClick={props.onToggleUpdates}>
          {props.updatesPaused ? "Resume updates" : "Pause updates"}
        </button>
      </div>
    </section>
  );
}

export function NeedsAttentionNotice(props: { status: HqStatusSnap | null }) {
  const items = props.status?.needsAttention ?? [];
  if (items.length === 0) return null;
  return (
    <div className="thq-attention" role="alert">
      <strong>
        {items.length} order{items.length === 1 ? "" : "s"} need{items.length === 1 ? "s" : ""} attention.
      </strong>{" "}
      The broker could not confirm {items.length === 1 ? "this order" : "these orders"}, so alphabot will not resend {items.length === 1 ? "it" : "them"} and blocks new orders for the same stock until reviewed. Check the order in your broker.
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            {i.side.toUpperCase()} {i.symbol} · flagged {new Date(i.at).toLocaleString()}
            {i.reason ? ` · ${i.reason}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

