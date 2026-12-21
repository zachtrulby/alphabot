"use client";

import {
  buildProvenanceAuditStamp,
  type ProvenanceAuditStampInput,
} from "@/lib/provenance-audit-stamp";

export function ProvenanceAuditStamp(props: {
  input: ProvenanceAuditStampInput;
  dense?: boolean;
  className?: string;
}) {
  const stamp = buildProvenanceAuditStamp(props.input);

  return (
    <div
      className={`prov-stamp${props.dense ? " is-dense" : ""}${props.className ? ` ${props.className}` : ""}`}
      aria-label="Provenance Audit Stamp"
    >
      <div className="prov-stamp-head">
        <span className="prov-stamp-label">Provenance Audit</span>
        <span className={`mkt-tier mkt-tier--${stamp.tier}`}>{stamp.label}</span>
      </div>
      <p className="prov-stamp-summary">{stamp.summaryLine}</p>
      <ul className="prov-stamp-cues">
        {stamp.cues.map((c) => (
          <li key={c.id} className={c.gated ? "is-gated" : ""}>
            <span className="prov-stamp-cue-name">{c.shortLabel}</span>
            <span className="prov-stamp-cue-val">{c.value}</span>
          </li>
        ))}
      </ul>
      {!props.dense ? (
        <p className="muted prov-stamp-foot">
          OOS {stamp.oosSurvivalRatio.toFixed(2)}×
          {stamp.maxDrawdownPct != null ? ` · DD ${stamp.maxDrawdownPct.toFixed(1)}%` : ""}
          {" · "}
          {stamp.hitRatePct.toFixed(0)}% hit (never shown alone)
        </p>
      ) : null}
    </div>
  );
}
