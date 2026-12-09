// The phone's own engine (src/engine-local/) end to end in Node, through the same bridge path as in the app: every outside call
// is a serialized request answered by a stub of the internet (scripts/fixtures/outside-stub.js). A scan gets Lens's name first,
// then a price the shop's own page confirmed; no HowMuch server is involved; the keys go only to their own provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/fixtures/outside-stub.js';
import { createLocalApi } from './api.js';
import { serveRequest } from './host.js';
import { bridgeFetch } from './wire.js';
import { createPortableCache } from '../../engine/store/portable.mjs';

const KEY = 'sk-local-test-0123456789abcdef', SERP = 's'.repeat(64);
const byok = { provider: 'openai', apiKey: KEY, model: 'gpt-5.1', serpApiKey: SERP };
const png = 'data:image/png;base64,' + Buffer.alloc(300).toString('base64');
const scan = (o = {}) => ({ imageDataUrl: png, cutoutDataUrl: png, selection: { x: .2, y: .2, width: .4, height: .4 }, locale: 'ko-KR', region: 'KR', currency: 'KRW', byok, ...o });
const sent = [];
const outside = bridgeFetch(async req => { sent.push(req); return globalThis.__outsideStub(req); });
const api = () => createLocalApi({ fetchImpl: outside, cache: createPortableCache() });
/** One request as the app sees it: head + lines. */
async function call(a, route, body, stream = true) {
  const out = { status: 0, type: '', lines: [] };
  await serveRequest(a, { route, body: JSON.stringify(body), stream }, { head: (s, t) => { out.status = s; out.type = t; }, line: l => out.lines.push(l) });
  out.events = out.type.includes('ndjson') ? out.lines.join('').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  out.json = out.type.includes('json') && !out.type.includes('ndjson') ? JSON.parse(out.lines.join('')) : null;
  return out;
}

test('a scan on the phone: the name first, then a price the shop\'s own page confirmed — no server, keys only to their own hosts', async () => {
  globalThis.__outsideSeen.length = 0; sent.length = 0;
  const r = await call(api(), '/api/research', scan());
  assert.equal(r.status, 200); assert.match(r.type, /ndjson/);
  const kinds = r.events.map(e => e.phase || (e.result ? 'result' : e.error ? 'error' : '?'));
  assert.equal(kinds[0], 'identifying'); assert.equal(kinds.at(-1), 'result', JSON.stringify(r.events.at(-1)).slice(0, 300));
  const named = r.events.findIndex(e => e.phase === 'researching' && e.candidate?.name), final = r.events.at(-1).result;
  assert.ok(named > 0 && named < r.events.length - 1, 'the name arrives before the price');
  assert.match(r.events[named].candidate.name, /에어팟 프로 2세대/);
  assert.equal(final.status, 'complete'); assert.equal(final.pricingMode, 'exact_model');
  const low = Math.min(...final.offers.map(o => o.price));
  assert.equal(low, 289000, 'the price the shop page states (Lens showed 299,000)');
  const hosts = new Set(globalThis.__outsideSeen.map(s => s.host));
  for (const h of ['serpapi.com', 'api.openai.com', 'www.11st.co.kr']) assert.ok(hosts.has(h), 'reached ' + h);
  assert.ok(!hosts.has('www.coupang.com'), 'a shop the verify tier never opens (search only) is not opened');
  for (const q of sent) {
    const h = new URL(q.url).hostname, text = JSON.stringify(q);
    if (h !== 'api.openai.com') assert.ok(!text.includes(KEY), 'the model key only goes to the model provider: ' + h);
    if (h !== 'serpapi.com') assert.ok(!text.includes(SERP), 'the SerpApi key only goes to SerpApi: ' + h);
  }
  assert.ok(!JSON.stringify(r.events).includes(KEY) && !JSON.stringify(r.events).includes(SERP), 'no key in any answer');
});

test('the same product again: the cached verified answer at once (reused), refreshed meanwhile', async () => {
  const a = api();
  await call(a, '/api/research', scan());
  const again = await call(a, '/api/research', scan({ printedLines: ['Apple', '에어팟 프로 2세대 USB-C'] }));
  assert.ok(again.events.some(e => e.phase === 'reused' && e.result?.reuse), 'reused with its age');
});

test('keys: none → 401 byok_required before anything leaves the phone; malformed → 400; a refused key → byok_invalid', async () => {
  sent.length = 0;
  const none = await call(api(), '/api/research', scan({ byok: undefined }));
  assert.equal(none.status, 401); assert.deepEqual(none.json, { error: 'byok_required' }); assert.equal(sent.length, 0);
  const bad = await call(api(), '/api/research', scan({ byok: { provider: 'openai', apiKey: 'x', model: 'm' } }));
  assert.equal(bad.status, 400); assert.deepEqual(bad.json, { error: 'invalid_byok' });
  const refused = await call(api(), '/api/research', scan({ byok: { ...byok, apiKey: 'xk-refused-0123456789abcdef', serpApiKey: undefined } }));
  assert.ok(refused.events.some(e => e.error === 'byok_invalid'), JSON.stringify(refused.events.slice(-1)));
});

test('sellers stream in batches, observe and status answer like the server; unknown routes are 404', async () => {
  const a = api();
  const s = await call(a, '/api/sellers', { name: 'Apple 에어팟 프로 2세대 USB-C', price: 299000, region: 'KR', currency: 'KRW', locale: 'ko-KR', byok });
  assert.equal(s.events.at(-1).done, true);
  const rows = s.events.flatMap(e => e.offers || []);
  assert.ok(rows.length >= 1 && rows.every(o => o.url.startsWith('https://') && o.id.startsWith('seller-')));
  const st = await call(a, '/api/byok/status', null, false); assert.deepEqual(st.json, { required: true, customBase: false, local: true });
  const no = await call(a, '/api/auth/session', null, false); assert.equal(no.status, 404);
  const ob = await call(a, '/api/observe', { mode: 'label', frameDataUrl: png, locale: 'ko-KR', byok }, false);
  assert.equal(ob.status, 200); assert.equal(typeof ob.json, 'object');
});

test('the bridge refuses what may not leave the phone: http, IP literals, local names, other ports', async () => {
  for (const u of ['http://api.openai.com/v1/responses', 'https://127.0.0.1/x', 'https://192.168.0.10/', 'https://printer.local/', 'https://router.lan/', 'https://api.openai.com:8443/v1', 'https://[::1]/'])
    await assert.rejects(outside(u), /blocked_url/, u);
});
