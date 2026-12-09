import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createServerAnalytics, meterFetch, withRequest, instrumentServer, setFeature, observeFeature, costOf, parsePrices } from './index.mjs';

const env = { POSTHOG_PROJECT_KEY: 'phc_test', POSTHOG_HOST: 'https://ph.example', MODEL_PRICES_JSON: JSON.stringify({ 'gpt-6.1-terra': { in: 2, out: 8 } }) };
function setup() {
  const sent = [];
  const analytics = createServerAnalytics({ env, flushMs: 1, fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true }; } });
  const events = () => sent.flatMap(s => s.body.batch);
  return { analytics, sent, events };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

test('no project key: nothing is captured and model calls pass through untouched', async () => {
  const a = createServerAnalytics({ env: {} });
  assert.equal(a.enabled, false); assert.equal(a.capture('x'), null);
  const f = async () => 'raw'; assert.equal(await meterFetch(f, a)('https://api.example/v1/responses', {}), 'raw');
});

test('llm_call from a JSON response: tokens from usage, cost from MODEL_PRICES_JSON, device and feature from the request', async () => {
  const { analytics, sent, events } = setup();
  const model = async () => new Response(JSON.stringify({ model: 'gpt-6.1-terra-2026', usage: { input_tokens: 1000, output_tokens: 250 } }), { headers: { 'content-type': 'application/json' } });
  const f = meterFetch(model, analytics);
  const handler = withRequest(async (req, res) => { setFeature(observeFeature('shelf')); const r = await f('https://llm.example/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'gpt-6.1-terra' }) }); await r.json(); res.end('{}'); }, analytics);
  const server = http.createServer(handler).listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    await fetch(`http://127.0.0.1:${server.address().port}/agent/observe`, { method: 'POST', headers: { 'x-howmuch-device': 'dev-0123456789' }, body: '{}' });
    await wait(20);
    const e = events().find(x => x.event === 'llm_call');
    assert.ok(e, 'llm_call recorded'); assert.equal(sent[0].url, 'https://ph.example/batch/'); assert.equal(sent[0].body.api_key, 'phc_test');
    assert.equal(e.distinct_id, 'dev-0123456789');
    assert.deepEqual([e.properties.feature, e.properties.model, e.properties.input_tokens, e.properties.output_tokens, e.properties.cost_usd, e.properties.ok], ['observe_shelf', 'gpt-6.1-terra', 1000, 250, 0.004, true]);
    assert.equal(e.properties.route, '/agent/observe'); assert.ok(e.properties.latency_ms >= 0);
  } finally { server.close(); }
});

test('streamed (SSE) responses: the caller still reads every byte; usage comes from the final event', async () => {
  const { analytics, events } = setup();
  const body = 'event: response.output_text.delta\ndata: {"delta":"hi"}\n\nevent: response.completed\ndata: {"type":"response.completed","response":{"model":"m-1","usage":{"input_tokens":7,"output_tokens":3,"cost":0.0012}}}\n\n';
  const f = meterFetch(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }), analytics);
  const r = await f('https://llm.example/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'm-1', stream: true }) });
  assert.equal(await r.text(), body);
  await wait(20);
  const e = events().find(x => x.event === 'llm_call');
  assert.deepEqual([e.properties.input_tokens, e.properties.output_tokens, e.properties.cost_usd, e.properties.feature], [7, 3, 0.0012, 'other'], 'unpriced model: the provider cost');
  assert.equal(e.distinct_id, 'engine'); assert.equal(e.properties.$process_person_profile, false);
});

test('failed model calls and non-model requests', async () => {
  const { analytics, events } = setup();
  const calls = [];
  const f = meterFetch(async url => { calls.push(url); if (url.includes('fail')) return new Response('{}', { status: 500 }); if (url.includes('throw')) throw new Error('net'); return new Response('ok'); }, analytics);
  await f('https://llm.example/fail/chat/completions', { body: '{"model":"a"}' });
  await assert.rejects(f('https://llm.example/throw/responses', { body: '{"model":"b"}' }));
  await f('https://search.example/q?x=1'); await f('http://127.0.0.1:18793/agent/segment');
  await wait(20);
  const e = events().filter(x => x.event === 'llm_call');
  assert.deepEqual(e.map(x => [x.properties.model, x.properties.ok, x.properties.error, x.properties.cancelled]), [['a', false, 'http_500', undefined], ['b', false, 'network', undefined]]);
  assert.equal(calls.length, 4);
});

test('a call the engine stopped itself is cancelled, not failed; a timeout is a failure', async () => {
  const { analytics, events } = setup();
  const slow = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  const f = meterFetch(slow, analytics), body = '{"model":"grok"}';
  const lost = new AbortController(), settled = new AbortController();
  const a = f('https://llm.example/v1/responses', { body, signal: lost.signal }), b = f('https://llm.example/v1/responses', { body, signal: AbortSignal.any([settled.signal, AbortSignal.timeout(60000)]) });
  const c = f('https://llm.example/v1/responses', { body, signal: AbortSignal.any([new AbortController().signal, AbortSignal.timeout(5)]) });
  lost.abort(Error('hedge_lost')); settled.abort();
  await Promise.allSettled([a, b, c, wait(40)]); await wait(30);   // AbortSignal.timeout does not keep the loop alive
  const p = events().filter(x => x.event === 'llm_call').map(x => x.properties);
  assert.deepEqual(p.map(x => [x.ok, x.error, x.cancelled]), [[false, 'cancelled', true], [false, 'cancelled', true], [false, 'timeout', undefined]]);
  assert.ok(p.every(x => x.ok === false), 'ok stays false: a cancelled call gave no answer');
});

test('api_error: an HTTP error status, and an error line in a streamed answer', async () => {
  const { analytics, events } = setup();
  const server = http.createServer((req, res) => {
    if (req.url === '/agent/decide') { res.writeHead(200, { 'content-type': 'application/x-ndjson' }); res.write('{"phase":"scanning"}\n'); res.end('{"error":"decide_unavailable"}\n'); return; }
    res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"error":"agent_unavailable"}');
  }).listen(0, '127.0.0.1'); await once(server, 'listening');
  instrumentServer(server, analytics);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    await (await fetch(base + '/agent/research', { method: 'POST' })).text();
    await (await fetch(base + '/agent/decide', { method: 'POST', headers: { 'x-howmuch-device': 'bad id' } })).text();
    await wait(30);
    const e = events().filter(x => x.event === 'api_error').map(x => x.properties);
    assert.deepEqual(e.map(p => [p.route, p.status, p.reason]), [['/agent/research', 429, 'agent_unavailable'], ['/agent/decide', 200, 'decide_unavailable']]);
  } finally { server.close(); }
});

test('prices: exact, by model name without the provider prefix, unknown', () => {
  const prices = parsePrices('{"openai/gpt-5":{"in":1.25,"out":10}}');
  assert.equal(costOf(prices, 'openai/gpt-5', 1e6, 1e5), 2.25);
  assert.equal(costOf(prices, 'gpt-5', 1e6, 0), 1.25);
  assert.equal(costOf(prices, 'other', 1, 1), null);
  assert.deepEqual(parsePrices('not json'), {});
});

test('spend ledger (HOWMUCH_SPEND_FILE): one 0600 line per paid call with cost and hosted web searches; own-key calls marked; meters without PostHog', async () => {
  const { mkdtempSync, readFileSync, statSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const file = join(mkdtempSync(join(tmpdir(), 'hm-spend-')), 'd', 'spend.jsonl');
  const a = createServerAnalytics({ env: { HOWMUCH_SPEND_FILE: file, MODEL_PRICES_JSON: JSON.stringify({ grok: { in: 2, out: 10 } }) }, now: () => 1765300000000 });
  assert.equal(a.enabled, false); assert.equal(a.metering, true, 'the ledger alone turns metering on');
  const json = meterFetch(async () => new Response(JSON.stringify({ model: 'grok', usage: { input_tokens: 1000, output_tokens: 100 }, output: [{ type: 'web_search_call' }, { type: 'web_search_call' }, { type: 'message' }] }), { headers: { 'content-type': 'application/json' } }), a);
  const sse = 'data: {"type":"response.output_item.done","item":{"type":"web_search_call"}}\n\ndata: {"type":"response.output_item.done","item":{"type":"web_search_call"}}\n\ndata: {"type":"response.output_item.done","item":{"type":"web_search_call"}}\n\ndata: {"type":"response.completed","response":{"model":"grok","usage":{"input_tokens":500,"output_tokens":50}}}\n\n';
  const stream = meterFetch(async () => new Response(sse, { headers: { 'content-type': 'text/event-stream' } }), a);
  const handler = withRequest(async (req, res) => { const r = await (req.url === '/s' ? stream : json)('https://api.x.ai/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'grok' }) }); await r.text(); res.end('{}'); }, a);
  const server = http.createServer(handler).listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    await fetch(base + '/j', { method: 'POST', headers: { 'x-howmuch-keys': 'server' }, body: '{}' });
    await fetch(base + '/s', { method: 'POST', body: '{}' });
    await fetch(base + '/j', { method: 'POST', headers: { 'x-howmuch-keys': 'byok' }, body: '{}' });
    await wait(30);
  } finally { server.close(); }
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(lines.map(l => [l.cost, l.searches, l.keys, l.model]), [[0.003, 2, 'server', 'grok'], [0.0015, 3, 'server', 'grok'], [0.003, 2, 'byok', 'grok']]);
  assert.equal(lines[0].t, 1765300000000);
});
test('llm_call carries web_searches and whose keys paid', async () => {
  const { analytics, events } = setup();
  const f = meterFetch(async () => new Response(JSON.stringify({ model: 'gpt-6.1-terra', usage: { input_tokens: 10, output_tokens: 1, server_tool_use: { web_search_requests: 4 } } }), { headers: { 'content-type': 'application/json' } }), analytics);
  await (await f('https://llm.example/v1/chat/completions', { body: '{"model":"gpt-6.1-terra"}' })).text(); await wait(20);
  const e = events().find(x => x.event === 'llm_call'); assert.equal(e.properties.web_searches, 4); assert.equal(e.properties.keys, 'server');
});
