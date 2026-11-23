// Authenticates through the real HTTP endpoints; never invokes a trading action.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = "http://localhost:3101";
const env = parseEnv(readFileSync(resolve(root, ".env.management.local"), "utf8"));
assert.equal(env.ALPHABOT_LOCAL_LAB, "1");
assert.equal(new URL(env.DATABASE_URL).hostname, "127.0.0.1");
assert.equal(new URL(env.DATABASE_URL).port, "55432");
const cookies = new Map();
async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options, redirect: "manual", signal: AbortSignal.timeout(60000),
    headers: { ...options.headers, cookie: [...cookies].map(([k,v]) => `${k}=${v}`).join("; ") },
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const i = pair.indexOf("=");
    cookies.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return response;
}
assert.deepEqual(await (await request("/api/v1/health")).json(), { ok: true, db: "up" });
assert.equal((await request("/api/v1/workspace")).status, 401);
assert.ok([302, 307].includes((await request("/dashboard/campus")).status));
const accountFile = resolve(root, ".tools/local-lab/smoke-account.json");
const reused = existsSync(accountFile);
const account = reused ? JSON.parse(readFileSync(accountFile, "utf8")) : {
  email: `smoke-${Date.now()}@alphabot.local`, password: randomBytes(24).toString("hex"), name: "Local smoke test",
};
if (!reused) {
  const registration = await request("/api/v1/auth/register", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(account),
  });
  assert.equal(registration.status, 200);
  assert.ok((await registration.json()).workspaceId);
  writeFileSync(accountFile, JSON.stringify(account, null, 2), { mode: 0o600 });
}
const { csrfToken } = await (await request("/api/auth/csrf")).json();
assert.ok(csrfToken);
const login = await request("/api/auth/callback/credentials", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", "X-Auth-Return-Redirect": "1" },
  body: new URLSearchParams({ csrfToken, email: account.email, password: account.password, callbackUrl: `${base}/dashboard/campus` }),
});
assert.ok(login.status === 200 || login.status === 302);
const session = await (await request("/api/auth/session")).json();
assert.equal(session.user.email, account.email);
const workspaceResponse = await request("/api/v1/workspace");
assert.equal(workspaceResponse.status, 200);
const workspace = await workspaceResponse.json();
assert.equal(workspace.botMode, "paper");
assert.equal(workspace.liveTradingEnabled, false);
const paper = await (await request("/api/v1/paper-portfolio")).json();
assert.equal(paper.cashUsd, 100000);
assert.deepEqual(paper.positions, []);
assert.equal((await request("/dashboard/campus")).status, 200);
assert.equal((await request("/dashboard/floor/office")).status, 200);
const status = spawnSync(process.execPath, [resolve(root, "scripts/local-lab.mjs"), "status"], { cwd: root, stdio: "inherit" });
assert.equal(status.status, 0);
console.log(`PASS: health, access control, ${reused ? "persisted test account" : "registration"}, session login, authenticated Campus/Office, $100k paper workspace, database and Redis safety.`);
console.log("Test account retained only in .tools/local-lab/smoke-account.json (0600).");
