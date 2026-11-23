#!/usr/bin/env node
// This launcher deliberately cannot accept a database URL, Compose file, or service name.
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createServer, createConnection } from "node:net";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const state = resolve(root, ".tools/local-lab");
const envFile = resolve(root, ".env.management.local");
const lima = resolve(root, ".tools/lima-runtime/bin/limactl");
const instance = "mgmt001";
const project = "alphabot-nick-mgmt001";
const url = "http://localhost:3101";
const pidFile = resolve(state, "web.json");
mkdirSync(state, { recursive: true, mode: 0o700 });

// Do not inherit another project's connection strings, broker variables, or Docker context.
const baseEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "TERM", "USER", "SHELL"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const runtimeEnv = { ...baseEnv,
  LIMA_HOME: resolve(root, ".tools/lima-state"),
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function run(command, args, options = {}) {
  const r = spawnSync(command, args, { cwd: root, env: baseEnv, stdio: "inherit", ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${command.split("/").at(-1)} failed (exit ${r.status})`);
  return r.stdout?.toString().trim();
}
function vm(args, options = {}) { return run(lima, args, { env: runtimeEnv, ...options }); }
function settings() {
  if (!existsSync(envFile)) throw new Error("Run setup first; local secrets file is missing.");
  const e = parseEnv(readFileSync(envFile, "utf8"));
  const allowed = ["ALPHABOT_LOCAL_LAB", "LAB_DATABASE_PASSWORD", "LAB_REDIS_PASSWORD", "AUTH_SECRET", "ENCRYPTION_KEY", "DATABASE_URL", "REDIS_URL", "NEXTAUTH_URL"];
  if (Object.keys(e).some(k => !allowed.includes(k))) throw new Error("Unexpected variable in local lab environment; broker/runtime overrides are forbidden.");
  for (const dir of [root, resolve(root, "apps/web")]) {
    for (const name of [".env", ".env.local", ".env.development", ".env.development.local"]) {
      if (existsSync(resolve(dir, name))) throw new Error(`Conflicting auto-loaded environment file: ${resolve(dir, name)}`);
    }
  }
  for (const key of ["LAB_DATABASE_PASSWORD", "LAB_REDIS_PASSWORD", "AUTH_SECRET", "ENCRYPTION_KEY"]) {
    if (!/^[a-f0-9]{64}$/.test(e[key] ?? "")) throw new Error(`Invalid local secret: ${key}`);
  }
  const database = `postgresql://alphabot_mgmt001:${e.LAB_DATABASE_PASSWORD}@127.0.0.1:55432/alphabot_mgmt001?schema=public`;
  const redis = `redis://:${e.LAB_REDIS_PASSWORD}@127.0.0.1:56379/0`;
  if (e.DATABASE_URL !== database || e.REDIS_URL !== redis || e.NEXTAUTH_URL !== url) {
    throw new Error("Local database/Redis/auth configuration changed; refusing to target another environment.");
  }
  if (e.ALPHABOT_LOCAL_LAB !== "1") throw new Error("Local lab marker missing.");
  chmodSync(envFile, 0o600);
  return { ...baseEnv, ...e, AUTH_URL: url, AUTH_TRUST_HOST: "true", NEXT_TELEMETRY_DISABLED: "1" };
}
function compose(args, options = {}) {
  const e = settings();
  let yaml = readFileSync(resolve(root, "infra/docker-compose.local-lab.yml"), "utf8");
  // Only hex secrets are interpolated; YAML never leaves stdin or enters process arguments.
  yaml = yaml.replace(/\$\{(LAB_DATABASE_PASSWORD|LAB_REDIS_PASSWORD):[^}]+\}/g, (_, k) => e[k]);
  return vm(["shell", "--workdir=/tmp", instance, "docker", "compose", "--project-name", project,
    "--project-directory", "/tmp", "-f", "-", ...args], { stdio: ["pipe", "inherit", "inherit"], input: yaml, ...options });
}
async function freePort(port) {
  await new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", () => fail(new Error(`127.0.0.1:${port} is occupied; nothing was stopped.`)));
    s.listen(port, "127.0.0.1", () => s.close(ok));
  });
}
async function installRuntime() {
  if (existsSync(lima)) return;
  if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("This local runtime bootstrap requires Apple Silicon macOS.");
  const archive = resolve(state, "lima-2.3.0-Darwin-arm64.tar.gz");
  const response = await fetch("https://github.com/lima-vm/lima/releases/download/v2.3.0/lima-2.3.0-Darwin-arm64.tar.gz");
  if (!response.ok) throw new Error(`Runtime download failed: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== "b7af444bd8f91d3c307477e562f2cf3bd7595d62b9429185e4fa841563578cfc") {
    throw new Error("Lima archive checksum mismatch.");
  }
  writeFileSync(archive, bytes, { mode: 0o600 });
  mkdirSync(resolve(root, ".tools/lima-runtime"), { recursive: true });
  run("tar", ["-xzf", archive, "-C", resolve(root, ".tools/lima-runtime")]);
}
async function infrastructure() {
  if (!existsSync(lima)) throw new Error("Run setup to install the repository-local Lima runtime.");
  if (!existsSync(resolve(runtimeEnv.LIMA_HOME, instance, "lima.yaml"))) {
    await freePort(55432); await freePort(56379);
    vm(["create", "--yes", `--name=${instance}`, "--mount-none", resolve(root, "infra/local-lab.lima.yaml")]);
  }
  vm(["start", "--yes", instance]);
  compose(["up", "-d", "--wait", "--wait-timeout", "120", "postgres", "redis"]);
  for (const port of [55432, 56379]) {
    let ready = false;
    for (let n = 0; n < 60 && !ready; n++) {
      ready = await new Promise(ok => {
        const socket = createConnection({ host: "127.0.0.1", port });
        socket.setTimeout(1000);
        socket.once("connect", () => { socket.destroy(); ok(true); });
        socket.once("error", () => { socket.destroy(); ok(false); });
        socket.once("timeout", () => { socket.destroy(); ok(false); });
      });
      if (!ready) await sleep(500);
    }
    if (!ready) throw new Error(`Lima localhost forwarding not ready on ${port}.`);
  }
}
async function database({ enforce = false, identityOnly = false } = {}) {
  const e = settings();
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url: e.DATABASE_URL } } });
  try {
    const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role, current_setting('server_version_num') AS version`;
    if (identity.db !== "alphabot_mgmt001" || identity.role !== "alphabot_mgmt001" || !identity.version.startsWith("16")) {
      throw new Error("Database identity/version mismatch.");
    }
    if (identityOnly) return { database: identity.db, role: identity.role, postgresMajor: 16 };
    if (await db.venueConnection.count()) throw new Error("Venue connections exist in the lab; refusing startup. Review locally before proceeding.");
    if (enforce) {
      await db.$transaction([
        db.workspace.updateMany({ data: { botMode: "paper", liveTradingEnabled: false } }),
        db.user.updateMany({ data: { killSwitch: true } }),
        db.botInstance.updateMany({ data: { status: "stopped" } }),
      ]);
    }
    const summary = {
      database: identity.db, role: identity.role, postgresMajor: 16,
      workspaces: await db.workspace.count(),
      unsafeWorkspaces: await db.workspace.count({ where: { OR: [{ botMode: { not: "paper" } }, { liveTradingEnabled: true }] } }),
      runningBots: await db.botInstance.count({ where: { status: "running" } }),
      usersWithKillOff: await db.user.count({ where: { killSwitch: false } }),
      venueConnections: await db.venueConnection.count(),
    };
    if (summary.unsafeWorkspaces || summary.runningBots || summary.usersWithKillOff) throw new Error(`Unsafe lab state: ${JSON.stringify(summary)}`);
    return summary;
  } finally { await db.$disconnect(); }
}
async function redisCheck() {
  const { default: Redis } = await import("ioredis");
  const redis = new Redis(settings().REDIS_URL, { lazyConnect: true, connectTimeout: 3000, retryStrategy: () => null });
  try {
    await redis.connect();
    const info = await redis.info("server");
    if (!/^redis_version:7\./m.test(info)) throw new Error("Expected Redis 7.");
    return { ping: await redis.ping(), database: 0, port: 56379 };
  } finally { redis.disconnect(); }
}
function ownedWeb() {
  if (!existsSync(pidFile)) return null;
  const info = JSON.parse(readFileSync(pidFile, "utf8"));
  const r = spawnSync("ps", ["-p", String(info.pid), "-o", "command="], { encoding: "utf8" });
  if (r.status !== 0) return null;
  if (!r.stdout.includes(resolve(root, "scripts/local-lab.mjs")) || !r.stdout.includes("web-child")) {
    throw new Error("Saved PID belongs to another process; refusing to signal it.");
  }
  return info;
}
async function startWeb() {
  if (ownedWeb()) { console.log(`Web already running: ${url}`); return; }
  await freePort(3101);
  const log = openSync(resolve(state, "web.log"), "a", 0o600);
  const child = spawn(process.execPath, [resolve(root, "scripts/local-lab.mjs"), "web-child"], {
    cwd: root, env: settings(), detached: true, stdio: ["ignore", log, log],
  });
  closeSync(log);
  child.unref();
  writeFileSync(pidFile, JSON.stringify({ pid: child.pid, url }), { mode: 0o600 });
  for (let n = 0; n < 90; n++) {
    try {
      const r = await fetch("http://127.0.0.1:3101/api/v1/health", { signal: AbortSignal.timeout(3000) });
      if (r.ok && (await r.json()).db === "up") { console.log(`Ready: ${url} (bound to 127.0.0.1)`); return; }
    } catch {}
    if (!ownedWeb()) throw new Error("Web exited; inspect .tools/local-lab/web.log.");
    await sleep(1000);
  }
  throw new Error("Web health timed out; inspect .tools/local-lab/web.log.");
}
async function stopWeb() {
  const info = ownedWeb();
  if (!info) return;
  process.kill(-info.pid, "SIGTERM");
  for (let n = 0; n < 20; n++) { if (!ownedWeb()) return; await sleep(250); }
  throw new Error("Web did not stop cleanly; refusing forced termination.");
}

try {
  const action = process.argv[2];
  if (process.argv.length !== 3) throw new Error("Usage: node scripts/local-lab.mjs setup|up|down|status|schema");
  if (action === "setup") {
    if (!existsSync(envFile)) {
      const secret = () => randomBytes(32).toString("hex");
      const pg = secret(), redis = secret();
      writeFileSync(envFile, `# Generated local-only secrets. Never commit.\nALPHABOT_LOCAL_LAB=1\nLAB_DATABASE_PASSWORD=${pg}\nLAB_REDIS_PASSWORD=${redis}\nDATABASE_URL=postgresql://alphabot_mgmt001:${pg}@127.0.0.1:55432/alphabot_mgmt001?schema=public\nREDIS_URL=redis://:${redis}@127.0.0.1:56379/0\nENCRYPTION_KEY=${secret()}\nAUTH_SECRET=${secret()}\nNEXTAUTH_URL=${url}\n`, { flag: "wx", mode: 0o600 });
    }
    settings();
    await installRuntime();
    await infrastructure();
    run(process.execPath, [resolve(root, "node_modules/prisma/build/index.js"), "generate", "--schema=packages/db/prisma/schema.prisma"], { env: settings() });
    console.log(await database({ identityOnly: true }));
    // db push is additive by default: never pass --accept-data-loss or --force-reset.
    run(process.execPath, [resolve(root, "node_modules/prisma/build/index.js"), "db", "push", "--schema=packages/db/prisma/schema.prisma"], { env: settings() });
    console.log(await database({ enforce: true }));
    console.log(await redisCheck());
    console.log("Setup complete. Run: node scripts/local-lab.mjs up");
  } else if (action === "up") {
    settings();
    await infrastructure();
    console.log(await database({ enforce: true }));
    await redisCheck();
    for (const pkg of ["@alphabot/core-domain", "@alphabot/db", "@alphabot/quant", "@alphabot/venues"]) {
      run("npm", ["run", "build", "-w", pkg], { env: settings() });
    }
    await startWeb();
  } else if (action === "web-child") {
    const child = spawn(process.execPath, [resolve(root, "node_modules/next/dist/bin/next"), "dev", resolve(root, "apps/web"), "--hostname", "127.0.0.1", "--port", "3101"], { cwd: root, env: settings(), stdio: "inherit" });
    process.on("SIGTERM", () => child.kill("SIGTERM"));
    process.on("SIGINT", () => child.kill("SIGINT"));
    child.on("exit", code => process.exit(code ?? 0));
  } else if (action === "down") {
    await stopWeb();
    compose(["stop", "postgres", "redis"]);
    vm(["stop", instance]);
    console.log("Stopped only this lab's web, containers, and VM. Data volumes retained.");
  } else if (action === "schema") {
    await database();
    run(process.execPath, [resolve(root, "node_modules/prisma/build/index.js"), "db", "push", "--schema=packages/db/prisma/schema.prisma"], { env: settings() });
  } else if (action === "status") {
    compose(["ps"]);
    console.log(await database());
    console.log(await redisCheck());
    console.log({ web: ownedWeb() ? url : "stopped" });
  } else throw new Error("Usage: node scripts/local-lab.mjs setup|up|down|status|schema");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
