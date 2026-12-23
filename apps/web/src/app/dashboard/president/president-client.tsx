"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { TradingHqFrame } from "../trading-hq/trading-hq-frame";

type Hr = {
  id: string;
  action: string;
  status: string;
  agentDisplayName: string | null;
  rationale: string | null;
  createdAt: string;
  resolutionNote: string | null;
};
type Trading = {
  id: string;
  kind: string;
  status: string;
  agentDisplayName: string | null;
  summary: string;
  detail: string | null;
  createdAt: string;
  appliedAt: string | null;
};
type Committee = { hrProposals: Hr[]; tradingDecisions: Trading[] };

/** President's Room: HR proposals waiting for the President, using the existing clear/reject routes. */
export function PresidentClient() {
  const [data, setData] = useState<Committee | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await api<Committee>("/api/v1/committee?hrStatus=all&tradingStatus=all");
    if (r.ok) setData(r.body);
    else setMsg(r.status === 404 ? "Board data is off for this workspace." : errText(r.body.error));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function decide(id: string, action: "clear" | "reject") {
    setBusy(true);
    setMsg(null);
    const r = await api(`/api/v1/committee/hr-proposals/${id}/${action}`, { method: "POST", json: {} });
    setBusy(false);
    setMsg(r.ok ? (action === "clear" ? "Proposal cleared and executed." : "Proposal rejected.") : errText(r.body.error));
    await refresh();
  }

  const pending = data?.hrProposals.filter((p) => p.status === "pending") ?? [];
  const resolved = data?.hrProposals.filter((p) => p.status !== "pending") ?? [];
  const applied = data?.tradingDecisions.filter((d) => d.status === "applied") ?? [];

  return (
    <TradingHqFrame>
      <main className="ag-shell">
        <h1 className="thq-room-title">President's Room</h1>
        <p className="muted">You are Board President. Hire, modify and fire proposals wait here for your decision.</p>
        {msg ? <p className="muted" role="status">{msg}</p> : null}

        <section aria-labelledby="pr-waiting">
          <h2 id="pr-waiting" className="thq-sub">Waiting for your approval · {data ? pending.length : "—"}</h2>
          {!data ? (
            <p className="muted">Loading…</p>
          ) : pending.length === 0 ? (
            <p className="muted">No decisions are waiting for you.</p>
          ) : (
            <ul className="thq-cards">
              {pending.map((p) => (
                <li key={p.id} className="card">
                  <strong style={{ textTransform: "capitalize" }}>
                    {p.action}
                    {p.agentDisplayName ? ` · ${p.agentDisplayName}` : " · new hire"}
                  </strong>
                  <span className="muted thq-small" style={{ display: "block" }}>Filed {new Date(p.createdAt).toLocaleString()}</span>
                  {p.rationale ? <p style={{ margin: "0.5rem 0" }}>{p.rationale}</p> : null}
                  <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
                    <button className="btn" type="button" disabled={busy} onClick={() => void decide(p.id, "clear")}>
                      Clear (execute)
                    </button>
                    <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void decide(p.id, "reject")}>
                      Reject
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="pr-applied">
          <h2 id="pr-applied" className="thq-sub">Applied by the board</h2>
          <p className="muted thq-small">For your information. These are board trading decisions already applied.</p>
          {data && applied.length === 0 ? <p className="muted">None recorded.</p> : null}
          <ul className="thq-plain">
            {applied.map((d) => (
              <li key={d.id}>
                <strong>{d.summary}</strong>
                <span className="muted thq-small"> · {d.kind}{d.agentDisplayName ? ` · ${d.agentDisplayName}` : ""} · {new Date(d.appliedAt ?? d.createdAt).toLocaleString()}</span>
                {d.detail ? <p className="muted thq-small" style={{ margin: "0.2rem 0 0" }}>{d.detail}</p> : null}
              </li>
            ))}
          </ul>
        </section>

        {resolved.length > 0 ? (
          <details className="thq-details">
            <summary>Past decisions · {resolved.length}</summary>
            <ul className="thq-plain">
              {resolved.map((p) => (
                <li key={p.id}>
                  <span style={{ textTransform: "capitalize" }}>{p.action}</span>
                  {p.agentDisplayName ? ` · ${p.agentDisplayName}` : ""} · {p.status}
                  {p.resolutionNote ? <span className="muted"> · {p.resolutionNote}</span> : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <p><Link className="thq-txtbtn" href="/dashboard/floor">← Back to Overview</Link></p>
      </main>
    </TradingHqFrame>
  );
}

