"use client";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function LabSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const result = await signIn("credentials", { email, password, redirect: false });
      if (result?.error) setError("Email or password was not recognized.");
      else { router.push("/ux-lab"); router.refresh(); }
    } catch { setError("Could not reach Alphabot. Please try again."); }
    finally { setBusy(false); }
  }
  return <main className="ux-sign-in">
    <p className="ux-eyebrow">Alphabot · experience lab</p>
    <h1>Your workspace, in focus.</h1>
    <p className="muted">Understand your agents, try a synthetic experiment, and follow the decisions behind it.</p>
    <form className="card ux-stack" onSubmit={submit}>
      <label className="label">Email<input className="input" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="label">Password<input className="input" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="bad" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Signing in…" : "Open workspace"}</button>
    </form>
    <p className="muted">New to Alphabot? <Link href="/register">Create an account</Link>, then return here to explore.</p>
    <Link href="/dashboard/campus">Open the existing Campus</Link>
  </main>;
}
