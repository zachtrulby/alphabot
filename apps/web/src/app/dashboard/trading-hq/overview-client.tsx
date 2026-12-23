"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import {
  PHONE_CHART,
  HQ_RANGES,
  buildChart,
  buildTicker,
  formatEt,
  formatAxisEt,
  formatSignedPct,
  formatSignedUsd,
  formatQty,
  formatUsd,
  headline,
  parseBalanceHistory,
  parseBalanceLine,
  withLine,
  type HqLine,
  statusMessage,
  unavailableHistory,
  type HqHistory,
  type HqRange,
} from "@/lib/hq-balance-view";
import {
  NeedsAttentionNotice,
  TradingHqHeader,
  TradingHqStatusPanel,
  useHqStatus,
  useHqViewMode,
} from "./trading-hq-header";

type FloorLite = {
  botMode: string;
  runningCount: number;
  agents: { id: string; displayName: string; botStatus?: string }[];
};

type CommitteeLite = {
  pendingHrCount?: number;
  openTradingCount?: number;
  boardReports?: { id: string }[];
  tradingDecisions?: { id: string; status: string }[];
};

function tone(v: number | null): string {
  if (v == null) return "muted";
  return v > 0 ? "ok" : v < 0 ? "bad" : "muted";
}
function arrow(v: number | null): string {
  if (v == null) return "";
  return v > 0 ? "▲ " : v < 0 ? "▼ " : "";
}

/**
 * Collapsed ticker: newest rows, but if trades exist in range and none of the newest
 * rows is a trade, include the most recent trades so buys and sells stay visible.
 */
export function collapsedTicker<T extends { kind: string }>(rows: T[], n = 5): T[] {
  const top = rows.slice(0, n);
  if (top.some((r) => r.kind !== "balance")) return top;
  const trades = rows.filter((r) => r.kind !== "balance").slice(0, 3);
  if (trades.length === 0) return top;
  return [...top.slice(0, n - trades.length), ...trades];
}

export function TradingHqOverview() {
  const { status, failed, refresh: refreshStatus } = useHqStatus();
  const [viewMode] = useHqViewMode(status?.botMode);
  const [range, setRange] = useState<HqRange>("1w");
  const [history, setHistory] = useState<HqHistory | null>(null);
  const [line, setLine] = useState<HqLine | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatesPaused, setUpdatesPaused] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [tickerAll, setTickerAll] = useState(false);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 600px)");
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [selectedTrade, setSelectedTrade] = useState<string | null>(null);
  const [floor, setFloor] = useState<FloorLite | null>(null);
  const [committee, setCommittee] = useState<CommitteeLite | null>(null);

  const loadHistory = useCallback(async () => {
    if (!viewMode) return;
    const [r, l] = await Promise.all([
      api<unknown>(`/api/v1/balance-history?mode=${viewMode}&range=${range}`),
      api<unknown>(`/api/v1/balance-line?mode=${viewMode}&range=${range}`),
    ]);
    if (!r.ok) {
      setHistory(unavailableHistory(viewMode, r.status === 401 ? "You are signed out." : `The server answered ${r.status}.`));
    } else {
      setHistory(parseBalanceHistory(r.body, viewMode));
    }
    setLine(l.ok ? parseBalanceLine(l.body, viewMode) : null);
    setLoading(false);
  }, [viewMode, range]);

  // While shares are held and valued live, refresh the line every 10 s (server caches quotes for 8 s).
  const loadLine = useCallback(async () => {
    if (!viewMode) return;
    const l = await api<unknown>(`/api/v1/balance-line?mode=${viewMode}&range=${range}`);
    if (l.ok) setLine(parseBalanceLine(l.body, viewMode));
  }, [viewMode, range]);

  const loadRooms = useCallback(async () => {
    const [f, c] = await Promise.all([
      api<FloorLite>("/api/v1/floor"),
      api<CommitteeLite>("/api/v1/committee?hrStatus=all&tradingStatus=all"),
    ]);
    if (f.ok) setFloor(f.body);
    if (c.ok) setCommittee(c.body);
  }, []);

  useEffect(() => {
    setLoading(true);
    setSelectedTrade(null);
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (updatesPaused) return;
    const t = setInterval(() => {
      void loadHistory();
      void loadRooms();
    }, 30_000);
    return () => clearInterval(t);
  }, [updatesPaused, loadHistory, loadRooms]);

  const base = history && history.mode === viewMode ? history : null;
  const h = base ? withLine(base, line && line.mode === viewMode ? line : null) : null;
  const liveInfo = h?.line?.live ?? null;
  const liveActive = !!liveInfo?.live && !updatesPaused;

  useEffect(() => {
    if (!liveActive) return;
    const secs = Math.max(5, liveInfo?.refreshSeconds ?? 10);
    const t = setInterval(() => void loadLine(), secs * 1000);
    return () => clearInterval(t);
  }, [liveActive, liveInfo?.refreshSeconds, loadLine]);
  const hd = h ? headline(h) : { balance: null, changeUsd: null, changePct: null, baseline: null };
  const ticker = useMemo(() => (h ? buildTicker(h) : []), [h]);
  const chart = useMemo(() => (h ? buildChart(h, phone ? PHONE_CHART : undefined) : null), [h, phone]);
  const cw = phone ? PHONE_CHART : { width: 720, height: 260, padLeft: 64, padRight: 64 };
  const msg = h ? statusMessage(h) : null;
  const rangeLong = HQ_RANGES.find((r) => r.id === range)?.long ?? range;
  const modeWord = viewMode === "live" ? "live" : "paper";
  const beforeResetIds = new Set((h?.line?.flows ?? []).filter((f) => f.beforeReset).map((f) => f.id));
  const beforeResetInRange = h ? h.trades.filter((t) => beforeResetIds.has(t.id)).length : 0;
  const tickerRows = tickerAll ? ticker : collapsedTicker(ticker);
  const sel = selectedTrade && h ? h.trades.find((t) => t.id === selectedTrade) ?? null : null;

  const pausedQuants = status?.pausedCount ?? 0;
  const pendingHr = status?.pendingHrCount ?? committee?.pendingHrCount ?? 0;
  const applied = committee?.tradingDecisions?.filter((d) => d.status === "applied").length ?? null;
  const reports = committee?.boardReports?.length ?? null;

  return (
    <div className="thq-page">
      <TradingHqHeader
        status={status}
        statusFailed={failed}
        statusOpen={statusOpen}
        onStatusOpenChange={setStatusOpen}
        onChanged={() => {
          void refreshStatus();
          void loadHistory();
        }}
      />
      <main className="thq-wrap">
        {statusOpen ? (
          <TradingHqStatusPanel
            status={status}
            failed={failed}
            updatesPaused={updatesPaused}
            onToggleUpdates={() => setUpdatesPaused((v) => !v)}
            onChanged={() => void refreshStatus()}
          />
        ) : null}
        <NeedsAttentionNotice status={status} />

        <div className="thq-hero">
          <div>
            <div className="thq-lbl">Total balance · {modeWord}</div>
            <div className={`thq-big${hd.balance == null ? " muted" : ""}`}>{hd.balance == null ? "—" : formatUsd(hd.balance)}</div>
          </div>
          <div>
            <div className="thq-lbl">Change over {rangeLong}</div>
            <div className={`thq-chg ${tone(hd.changeUsd)}`}>
              {hd.changeUsd == null ? "—" : `${arrow(hd.changeUsd)}${formatSignedUsd(hd.changeUsd)} (${formatSignedPct(hd.changePct)})`}
            </div>
          </div>
          <span className="thq-spacer" />
          <span className="muted thq-small">
            {updatesPaused ? "❚❚ Frozen" : liveInfo?.live ? "● Live" : h?.status === "stale" ? "❚ Stale" : "● Updating"}
            {liveInfo?.live && liveInfo.updatedAt
              ? ` · quote from ${formatEt(Date.parse(liveInfo.updatedAt))}`
              : h?.asOf && h.points.length > 0
                ? ` · as of ${formatEt(Date.parse(h.asOf))}`
                : ""}
          </span>
          <button type="button" className="thq-txtbtn" aria-pressed={updatesPaused} onClick={() => setUpdatesPaused((v) => !v)}>
            {updatesPaused ? "Resume" : "Pause"}
          </button>
        </div>

        {pendingHr > 0 ? (
          <p className="thq-line">
            <Link href={`/dashboard/president${viewMode ? `?mode=${viewMode}` : ""}`}>
              {pendingHr} decision{pendingHr === 1 ? "" : "s"} waiting for your approval in the President's Room. Open →
            </Link>
          </p>
        ) : null}
        {msg ? <p className={`thq-banner ${h?.status === "unavailable" ? "bad" : h?.status === "stale" ? "warn" : "muted"}`} role="status">{msg}</p> : null}

        <div className="thq-main">
          <section aria-label={`Composite graph, ${modeWord}`}>
            <div className="thq-chart">
              {loading && !h ? (
                <p className="muted thq-chart-empty">Loading {modeWord} balance history…</p>
              ) : chart && chart.hasLine ? (
                <svg viewBox={`0 0 ${cw.width} ${cw.height}`} role="img" aria-label={`${modeWord} total balance with ${h?.trades.length ?? 0} trades marked`}>
                  {chart.yTicks.map((t, i) => (
                    <g key={i}>
                      <line x1={cw.padLeft} x2={cw.width - cw.padRight} y1={t.y} y2={t.y} className="thq-grid" />
                      <text x={cw.padLeft - 6} y={t.y + 4} textAnchor="end" className="thq-axis">{formatUsd(t.value)}</text>
                    </g>
                  ))}
                  {chart.startLine ? (
                    <g>
                      <line x1={cw.padLeft} x2={cw.width - cw.padRight} y1={chart.startLine.y} y2={chart.startLine.y} className="thq-start" />
                      <text x={cw.width - cw.padRight} y={chart.startLine.y - 5} textAnchor="end" className="thq-axis">Start {formatUsd(chart.startLine.value)}</text>
                    </g>
                  ) : null}
                  {chart.segments.map((d, i) => (
                    <path key={i} d={d} className="thq-line-balance" />
                  ))}
                  {chart.reconstructedSegments.map((d, i) => (
                    <path key={"r" + i} d={d} className="thq-line-balance thq-line-reconstructed" />
                  ))}
                  {chart.resetMarker ? (
                    <g>
                      <line x1={chart.resetMarker.x} x2={chart.resetMarker.x} y1={18} y2={cw.height - 28} className="thq-reset" />
                      <text x={chart.resetMarker.x + 4} y={cw.height - 44} textAnchor="start" className="thq-axis">{chart.resetMarker.label}</text>
                    </g>
                  ) : null}
                  {chart.markers.map((m) =>
                    m.y == null ? null : (
                      <g key={m.tradeId} className={`thq-marker ${m.side}${selectedTrade === m.tradeId ? " is-selected" : ""}`} onClick={() => setSelectedTrade(m.tradeId)}>
                        <title>{m.label}</title>
                        {m.side === "buy" ? (
                          <polygon points={`${m.x - 5},${m.y + 9} ${m.x + 5},${m.y + 9} ${m.x},${m.y + 1}`} />
                        ) : (
                          <polygon points={`${m.x - 5},${m.y - 9} ${m.x + 5},${m.y - 9} ${m.x},${m.y - 1}`} />
                        )}
                      </g>
                    ),
                  )}
                  {chart.lastPoint && chart.lastIsLive && !updatesPaused ? (
                    <circle cx={chart.lastPoint.x} cy={chart.lastPoint.y} r={7} className="thq-live-halo" />
                  ) : null}
                  {chart.lastPoint ? (
                    <circle cx={chart.lastPoint.x} cy={chart.lastPoint.y} r={3.5} className={chart.lastIsLive && !updatesPaused ? "thq-live-dot" : "thq-end-dot"} />
                  ) : null}
                  {chart.lastPoint ? (
                    <text x={cw.width - cw.padRight + 4} y={chart.lastPoint.y + 4} className="thq-axis thq-last">{formatUsd(chart.lastPoint.value)}</text>
                  ) : null}
                  {(phone ? chart.xTicks.filter((_, i) => i % 2 === 0) : chart.xTicks).map((t, i, arr) => (
                    <text key={i} x={t.x} y={cw.height - 8} textAnchor={i === 0 ? "start" : i === arr.length - 1 ? "end" : "middle"} className="thq-axis">
                      {formatAxisEt(t.ms, range)}
                    </text>
                  ))}
                </svg>
              ) : (
                <p className="muted thq-chart-empty">
                  {h?.status === "unavailable"
                    ? `No ${modeWord} chart: balance history is unavailable.`
                    : h && h.trades.length > 0
                      ? `No ${modeWord} balance snapshots in this range. ${h.trades.length} trade${h.trades.length === 1 ? "" : "s"} recorded; see the ticker.`
                      : `No ${modeWord} balance history to chart yet.`}
                </p>
              )}
            </div>
            {h && chart && chart.hasLine && chart.markers.some((m) => m.y == null && !m.beforeReset) ? (
              <p className="muted thq-small">Some trades have no balance point at their time and are not marked on the line.</p>
            ) : null}
            {h && liveInfo?.message ? (
              <p className={liveInfo.quoteState === "stale" || liveInfo.quoteState === "missing" ? "thq-small warn" : "muted thq-small"} role="status">{liveInfo.message}</p>
            ) : null}
            {h && chart && chart.reconstructedSegments.length > 0 ? (
              <p className="muted thq-small">Dashed: reconstructed from the paper reset, filled trades and market prices recorded or fetched for those times.</p>
            ) : null}
            {h?.line?.notes.map((n, i) => (
              <p key={i} className="muted thq-small">{n}</p>
            ))}
            {h?.line && beforeResetInRange > 0 ? (
              <p className="muted thq-small">{beforeResetInRange} trade{beforeResetInRange === 1 ? "" : "s"} in this range happened before the paper reset and belong to the earlier balance; they are listed in the ticker as before reset and not marked on the line.</p>
            ) : null}
            <div className="thq-graphbar">
              <div className="thq-seg" role="group" aria-label="Time range">
                {HQ_RANGES.map((r) => (
                  <button key={r.id} type="button" aria-pressed={range === r.id} className={range === r.id ? "is-active" : ""} onClick={() => setRange(r.id)}>
                    {r.label}
                  </button>
                ))}
              </div>
              <span className="muted thq-small">▲ Buy · ▼ Sell{h?.line?.reset ? " · ┊ Paper reset" : ""}</span>
            </div>
            {sel ? (
              <div className="thq-detail" role="region" aria-label="Selected trade">
                <strong>
                  {sel.side === "buy" ? "▲ Buy" : "▼ Sell"} · {sel.botName ?? "Quant"} · {sel.symbol} · {formatEt(sel.ms)}
                </strong>
                <p className="thq-small" style={{ margin: "4px 0" }}>
                  Shares {sel.quantity == null ? "unknown" : formatQty(sel.quantity)} · Price {sel.price == null ? "unknown" : formatUsd(sel.price)}
                  {sel.side === "sell" ? ` · Realized ${formatSignedUsd(sel.realizedPnl)}` : ""}
                </p>
                <button type="button" className="thq-txtbtn" onClick={() => setSelectedTrade(null)}>Close</button>
              </div>
            ) : null}
          </section>

          <aside className="thq-tick" aria-labelledby="thq-tick-title">
            <h2 id="thq-tick-title">
              Balance ticker <span className="muted thq-small" style={{ fontWeight: 400 }}>· {modeWord}</span>
            </h2>
            {!h || (h.status === "unavailable" && ticker.length === 0) ? (
              <p className="muted thq-small">{loading && !h ? "Loading…" : "Unavailable"}</p>
            ) : ticker.length === 0 ? (
              <p className="muted thq-small">No {modeWord} trades or balance changes in this range.</p>
            ) : (
              <ul className="thq-tlist">
                {tickerRows.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={`thq-trow${e.tradeId && selectedTrade === e.tradeId ? " hl" : ""}`}
                      onClick={() => e.tradeId && setSelectedTrade(e.tradeId)}
                    >
                      <span>
                        <span aria-hidden>{e.kind === "buy" ? "▲ " : e.kind === "sell" ? "▼ " : "● "}</span>
                        {e.label}
                        <span className="muted thq-small" style={{ display: "block" }}>
                          {formatEt(e.ms)}
                          {e.detail ? ` · ${e.detail}` : ""}
                        </span>
                      </span>
                      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <strong className={tone(e.deltaUsd)}>{e.deltaUsd == null ? (e.kind === "buy" ? "" : "—") : `${arrow(e.deltaUsd)}${formatSignedUsd(e.deltaUsd)}`}</strong>
                        <span className="muted thq-small" style={{ display: "block" }}>bal {e.balanceAfter == null ? "—" : formatUsd(e.balanceAfter)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {ticker.length > 5 ? (
              <button type="button" className="thq-txtbtn" aria-expanded={tickerAll} onClick={() => setTickerAll((v) => !v)}>
                {tickerAll ? "Show latest 5" : `Show all ${ticker.length}`}
              </button>
            ) : null}
          </aside>
        </div>

        <div className="thq-rooms">
          <Link className="thq-room" href={`/dashboard/floor/quants${viewMode ? `?mode=${viewMode}` : ""}`}>
            <h3>Quants Floor</h3>
            <span className="thq-fact">{floor ? `${floor.runningCount} of ${floor.agents.length} quants running` : "—"}</span>
            <span className="muted thq-small">{pausedQuants > 0 ? `${pausedQuants} paused` : "Quant cards, start and stop"}</span>
          </Link>
          <Link className="thq-room" href={`/dashboard/floor/office${viewMode ? `?mode=${viewMode}` : ""}`}>
            <h3>Manager's Office</h3>
            <span className="thq-fact">{reports == null ? "—" : reports === 0 ? "No reports sent to the board" : `${reports} report${reports === 1 ? "" : "s"} to the board`}</span>
            <span className="muted thq-small">Hiring and reports</span>
          </Link>
          <Link className="thq-room" href={`/dashboard/committee${viewMode ? `?mode=${viewMode}` : ""}`}>
            <h3>Boardroom</h3>
            <span className="thq-fact">{status ? (status.openTradingCount > 0 ? `${status.openTradingCount} open board decision${status.openTradingCount === 1 ? "" : "s"}` : "No open board decisions") : "—"}</span>
            <span className="muted thq-small">Board decisions and reports</span>
          </Link>
          <Link className="thq-room" href={`/dashboard/president${viewMode ? `?mode=${viewMode}` : ""}`}>
            <h3>President's Room</h3>
            <span className="thq-fact">{status ? (pendingHr > 0 ? `${pendingHr} decision${pendingHr === 1 ? "" : "s"} waiting` : "No decisions waiting") : "—"}</span>
            <span className="muted thq-small">{applied ? `${applied} applied by the board · for your information` : "You are Board President"}</span>
          </Link>
        </div>
      </main>
    </div>
  );
}

