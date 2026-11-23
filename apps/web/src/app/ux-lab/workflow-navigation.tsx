"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { readWorkflow, workflowHref, workflowNavigation, workflowResume, type WorkflowContext } from "@/lib/strategy-workflow";
export function AdvancedLinks({ context }: { context: WorkflowContext }) {
  return <details className="sl-advanced"><summary>Related Alphabot experiences</summary><p>Operational screens keep their own purpose. Synthetic results never become trading results. Your saved selection travels with these links.</p><div className="ux-links" style={{ display: "flex", flexWrap: "wrap", gap: "1rem" }}>
    {context.runId ? <Link href={workflowHref("/dashboard/mind-map", context)}>Decision Chain · exact evidence</Link> : <span className="muted">Decision Chain · available after a saved experiment</span>}
    <Link href={workflowHref(context.agentId ? `/dashboard/floor/${context.agentId}` : "/dashboard/floor", context)}>Floor · operational agent state</Link>
    <Link href={workflowHref(`/dashboard/arena${context.agentId ? `?highlight=${context.agentId}` : ""}`, context)}>Arena · recorded performance</Link>
    <Link href={workflowHref("/dashboard/committee", context)}>Boardroom · governance</Link>
    <Link href={workflowHref("/dashboard/legacies", context)}>Legacies · retired agents</Link>
    <Link href={workflowHref("/dashboard/campus", context)}>Ticker House · Campus</Link>
  </div><p className="muted">Manager’s Office remains an advanced operational destination in Campus. Its inbox can apply directives on load; it is excluded from the simulation-only demonstration.</p></details>;
}
/** Shared primary navigation on canonical screens when entered from the guided workflow. */
export function WorkflowNavigation() {
  const search = useSearchParams(); const pathname = usePathname(); const context = readWorkflow(search);
  const current = pathname.startsWith("/dashboard") ? "Experiments" : pathname === "/ux-lab" ? "Home" : pathname === "/ux-lab/my-agents" ? "My Agents" : pathname === "/ux-lab/history" ? "History" : "Experiments";
  return <section className="card" style={{ margin: "1rem 0", padding: "1rem", borderColor: "var(--brass)" }}>
    <nav className="dash-nav" aria-label="Strategy Lab">{workflowNavigation(context).map(([label,href]) => <Link key={label} className={`btn btn-ghost dash-nav-link${label === current ? " is-active" : ""}`} href={href} aria-current={label === current ? "page" : undefined}>{label}</Link>)}</nav>
    <p><strong>Strategy workflow · synthetic simulation only.</strong> This is an advanced {pathname.includes("mind-map") ? "decision evidence" : "operational"} view. Its active agent/version and recorded performance may differ from the version being tested.</p>
    <p><Link href={workflowResume(context)}>Return to {context.step ?? "Build"}{context.runId ? " · saved experiment" : " · strategy"}</Link></p>
    {context.versionId && <details><summary>Selection identifiers</summary><p>Agent: {context.agentId} · tested version: {context.versionId} · saved record: {context.runId ?? "not saved yet"}</p></details>}
    <AdvancedLinks context={context} />
  </section>;
}
