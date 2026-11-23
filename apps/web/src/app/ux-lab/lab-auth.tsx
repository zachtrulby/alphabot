"use client";
import Link from "next/link";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, errText } from "@/lib/api-client";
import { PUBLIC_BEHAVIORS, PUBLIC_SCENARIOS, publicContinueHref, publicSelection } from "@/lib/public-strategy-demo";
import { readWorkflow, workflowResume } from "@/lib/strategy-workflow";

/** Same authentication provider; public samples carry only validated selection, never private records. */
export function LabAuth({ registration = false }: { registration?: boolean }) {
  const router = useRouter(); const search = useSearchParams();
  const sample = publicSelection(search.get("sample"));
  const workflow = readWorkflow(search);
  const destination = sample ? publicContinueHref(sample.id) : workflow.agentId ? workflowResume(workflow) : "/ux-lab";
  const query = sample ? new URLSearchParams({ sample: sample.id }).toString() : workflow.agentId ? new URLSearchParams(Object.entries(workflow).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString() : "";
  const suffix = query ? `?${query}` : "";
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (registration && !created) {
        const response = await api("/api/v1/auth/register", { method: "POST", json: { email, password } });
        if (!response.ok) throw new Error(errText(response.body.error));
        setCreated(true);
      }
      const result = await signIn("credentials", { email, password, redirect: false });
      if (!result || result.error) setError(registration ? "Your account may already be created. Sign in with the same details to continue." : "Email or password was not recognized.");
      else { router.push(destination); router.refresh(); }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not reach Alphabot. Please try again."); }
    finally { setBusy(false); }
  }
  return <main className="ux-sign-in">
    <Link className="ux-breadcrumb" href={sample ? `/ux-lab/try?sample=${sample.id}&view=result` : "/"}>{sample ? "Back to your sample" : "About Alphabot"}</Link>
    <p className="ux-eyebrow">Alphabot · Strategy Lab</p>
    <h1>{registration ? "Keep your idea. Keep learning." : "Welcome back."}</h1>
    <p className="muted">{registration ? "Save configurations, understand decisions, and compare changes in your own simulation workspace." : "Sign in to continue your saved experiments."}</p>
    {sample && <aside className="ux-notice" aria-label="Settings carried from the sample"><strong>{PUBLIC_BEHAVIORS[sample.behavior].label} · {PUBLIC_SCENARIOS[sample.scenario].label} · seed {sample.seed}</strong><p>Your settings will open in Build. Review and explicitly save your agent, then rerun to create your own experiment. The public sample is not imported as account history.</p></aside>}
    {search.has("sample") && !sample && <p className="warn">That sample is unavailable. You can still enter Strategy Lab and build an agent.</p>}
    <form className="card ux-stack" onSubmit={submit} aria-busy={busy}>
      <label className="label">Email<input className="input" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="label">Password<input className="input" type="password" autoComplete={registration ? "new-password" : "current-password"} minLength={registration ? 8 : undefined} required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="bad" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? registration && !created ? "Creating account…" : "Signing in…" : registration && !created ? "Create account & continue" : "Open Strategy Lab"}</button>
    </form>
    <p className="muted">{registration ? <>Already registered? <Link href={`/ux-lab/sign-in${suffix}`}>Sign in</Link>.</> : <>New to Alphabot? <Link href={`/ux-lab/register${suffix}`}>Create an account</Link>.</>}</p>
    <p className="muted">Simulation only. No real money or brokerage setup.</p>
    <Link href="/dashboard/campus">Ticker House · original experience</Link>
  </main>;
}
