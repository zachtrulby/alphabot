"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  BETA_FEEDBACK_CATEGORIES,
  BETA_FEEDBACK_CATEGORY_LABELS,
  type BetaFeedbackCategory,
} from "@/lib/beta-feedback";
import { DashboardNav } from "../dashboard-nav";
import { BetaFeedbackPanel } from "../components/beta-feedback-panel";

type FeedbackRow = {
  id: string;
  category: string;
  rating: number | null;
  body: string;
  pageRoute: string;
  createdAt: string;
};

export function FeedbackInboxClient() {
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [filter, setFilter] = useState<"" | BetaFeedbackCategory>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const refresh = useCallback(async () => {
    const q = filter ? `?category=${encodeURIComponent(filter)}` : "";
    const res = await api<{ feedback?: FeedbackRow[]; error?: unknown }>(`/api/v1/beta-feedback${q}`);
    if (!res.ok) {
      setMsg(errText(res.body.error) || "Could not load feedback");
      return;
    }
    setRows(res.body.feedback ?? []);
    setMsg(null);
  }, [filter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <main className="dash-shell beta-inbox">
      <header className="beta-inbox-header">
        <div>
          <p className="campus-kicker">Board President · beta inbox</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.65rem" }}>Beta feedback</h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "36rem" }}>
            Workspace-scoped notes from beta testers. Soft archive of product friction — not a trading
            queue.
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-start" }}>
          <DashboardNav includeHome={false} />
          <Link className="btn btn-ghost" href="/dashboard/campus">
            ← Campus
          </Link>
        </div>
      </header>

      <div className="beta-inbox-toolbar row" style={{ gap: "0.75rem", flexWrap: "wrap" }}>
        <label className="beta-feedback-field" style={{ margin: 0 }}>
          <span>Filter</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as "" | BetaFeedbackCategory)}
          >
            <option value="">All categories</option>
            {BETA_FEEDBACK_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {BETA_FEEDBACK_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-ghost" type="button" onClick={() => void refresh()}>
          Refresh
        </button>
        <button className="btn" type="button" onClick={() => setFormOpen((v) => !v)}>
          {formOpen ? "Hide form" : "Leave feedback"}
        </button>
      </div>

      {formOpen ? (
        <BetaFeedbackPanel
          open={formOpen}
          onOpenChange={setFormOpen}
          onSubmitted={() => void refresh()}
        />
      ) : null}

      {msg ? <p className="muted">{msg}</p> : null}

      {rows.length === 0 ? (
        <p className="muted">No feedback yet for this workspace.</p>
      ) : (
        <ul className="beta-inbox-list">
          {rows.map((r) => (
            <li key={r.id} className="beta-inbox-item">
              <div className="beta-inbox-meta">
                <span className="beta-inbox-cat">
                  {BETA_FEEDBACK_CATEGORY_LABELS[r.category as BetaFeedbackCategory] ?? r.category}
                </span>
                {r.rating != null ? <span className="beta-inbox-rating">{r.rating}/5</span> : null}
                <span className="muted">{new Date(r.createdAt).toLocaleString()}</span>
                <code className="beta-inbox-route">{r.pageRoute}</code>
              </div>
              <p className="beta-inbox-body">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
