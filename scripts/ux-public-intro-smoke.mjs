// Run: node --experimental-strip-types scripts/ux-public-intro-smoke.mjs
// UX-003: public sample, account transition, persistence, and isolation contracts.
import { PUBLIC_BEHAVIORS, PUBLIC_SCENARIOS, publicSelection, publicContinueHref, publicStrategyConfig } from '../apps/web/src/lib/public-strategy-demo.ts';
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
function parity(actual, expected) { for (const [k,v] of Object.entries(expected)) if (typeof v === 'number') assert.ok(Math.abs(actual[k] - v) < 1e-10 * Math.max(1,Math.abs(v)), k); else assert.deepEqual(actual[k],v); }
try {
  const catalogue = JSON.parse(readFileSync('apps/web/src/app/ux-lab/sample-data/public-samples.json','utf8'));
  const anon = client();
  const home = await anon('/'); assert.equal(home.status,200); assert.match(home.text,/Try Alphabot/); assert.match(home.text,/No real money/);
  for (const behavior of Object.keys(PUBLIC_BEHAVIORS)) for (const scenario of Object.keys(PUBLIC_SCENARIOS)) {
    const id = `${behavior}.${scenario}`;
    assert.equal(publicSelection(id).id,id);
    const page = await anon(`/ux-lab/try?sample=${id}&view=result`); assert.equal(page.status,200);
    assert.ok(page.text.includes('precomputed') || page.text.includes('sample'),id);
    assert.ok(page.text.includes(catalogue.samples[id].signal.action === 'buy' ? 'The agent found a dip' : 'The agent chose to wait'),id);
    const register = await anon(`/ux-lab/register?sample=${id}`); assert.equal(register.status,200); assert.match(register.text,/Your settings will open in Build/);
    const continuation = new URL(publicContinueHref(id),base); assert.equal(continuation.pathname,'/ux-lab/experiments'); assert.equal(continuation.searchParams.get('new'),'1'); assert.equal(continuation.searchParams.get('scenario'),scenario); assert.equal(continuation.searchParams.get('seed'),'42');
  }
  for (const invalid of ['__proto__.ranging','patient.toString','balanced.ranging.extra','historical','patient.ranging&agentId=private']) assert.equal(publicSelection(invalid),null);
  assert.equal(publicContinueHref('https://example.com'),'/ux-lab');
  assert.match((await anon('/ux-lab/try?sample=unavailable')).text,/That sample is unavailable/);
  for (const path of ['/api/v1/agents','/api/v1/workspace','/api/v1/ux-lab/experiments','/api/v1/mind-map/runs']) await json(anon,path,undefined,401);
  await json(anon,'/api/v1/ux-lab/experiments',{},401);
  assert.equal((await anon(publicContinueHref('patient.ranging'))).status,307);
  await json(anon,'/api/v1/auth/register',{email:'invalid',password:'short'},400);
  const demo = await identity('ux003-contract'); const {c,workspaceId} = demo;
  await json(anon,'/api/v1/auth/register',demo.credentials,409);
  const before = await json(c,'/api/v1/paper-portfolio');
  assert.deepEqual((await json(c,'/api/v1/ux-lab/experiments')).runs,[]);
  assert.equal((await c(publicContinueHref('patient.ranging'))).status,200);
  assert.deepEqual((await json(c,'/api/v1/ux-lab/experiments')).runs,[], 'Transition must not invent saved experiments');
  const config = publicStrategyConfig('patient');
  const agent = await json(c,'/api/v1/agents',{displayName:'UX003 sample continuation',origin:'custom',config,activate:false},201);
  assert.equal(agent.activeVersionId,null);
  const request = {agentId:agent.id,versionIds:[agent.version.id],scenario:'ranging',seed:42};
  const experiment = await json(c,'/api/v1/ux-lab/experiments',request,201);
  const result = experiment.results[0]; const sample = catalogue.samples['patient.ranging'];
  assert.equal(result.dataHash,sample.dataHash); assert.equal(result.configHash,sample.configHash); parity(result.metrics,sample.metrics);
  const saved = await json(c,`/api/v1/mind-map/runs/${result.runId}`);
  parity(saved.cards.find(c=>c.cardType==='Signal').payloadJson,sample.signal);
  assert.equal(saved.cards.length,4);assert.equal(saved.edges.length,3);
  const improved = (await json(c,`/api/v1/agents/${agent.id}/versions`,{config:{...config,stdDevEntryMultiplier:1.5},changeSummary:`UX003 comparison from ${result.runId}`,activate:false},201)).version;
  const compared = await json(c,'/api/v1/ux-lab/experiments',{...request,versionIds:[agent.version.id,improved.id]},201);
  assert.equal(compared.results[0].dataHash,compared.results[1].dataHash);
  const repeated = await json(c,'/api/v1/ux-lab/experiments',{...request,versionIds:[agent.version.id,improved.id]},201);
  assert.deepEqual(compared.results.map(r=>[r.metrics,r.dataHash]),repeated.results.map(r=>[r.metrics,r.dataHash]));
  const pair = (await json(c,`/api/v1/ux-lab/experiments?comparisonId=${compared.comparisonId}`)).runs;
  assert.deepEqual(new Set(pair.map(r=>r.signal.action)),new Set(['hold','buy']));
  const resumed = client(); await login(resumed,demo.credentials);
  const latest = (await json(resumed,'/api/v1/ux-lab/experiments?limit=1')).runs[0];assert.equal(latest.agentId,agent.id);assert.equal(latest.metaJson.seed,42);
  const other = await identity('ux003-tenancy');
  await json(other.c,`/api/v1/mind-map/runs/${result.runId}`,undefined,404);
  await json(other.c,'/api/v1/ux-lab/experiments',request,404);
  for (const path of ['/dashboard/campus','/dashboard/floor','/dashboard/committee','/dashboard/arena','/dashboard/legacies','/ux-lab/history','/ux-lab/my-agents']) assert.equal((await c(path)).status,200,path);
  assert.deepEqual(await json(c,'/api/v1/paper-portfolio'),before);
  assert.equal((await json(c,`/api/v1/agents/${agent.id}`)).activeVersion,null);
  const safety = { orders:await db.orderIntent.count({where:{workspaceId}}),brokerOrders:await db.brokerOrder.count({where:{workspaceId}}),outcomes:await db.agentTradeOutcome.count({where:{workspaceId}}),metrics:await db.agentMetricSnapshot.count({where:{agent:{workspaceId}}}),runningBots:await db.botInstance.count({where:{status:'running'}}),venues:await db.venueConnection.count() };
  for (const [k,v] of Object.entries(safety)) assert.equal(v,0,k);
  const report={passed:true,testedAt:new Date().toISOString(),publicSamples:9,sampleAccountParity:true,anonymousIsolation:true,registration:true,emptyHistory:true,immutableVersions:true,reproducibleComparison:true,persistedResume:true,tenantIsolation:true,agentId:agent.id,runId:result.runId,safety};
  writeFileSync('.tools/local-lab/ux003-contract-validation.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
} finally { await db.$disconnect(); }
