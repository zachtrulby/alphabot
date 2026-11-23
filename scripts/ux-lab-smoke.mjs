// Local-only integration validation. Creates labeled test accounts; never starts a worker.
// Run: node --experimental-strip-types scripts/ux-lab-smoke.mjs
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parseEnv } from "node:util";
import { PrismaClient } from "@prisma/client";
import { runMonteCarloBacktest, computeSignal } from "@alphabot/quant";

const env = parseEnv(readFileSync('.env.management.local', 'utf8'));
const target = new URL(env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1'); assert.equal(target.port, '55432');
assert.equal(target.pathname, '/alphabot_mgmt001'); assert.equal(target.username, 'alphabot_mgmt001');
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const base = 'http://localhost:3101';
function engineParity(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'number') assert.ok(Math.abs(actual[key] - value) < 1e-10 * Math.max(1, Math.abs(value)), `Engine parity: ${key}`);
    else assert.deepEqual(actual[key], value);
  }
}
function client() {
  const jar = new Map();
  return async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const r = await fetch(base + path, { method, redirect: 'manual', signal: AbortSignal.timeout(60000),
      headers: { cookie: [...jar].map(([k,v]) => `${k}=${v}`).join('; '), ...(body ? { 'content-type': body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) },
      body: body ? body instanceof URLSearchParams ? body : JSON.stringify(body) : undefined,
    });
    for (const cookie of r.headers.getSetCookie()) {
      const pair = cookie.split(';')[0]; const i = pair.indexOf('='); jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return { status: r.status, location: r.headers.get('location'), body: await r.text() };
  };
}
async function json(c, path, body, status = 200, method) {
  const r = await c(path, body, method);
  assert.equal(r.status, status, `${path}: ${r.body.slice(0, 300)}`);
  return JSON.parse(r.body);
}
async function account(label) {
  const c = client();
  const credentials = { email: `${label}-${Date.now()}@alphabot.local`, password: randomBytes(24).toString('hex'), name: label === 'ux001-demo' ? 'UX-001 demo' : 'UX-001 tenancy test' };
  const registration = await json(c, '/api/v1/auth/register', credentials);
  const { csrfToken } = await json(c, '/api/auth/csrf');
  const login = await c('/api/auth/callback/credentials', new URLSearchParams({ csrfToken, email: credentials.email, password: credentials.password, callbackUrl: base + '/ux-lab' }));
  assert.ok([200, 302].includes(login.status));
  assert.equal((await json(c, '/api/auth/session')).user.email, credentials.email);
  return { c, credentials, ...registration };
}
try {
  const identity = await db.$queryRaw`SELECT current_database() AS db`;
  assert.equal(identity[0].db, 'alphabot_mgmt001');
  const anonymous = client();
  assert.equal((await anonymous('/ux-lab')).status, 307);
  assert.match((await anonymous('/ux-lab')).location, /ux-lab\/sign-in/);
  assert.equal((await anonymous('/ux-lab/sign-in')).status, 200);
  assert.equal((await anonymous('/api/v1/ux-lab/experiments', {})).status, 401);
  const demo = await account('ux001-demo'); const { c, workspaceId } = demo;
  mkdirSync('.tools/local-lab', { recursive: true });
  writeFileSync('.tools/local-lab/ux-demo-account.json', JSON.stringify(demo.credentials, null, 2), { mode: 0o600 });
  const workspace = await json(c, '/api/v1/workspace');
  assert.equal(workspace.botMode, 'paper'); assert.equal(workspace.killSwitch, true); assert.equal(workspace.liveTradingEnabled, false);
  const inventory = await json(c, '/api/v1/agents'); assert.equal(inventory.agents.length, 1); assert.equal(inventory.agents[0].botStatus, 'stopped');
  assert.equal((await json(c, '/api/v1/mind-map/runs')).runs.length, 0);
  assert.equal((await json(c, '/api/v1/market-data/connections')).connections.length, 0);
  assert.equal((await json(c, '/api/v1/committee')).hrProposals.length, 0);
  const first = inventory.agents[0];
  const detail = await json(c, `/api/v1/agents/${first.id}`);
  const v1 = detail.activeVersion;
  const beforeBook = await json(c, '/api/v1/paper-portfolio');
  assert.equal(beforeBook.cashUsd, 100000); assert.deepEqual(beforeBook.positions, []);
  const beforeAccounting = {
    orders: await db.orderIntent.count({ where: { workspaceId } }),
    broker: await db.brokerOrder.count({ where: { workspaceId } }),
    outcomes: await db.agentTradeOutcome.count({ where: { workspaceId } }),
    metrics: await db.agentMetricSnapshot.count({ where: { agent: { workspaceId } } }),
  };
  const v2 = (await json(c, `/api/v1/agents/${first.id}/versions`, { config: { ...v1.config, feeBps: v1.config.feeBps + 25, stdDevEntryMultiplier: 2 }, changeSummary: 'UX-001: higher entry threshold and fees', activate: false }, 201)).version;
  assert.notEqual(v1.id, v2.id);
  assert.equal((await json(c, `/api/v1/agents/${first.id}`)).activeVersion.id, v1.id);
  await json(c, '/api/v1/agents', { displayName: 'UX-001 second agent', origin: 'clone', config: v1.config, activate: true }, 201);
  assert.equal((await json(c, '/api/v1/agents')).agents.length, 2);
  const request = { agentId: first.id, versionIds: [v1.id, v2.id], scenario: 'ranging', seed: 42 };
  const results = [];
  for (const scenario of ['trending', 'ranging', 'volatile']) {
    const result = await json(c, '/api/v1/ux-lab/experiments', { ...request, scenario }, 201);
    assert.equal(result.source, 'synthetic'); assert.equal(result.results.length, 2);
    assert.equal(result.results[0].dataHash, result.results[1].dataHash);
    assert.notDeepEqual(result.results[0].metrics, result.results[1].metrics);
    for (const saved of result.results) {
      const lineage = await json(c, `/api/v1/mind-map/runs/${saved.runId}`);
      assert.equal(lineage.cards.length, 4); assert.equal(lineage.edges.length, 3);
      const marketCard = lineage.cards.find(x => x.cardType === 'MarketSnapshot');
      const monteCarloCard = lineage.cards.find(x => x.cardType === 'MonteCarloSummary');
      assert.ok(lineage.edges.some(e => e.fromCardId === marketCard.id && e.toCardId === monteCarloCard.id && e.kind === 'performance_link'), 'MC results must branch from inputs, not imply the diagnostic policy drives MC paths');
      const input = lineage.cards.find(x => x.cardType === 'MarketSnapshot').payloadJson;
      assert.equal(input.source, 'synthetic');
      const expected = runMonteCarloBacktest({ profile: input.config, barsBySymbolTf: input.barsBySymbolTf, seed: 42 });
      engineParity(saved.metrics, expected.metrics);
      const inputBars = input.barsBySymbolTf[input.config.symbols[0]];
      const expectedSignal = computeSignal({ closes1h: inputBars['1h'].map(b => b.close), closes24h: inputBars['24h'].map(b => b.close), holding: false, entryK: input.config.stdDevEntryMultiplier });
      const signal = lineage.cards.find(x => x.cardType === 'Signal').payloadJson;
      engineParity(signal, expectedSignal);
      const policy = lineage.cards.find(x => x.cardType === 'PolicyDecision').payloadJson;
      assert.equal(policy.checks.find(x => x.code === 'KILL_SWITCH').ok, false);
    }
    results.push(result);
  }
  const repeated = await json(c, '/api/v1/ux-lab/experiments', request, 201);
  assert.deepEqual(repeated.results.map(r => [r.metrics, r.dataHash]), results[1].results.map(r => [r.metrics, r.dataHash]));
  const changedSeed = await json(c, '/api/v1/ux-lab/experiments', { ...request, seed: 43 }, 201);
  assert.notEqual(changedSeed.results[0].dataHash, repeated.results[0].dataHash);
  assert.equal(new Set(results.map(r => r.results[0].dataHash)).size, 3);
  await json(c, '/api/v1/ux-lab/experiments', { ...request, versionIds: [v1.id, v1.id] }, 400);
  await json(c, '/api/v1/ux-lab/experiments', { ...request, seed: -1 }, 400);
  await json(c, '/api/v1/ux-lab/experiments', { ...request, seed: 1.5 }, 400);
  await json(c, '/api/v1/ux-lab/experiments', { ...request, scenario: 'historical' }, 400);
  const other = await account('ux001-tenancy');
  await json(other.c, '/api/v1/ux-lab/experiments', request, 404);
  await json(other.c, `/api/v1/mind-map/runs/${results[0].results[0].runId}`, undefined, 404);
  const otherAgent = (await json(other.c, '/api/v1/agents')).agents[0];
  await json(c, '/api/v1/ux-lab/experiments', { ...request, versionIds: [otherAgent.activeVersion.id] }, 404);
  await db.workspace.update({ where: { id: workspaceId }, data: { botMode: 'live_shadow' } });
  try { await json(c, '/api/v1/ux-lab/experiments', request, 409); }
  finally { await db.workspace.update({ where: { id: workspaceId }, data: { botMode: 'paper' } }); }
  await json(c, '/api/v1/committee/hr-proposals', { action: 'hire', displayName: 'UX-001 proposal fixture', config: v1.config }, 201);
  await json(c, '/api/v1/committee/trading-decisions', { kind: 'note', summary: 'UX-001: review the synthetic comparison; do not execute it' }, 201);
  const governance = await json(c, '/api/v1/committee');
  assert.equal(governance.hrProposals.length, 1); assert.equal(governance.tradingDecisions.length, 1);
  // Exercise the existing paper protection control on the labeled test user only.
  await db.user.update({ where: { id: demo.userId }, data: { killSwitch: false } });
  try { await json(c, '/api/v1/kill-switch', { enabled: true }); }
  finally { await db.user.update({ where: { id: demo.userId }, data: { killSwitch: true } }); }
  assert.deepEqual(await json(c, '/api/v1/paper-portfolio'), beforeBook);
  assert.deepEqual({
    orders: await db.orderIntent.count({ where: { workspaceId } }), broker: await db.brokerOrder.count({ where: { workspaceId } }),
    outcomes: await db.agentTradeOutcome.count({ where: { workspaceId } }), metrics: await db.agentMetricSnapshot.count({ where: { agent: { workspaceId } } }),
  }, beforeAccounting);
  assert.equal(await db.botInstance.count({ where: { workspaceId, status: 'running' } }), 0);
  assert.equal(await db.venueConnection.count({ where: { workspaceId } }), 0);
  const afterVersion = await db.agentVersion.findUnique({ where: { id: v1.id } });
  assert.equal(afterVersion.configHash, v1.configHash); assert.deepEqual(afterVersion.configJson, v1.config);
  for (const path of ['/ux-lab', `/ux-lab/agents/${first.id}`, '/dashboard/campus', '/dashboard/floor', '/dashboard/floor/office', '/dashboard/committee', '/dashboard/arena', `/dashboard/floor/${first.id}`]) assert.equal((await c(path)).status, 200, path);
  const report = { checkedAt: new Date().toISOString(), demoEmail: demo.credentials.email, agentId: first.id, prototypeUrl: `${base}/ux-lab`, detailUrl: `${base}/ux-lab/agents/${first.id}`, scenarios: ['trending','ranging','volatile'], deterministic: true, accountingUnchanged: true, originalRoutesRespond: true, results };
  writeFileSync('.tools/local-lab/ux-validation.json', JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log('PASS: authentication, new idle account, multiple agents, no feeds/history, pending governance, paper protection, all scenarios, deterministic seed replay, identical comparison inputs, actual engine parity, lineage, tenancy, validation errors, unchanged accounting, and canonical route responses.');
  console.log(`Demo: ${report.detailUrl}`);
  console.log('Demo credentials: .tools/local-lab/ux-demo-account.json (0600); verification report: .tools/local-lab/ux-validation.json.');
} finally { await db.$disconnect(); }
