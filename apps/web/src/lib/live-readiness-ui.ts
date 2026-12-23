/**
 * Tiny pub/sub so Floor CTAs can open the Live Readiness Drawer
 * owned by DashboardNav without prop drilling.
 */

type OpenListener = (opts?: { replayDay1?: boolean }) => void;

const listeners = new Set<OpenListener>();

export function subscribeLiveReadinessOpen(fn: OpenListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function requestOpenLiveReadiness(opts?: { replayDay1?: boolean }): void {
  for (const fn of listeners) fn(opts);
}
