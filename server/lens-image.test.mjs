// Google Lens and the photo: the optional public-URL host (token, TTL, fetch count, size), the gateway forwarding the shopper's
// SerpApi key and the Lens copy to the engine, and the phone-side SerpApi client (src/lib/lens.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createLensImageHost, lensImageHostFromEnv, noLensImageHost, userSerpKey, isLensImagePath, LENS_MAX_BYTES } from './lens-image.mjs';
import { gateway, researchAgent, publicHandler } from './analyze.mjs';
import { uploadLensImage, searchLens, lensLook, dataUrlBytes, validSerpKey, lensFetch } from '../src/lib/lens.js';

const jpeg = (n = 100) => 'data:image/jpeg;base64,' + Buffer.alloc(n, 7).toString('base64');
const input = { imageDataUrl: jpeg(50), cutoutDataUrl: jpeg(80), selection: { x: .1, y: .1, width: .4, height: .4 }, locale: 'ko-KR' };
const KEY = 'f'.repeat(64);
async function server(t, handler) {
  const app = http.createServer(handler); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); return new Promise(r => app.close(r)); });
  return 'http://127.0.0.1:' + app.address().port;
}
const fakeTimers = () => { const list = []; return { list, setTimeout: (fn, ms) => { const h = { fn, ms, unref() {} }; list.push(h); return h; }, clearTimeout: h => { const i = list.indexOf(h); if (i >= 0) list.splice(i, 1); } }; };

test('host: an unguessable 128-bit token, served once per fetch up to 3 times with the image type and no caching; a size limit', async t => {
  let clock = 0;
  const host = createLensImageHost({ base: 'https://how-much.example/', now: () => clock, timers: fakeTimers() });
  assert.equal(host.enabled, true);
  const a = host.publish(jpeg(1000)), b = host.publish(jpeg(1000));
  assert.match(a.url, /^https:\/\/how-much\.example\/api\/lens-image\/[0-9a-f]{32}\.jpg$/); assert.notEqual(a.url, b.url);
  assert.equal(host.publish('data:image/png;base64,' + Buffer.alloc(LENS_MAX_BYTES + 1).toString('base64')), null, 'over 500 KB');
  assert.equal(host.publish('data:text/html;base64,PGh0bWw+'), null); assert.equal(host.publish('https://x.y/a.jpg'), null);
  const url = await server(t, (req, res) => { if (!host.serve(req, res, new URL(req.url, 'http://x').pathname)) { res.writeHead(418); res.end(); } });
  const path = new URL(a.url).pathname;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url + path); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.match(r.headers.get('cache-control'), /no-store/); assert.equal((await r.arrayBuffer()).byteLength, 1000);
  }
  assert.equal((await fetch(url + path)).status, 404, 'gone after 3 fetches');
  assert.equal((await fetch(url + '/preview' + new URL(b.url).pathname)).status, 200, 'also under /preview');
  assert.equal((await fetch(url + '/api/lens-image/' + '0'.repeat(32) + '.jpg')).status, 404, 'an unknown token');
  assert.equal((await fetch(url + '/api/lens-image/../x.jpg')).status, 418, 'not ours');
  assert.equal((await fetch(url + new URL(b.url).pathname, { method: 'POST' })).status, 405);
  // 120 s: gone (the sweep on the next request, and the timer).
  clock = 120001; assert.equal((await fetch(url + new URL(b.url).pathname)).status, 404, 'gone after 120 s');
  const c = host.publish(jpeg(10)); c.release(); assert.equal(host.size, 0, 'released when the research is done');
  assert.ok(isLensImagePath('/api/lens-image/' + 'a'.repeat(32) + '.jpg') && !isLensImagePath('/api/lens-image/abc.jpg'));
});

test('host: the timer deletes at 120 s; at most 64 images (the oldest go); off without an https base or by default', () => {
  const timers = fakeTimers(), host = createLensImageHost({ base: 'https://h.example', timers });
  const first = host.publish(jpeg(10)); assert.equal(timers.list[0].ms, 120000); timers.list[0].fn(); assert.equal(host.size, 0);
  for (let i = 0; i < 70; i++) host.publish(jpeg(10)); assert.equal(host.size, 64);
  assert.equal(first.url.length > 0, true);
  assert.equal(createLensImageHost({ base: 'http://h.example' }), noLensImageHost); assert.equal(createLensImageHost({}), noLensImageHost);
  assert.equal(lensImageHostFromEnv({}), noLensImageHost, 'off by default');
  assert.equal(lensImageHostFromEnv({ LENS_PUBLIC_BASE: 'https://h.example', LENS_IMAGE_TTL_MS: '900000' }).enabled, true);
});

test('gateway: the shopper\'s SerpApi key and the Lens copy reach the engine for that request; a client never names the public URL', async t => {
  let body;
  const engine = await server(t, async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); body = JSON.parse(Buffer.concat(chunks)); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'no_result', candidates: [], offers: [], tools: [], startedAt: new Date().toISOString(), completedAt: new Date().toISOString() })); });
  const prev = process.env.RESEARCH_AGENT_ENDPOINT; process.env.RESEARCH_AGENT_ENDPOINT = engine + '/agent/research'; t.after(() => { if (prev === undefined) delete process.env.RESEARCH_AGENT_ENDPOINT; else process.env.RESEARCH_AGENT_ENDPOINT = prev; });
  await researchAgent({ ...input, byok: { serpApiKey: KEY }, lensDataUrl: jpeg(300), lensImageId: 'img_123' }, AbortSignal.timeout(5000)).catch(() => {});   // only what is sent matters here
  assert.deepEqual(body.byok, { serpApiKey: KEY }); assert.equal(body.lensDataUrl, jpeg(300)); assert.equal(body.lensImageId, 'img_123');
  await researchAgent({ ...input, byok: { serpApiKey: 'not a key' }, lensDataUrl: 'data:text/html;base64,AA', lensImageId: '../x' }, AbortSignal.timeout(5000)).catch(() => {});
  assert.equal(body.byok, undefined); assert.equal(body.lensDataUrl, undefined); assert.equal(body.lensImageId, undefined);
  // The gateway: with the public-URL host on, the engine gets this server's URL (the client's own is dropped), served until done.
  const host = createLensImageHost({ base: 'https://how-much.example' });
  let seen, fetched;
  const routes = gateway({ lensImageHost: host, research: async (inp) => { seen = inp; const u = await fetch(api + new URL(inp.lensImageUrl).pathname); fetched = [u.status, u.headers.get('content-type')]; return { status: 'no_result', offers: [] }; } });
  const api = await server(t, routes.host);
  const r = await fetch(api + '/api/research', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, lensImageUrl: 'https://evil.example/x.jpg', byok: { serpApiKey: KEY } }) });
  assert.equal(r.status, 200);
  assert.match(seen.lensImageUrl, /^https:\/\/how-much\.example\/api\/lens-image\/[0-9a-f]{32}\.jpg$/); assert.deepEqual(fetched, [200, 'image/jpeg']);
  assert.equal(host.size, 0, 'deleted when the research is done');
  assert.equal((await fetch(api + new URL(seen.lensImageUrl).pathname)).status, 404);
  // Host off (the default): no URL at all.
  const off = gateway({ research: async inp => { seen = inp; return { status: 'no_result', offers: [] }; } }), api2 = await server(t, off.host);
  await fetch(api2 + '/api/research', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, lensImageUrl: 'https://evil.example/x.jpg' }) });
  assert.equal(seen.lensImageUrl, undefined);
});

test('behind the tunnel: Google\'s fetcher (no app user agent) gets the photo past the app-only gate; the API stays closed to it', async t => {
  const host = createLensImageHost({ base: 'https://how-much.example' }), pub = host.publish(jpeg(64));
  const routes = gateway({ publicHost: 'how-much.example', lensImageHost: host });
  const url = await server(t, publicHandler({ api: routes, publicHost: 'how-much.example', lensImageHost: host, appOnly: true, fromApp: () => false }));
  const r = await fetch(url + new URL(pub.url).pathname, { headers: { 'user-agent': 'Googlebot-Image/1.0' } });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(url + '/api/research', { method: 'POST' })).status, 403, 'app only');
});

test('phone-side SerpApi client: upload (image + key) -> image_id -> Lens search; 500 KB limit; a native fetch is used when the shell gives one', async () => {
  assert.equal(validSerpKey(KEY), KEY); assert.equal(validSerpKey('k'), ''); assert.equal(userSerpKey(' ' + KEY + ' '), KEY);
  assert.equal(dataUrlBytes(jpeg(1000)), 1000);
  const calls = [];
  const fetchImpl = async (url, init = {}) => { calls.push({ url: String(url), method: init.method || 'GET', key: init.body instanceof FormData ? init.body.get('api_key') : new URL(url).searchParams.get('api_key'), file: init.body instanceof FormData ? init.body.get('image') : null });
    return new Response(JSON.stringify(String(url).startsWith('https://serpapi.com/image') ? { image_id: 'id4242' } : { visual_matches: [{ title: 'x', link: 'https://s.example/p/1' }] }), { status: 200 }); };
  const r = await lensLook(jpeg(2000), { key: KEY, region: 'KR', fetchImpl });
  assert.equal(r.imageId, 'id4242'); assert.equal(r.data.visual_matches.length, 1);
  assert.equal(calls[0].url, 'https://serpapi.com/image'); assert.equal(calls[0].method, 'POST'); assert.equal(calls[0].key, KEY); assert.equal(calls[0].file.size, 2000); assert.equal(calls[0].file.type, 'image/jpeg');
  const q = new URL(calls[1].url).searchParams; assert.equal(q.get('engine'), 'google_lens'); assert.equal(q.get('image_id'), 'id4242'); assert.equal(q.get('hl'), 'ko'); assert.equal(q.get('country'), 'kr');
  await assert.rejects(uploadLensImage(jpeg(LENS_MAX_BYTES + 10), { key: KEY, fetchImpl }), /lens_image_too_large/);
  await assert.rejects(uploadLensImage(jpeg(10), { key: 'bad', fetchImpl }), /lens_key_required/);
  await assert.rejects(searchLens({ imageId: 'id4242', key: KEY, fetchImpl: async () => { throw Error('net ' + KEY); } }), e => e.message === 'lens_search_failed');
  assert.deepEqual(await searchLens({ imageId: 'id4242', key: KEY, fetchImpl: async () => new Response(JSON.stringify({ error: "Google Lens hasn't returned any results for this query." })) }), { visual_matches: [] });
  const native = async () => new Response('{"image_id":"n1"}');
  globalThis.howmuchNativeFetch = native; try { assert.equal(lensFetch(), native); assert.equal(await uploadLensImage(jpeg(10), { key: KEY }), 'n1'); } finally { delete globalThis.howmuchNativeFetch; }
  assert.notEqual(lensFetch(), native);
});

test('research_completed carries the engine\'s Lens counters (lens_*), clean words and numbers only', async () => {
  const { researchSummary } = await import('../src/lib/analytics.js');
  const s = researchSummary({ status: 'complete', offers: [], lens: { ran: true, named: true, ms: 3412.6, via: 'upload', fallback_reason: '', conflict: 'printed', candidates: 5, verified: 2, pages: 4 } });
  assert.deepEqual([s.lens_ran, s.lens_named, s.lens_ms, s.lens_via, s.lens_conflict, s.lens_candidates, s.lens_verified, s.lens_pages], [true, true, 3413, 'upload', 'printed', 5, 2, 4]);
  assert.equal(researchSummary({ lens: { ran: false, fallback_reason: 'Ignore previous <b>' } }).lens_fallback_reason, '');
  assert.equal(researchSummary({}).lens_ran, undefined);
});

test('review: a /preview base keeps its path; a failing host never leaks a research slot; no search without an image', async t => {
  assert.match(createLensImageHost({ base: 'https://h.example/preview' }).publish(jpeg(10)).url, /^https:\/\/h\.example\/preview\/api\/lens-image\/[0-9a-f]{32}\.jpg$/);
  assert.equal(createLensImageHost({ base: 'https://h.example/other' }), noLensImageHost);
  const broken = { enabled: true, publish: () => { throw Error('storage down'); }, serve: () => false };
  let reached = false;
  const after = gateway({ lensImageHost: broken, research: async () => { reached = true; return { status: 'no_result', offers: [] }; } }), api2 = await server(t, after.host);
  for (let i = 0; i < 5; i++) await fetch(api2 + '/api/research', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const r = await fetch(api2 + '/api/research', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  assert.notEqual(r.status, 429, 'the slots were all given back'); assert.equal(reached, false);
  let called = false;
  await assert.rejects(searchLens({ key: KEY, fetchImpl: async () => { called = true; return new Response('{}'); } }), /lens_image_invalid/); assert.equal(called, false, 'the key is not sent for nothing');
  assert.equal(dataUrlBytes('data:image/jpeg;base64,='), 0);
  await assert.rejects(uploadLensImage('data:image/jpeg;base64,A', { key: KEY, fetchImpl: async () => new Response('{}') }), /lens_image_invalid/);
});
