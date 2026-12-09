// BYOK (src/lib/byok-core.js): shape checks, forwarding, redaction — the shopper's keys never appear in a log line, a job event,
// a cache key, an analytics event or an answer — the encrypted vault, and the core's per-request key use / byok_required.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { webcrypto } from 'node:crypto';
import { parseByok, byokEnv, hasModelKey, serverHasModelKey, scrubSecrets, registerSecrets, withoutKeys, checkKeys, cleanBaseUrl, PROVIDERS } from '../src/lib/byok-core.js';
import { webVault } from '../src/lib/key-vault.js';
import { gateway, researchAgent } from './analyze.mjs';
import { agentResearch, researchCache } from './agent-research.mjs';
import { defaultObserve, defaultDecide } from './decide.mjs';
import { createAgentServer } from './agent-runtime.mjs';
import { clean as cleanEvent } from '../src/lib/analytics.js';

const KEY = 'sk-test-THISISASECRET0123456789', SERP = 'serpSECRET0123456789abcdef0123456789ab', GKEY = 'AIza' + 'S'.repeat(35);
const BYOK = { provider: 'openai', apiKey: KEY, model: 'gpt-mine', serpApiKey: SERP };
const image = 'data:image/png;base64,AA';
const input = { imageDataUrl: image, cutoutDataUrl: 'data:image/png;base64,AQ', selection: { x: .1, y: .1, width: .4, height: .4 }, locale: 'ko-KR' };
const leaks = text => [KEY, SERP].filter(k => String(text).includes(k));
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
async function listen(t, handler) {
  const app = http.createServer(handler); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); return new Promise(r => app.close(r)); });
  return 'http://127.0.0.1:' + app.address().port;
}
/** Every console line written while fn runs. */
async function consoleOf(fn) {
  const lines = [], saved = {};
  for (const k of ['log', 'error', 'warn', 'info', 'debug']) { saved[k] = console[k]; console[k] = (...a) => lines.push(a.map(String).join(' ')); }
  try { await fn(); } finally { Object.assign(console, saved); }
  return lines.join('\n');
}
const withEnv = async (vars, fn) => { const old = {}; for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; } try { return await fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };
const NO_SERVER_KEYS = { VLM_API_KEY: null, VLM_BASE_URL: null, VLM_MODEL: null, OPENAI_API_KEY: null, OPENAI_BASE_URL: null, OPENAI_VLM_MODEL: null };

test('shape: presets fix the address (a typed base URL is never called), custom only where the server allows it, malformed keys refused', () => {
  const p = parseByok({ ...BYOK, baseUrl: 'https://evil.example/v1' });
  assert.equal(p.ok, true); assert.equal(p.byok.baseUrl, PROVIDERS.openai.baseUrl); assert.equal(p.byok.model, 'gpt-mine');
  assert.equal(parseByok({ provider: 'xai', apiKey: KEY }).byok.model, PROVIDERS.xai.model, 'the preset model when none is given');
  assert.deepEqual(parseByok({ serpApiKey: SERP }), { ok: true, byok: { serpApiKey: SERP } }, 'SerpApi alone is fine');
  assert.deepEqual(parseByok(undefined), { ok: true, byok: null });
  for (const bad of ['x', [], { provider: 'openai', apiKey: 'short' }, { provider: 'nope', apiKey: KEY }, { provider: 'openai', apiKey: KEY + ' x' }, { provider: 'openai', apiKey: KEY.slice(0, 10) + '\n' + KEY.slice(10) }, { serpApiKey: 'has space in it 1234567890' }, { provider: 'openai', apiKey: KEY, model: 'bad model' }])
    assert.equal(parseByok(bad).ok, false, JSON.stringify(bad));
  const custom = { provider: 'custom', apiKey: KEY, model: 'm', baseUrl: 'https://llm.example.org/v1/' };
  assert.equal(parseByok(custom).ok, false, 'no custom address unless the server allows it');
  assert.equal(parseByok(custom, { allowCustom: true }).byok.baseUrl, 'https://llm.example.org/v1');
  for (const u of ['http://llm.example.org/v1', 'https://127.0.0.1/v1', 'https://localhost/v1', 'https://user:pw@llm.example.org', 'https://llm.example.org:8443/v1', 'https://[::1]/v1', 'https://metadata.internal/v1', 'https://169.254.169.254/x'])
    assert.equal(cleanBaseUrl(u, 'custom', { allowCustom: true }), '', u);
});

test('env per request: the shopper\'s provider, key and model replace the server\'s; the server env is never changed', () => {
  const server = { VLM_API_KEY: 'server', VLM_BASE_URL: 'https://proxy', VLM_MODEL: 'srv', OPENAI_API_KEY: 'srv2', HOWMUCH_LIGHT_MODEL: 'light', HOWMUCH_AGENT_EFFORT: 'low' };
  const e = byokEnv(server, parseByok(BYOK).byok);
  assert.equal(e.VLM_API_KEY, KEY); assert.equal(e.VLM_BASE_URL, 'https://api.openai.com/v1'); assert.equal(e.VLM_MODEL, 'gpt-mine'); assert.equal(e.HOWMUCH_LIGHT_MODEL, 'gpt-mine');
  assert.equal(e.OPENAI_API_KEY, ''); assert.equal(e.HOWMUCH_AGENT_EFFORT, ''); assert.equal(e.SERPAPI_KEY, SERP);
  assert.equal(server.VLM_API_KEY, 'server');
  assert.equal(byokEnv(server, { serpApiKey: SERP }).VLM_API_KEY, 'server', 'SerpApi alone keeps the server model');
  assert.ok(hasModelKey(parseByok(BYOK).byok) && !hasModelKey({ serpApiKey: SERP }));
  assert.ok(serverHasModelKey(server) && !serverHasModelKey({}));
});

test('redaction: scrubSecrets removes held keys and key-shaped text; analytics drops key properties and scrubs text', () => {
  registerSecrets(KEY, SERP, GKEY);
  const s = scrubSecrets(`fetch failed: Bearer ${KEY} serp=${SERP} g=${GKEY} other sk-abcdefghijklmnop1234`);
  assert.equal(leaks(s).length, 0); assert.ok(!s.includes(GKEY) && !s.includes('sk-abcdefghijklmnop1234'));
  const ev = cleanEvent({ reason: 'failed ' + KEY, byok: BYOK, apiKey: KEY, nested: { serpApiKey: SERP, note: 'x ' + SERP }, list: ['k ' + KEY] });
  assert.equal(leaks(JSON.stringify(ev)).length, 0); assert.equal(ev.byok, undefined); assert.equal(ev.apiKey, undefined); assert.ok(ev.reason.startsWith('failed'));
  assert.deepEqual(withoutKeys({ a: 1, byok: BYOK, googleKey: GKEY }), { a: 1 });
  registerSecrets();
});

test('gateway: checks the shape, forwards only the clean copy, 401 byok_required when this server needs keys, never logs or echoes a key', async t => {
  let seen = [];
  const routes = gateway({ research: async inp => { seen.push(inp); if (inp.byok?.apiKey === KEY) return { status: 'no_result', offers: [] }; throw Object.assign(Error('byok_required'), { code: 'byok_required' }); },
    sellers: async (ask) => { seen.push(ask); return { offers: [] }; }, observe: async inp => { seen.push(inp); return { aisle: '', items: [] }; }, decide: async inp => { seen.push(inp); throw Error('Bearer ' + KEY); } });
  const url = await listen(t, routes.host);
  const out = await consoleOf(() => withEnv({ HOWMUCH_DEBUG: '1' }, async () => {
    const ok = await post(url + '/api/research', { ...input, byok: { ...BYOK, baseUrl: 'https://evil.example/v1', extra: 'x' } });
    assert.equal(ok.status, 200); const body = await ok.text(); assert.equal(leaks(body).length, 0, 'the answer never echoes a key');
    assert.deepEqual(seen.at(-1).byok, { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: KEY, model: 'gpt-mine', serpApiKey: SERP }, 'the clean copy (preset address, no extra fields)');
    const bad = await post(url + '/api/research', { ...input, byok: { provider: 'openai', apiKey: 'nope' } });
    assert.equal(bad.status, 400); assert.deepEqual(await bad.json(), { error: 'invalid_byok' });
    const none = await post(url + '/api/research', input);
    assert.equal(none.status, 401); assert.deepEqual(await none.json(), { error: 'byok_required' }, 'the engine said byok_required');
    const streamed = await (await post(url + '/api/research', input, { accept: 'application/x-ndjson' })).text();
    assert.match(streamed, /"error":"byok_required"/);
    await withEnv({ HOWMUCH_BYOK: 'required' }, async () => {
      const n = seen.length;
      for (const r of ['/api/research', '/api/jobs', '/api/observe', '/api/sellers', '/api/decide']) { const res = await post(url + r, { ...input, name: 'x', frameDataUrl: image, byok: { serpApiKey: SERP } }); assert.equal(res.status, 401, r); assert.deepEqual(await res.json(), { error: 'byok_required' }); }
      assert.equal(seen.length, n, 'nothing reaches the engine without a model key');
      assert.deepEqual(await (await fetch(url + '/api/byok/status')).json(), { required: true, customBase: false });
    });
    await post(url + '/api/sellers', { name: 'Galaxy', byok: BYOK }); assert.equal(seen.at(-1).byok.apiKey, KEY, 'sellers carry the keys');
    await post(url + '/api/observe', { frameDataUrl: image, byok: BYOK }); assert.equal(seen.at(-1).byok.apiKey, KEY, 'observe carries the keys');
    const dec = await post(url + '/api/decide', { frameDataUrl: image, question: 'q', byok: BYOK }); assert.equal(leaks(await dec.text()).length, 0, 'an error that quotes a key is never echoed');
    // jobs: the events a phone replays never hold the keys; a job without keys fails with byok_required
    const job = await (await post(url + '/api/jobs', { ...input, byok: BYOK })).json();
    const failed = await (await post(url + '/api/jobs', input)).json();
    await new Promise(r => setTimeout(r, 50));
    const events = await (await fetch(url + job.events)).text() + await (await fetch(url + failed.events)).text();
    assert.equal(leaks(events).length, 0); assert.match(events, /"status":"completed"/); assert.match(events, /"error":"byok_required"/);
  }));
  assert.equal(leaks(out).length, 0, 'no key in any log line: ' + out.slice(0, 200));
});

test('gateway → engine: the research body carries byok; an engine 401 / ndjson byok error comes back as byok_required / byok_invalid', async t => {
  let body = null, mode = 'ok';
  const engine = await listen(t, async (req, res) => { const c = []; for await (const x of req) c.push(x); body = JSON.parse(Buffer.concat(c).toString());
    if (mode === '401') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"byok_invalid"}'); }
    res.writeHead(200, { 'content-type': 'application/x-ndjson' }); res.end(mode === 'ndjson' ? '{"error":"byok_required"}\n' : JSON.stringify({ result: { status: 'no_result', candidates: [], offers: [], tools: ['agent_web_search'], startedAt: new Date().toISOString(), completedAt: new Date().toISOString() } }) + '\n'); });
  await withEnv({ RESEARCH_AGENT_ENDPOINT: engine + '/agent/research' }, async () => {
    await researchAgent({ ...input, byok: parseByok(BYOK).byok }, AbortSignal.timeout(5000), () => {});
    assert.equal(body.byok.apiKey, KEY); assert.equal(body.byok.baseUrl, 'https://api.openai.com/v1');
    mode = 'ndjson'; await assert.rejects(researchAgent(input, AbortSignal.timeout(5000), () => {}), e => e.code === 'byok_required');
    mode = '401'; await assert.rejects(researchAgent(input, AbortSignal.timeout(5000)), e => e.code === 'byok_invalid');
  });
});

test('key check: free /models + one tiny Responses call; SerpApi account page; provider answers are never passed on', async () => {
  const calls = [];
  const fake = status => async (url, init = {}) => { calls.push({ url: String(url), init }); const u = String(url);
    if (u.includes('serpapi.com')) return new Response(JSON.stringify(status.serp === 401 ? { error: 'Invalid API key ' + SERP } : { total_searches_left: 97, account_email: 'me@x' }), { status: status.serp || 200 });
    if (u.endsWith('/models')) return new Response('{}', { status: status.models || 200 });
    return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: ' + KEY } }), { status: status.responses || 200 }); };
  const ok = await checkKeys(parseByok(BYOK).byok, { fetchImpl: fake({}) });
  assert.deepEqual(ok, { model: { status: 'ok', search: true }, serp: { status: 'ok', searchesLeft: 97 } });
  const probe = calls.find(c => c.url.endsWith('/responses')); const pb = JSON.parse(probe.init.body);
  assert.equal(pb.model, 'gpt-mine'); assert.equal(pb.tools[0].type, 'web_search'); assert.ok(pb.max_output_tokens <= 64); assert.equal(probe.init.headers.authorization, 'Bearer ' + KEY);
  assert.equal((await checkKeys(parseByok(BYOK).byok, { fetchImpl: fake({ models: 401, serp: 401 }) })).model.status, 'invalid');
  const bad = await checkKeys(parseByok(BYOK).byok, { fetchImpl: fake({ responses: 404, serp: 401 }) });
  assert.deepEqual(bad, { model: { status: 'no_responses', search: false }, serp: { status: 'invalid' } });
  assert.equal((await checkKeys(parseByok(BYOK).byok, { fetchImpl: fake({ responses: 400 }) })).model.status, 'unsupported_model');
  assert.equal(leaks(JSON.stringify(bad)).length, 0);
  assert.equal((await checkKeys(parseByok(BYOK).byok, { fetchImpl: async () => { throw Error('down ' + KEY); } })).model.status, 'unreachable');
});

test('gateway key check route: shape-checked, rate-limited, answers only statuses', async t => {
  const url = await listen(t, gateway({}).host);
  assert.equal((await post(url + '/api/byok/check', { byok: { provider: 'custom', baseUrl: 'https://169.254.169.254', apiKey: KEY, model: 'm' } })).status, 400, 'no typed address (SSRF)');
  assert.equal((await post(url + '/api/byok/check', {})).status, 400);
});

test('core research: every model call of the request uses the shopper\'s key, model and provider; the cache keeps no key; no key at all → byok_required; a refused key → byok_invalid', async () => {
  await withEnv({ ...NO_SERVER_KEYS, HOWMUCH_AGENT_STREAM: '0' }, async () => {
    await assert.rejects(agentResearch(input, {}), e => e.code === 'byok_required' && e.status === 401);
    const calls = [], offer = n => ({ title: 'Galaxy S25 256GB', price: 1000000 + n, currency: 'KRW', url: 'https://www.11st.co.kr/products/' + n, quote: '1,000,00' + n + '원', condition: 'new' });
    const fetchImpl = async (url, init) => { calls.push({ url: String(url), auth: init.headers.authorization, model: JSON.parse(init.body).model });
      if (String(url).endsWith('/chat/completions')) return new Response(JSON.stringify({ choices: [{ message: { content: '{"kind":"product","name":"Galaxy S25"}' } }] }), { status: 200 });
      const n = calls.length, out = { kind: 'product', identity: { brand: 'Samsung', model: 'Galaxy S25 256GB', confidence: .95, evidence: 'printed' }, offers: [offer(n), offer(n + 100)] };
      return new Response(JSON.stringify({ output: [{ type: 'web_search_call', action: { type: 'search', sources: out.offers.map(o => ({ url: o.url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(out) }] }] }), { status: 200 }); };
    const puts = [];
    const cache = { find: () => null, put: (r, env, meta) => puts.push(JSON.stringify({ r, meta })) };
    await agentResearch({ ...input, region: 'KR', byok: BYOK }, { fetchImpl, cache, graceMs: 50 });
    assert.ok(calls.length >= 3);
    for (const c of calls) { assert.ok(c.url.startsWith('https://api.openai.com/v1/'), c.url); assert.equal(c.auth, 'Bearer ' + KEY); assert.equal(c.model, 'gpt-mine'); }
    assert.equal(leaks(puts.join('\n')).length, 0, 'cache entries and keys hold no key');
    assert.equal(leaks(JSON.stringify([...(researchCache.entries?.() || [])])).length, 0);
    const refused = async () => new Response('{"error":{"message":"bad key"}}', { status: 401 });
    await assert.rejects(agentResearch({ ...input, byok: BYOK }, { fetchImpl: refused, cache, graceMs: 50 }), e => e.code === 'byok_invalid');
    await assert.rejects(agentResearch({ ...input, byok: { provider: 'openai', apiKey: 'x' } }, {}), e => e.message === 'invalid_byok' && e.status === 400);
  });
});

test('core decide / observe: the shopper\'s key and model; neither theirs nor the server\'s → byok_required', async () => {
  const calls = [], fetchImpl = async (url, init) => { calls.push({ url: String(url), auth: init.headers.authorization, model: JSON.parse(init.body).model }); return new Response(JSON.stringify({ choices: [{ message: { content: '{"aisle":"","items":[],"mode":"none","headline":"x"}' } }] }), { status: 200 }); };
  await defaultObserve({ frameDataUrl: image, byok: BYOK }, { env: {}, fetchImpl });
  await defaultDecide({ frameDataUrl: image, question: 'best', byok: BYOK }, { env: {}, fetchImpl });
  assert.equal(calls.length, 2);
  for (const c of calls) { assert.ok(c.url.startsWith('https://api.openai.com/v1/')); assert.equal(c.auth, 'Bearer ' + KEY); assert.equal(c.model, 'gpt-mine'); }
  await assert.rejects(defaultObserve({ frameDataUrl: image }, { env: {}, fetchImpl }), e => e.code === 'byok_required');
  await assert.rejects(defaultDecide({ frameDataUrl: image, question: 'best' }, { env: {}, fetchImpl }), e => e.code === 'byok_required');
});

test('agent runtime: byok errors answer 401 with the code; an error that quotes a key is recorded and answered only as a code', async t => {
  const recorded = [];
  const srv = createAgentServer(async b => { if (b.which === 'need') throw Object.assign(Error('byok_required'), { code: 'byok_required' }); throw Error('Headers.append: "Bearer ' + KEY + '" is an invalid header value'); }, { telemetry: { record: e => recorded.push(JSON.stringify(e)) }, routes: 'research' });
  srv.listen(0, '127.0.0.1'); await once(srv, 'listening'); t.after(() => new Promise(r => srv.close(r)));
  const url = 'http://127.0.0.1:' + srv.address().port + '/agent/research';
  const need = await post(url, { which: 'need' }); assert.equal(need.status, 401); assert.deepEqual(await need.json(), { error: 'byok_required' });
  const s = await (await post(url, { which: 'need' }, { accept: 'application/x-ndjson' })).text(); assert.match(s, /"error":"byok_required"/);
  const boom = await post(url, { which: 'boom', byok: BYOK }); const text = await boom.text();
  assert.equal(leaks(text + recorded.join('\n')).length, 0, text + recorded.join('\n'));
});

test('web vault: AES-GCM with a non-extractable key; the stored bytes hold no key; another key cannot read them', async () => {
  const store = new Map(), kv = { get: async k => store.get(k), set: async (k, v) => { store.set(k, v); }, del: async k => { store.delete(k); } };
  const vault = webVault({ kv, subtle: webcrypto.subtle, random: a => webcrypto.getRandomValues(a) });
  assert.equal(await vault.get(), null);
  const rec = { ...BYOK, googleKey: GKEY };
  await vault.set(rec);
  assert.deepEqual(await vault.get(), rec, 'round trip');
  const box = store.get('box'), bytes = Buffer.from(box.ct).toString('latin1') + Buffer.from(box.ct).toString('base64');
  assert.equal(leaks(bytes).length, 0); assert.ok(!bytes.includes('gpt-mine'));
  assert.equal(store.get('key').extractable, false);
  await assert.rejects(webcrypto.subtle.exportKey('raw', store.get('key')), 'the key cannot be read out');
  // a second save uses a fresh IV
  await vault.set(rec); assert.notDeepEqual(Buffer.from(store.get('box').iv), Buffer.from(box.iv));
  // another device's / profile's key: reads as no keys
  const other = new Map([['box', store.get('box')]]);
  const elsewhere = webVault({ kv: { get: async k => other.get(k), set: async (k, v) => { other.set(k, v); }, del: async k => { other.delete(k); } }, subtle: webcrypto.subtle, random: a => webcrypto.getRandomValues(a) });
  assert.equal(await elsewhere.get(), null);
  await vault.clear(); assert.equal(await vault.get(), null);
});

test('review fixes: trailing-dot hosts refused, no redirects to the provider, 429 insufficient_quota → byok_quota, 404 model_not_found → unsupported_model, observe / decide say byok_invalid', async () => {
  for (const u of ['https://localhost./v1', 'https://metadata.internal./v1', 'https://llm.example.org./v1']) assert.equal(cleanBaseUrl(u, 'custom', { allowCustom: true }), '', u);
  const { byokFetch, byokFailure } = await import('../src/lib/byok-core.js');
  const b = parseByok(BYOK).byok, seen = [];
  const flags = {}; await byokFetch(async (u, init) => { seen.push(init?.redirect); return new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 }); }, b, flags)(b.baseUrl + '/responses', { method: 'POST' });
  assert.equal(byokFailure(flags), 'byok_quota'); assert.equal(seen[0], 'error', 'no redirect followed with the shopper\'s key');
  const rate = {}; await byokFetch(async () => new Response('{"error":{"code":"rate_limit_exceeded"}}', { status: 429 }), b, rate)(b.baseUrl + '/responses', {});
  assert.equal(byokFailure(rate), '', 'a plain rate limit is not "no credit"');
  const nf = await checkKeys(b, { fetchImpl: async u => String(u).endsWith('/models') ? new Response('{}') : new Response('{"error":{"code":"model_not_found","message":"The model does not exist"}}', { status: 404 }) });
  assert.equal(nf.model.status, 'unsupported_model');
  const gem = await checkKeys(parseByok({ provider: 'gemini', apiKey: KEY }).byok, { fetchImpl: async u => String(u).endsWith('/models') ? new Response('{}') : new Response('Not Found', { status: 404 }) });
  assert.equal(gem.model.status, 'no_responses');
  const refused = async () => new Response('{"error":"bad key"}', { status: 401 });
  await assert.rejects(defaultObserve({ frameDataUrl: image, byok: BYOK }, { env: {}, fetchImpl: refused }), e => e.code === 'byok_invalid');
  await assert.rejects(defaultDecide({ frameDataUrl: image, question: 'q', byok: BYOK }, { env: {}, fetchImpl: refused }), e => e.code === 'byok_invalid');
  const own = await defaultObserve({ frameDataUrl: image }, { env: { VLM_API_KEY: 'server-key-123', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl: refused });
  assert.deepEqual(own.items, [], 'the server\'s own key refused: no byok error (not the shopper\'s fault)');
});
