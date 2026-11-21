"use client";

import Link from "next/link";

type Props = {
  name: string | null;
  isActive?: boolean;
  onEdit?: () => void;
};

/** Compact active-agent chip for mind-map header (UX §6.2). */
export function AgentChip({ name, isActive, onEdit }: Props) {
  if (!name) {
    return (
      <div className="ag-chip ag-chip--empty">
        <span className="muted">No active agent</span>
        <Link className="btn btn-ghost" href="/dashboard/agents" style={{ padding: "0.25rem 0.55rem", fontSize: "0.8rem" }}>
          Create agent
        </Link>
      </div>
    );
  }
  return (
    <div className="ag-chip">
      <div>
        <div className="ag-chip-kicker">Active agent</div>
        <div className="ag-chip-name">
          {name}
          {isActive ? <span className="ag-pill ag-pill--ok">Running</span> : null}
        </div>
      </div>
      <div className="row" style={{ gap: "0.35rem" }}>
        {onEdit ? (
          <button className="btn btn-ghost" type="button" onClick={onEdit} style={{ padding: "0.25rem 0.55rem", fontSize: "0.8rem" }}>
            Edit
          </button>
        ) : null}
        <Link className="btn btn-ghost" href="/dashboard/agents" style={{ padding: "0.25rem 0.55rem", fontSize: "0.8rem" }}>
          Agents
        </Link>
      </div>
    </div>
  );
}
