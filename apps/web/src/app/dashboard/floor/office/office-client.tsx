"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import { formatHitRate, formatUsd } from "@/lib/gamified-agents";
import { TradingHqFrame } from "../../trading-hq/trading-hq-frame";
import { QuantAvatar } from "../../components/quant-avatar";
import { QuantInternalsDrawer } from "../../components/quant-internals-drawer";

type Candidate = {
  id: string;
  displayName: string;
  background: string;
  hitRate: number;
  profitVolumeUsd: number;
  decisionCount?: number;
  monteCarloUniverseSize: number;
  sourceMetricMode: string;
  config: StrategyProfile;
  hireStatus?: string;
  hireEligible?: boolean;
  blockReason?: string | null;
};

type BoardReport = {
  id: string;
  title: string;
  body: string;
  status: string;
  sentAt: string | null;
  createdAt: string;
};

type BoardDirective = {
  id: string;
  kind: string;
  status: string;
  summary: string;
  detail: string | null;
  agentDisplayName: string | null;
  createdAt: string;
};

type FloorTone = {
  sentiment: string;
  profitUsd: number;
  decisionCount: number;
  tradeCount: number;
  agentCount: number;
  stakeholderLine: string;
};

type CannedReport = { id: string; title: string; body: string };

export function OfficeClient() {
  const router = useRouter();
  const [tab, setTab] = useState<"inbox" | "reports" | "candidates">("inbox");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [reports, setReports] = useState<BoardReport[]>([]);
  const [directives, setDirectives] = useState<BoardDirective[]>([]);
  const [floorTone, setFloorTone] = useState<FloorTone | null>(null);
  const [canned, setCanned] = useState<CannedReport[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disabled, setDisabled] = useState(false);

  const refresh = useCallback(async () => {
    const [c, r, inbox] = await Promise.all([
      api<{ candidates: Candidate[] }>("/api/v1/office/candidates"),
      api<{ reports: BoardReport[] }>("/api/v1/office/reports"),
      api<{
        floor: FloorTone;
        directives: BoardDirective[];
        cannedReports: CannedReport[];
      }>("/api/v1/office/inbox"),
    ]);
    if (c.status === 404 || r.status === 404 || inbox.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    setDisabled(false);
    if (c.ok) setCandidates(c.body.candidates ?? []);
    else setMsg(errText(c.body.error));
    if (r.ok) setReports(r.body.reports ?? []);
    if (inbox.ok) {
      setFloorTone(inbox.body.floor ?? null);
      setDirectives(inbox.body.directives ?? []);
      setCanned(inbox.body.cannedReports ?? []);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function hire(c: Candidate, mode: "hire" | "propose") {
    if (c.hireEligible === false) {
      setMsg(c.blockReason ?? "Candidate blocked until hit-rate floor clears.");
      return;
    }
    setBusy(true);
    setMsg(null);
    const res = await api<{ agentId?: string; proposalId?: string }>("/api/v1/office/candidates", {
      method: "POST",
      json: {
        mode,
        displayName: c.displayName,
        config: c.config,
        background: c.background,
        activate: true,
        hitRate: c.hitRate,
        decisionCount: c.decisionCount ?? 0,
        sourceMetricMode: c.sourceMetricMode,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    if (mode === "hire" && res.body.agentId) {
      setMsg(`Hired ${c.displayName} — opening Floor desk.`);
      router.push(`/dashboard/floor/${res.body.agentId}`);
      return;
    }
    setMsg(`Hire proposed for ${c.displayName} — awaiting Board President clear in Boardroom.`);
    router.push("/dashboard/committee");
  }

  async function sendReport(sendNow: boolean) {
    if (!title.trim() || !body.trim()) {
      setMsg("Title and body required.");
      return;
    }
    setBusy(true);
    const res = await api<{ report: BoardReport }>("/api/v1/office/reports", {
      method: "POST",
      json: { title: title.trim(), body: body.trim(), send: sendNow },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    setTitle("");
    setBody("");
    setMsg(sendNow ? "Report sent to Boardroom." : "Draft saved.");
    void refresh();
  }

  async function sendDraft(id: string) {
    setBusy(true);
    const res = await api(`/api/v1/office/reports/${id}/send`, { method: "POST", json: {} });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    setMsg("Report sent to Boardroom.");
    void refresh();
  }

  async function applyDirective(id: string) {
    setBusy(true);
    setMsg(null);
    const res = await api("/api/v1/office/inbox", {
      method: "POST",
      json: { action: "apply_directive", decisionId: id },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    setMsg("Board directive executed.");
    void refresh();
  }

  async function dismissDirective(id: string) {
    setBusy(true);
    const res = await api("/api/v1/office/inbox", {
      method: "POST",
      json: { action: "dismiss_directive", decisionId: id },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    setMsg("Directive dismissed.");
    void refresh();
  }

  async function sendCanned(cannedId: string) {
    setBusy(true);
    const res = await api<{ report?: BoardReport }>("/api/v1/office/inbox", {
      method: "POST",
      json: { action: "send_canned", cannedId, send: true },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error));
      return;
    }
    setMsg("Canned stakeholder packet sent to Boardroom.");
    setTab("reports");
    void refresh();
  }

  if (disabled) {
    return (
      <TradingHqFrame><main className="ag-shell office-shell">
        <h1 style={{ marginTop: 0 }}>Manager’s Office</h1>
        <p className="muted">{msg}</p>
      </main></TradingHqFrame>
    );
  }

  return (
    <TradingHqFrame><main className="ag-shell office-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Weekly Roster & Loadout</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Manager’s Office
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
            Hire and bench Quants, assign capital slices (Specialist · Sector Scout), equip loadouts,
            and inspect provenance. Raw strategy knobs stay in Quant Internals.
          </p>
        </div>
      </div>

      <div className="row" style={{ marginBottom: "0.85rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/committee">
          Boardroom →
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/marketplace">
          Marketplace →
        </Link>
        <div className="office-tabs" role="tablist" aria-label="Office console">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "inbox"}
            className={`office-tab${tab === "inbox" ? " is-active" : ""}`}
            onClick={() => setTab("inbox")}
          >
            From the board
            {directives.length > 0 ? ` (${directives.length})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "candidates"}
            className={`office-tab${tab === "candidates" ? " is-active" : ""}`}
            onClick={() => setTab("candidates")}
          >
            Hiring candidates
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "reports"}
            className={`office-tab${tab === "reports" ? " is-active" : ""}`}
            onClick={() => setTab("reports")}
          >
            Reports to board
          </button>
        </div>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <section className="office-terminal card" aria-label="Office computer">
        <div className="office-terminal-bar">
          <span className="office-terminal-dot" />
          <span className="office-terminal-dot" />
          <span className="office-terminal-dot" />
          <span className="muted" style={{ marginLeft: "0.5rem", fontSize: "0.75rem" }}>
            office://manager/{tab}
          </span>
        </div>

        {tab === "inbox" ? (
          <div className="office-pane">
            {floorTone ? (
              <p style={{ marginTop: 0 }}>
                Board sentiment:{" "}
                <strong className={floorTone.sentiment === "bearish" ? "bad" : floorTone.sentiment === "bullish" ? "ok" : "warn"}>
                  {floorTone.sentiment}
                </strong>
                {" · "}
                Floor net{" "}
                <strong className={floorTone.profitUsd >= 0 ? "ok" : "bad"}>
                  {formatUsd(floorTone.profitUsd)}
                </strong>
                {" · "}
                <span className="muted" style={{ fontSize: "0.85rem" }}>
                  {floorTone.stakeholderLine}
                </span>
              </p>
            ) : null}

            <h2 style={{ fontSize: "1rem" }}>Directives to execute</h2>
            {directives.length === 0 ? (
              <p className="muted">No open board messages. Refresh after Floor ticks land P/L.</p>
            ) : (
              <ul className="office-cand-list">
                {directives.map((d) => (
                  <li key={d.id} className="office-cand">
                    <div>
                      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{d.summary}</h2>
                      <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
                        <span className="ag-pill">{d.kind}</span>
                        {d.agentDisplayName ? ` · ${d.agentDisplayName}` : ""}
                      </p>
                      {d.detail ? (
                        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
                          {d.detail}
                        </p>
                      ) : null}
                    </div>
                    <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                      <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={() => void applyDirective(d.id)}
                      >
                        Execute
                      </button>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={busy}
                        onClick={() => void dismissDirective(d.id)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h2 style={{ marginTop: "1.25rem", fontSize: "1rem" }}>Canned reports upstairs</h2>
            <p className="muted" style={{ fontSize: "0.85rem" }}>
              Board still briefs stakeholders. Send a packet automatically tuned to Floor success/failure.
            </p>
            <ul className="office-cand-list">
              {canned.map((c) => (
                <li key={c.id} className="office-cand">
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{c.title}</h2>
                    <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
                      {c.body.slice(0, 180)}
                      {c.body.length > 180 ? "…" : ""}
                    </p>
                  </div>
                  <button
                    className="btn"
                    type="button"
                    disabled={busy}
                    onClick={() => void sendCanned(c.id)}
                  >
                    Send now
                  </button>
                </li>
              ))}
            </ul>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void refresh()}>
              Refresh inbox
            </button>
          </div>
        ) : null}

        {tab === "candidates" ? (
          <div className="office-pane">
            <p className="muted" style={{ marginTop: 0, fontSize: "0.85rem" }}>
              Composites from highest % hit-rate models (backtest / MC Universes preferred). Hire floor:
              55% hit-rate with n≥20 scored decisions (holds excluded). Paper-first seeds only — no auto
              Live. Hire is President-direct; Propose Hire uses the Boardroom HR queue.
            </p>
            {candidates.length === 0 ? (
              <p className="muted">No candidates generated.</p>
            ) : (
              <ul className="office-cand-list">
                {candidates.map((c) => {
                  const blocked = c.hireEligible === false;
                  return (
                    <li key={c.id} className="office-cand" style={blocked ? { opacity: 0.72 } : undefined}>
                      <div className="quant-avatar-row">
                        <QuantAvatar id={c.id} name={c.displayName} size={44} status="candidate" />
                        <div>
                          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                            {c.displayName}
                            {blocked ? (
                              <span className="muted" style={{ fontWeight: 400, fontSize: "0.8rem" }}>
                                {" "}
                                · blocked
                              </span>
                            ) : c.hireStatus === "seed" ? (
                              <span className="muted" style={{ fontWeight: 400, fontSize: "0.8rem" }}>
                                {" "}
                                · paper seed
                              </span>
                            ) : null}
                          </h2>
                          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
                            {c.background}
                          </p>
                          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.8rem" }}>
                            {formatHitRate(c.hitRate)} hit · n={c.decisionCount ?? "—"} ·{" "}
                            {formatUsd(c.profitVolumeUsd)} volume · ~
                            {c.monteCarloUniverseSize.toLocaleString()} MC paths · {c.sourceMetricMode}
                            {c.blockReason ? ` · ${c.blockReason}` : ""}
                          </p>
                          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
                            Mandate symbols:{" "}
                            {Array.isArray(c.config?.symbols) ? c.config.symbols.join(", ") : "—"}
                            {" · "}
                            {(c.config?.symbols?.length ?? 0) <= 1 ? "Specialist" : "Sector Scout"}
                          </p>
                          <QuantInternalsDrawer config={c.config} />
                        </div>
                      </div>
                      <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                        <button
                          className="btn"
                          type="button"
                          disabled={busy || blocked}
                          onClick={() => void hire(c, "hire")}
                        >
                          Hire
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={busy || blocked}
                          onClick={() => void hire(c, "propose")}
                        >
                          Propose Hire
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void refresh()}>
              Refresh roster
            </button>
          </div>
        ) : tab === "reports" ? (
          <div className="office-pane">
            <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Compose report</h2>
            <label className="muted" htmlFor="rpt-title">
              Title
            </label>
            <input
              id="rpt-title"
              className="office-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Q-pack: floor risk & hit-rate"
            />
            <label className="muted" htmlFor="rpt-body">
              Body
            </label>
            <textarea
              id="rpt-body"
              className="office-input office-textarea"
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Brief the board on performance, risk, and recommended HR/trading attention…"
            />
            <div className="row" style={{ gap: "0.5rem", marginTop: "0.5rem", flexWrap: "wrap" }}>
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => void sendReport(true)}
              >
                Send to Boardroom
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                disabled={busy}
                onClick={() => void sendReport(false)}
              >
                Save draft
              </button>
            </div>

            <h2 style={{ marginTop: "1.25rem", fontSize: "1rem" }}>Your packets</h2>
            {reports.length === 0 ? (
              <p className="muted">No reports yet.</p>
            ) : (
              <ul className="office-report-list">
                {reports.map((r) => (
                  <li key={r.id} className="office-report">
                    <div>
                      <strong>{r.title}</strong>
                      <span className={`ag-pill${r.status === "sent" ? " ag-pill--ok" : ""}`}>
                        {r.status}
                      </span>
                      <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
                        {r.body.slice(0, 160)}
                        {r.body.length > 160 ? "…" : ""}
                      </p>
                    </div>
                    {r.status === "draft" ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={busy}
                        onClick={() => void sendDraft(r.id)}
                      >
                        Send
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>
    </main></TradingHqFrame>
  );
}
