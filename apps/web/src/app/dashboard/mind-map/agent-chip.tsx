"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export function AgentChip() {
  const [agent, setAgent] = useState<{ id: string; displayName: string } | null>(null);
  const [off, setOff] = useState(false);

  useEffect(() => {
    void fetch("/api/v1/agents")
      .then(async (r) => {
        if (r.status === 404) {
          setOff(true);
          return null;
        }
        return r.json();
      })
      .then((j) => {
        if (!j) return;
        const active = (j.agents ?? []).find((a: { isActive?: boolean }) => a.isActive);
        if (active) setAgent({ id: active.id, displayName: active.displayName });
        else if (j.agents?.[0])
          setAgent({ id: j.agents[0].id, displayName: j.agents[0].displayName });
      })
      .catch(() => null);
  }, []);

  if (off) {
    return (
      <div className="mm-agent-chip muted">
        Agents flag off · <Link href="/dashboard/agents">Collection</Link>
      </div>
    );
  }

  if (!agent) {
    return (
      <div className="mm-agent-chip muted">
        No active agent · <Link href="/dashboard/agents">Create one</Link>
      </div>
    );
  }

  return (
    <div className="mm-agent-chip row" style={{ gap: "0.5rem" }}>
      <span>
        Active agent: <strong>{agent.displayName}</strong>
      </span>
      <Link
        className="btn btn-ghost"
        href={`/dashboard/agents/${agent.id}`}
        style={{ padding: "0.25rem 0.55rem" }}
      >
        Edit
      </Link>
      <Link className="btn btn-ghost" href="/dashboard/agents" style={{ padding: "0.25rem 0.55rem" }}>
        Collection
      </Link>
    </div>
  );
}
