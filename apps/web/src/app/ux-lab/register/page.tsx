"use client";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function LabRegister() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const registration = await fetch("/api/v1/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      if (!registration.ok) { const body = await registration.json(); throw new Error(body.error || "Could not create account."); }
      const result = await signIn("credentials", { email, password, redirect: false });
      if (result?.error) setError("Email or password was not recognized.");
      else { router.push("/ux-lab"); router.refresh(); }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create account."); }
    finally { setBusy(false); }
  }
  return <main className="ux-sign-in">
    <p className="ux-eyebrow">Alphabot · experience lab</p>
    <h1>Build your first strategy.</h1>
    <p className="muted">Build, simulate, evaluate, and improve a strategy. Synthetic experiments only.</p>
    <form className="card ux-stack" onSubmit={submit}>
      <label className="label">Email<input className="input" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="label">Password<input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="bad" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Creating account…" : "Create account & enter lab"}</button>
    </form>
    <p className="muted">Already registered? <Link href="/ux-lab/sign-in">Sign in</Link>.</p>
    <Link href="/dashboard/campus">Open the existing Campus</Link>
  </main>;
}
