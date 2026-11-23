/** URL-only navigation context. IDs always resolve through authenticated canonical APIs.
 * runId identifies a saved record, not proof of execution. Synthetic source is verified from metadata.
 * The workspace is always derived from the session, never from this URL.
 */
export const WORKFLOW_KEYS = ["agentId", "versionId", "runId", "compareFrom", "scenario", "seed", "step", "draftEntry", "draftMarket", "draftPaths"] as const;
export type WorkflowContext = Partial<Record<typeof WORKFLOW_KEYS[number], string>>;
export function readWorkflow(params: { get: (key: string) => string | null }): WorkflowContext {
  return Object.fromEntries(WORKFLOW_KEYS.flatMap(k => { const v = params.get(k); return v ? [[k,v]] : []; }));
}
export function workflowHref(path: string, context: WorkflowContext): string {
  const url = new URL(path, "http://workflow.local");
  url.searchParams.set("workflow", "1");
  for (const key of WORKFLOW_KEYS) if (context[key]) url.searchParams.set(key, context[key]!);
  return url.pathname + "?" + url.searchParams;
}
export function workflowResume(context: WorkflowContext) {
  return workflowHref(context.agentId ? `/ux-lab/agents/${encodeURIComponent(context.agentId)}` : "/ux-lab/experiments", context);
}
export function workflowNavigation(context: WorkflowContext) {
  return [["Home", workflowHref("/ux-lab", context)], ["My Agents", workflowHref("/ux-lab/my-agents", context)], ["Experiments", workflowResume(context)], ["History", workflowHref("/ux-lab/history", context)]];
}
