"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { TradingHqFrame } from "../trading-hq/trading-hq-frame";
import { BoardroomStage } from "../trading-hq/boardroom-stage";
import { Coachmark } from "../components/coachmark";
import { COACH_KEYS } from "@/lib/coachmarks";
import { EscalationQueue, type QueueItem } from "./components/escalation-queue";
import { CasePanel, type HrCase, type TradingCase } from "./components/case-panel";
import { RosterActions, type PerformanceRow } from "./components/roster-actions";

type BoardReportRow = {
  id: string;
  title: string;
  body: string;
  status: string;
  sentAt: string | null;
  createdAt: string;
};

type CommitteeResponse = {
  presidentUserId: string;
  botMode: string;
  metricMode: string;
  hrProposals: HrCase[];
  tradingDecisions: TradingCase[];
  boardReports?: BoardReportRow[];
  performance: PerformanceRow[];
  pendingHrCount: number;
  openTradingCount: number;
};

export function CommitteeClient() {
  const router = useRouter();
  const [data, setData] = useState<CommitteeResponse | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fireDraft, setFireDraft] = useState<{ agentId: string; rationale: string } | null>(null);
  const [showResolved, setShowResolved] = useState(false);

  const refresh = useCallback(async () => {
    const qs = showResolved
      ? "?hrStatus=all&tradingStatus=all"
      : "?hrStatus=pending&tradingStatus=open";
    const r = await api<CommitteeResponse>(`/api/v1/committee${qs}`);
    if (r.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    setDisabled(false);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setData(r.body);
    setMsg(null);
    setSelectedId((prev) => {
      if (prev) {
        const still =
          r.body.hrProposals.some((p) => p.id === prev) ||
          r.body.tradingDecisions.some((d) => d.id === prev);
        if (still) return prev;
      }
      const first = r.body.hrProposals[0]?.id ?? r.body.tradingDecisions[0]?.id ?? null;
      return first;
    });
  }, [showResolved]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const queueItems: QueueItem[] = useMemo(() => {
    if (!data) return [];
    const hr = data.hrProposals.map((p) => ({
      id: p.id,
      kind: "hr" as const,
      title: `${p.action}${p.agentDisplayName ? ` · ${p.agentDisplayName}` : " · new hire"}`,
      subtitle: p.rationale
        ? p.rationale.slice(0, 80)
        : "Awaiting Board President",
      status: p.status,
      createdAt: p.createdAt,
    }));
    const tr = data.tradingDecisions.map((d) => ({
      id: d.id,
      kind: "trading" as const,
      title: `${d.kind}${d.agentDisplayName ? ` · ${d.agentDisplayName}` : ""}`,
      subtitle: d.summary,
      status: d.status,
      createdAt: d.createdAt,
    }));
    return [...hr, ...tr].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [data]);

  const selectedHr = data?.hrProposals.find((p) => p.id === selectedId) ?? null;
  const selectedTrading =
    !selectedHr ? (data?.tradingDecisions.find((d) => d.id === selectedId) ?? null) : null;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(label);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function clearHr(id: string) {
    await run("HR proposal cleared and executed.", async () => {
      const r = await api(`/api/v1/committee/hr-proposals/${id}/clear`, {
        method: "POST",
        json: {},
      });
      if (!r.ok) throw new Error(errText(r.body.error));
    });
  }

  async function rejectHr(id: string) {
    await run("HR proposal rejected.", async () => {
      const r = await api(`/api/v1/committee/hr-proposals/${id}/reject`, {
        method: "POST",
        json: {},
      });
      if (!r.ok) throw new Error(errText(r.body.error));
    });
  }

  async function applyTrading(id: string) {
    await run("Trading decision applied (board).", async () => {
      const r = await api(`/api/v1/committee/trading-decisions/${id}/apply`, {
        method: "POST",
        json: {},
      });
      if (!r.ok) throw new Error(errText(r.body.error));
    });
  }

  async function dismissTrading(id: string) {
    await run("Trading decision dismissed.", async () => {
      const r = await api(`/api/v1/committee/trading-decisions/${id}/dismiss`, {
        method: "POST",
        json: {},
      });
      if (!r.ok) throw new Error(errText(r.body.error));
    });
  }

  async function proposeHire() {
    await run("Hire proposed — awaiting your clearance.", async () => {
      const r = await api<{ proposal?: { id?: string } }>("/api/v1/committee/hr-proposals", {
        method: "POST",
        json: {
          action: "hire",
          displayName: "Basic strategy",
          changeSummary: "Board proposed Basic strategy hire",
        },
      });
      if (!r.ok) throw new Error(errText(r.body.error));
      if (r.body.proposal?.id) setSelectedId(r.body.proposal.id);
    });
  }

  async function proposeModify(agentId: string, name: string) {
    await run(`Modify proposed for ${name}.`, async () => {
      const r = await api<{ proposal?: { id?: string } }>("/api/v1/committee/hr-proposals", {
        method: "POST",
        json: {
          action: "modify",
          agentId,
          changeSummary: "Board proposed risk dial-down",
        },
      });
      if (!r.ok) throw new Error(errText(r.body.error));
      if (r.body.proposal?.id) setSelectedId(r.body.proposal.id);
    });
  }

  async function proposeFire(agentId: string, rationale: string) {
    await run("Fire proposed — quant paused pending clearance.", async () => {
      const r = await api<{ proposal?: { id?: string } }>("/api/v1/committee/hr-proposals", {
        method: "POST",
        json: { action: "fire", agentId, rationale },
      });
      if (!r.ok) throw new Error(errText(r.body.error));
      setFireDraft(null);
      if (r.body.proposal?.id) setSelectedId(r.body.proposal.id);
    });
  }

  async function proposeTrading(
    agentId: string,
    name: string,
    kind: "pause" | "reduce_notional" | "note",
  ) {
    const summary =
      kind === "pause"
        ? `Pause ${name} trading`
        : kind === "reduce_notional"
          ? `Reduce notional for ${name}`
          : `Board note on ${name}`;
    await run("Trading eval opened and applied.", async () => {
      const r = await api("/api/v1/committee/trading-decisions", {
        method: "POST",
        json: {
          kind,
          agentId,
          summary,
          detail:
            kind === "reduce_notional"
              ? "Board cut max notional by ~50% (no President vote)."
              : undefined,
          apply: true,
        },
      });
      if (!r.ok) throw new Error(errText(r.body.error));
    });
  }

  if (disabled) {
    return (
      <TradingHqFrame><main className="ag-shell cm-shell">
        <h1 style={{ marginTop: 0 }}>Boardroom</h1>
        <p className="muted">{msg}</p>
      </main></TradingHqFrame>
    );
  }

  const reports = data?.boardReports ?? [];

  return (
    <TradingHqFrame><main className="ag-shell cm-shell">
      <BoardroomStage />
      <details className="thq-details">
      <summary>Board queues, reports and roster actions</summary>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Event-Driven Risk Policy & Governance</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Boardroom
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
            CRO guardrails, live-preflight graduation sign-off, and milestone votes. You are Managing
            Partner & Chief Risk Officer.
          </p>
        </div>
      </div>

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/floor/office">
          Manager’s Office
        </Link>
        <button
          className="btn btn-ghost"
          type="button"
          onClick={() => setShowResolved((v) => !v)}
        >
          {showResolved ? "Show open only" : "Include resolved"}
        </button>
        {data && (data.pendingHrCount > 0 || data.openTradingCount > 0) ? (
          <span className="dash-nav-badge" style={{ alignSelf: "center" }}>
            {(data.pendingHrCount ?? 0) + (data.openTradingCount ?? 0)} Decisions Ready
          </span>
        ) : (
          <span className="muted" style={{ fontSize: "0.85rem", alignSelf: "center" }}>
            No decisions waiting — Day-1 desks stay on paper soak until live-preflight is green.
          </span>
        )}
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <Coachmark
        storageKey={COACH_KEYS.boardroom}
        className="boardroom-coach"
        title="You are Board President"
        body="Only HR (Hire / Modify / Fire) needs your Clear or Reject — Fire proposals require a rationale. Trading decisions are board-owned and can apply without your vote."
        cta="Back to Floor"
        onCta={() => router.push("/dashboard/floor")}
      />

      <div className="cm-layout cm-layout--presence">
        <aside className="card cm-sidebar">
          <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Queues</h2>
          <EscalationQueue
            items={queueItems}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </aside>
        <CasePanel
          hr={selectedHr}
          trading={selectedTrading}
          busy={busy}
          onClearHr={(id) => void clearHr(id)}
          onRejectHr={(id) => void rejectHr(id)}
          onApplyTrading={(id) => void applyTrading(id)}
          onDismissTrading={(id) => void dismissTrading(id)}
        />
      </div>

      <section className="card" style={{ marginTop: "1.25rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Manager reports inbox</h2>
        <p className="muted" style={{ margin: "0.25rem 0 0.75rem", fontSize: "0.85rem" }}>
          Packets sent from the Manager’s Office. Inbox only — does not auto-trigger HR or trading.
        </p>
        {reports.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No reports yet. Compose one in the Manager’s Office.
          </p>
        ) : (
          <ul className="cm-board-list">
            {reports.map((r) => (
              <li key={r.id} className="cm-board-row">
                <div>
                  <strong>{r.title}</strong>
                  <span className="muted" style={{ marginLeft: "0.5rem", fontSize: "0.8rem" }}>
                    {r.sentAt ? new Date(r.sentAt).toLocaleString() : ""}
                  </span>
                  <p className="muted" style={{ margin: "0.35rem 0 0", whiteSpace: "pre-wrap" }}>
                    {r.body}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div style={{ marginTop: "1.25rem" }}>
        <RosterActions
          rows={data?.performance ?? []}
          busy={busy}
          fireDraft={fireDraft}
          onFireDraftChange={setFireDraft}
          onProposeHire={() => void proposeHire()}
          onProposeModify={(id, name) => void proposeModify(id, name)}
          onProposeFire={(id, rationale) => void proposeFire(id, rationale)}
          onProposeTrading={(id, name, kind) => void proposeTrading(id, name, kind)}
        />
      </div>
      </details>
    </main></TradingHqFrame>
  );
}
