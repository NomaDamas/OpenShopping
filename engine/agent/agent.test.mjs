import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../store/index.mjs';
import { createHostedAgent } from './server.mjs';
import { createEngine } from './engine.mjs';
test('hosted agent injects the cache and records the ledger', async () => {
  const store = openStore(); let deps;
  const core = { agentResearch: 'x', createAgentServer: (run, opts) => { deps = opts; return 'server'; } };
  assert.equal(await createHostedAgent({ core, store }), 'server');
  assert.equal(deps.cache, store.cache);
  deps.telemetry.record({ cache: false, status: 'complete', totalMs: 5, inputTokens: 9, outputTokens: 1, searches: 2 });
  assert.equal(store.ledger.summary().in_tokens, 9);
});
test('the self-hosted agent (npm run agent) runs the engine in-process: a request without keys on a keyless server is byok_required', async () => {
  const { mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const { createLocalAgent } = await import('./server.mjs');
  const server = await createLocalAgent({ env: { HOWMUCH_ENGINE_DB: join(mkdtempSync(join(tmpdir(), 'hm-agent-')), 'e.sqlite'), HOWMUCH_METRICS: 'off' } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/agent/sellers`;
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Samsung 990 PRO 2TB' }) });
    assert.equal(r.status, 401); assert.deepEqual(await r.json(), { error: 'byok_required' });
  } finally { server.close(); }
});
test('createEngine: the four answers share one network function per kind', async () => {
  const seen = [];
  const core = { marketFor: () => ({ region: 'KR', currency: 'KRW', name: 'Korea' }), sitesFrom: () => ({ include: [], exclude: [] }), agentResearch: async () => ({ status: 'no_result' }) };
  const e = createEngine({ core, env: {}, fetchImpl: (u) => { seen.push(u); throw Error('offline'); } });
  assert.deepEqual(Object.keys(e).sort(), ['decide', 'observe', 'research', 'sellers']);
  assert.deepEqual(await e.sellers({ name: '' }), { offers: [] });
});
