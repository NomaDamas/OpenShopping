import test from 'node:test';
import assert from 'node:assert/strict';
import { perRequest, engineEnv } from './index.mjs';
import { createFastResearch, createSellerFinder } from '../fast/index.mjs';
import { createDecideEngine, createObserveEngine } from '../decide/index.mjs';
import { createServerAnalytics, meterFetch, withRequest } from '../analytics/index.mjs';
import { openStore } from '../store/index.mjs';

// The core (public repo) next to this one: its BYOK rules (src/lib/byok-core.js) and research.
const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
const { marketFor, sitesFrom } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
const decideCore = await import(new URL('../../server/decide.mjs', import.meta.url).href).catch(() => null);
const skip = !research?.parseByok && 'the core next to this repository has no BYOK yet';
const core = { ...(research || {}), ...(decideCore || {}), marketFor, sitesFrom };

const USER_KEY = 'sk-user-0123456789abcdefXYZ', SERP = 'serp0123456789abcdef0123456789abcdef', SERVER_KEY = 'server-key-0123456789';
const byok = { provider: 'openai', apiKey: USER_KEY, model: 'gpt-user-model', serpApiKey: SERP };
const SERVER = { VLM_BASE_URL: 'https://proxy.server.test/v1', VLM_API_KEY: SERVER_KEY, VLM_MODEL: 'server-model', FAST_MODEL: 'server-fast', FAST_WAIT_COMPARE_MS: '100', FAST_THIN_WAIT_MS: '100', FAST_VERIFY: 'off', FAST_GRACE_MS: '50', FAST_RETRY: 'off', SELLER_RETRY: 'off' };
const json = d => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
const samsung = { kind: 'product', level: 'exact', brand: 'Samsung', brandKo: '삼성전자', model: '990 PRO 2TB', printed: '990 PRO 2TB', maker: 'Samsung', koreanName: '삼성전자 990 PRO 2TB', type: 'SSD', category: 'electronics', confidence: .95 };
const shop = (u, p) => ({ title: '삼성전자 990 PRO 2TB', price: p, url: u, seller: 's', quote: p.toLocaleString('en-US') + '원' });

/** A fake provider: identifies a Samsung SSD and finds two shops; records every model call's address, key and model. */
function provider({ status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (!init?.method || init.method === 'GET') return new Response('<p>x</p>', { status: 200, headers: { 'content-type': 'text/html' } });
    const b = JSON.parse(init.body);
    calls.push({ url: String(url), auth: init.headers?.authorization || '', model: b.model, body: init.body });
    if (status !== 200) return new Response('{"error":{"message":"bad key"}}', { status, headers: { 'content-type': 'application/json' } });
    if (!b.tools) return json({ output: [{ type: 'message', content: [{ text: JSON.stringify(samsung) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
    const n = calls.length, offers = [shop('https://www.11st.co.kr/products/' + n, 289000), shop('https://www.kurly.com/goods/' + n, 290000)];   // each agent its own pages
    return json({ output: [{ type: 'web_search_call', action: { type: 'search', sources: offers.map(o => ({ url: o.url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
  };
  return { calls, fetchImpl };
}
const img = 'data:image/png;base64,AAAA', scan = { cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR', printedLines: ['SAMSUNG', '990 PRO 2TB'], printedName: '990 PRO 2TB' };

test('engineEnv: the shopper\'s model everywhere, one copy per read, no reasoning setting a provider may refuse', { skip }, () => {
  const e = engineEnv(core, SERVER, { ...byok, baseUrl: 'https://api.openai.com/v1' });
  for (const k of ['VLM_MODEL', 'FAST_MODEL', 'FAST_CHECK_MODEL', 'SELLER_MODEL', 'DECIDE_VISION_MODEL', 'OBSERVE_MODEL', 'HOWMUCH_LIGHT_MODEL']) assert.equal(e[k], 'gpt-user-model', k);
  assert.equal(e.VLM_API_KEY, USER_KEY); assert.equal(e.VLM_BASE_URL, 'https://api.openai.com/v1'); assert.equal(e.SERPAPI_KEY, SERP);
  assert.equal(e.FAST_CHECK_COPIES, '1'); assert.equal(e.DECIDE_COPIES, '1'); assert.equal(e.FAST_CHECK_EFFORT, 'off', 'gpt-user-model: no reasoning setting');
  assert.equal(engineEnv(core, SERVER, { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: USER_KEY, model: 'gpt-6.1-terra' }).FAST_CHECK_EFFORT, 'none', 'GPT-5.1+: effort none');
  assert.equal(engineEnv(core, SERVER, { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: USER_KEY, model: 'gpt-4.1-mini' }).FAST_CHECK_EFFORT, 'off');
  assert.equal(engineEnv(core, SERVER, { provider: 'xai', baseUrl: 'https://api.x.ai/v1', apiKey: USER_KEY, model: 'grok-x' }).FAST_CHECK_EFFORT, 'off');
  assert.equal(SERVER.VLM_API_KEY, SERVER_KEY, 'the server env is never changed');
});

test('research with the shopper\'s keys: every model call (fast lane, check, searches, core fallback) uses their key, model and provider — never the server\'s', { skip }, async () => {
  const m = provider();
  const run = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createFastResearch({ core, env: e, fetchImpl: f, pageFetch: m.fetchImpl, bookshops: null }) });
  const store = openStore();
  const out = await run({ ...scan, byok }, { cache: store.cache, env: { HOWMUCH_CACHE_TTL_MS: '60000' } });
  assert.equal(out.status, 'complete');
  assert.ok(m.calls.length >= 2);
  for (const c of m.calls) {
    assert.ok(c.url.startsWith('https://api.openai.com/v1/'), c.url);
    assert.equal(c.auth, 'Bearer ' + USER_KEY); assert.equal(c.model, 'gpt-user-model');
    assert.ok(!c.body.includes(USER_KEY) && !c.body.includes(SERP), 'a key never goes into a prompt');
  }
  // the shared price cache (SQLite) keeps the answer, never the keys
  const rows = JSON.stringify(store.db.prepare('SELECT * FROM cache').all());
  assert.ok(rows.length > 10 && !rows.includes(USER_KEY) && !rows.includes(SERP));
  assert.ok(!JSON.stringify(out).includes(USER_KEY) && !JSON.stringify(out).includes(SERP), 'the answer never echoes a key');
});

test('no key in the request and no server key → byok_required (the app\'s "connect your keys"); a server key keeps working', { skip }, async () => {
  let made = 0;
  const run = perRequest({ core, env: {}, make: () => { made++; return async () => ({ status: 'complete' }); } });
  await assert.rejects(run({ ...scan }), e => e.code === 'byok_required' && e.status === 401);
  assert.equal(made, 0);
  const own = perRequest({ core, env: SERVER, make: e => { made++; assert.equal(e.VLM_API_KEY, SERVER_KEY); return async () => ({ status: 'complete' }); } });
  await own(scan); await own(scan); assert.equal(made, 1, 'one shared engine for the server\'s own keys');
  await assert.rejects(perRequest({ core, env: SERVER, make: () => async () => ({}) })({ ...scan, byok: { provider: 'openai', apiKey: 'short' } }), e => e.message === 'invalid_byok' && e.status === 400);
  await assert.rejects(perRequest({ core, env: SERVER, make: () => async () => ({}) })({ ...scan, byok: { provider: 'custom', baseUrl: 'https://169.254.169.254/latest', apiKey: USER_KEY, model: 'x' } }), e => e.message === 'invalid_byok', 'a typed address is refused (no custom base on this server)');
});

test('the provider refuses the shopper\'s key → byok_invalid (not a silent "no price"); no credit → byok_quota', { skip }, async () => {
  for (const [status, code] of [[401, 'byok_invalid'], [402, 'byok_quota']]) {
    const m = provider({ status });
    const run = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createFastResearch({ core, env: e, fetchImpl: f, pageFetch: m.fetchImpl, bookshops: null }), empty: r => !r || ['research_unavailable', 'no_result'].includes(r.status) });
    await assert.rejects(run({ ...scan, byok }, {}), e => e.code === code, code);
    const sellers = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createSellerFinder({ env: e, fetchImpl: f, pageFetch: m.fetchImpl, bookshops: null }), empty: o => !o?.offers?.length });
    await assert.rejects(sellers({ name: 'Samsung 990 PRO 2TB', byok, market: marketFor({ region: 'KR' }), sites: sitesFrom({}) }), e => e.code === code);
  }
});

test('sellers, decide and observe / label run on the shopper\'s key and model', { skip }, async () => {
  const m = provider();
  const sellers = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createSellerFinder({ env: e, fetchImpl: f, pageFetch: m.fetchImpl, bookshops: null }) });
  await sellers({ name: 'Samsung 990 PRO 2TB', byok, market: marketFor({ region: 'KR' }), sites: sitesFrom({}) });
  const observe = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createObserveEngine({ core, env: e, fetchImpl: f }) });
  await observe({ mode: 'label', frameDataUrl: img, locale: 'ko-KR', byok }).catch(() => null);
  const decide = perRequest({ core, env: SERVER, fetchImpl: m.fetchImpl, make: (e, f) => createDecideEngine({ core, env: e, fetchImpl: f }) });
  await decide({ frameDataUrl: img, question: '가성비', locale: 'ko-KR', byok }, {}).catch(() => null);
  const routes = new Set(m.calls.map(c => c.body.includes('web_search') ? 'search' : 'read'));
  assert.ok(m.calls.length >= 3 && routes.has('search') && routes.has('read'));
  for (const c of m.calls) { assert.equal(c.auth, 'Bearer ' + USER_KEY); assert.equal(c.model, 'gpt-user-model'); assert.ok(c.url.startsWith('https://api.openai.com/v1/')); }
});

test('analytics: a BYOK request\'s llm_call says byok:true and no event, error or route ever holds a key', { skip }, async () => {
  const sent = [], analytics = createServerAnalytics({ key: 'phc', host: 'https://ph.test', fetchImpl: async (u, i) => { sent.push(i.body); return json({}); }, flushMs: 1 });
  const m = provider({ status: 401 }), metered = meterFetch(m.fetchImpl, analytics);
  const run = perRequest({ core, env: SERVER, fetchImpl: metered, make: (e, f) => createFastResearch({ core, env: e, fetchImpl: f, pageFetch: m.fetchImpl, bookshops: null }), empty: r => !r || ['research_unavailable', 'no_result'].includes(r.status) });
  const handler = withRequest(async (req, res) => { try { await run({ ...scan, byok }, {}); res.end('{}'); } catch (e) { res.statusCode = 401; res.end(JSON.stringify({ error: e.code })); } }, analytics);
  const { EventEmitter } = await import('node:events');
  const res = Object.assign(new EventEmitter(), { statusCode: 200, write() { return true; }, end(b) { this.body = b; this.emit('finish'); } });
  await handler({ url: '/agent/research', headers: { 'x-howmuch-device': 'device-123456' } }, res);
  await new Promise(r => setTimeout(r, 20)); await analytics.flush();
  const all = sent.join('\n');
  assert.ok(all.includes('llm_call') && all.includes('"byok":true') && all.includes('byok_invalid'));
  assert.ok(!all.includes(USER_KEY) && !all.includes(SERP) && !all.includes('authorization'));
});
