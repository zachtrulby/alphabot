"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";

type Hr = { id: string; action: string; status: string; agentDisplayName: string | null; rationale: string | null; createdAt: string };
type Trading = { id: string; kind: string; status: string; agentDisplayName: string | null; summary: string; detail: string | null; createdAt: string; appliedAt: string | null };
type Report = { id: string; title: string; body: string; status: string; sentAt: string | null; createdAt: string };
type Committee = { hrProposals: Hr[]; tradingDecisions: Trading[]; boardReports?: Report[] };

function useCommitteeAll() {
  const [data, setData] = useState<Committee | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const r = await api<Committee>("/api/v1/committee?hrStatus=all&tradingStatus=all");
    if (r.ok) {
      setData(r.body);
      setError(null);
    } else {
      setError(r.status === 404 ? "Board data is off for this workspace." : errText(r.body.error));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { data, error, refresh };
}

function when(s: string | null) {
  return s ? new Date(s).toLocaleString() : "";
}

/** Animated Boardroom: seats light up only from real board records; otherwise an honest empty state. */
export function BoardroomStage() {
  const { data, error } = useCommitteeAll();
  const pendingHr = data?.hrProposals.filter((p) => p.status === "pending") ?? [];
  const openTrading = data?.tradingDecisions.filter((d) => d.status === "open") ?? [];
  const reports = data?.boardReports ?? [];
  // Open decisions record what is waiting, not that the board is meeting. No stored data marks a board
  // session as running, so the stage never animates as "in session"; it states the open counts instead.
  const openCount = pendingHr.length + openTrading.length;
  const openText = [
    openTrading.length ? `${openTrading.length} board decision${openTrading.length === 1 ? "" : "s"} open` : "",
    pendingHr.length ? `${pendingHr.length} decision${pendingHr.length === 1 ? "" : "s"} waiting in the President's Room` : "",
  ].filter(Boolean).join(" · ");
  const latest =
    [...pendingHr.map((p) => ({ at: p.createdAt, text: `HR ${p.action}${p.agentDisplayName ? ` · ${p.agentDisplayName}` : ""} awaits the President's decision` })),
     ...openTrading.map((d) => ({ at: d.createdAt, text: `Board decision open: ${d.summary}` }))]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;

  return (
    <section className="thq-stage-wrap" aria-label="Boardroom">
      <h1 className="thq-room-title">Boardroom</h1>
      <p className="muted">
        The board reviews the floor and can pause a quant or cut its size. Anything that adds risk waits for you in the President's Room.
      </p>
      {error ? <p className="thq-banner bad" role="status">{error}</p> : null}
      {!data && !error ? <p className="muted">Loading board records…</p> : null}
      {data && openCount === 0 ? (
        <div className="thq-stage is-empty">
          <p style={{ margin: 0, fontWeight: 600 }}>The board is not in session.</p>
          <p className="muted" style={{ margin: "0.35rem 0 0" }}>
            {reports.length > 0
              ? `${reports.length} report${reports.length === 1 ? "" : "s"} from the Manager's Office ${reports.length === 1 ? "is" : "are"} in the inbox below. No board decision is open.`
              : "No open board decisions and no reports from the Manager's Office."}
          </p>
        </div>
      ) : null}
      {data && openCount > 0 ? (
        <>
          <div className="thq-stage is-still" role="img" aria-label="Boardroom seats: Manager's Office, Board, Board President">
            <div className={`thq-seat${reports.length ? " is-active" : ""}`}>
              <span className="thq-seat-dot">M</span>
              <span>Manager's Office</span>
            </div>
            <div className={`thq-seat${openTrading.length ? " is-active" : ""}`}>
              <span className="thq-seat-dot">B</span>
              <span>Board</span>
            </div>
            <div className={`thq-seat${pendingHr.length ? " is-active" : ""}`}>
              <span className="thq-seat-dot">P</span>
              <span>Board President (you)</span>
            </div>
          </div>
          <p className="thq-line thq-board-open" role="status">{openText.charAt(0).toUpperCase() + openText.slice(1)}. The board is not recorded as meeting.</p>
          {latest ? (
            <p className="thq-bubble">
              {latest.text} <span className="muted">· {when(latest.at)}</span>
            </p>
          ) : null}
          {pendingHr.length ? (
            <p className="thq-line">
              <Link href="/dashboard/president">{pendingHr.length} decision{pendingHr.length === 1 ? "" : "s"} waiting for you in the President's Room. Open →</Link>
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}


