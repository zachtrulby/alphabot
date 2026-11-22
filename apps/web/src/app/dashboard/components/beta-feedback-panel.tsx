"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  BETA_FEEDBACK_CATEGORIES,
  BETA_FEEDBACK_CATEGORY_LABELS,
  type BetaFeedbackCategory,
} from "@/lib/beta-feedback";

type Props = {
  /** Controlled open state; when omitted, panel manages its own toggle. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Fired after a successful submit. */
  onSubmitted?: () => void;
  /** Compact trigger for campus footer / chrome. */
  triggerClassName?: string;
  triggerLabel?: string;
};

export function BetaFeedbackPanel(props: Props) {
  const pathname = usePathname() ?? "/dashboard/campus";
  const controlled = props.open !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlled ? Boolean(props.open) : internalOpen;

  const [category, setCategory] = useState<BetaFeedbackCategory>("ux");
  const [rating, setRating] = useState<number | "">("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  function setOpen(next: boolean) {
    if (controlled) props.onOpenChange?.(next);
    else setInternalOpen(next);
    if (!next) {
      setMsg(null);
      setOk(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setOk(false);
    const res = await api<{ error?: unknown }>("/api/v1/beta-feedback", {
      method: "POST",
      json: {
        category,
        rating: rating === "" ? null : rating,
        body,
        pageRoute: pathname,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setMsg(errText(res.body.error) || "Could not send feedback");
      return;
    }
    setOk(true);
    setBody("");
    setRating("");
    setMsg("Thanks — filed for the Board President.");
    props.onSubmitted?.();
  }

  return (
    <div className="beta-feedback">
      {!controlled ? (
        <button
          type="button"
          className={props.triggerClassName ?? "campus-text-btn"}
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          {props.triggerLabel ?? "Beta feedback"}
        </button>
      ) : null}

      {open ? (
        <div className="beta-feedback-panel" role="dialog" aria-label="Beta feedback">
          <div className="beta-feedback-panel-head">
            <strong>Beta feedback</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <p className="muted beta-feedback-hint">
            Ticker House is a working beta prototype. Tell us what broke, confused, or delighted —
            route <code>{pathname}</code> is attached automatically.
          </p>
          <form className="beta-feedback-form" onSubmit={(e) => void submit(e)}>
            <label className="beta-feedback-field">
              <span>Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as BetaFeedbackCategory)}
                disabled={busy}
              >
                {BETA_FEEDBACK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {BETA_FEEDBACK_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="beta-feedback-field">
              <span>Rating (optional)</span>
              <select
                value={rating === "" ? "" : String(rating)}
                onChange={(e) => setRating(e.target.value === "" ? "" : Number(e.target.value))}
                disabled={busy}
              >
                <option value="">Skip</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </label>
            <label className="beta-feedback-field beta-feedback-field--full">
              <span>What should we know?</span>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={4}
                maxLength={4000}
                required
                disabled={busy}
                placeholder="E.g. plaque click felt unclear, Floor hire capped oddly…"
              />
            </label>
            <div className="beta-feedback-actions">
              <button className="btn" type="submit" disabled={busy || !body.trim()}>
                {busy ? "Sending…" : "Send feedback"}
              </button>
              {msg ? (
                <span className={ok ? "beta-feedback-ok" : "beta-feedback-err"}>{msg}</span>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
