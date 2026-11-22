"use client";

import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      setError(j.error ?? "Registration failed");
      return;
    }
    const sign = await signIn("credentials", { email, password, redirect: false });
    if (sign?.error) {
      setError("Account created but sign-in failed");
      return;
    }
    router.push("/dashboard/getting-started");
    router.refresh();
  }

  return (
    <main style={{ maxWidth: 420, margin: "4rem auto", padding: "0 1.25rem" }}>
      <h1>Create account</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        After register you land in Getting Started (paper-first): kill off → start bot → Campus → Floor → Hire Basic. Live
        trading stays off until you confirm later. Webull sandbox keys are optional.
      </p>
      <form onSubmit={onSubmit} className="card" style={{ display: "grid", gap: "0.75rem" }}>
        <label>
          <div className="muted" style={{ fontSize: "0.85rem" }}>
            Email
          </div>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{ width: "100%", padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)", background: "#0b1018", color: "var(--text)" }}
          />
        </label>
        <label>
          <div className="muted" style={{ fontSize: "0.85rem" }}>
            Password (min 8)
          </div>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
            style={{ width: "100%", padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)", background: "#0b1018", color: "var(--text)" }}
          />
        </label>
        {error ? <p style={{ color: "var(--danger)", margin: 0 }}>{error}</p> : null}
        <button className="btn" type="submit">
          Register
        </button>
      </form>
      <p className="muted" style={{ marginTop: "1rem" }}>
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </main>
  );
}
