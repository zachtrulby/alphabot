// Run: node --experimental-strip-types scripts/ux-strategy-lab-smoke.mjs
// UX-002: exercise the guided contracts against the pinned localhost lab, without workers.
import { readWorkflow, workflowHref, workflowResume, workflowNavigation } from '../apps/web/src/lib/strategy-workflow.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
const env = parseEnv(readFileSync('.env.management.local', 'utf8'));
const target = new URL(env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1'); assert.equal(target.port, '55432');
assert.equal(target.pathname, '/alphabot_mgmt001'); assert.equal(target.username, 'alphabot_mgmt001');
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const base = 'http://localhost:3101';
function client() {
  const jar = new Map();
  return async (path, body) => {
    const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', signal: AbortSignal.timeout(60000), headers: { cookie: [...jar].map(([k,v]) => `${k}=${v}`).join('; '), ...(body ? { 'content-type': body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) }, body: body ? body instanceof URLSearchParams ? body : JSON.stringify(body) : undefined });
    for (const value of res.headers.getSetCookie()) { const pair = value.split(';')[0]; const i = pair.indexOf('='); jar.set(pair.slice(0,i), pair.slice(i+1)); }
    const text = await res.text(); return { status: res.status, text };
  };
}
async function json(c, path, body, status = 200) { const r = await c(path, body); assert.equal(r.status, status, `${path}: ${r.text.slice(0,200)}`); return JSON.parse(r.text); }
async function login(c, credentials) { const { csrfToken } = await json(c, '/api/auth/csrf'); await c('/api/auth/callback/credentials', new URLSearchParams({ csrfToken, ...credentials, callbackUrl: base + '/ux-lab' })); assert.equal((await json(c, '/api/auth/session')).user.email, credentials.email); }
async function identity(label) { const c = client(); const credentials = { email: `${label}-${Date.now()}@alphabot.local`, password: randomBytes(24).toString('hex') }; const record = await json(c, '/api/v1/auth/register', credentials); await login(c, credentials); return { c, credentials, ...record }; }
try {
  const anon = client(); await json(anon, '/api/v1/ux-lab/experiments', undefined, 401);
  assert.equal((await anon('/ux-lab/experiments')).status, 307);
  const demo = await identity('ux002-contract'); const { c, workspaceId } = demo;
  assert.deepEqual((await json(c, '/api/v1/ux-lab/experiments')).runs, []);
  const before = await json(c, '/api/v1/paper-portfolio');
  const first = (await json(c, '/api/v1/agents')).agents[0];
  const agent = await json(c, `/api/v1/agents/${first.id}`); const original = agent.activeVersion;
  const created = await json(c, '/api/v1/agents', { displayName: 'UX002 contract strategy', origin: 'custom', config: { ...original.config, symbols: ['BTC/USDT'] }, activate: false }, 201);
  const config = created.version.config;
  assert.equal(created.activeVersionId, null);
  const v2 = (await json(c, `/api/v1/agents/${created.id}/versions`, { config: { ...config, stdDevEntryMultiplier: 2 }, changeSummary: 'UX002: threshold only', activate: false }, 201)).version;
  const request = { agentId: created.id, versionIds: [created.version.id, v2.id], scenario: 'ranging', seed: 42 };
  const compared = await json(c, '/api/v1/ux-lab/experiments', request, 201);
  const repeat = await json(c, '/api/v1/ux-lab/experiments', request, 201);
  assert.deepEqual(compared.results.map(r => [r.metrics,r.dataHash]), repeat.results.map(r => [r.metrics,r.dataHash]));
  const list = await json(c, `/api/v1/ux-lab/experiments?comparisonId=${compared.comparisonId}`);
  assert.equal(list.runs.length, 2); assert.equal(new Set(list.runs.map(r => r.metaJson.dataHash)).size, 1);
  for (const r of list.runs) { assert.equal(r.agentId, created.id); assert.ok(r.agentVersionId); assert.equal(r.signal.action.length > 0, true); assert.ok(r.policy.checks.some(c => c.code === 'KILL_SWITCH' && !c.ok)); const record = await json(c, `/api/v1/mind-map/runs/${r.id}`); assert.equal(record.cards.length, 4); assert.equal(record.edges.length, 3); }
  const after = await json(c, `/api/v1/agents/${created.id}`);
  assert.equal(after.activeVersion, null); assert.equal(after.versions.length, 2);
  assert.deepEqual(after.versions.find(v => v.id === created.version.id).config, config);
  const resumed = client(); await login(resumed, demo.credentials);
  const recent = (await json(resumed, '/api/v1/ux-lab/experiments?limit=1')).runs[0];
  assert.equal(recent.metaJson.scenario, 'ranging'); assert.equal(recent.metaJson.seed, 42); assert.ok(recent.config);
  const other = await identity('ux002-tenancy');
  assert.deepEqual((await json(other.c, `/api/v1/ux-lab/experiments?comparisonId=${compared.comparisonId}`)).runs, []);
  await json(other.c, `/api/v1/ux-lab/experiments?agentId=${created.id}`, undefined, 404);
  await json(other.c, `/api/v1/agents/${created.id}`, undefined, 404);
  await json(other.c, `/api/v1/agents/${created.id}/versions`, { config, activate: false }, 404);
  await json(c, '/api/v1/ux-lab/experiments?limit=51', undefined, 400);
  await json(c, '/api/v1/ux-lab/experiments?comparisonId=invalid', undefined, 400);
  await json(c, '/api/v1/ux-lab/experiments?unexpected=1', undefined, 400);
  await json(c, '/api/v1/ux-lab/experiments', { ...request, seed: -1 }, 400);
  await json(c, `/api/v1/agents/${created.id}/versions`, { config: { ...config, stdDevEntryMultiplier: 0 }, activate: false }, 400);
  for (const path of ['/ux-lab','/ux-lab/my-agents','/ux-lab/history','/ux-lab/experiments',`/ux-lab/agents/${created.id}?step=evaluate&runId=${recent.id}`, '/dashboard/campus','/dashboard/floor']) assert.equal((await c(path)).status, 200, path);
  const context = { agentId: created.id, versionId: v2.id, runId: recent.id, scenario: 'ranging', seed: '42', step: 'evaluate' };
  const returnUrl = workflowResume(context);
  assert.deepEqual(readWorkflow(new URL(returnUrl, base).searchParams), context);
  assert.equal(workflowNavigation(context).length, 4);
  for (const destination of ['/ux-lab', '/ux-lab/my-agents', '/ux-lab/history', '/dashboard/campus', `/dashboard/floor/${created.id}`, '/dashboard/arena?mode=paper', '/dashboard/committee', '/dashboard/legacies', '/dashboard/mind-map']) {
    const href = workflowHref(destination, context);
    assert.deepEqual(readWorkflow(new URL(href,base).searchParams), context);
    const html = await c(href); assert.equal(html.status, 200, destination);
    assert.ok(!html.text.includes('NEXT_HTTP_ERROR_FALLBACK'), destination);
    if (destination.startsWith('/dashboard')) {
      // Some canonical clients render only a loading screen on the server; their hydrated
      // navigation is intentionally left to the pending browser test, not asserted here.
      if (html.text.includes('Strategy workflow')) {
        assert.ok(html.text.includes(created.id) && html.text.includes(v2.id) && html.text.includes(recent.id), 'Server-rendered navigation keeps canonical selection IDs');
        assert.equal((html.text.match(/aria-current="page"/g) ?? []).length, 1, 'Exactly one active destination in server-rendered connected navigation');
      } else assert.ok(html.text.includes('Loading'), `Expected client loading state: ${destination}`);
    }
  }
  const floor = await json(c, '/api/v1/floor');
  assert.equal(floor.agents.find(a => a.id === first.id).activeVersion.id, original.id);
  assert.equal(floor.agents.find(a => a.id === created.id).activeVersion, null);
  assert.equal(floor.runningCount, 0);
  assert.equal((await json(c, '/api/v1/campus')).runningCount, 0);
  assert.equal((await json(c, '/api/v1/agents?archived=1')).agents.length, 0);
  assert.equal((await json(c, '/api/v1/committee')).hrProposals.length, 0);
  assert.equal((await json(c, '/api/v1/leaderboard?mode=paper&window=30d')).rows.length, 0);
  assert.deepEqual(await json(c, '/api/v1/paper-portfolio'), before);
  const safety = { orders: await db.orderIntent.count({ where: { workspaceId } }), brokerOrders: await db.brokerOrder.count({ where: { workspaceId } }), outcomes: await db.agentTradeOutcome.count({ where: { workspaceId } }), metricSnapshots: await db.agentMetricSnapshot.count({ where: { agent: { workspaceId } } }), runningBots: await db.botInstance.count({ where: { status: 'running' } }), venueConnections: await db.venueConnection.count() };
  for (const [k,v] of Object.entries(safety)) assert.equal(v, 0, k);
  const report = { passed: true, testedAt: new Date().toISOString(), agentId: created.id, originalVersion: created.version.id, improvedVersion: v2.id, comparisonId: compared.comparisonId, sameInputs: true, reproduced: true, tenancy: true, persistence: true, sharedContextRoundTrip: true, canonicalServerRoutes: true, safety };
  writeFileSync('.tools/local-lab/ux002-contract-validation.json', JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
} finally { await db.$disconnect(); }
