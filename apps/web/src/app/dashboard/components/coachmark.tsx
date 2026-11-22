"use client";

import { useEffect, useState } from "react";
import { dismissCoach, isCoachDismissed, type CoachKey } from "@/lib/coachmarks";

export function Coachmark(props: {
  storageKey: CoachKey;
  title: string;
  body: string;
  cta?: string;
  onCta?: () => void;
  /** Extra class for placement (e.g. floor-coach). */
  className?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(!isCoachDismissed(props.storageKey));
  }, [props.storageKey]);

  if (!visible) return null;

  function dismiss() {
    dismissCoach(props.storageKey);
    setVisible(false);
  }

  return (
    <aside
      className={`coachmark${props.className ? ` ${props.className}` : ""}`}
      role="status"
      aria-live="polite"
    >
      <div className="coachmark-copy">
        <strong className="coachmark-title">{props.title}</strong>
        <p className="coachmark-body muted">{props.body}</p>
      </div>
      <div className="coachmark-actions">
        {props.onCta && props.cta ? (
          <button
            className="btn"
            type="button"
            onClick={() => {
              props.onCta?.();
              dismiss();
            }}
          >
            {props.cta}
          </button>
        ) : null}
        <button className="btn btn-ghost" type="button" onClick={dismiss}>
          Got it
        </button>
      </div>
    </aside>
  );
}
