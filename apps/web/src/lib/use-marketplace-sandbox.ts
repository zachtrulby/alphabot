"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api-client";
import { isMarketplaceDemoSandboxEnabled } from "./marketplace-entitlements";
import {
  createDefaultSandboxState,
  loadSandboxState,
  loadoutBadgesForAgent,
  type LoadoutBadge,
  type MarketplaceSandboxState,
} from "./marketplace-sandbox";

type WorkspaceLite = { workspaceId: string };

/**
 * Client hook: workspace-scoped demo sandbox state + per-agent loadout badges.
 * Safe no-op when demo sandbox flag is off.
 */
export function useMarketplaceSandbox() {
  const demoSandbox = isMarketplaceDemoSandboxEnabled();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [state, setState] = useState<MarketplaceSandboxState | null>(null);

  const refresh = useCallback(async () => {
    if (!demoSandbox) {
      setState(null);
      return;
    }
    const r = await api<WorkspaceLite>("/api/v1/workspace");
    if (!r.ok) {
      setWorkspaceId(null);
      setState(createDefaultSandboxState("local"));
      return;
    }
    const wid = r.body.workspaceId;
    setWorkspaceId(wid);
    setState(loadSandboxState(wid));
  }, [demoSandbox]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!demoSandbox || !workspaceId) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.includes(workspaceId)) {
        setState(loadSandboxState(workspaceId));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [demoSandbox, workspaceId]);

  const badgesFor = useCallback(
    (agentId: string): LoadoutBadge[] => loadoutBadgesForAgent(state, agentId),
    [state],
  );

  return { demoSandbox, workspaceId, state, setState, refresh, badgesFor };
}
