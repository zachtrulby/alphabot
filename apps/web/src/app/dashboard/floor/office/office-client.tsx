"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";
import { api, errText } from "@/lib/api-client";
import { formatHitRate, formatUsd } from "@/lib/gamified-agents";
import { DashboardNav } from "../../dashboard-nav";
import { ViewToggle } from "../../components/view-toggle";

type Candidate = {
  id: string;
  displayName: string;
  background: string;
  hitRate: number;
  profitVolumeUsd: number;
  monteCarloUniverseSize: number;
  sourceMetricMode: string;
  config: StrategyProfile;
};

type BoardReport = {
  id: string;
  title: string;
  body: string;
  status: string;
  sentAt: string | null;
  createdAt: string;
};

export function OfficeClient() {
  const router = useRouter();
  const [tab, setTab] = useState<"reports" | "candidates">("candidates");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [reports, setReports] = useState<BoardReport[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disabled, setDisabled] = useState(false);

  const refresh = useCallback(async () => {
    const [c, r] = await Promise.all([
      api<{ candidates: Candidate[] }>("/api/v1/office/candidates"),
      api<{ reports: BoardReport[] }>("/api/v1/office/reports"),
    ]);
    if (c.status === 404 || r.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    setDisabled(false);
    if (c.ok) setCandidates(c.body.candidates ?? []);
    else setMsg(errText(c.body.error));
    if (r.ok) setReports(r.body.reports ?? []);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function hire(c: Candidate, mode: "hire" | "propose") {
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

  if (disabled) {
    return (
      <main className="ag-shell office-shell">
        <h1 style={{ marginTop: 0 }}>Manager’s Office</h1>
        <p className="muted">{msg}</p>
        <DashboardNav />
      </main>
    );
  }

  return (
    <main className="ag-shell office-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · manager’s office</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Manager’s Office
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
            Console for board reports and hiring candidates from Monte Carlo Universe performance.
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "flex-start", flexWrap: "wrap" }}>
          <ViewToggle />
          <DashboardNav includeHome={false} hideFloorBoardroom />
        </div>
      </div>

      <div className="row" style={{ marginBottom: "0.85rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <Link className="btn btn-ghost" href="/dashboard/campus">
          ← Campus
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <div className="office-tabs" role="tablist" aria-label="Office console">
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

        {tab === "candidates" ? (
          <div className="office-pane">
            <p className="muted" style={{ marginTop: 0, fontSize: "0.85rem" }}>
              Composites from highest % hit-rate models (backtest / MC Universes preferred). Hire is
              President-direct; Propose Hire uses the Boardroom HR queue.
            </p>
            {candidates.length === 0 ? (
              <p className="muted">No candidates generated.</p>
            ) : (
              <ul className="office-cand-list">
                {candidates.map((c) => (
                  <li key={c.id} className="office-cand">
                    <div>
                      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{c.displayName}</h2>
                      <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
                        {c.background}
                      </p>
                      <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.8rem" }}>
                        {formatHitRate(c.hitRate)} hit · {formatUsd(c.profitVolumeUsd)} volume · ~
                        {c.monteCarloUniverseSize.toLocaleString()} MC paths · {c.sourceMetricMode}
                      </p>
                    </div>
                    <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                      <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={() => void hire(c, "hire")}
                      >
                        Hire
                      </button>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={busy}
                        onClick={() => void hire(c, "propose")}
                      >
                        Propose Hire
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void refresh()}>
              Refresh roster
            </button>
          </div>
        ) : (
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
        )}
      </section>
    </main>
  );
}
