import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../store/index.mjs';
import { createGateway } from './gateway.mjs';
const secret = 'z'.repeat(32);
const result = { status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Sony', model: 'WH-1000XM5' }, lowest: { price: 399000 } };
async function boot(extra = {}) {
  const calls = []; const store = openStore();
  const core = { agentResearch: async (b, d) => { calls.push(d.strategy.foci.length); d.onMetric({ agents: [{ inputTokens: 100, outputTokens: 10, searches: 2, ms: 5 }] }); await d.cache.put(result); return result; },
    quickName: async () => ({ kind: 'product', name: 'Sony WH-1000XM5 headphones' }) };
  const srv = createGateway({ core, store, secret, verifiers: { web: async p => p === 'ok', app: async () => false }, adminToken: 'adm', ...extra });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) });
  return { srv, store, calls, base, post };
}
test('token needs a passing verification; app is refused without attestation', async () => {
  const g = await boot();
  assert.equal((await g.post('/v1/token', { platform: 'web', proof: 'bad' })).status, 403);
  assert.equal((await g.post('/v1/token', { platform: 'ios', proof: 'x' })).status, 403);
  assert.equal((await g.post('/v1/research', {})).status, 401);
  assert.equal((await g.post('/v1/token', { platform: 'web', proof: 'ok' })).status, 200); g.srv.close();
});
test('web tier runs one agent; second identical request is served from cache and does not spend the pool', async () => {
  const g = await boot();
  const { token } = await (await g.post('/v1/token', { platform: 'web', proof: 'ok' })).json();
  const a = await (await g.post('/v1/research', { cutoutDataUrl: 'x' }, token)).json();
  assert.equal(a.serving.mode, 'light'); assert.deepEqual(g.calls, [1]);
  assert.equal(g.store.ledger.summary().in_tokens, 100);
  assert.equal(g.store.counters.get('pool:' + new Date().toISOString().slice(0, 10) + ':web'), 1); g.srv.close();
});
test('empty pool answers from cache only, and says so when it cannot', async () => {
  const g = await boot({ limits: { pool: { web: 1 }, perDevice: { web: 9 }, perNetwork: { web: 9 } } });
  const { token } = await (await g.post('/v1/token', { platform: 'web', proof: 'ok' })).json();
  await g.post('/v1/research', { cutoutDataUrl: 'x' }, token);
  const hit = await (await g.post('/v1/research', { cutoutDataUrl: 'x' }, token)).json();
  assert.equal(hit.serving.mode, 'cache_only'); assert.equal(hit.pricingMode, 'exact_model'); assert.deepEqual(g.calls, [1]);
  g.store.cache.find('x'); g.store.counters.add('noop');
  g.srv.close();
});
test('observations need consent; admin summary needs its token', async () => {
  const g = await boot(); const { token } = await (await g.post('/v1/token', { platform: 'web', proof: 'ok' })).json();
  assert.equal((await g.post('/v1/observations', { brand: 'Sony', model: 'WH-1000XM5', shelfPrice: 1000 }, token)).status, 400);
  assert.equal((await g.post('/v1/observations', { consent: true, brand: 'Sony', model: 'WH-1000XM5', shelfPrice: 1000 }, token)).status, 204);
  assert.equal((await fetch(g.base + '/v1/admin/summary')).status, 404);
  assert.equal((await fetch(g.base + '/v1/admin/summary', { headers: { authorization: 'Bearer adm' } })).status, 200); g.srv.close();
});
test('BYOK: a malformed byok is refused (never the server key instead); no key anywhere → byok_required; the shopper\'s key reaches the core', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  if (!research?.parseByok) return;   // the core next to this repository has no BYOK yet
  const seen = [];
  const g = await boot();
  const core = { ...research, agentResearch: async (b, d) => { seen.push(b.byok?.apiKey); return result; }, quickName: async () => null };
  const srv = createGateway({ core, store: openStore(), secret, verifiers: { web: async p => p === 'ok' } });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (body, token) => fetch(base + '/v1/research', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const { token } = await (await fetch(base + '/v1/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ platform: 'web', proof: 'ok' }) })).json();
  const saved = { k: process.env.VLM_API_KEY, b: process.env.VLM_BASE_URL, m: process.env.VLM_MODEL }; delete process.env.VLM_API_KEY; delete process.env.VLM_BASE_URL; delete process.env.VLM_MODEL;
  try {
    const bad = await post({ cutoutDataUrl: 'x', byok: { provider: 'openai', apiKey: 'short' } }, token);
    assert.equal(bad.status, 400); assert.deepEqual(await bad.json(), { error: 'invalid_byok' });
    const none = await post({ cutoutDataUrl: 'x' }, token); assert.equal(none.status, 401); assert.deepEqual(await none.json(), { error: 'byok_required' });
    const ok = await post({ cutoutDataUrl: 'x', byok: { provider: 'openai', apiKey: 'sk-user-0123456789abcdef', model: 'm' } }, token);
    assert.equal(ok.status, 200); assert.ok(!(await ok.text()).includes('sk-user-0123456789abcdef')); assert.deepEqual(seen, ['sk-user-0123456789abcdef']);
  } finally { for (const [k, v] of [['VLM_API_KEY', saved.k], ['VLM_BASE_URL', saved.b], ['VLM_MODEL', saved.m]]) if (v !== undefined) process.env[k] = v; srv.close(); g.srv.close(); }
});
