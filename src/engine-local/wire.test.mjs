// What crosses the native bridge: requests serialized exactly (multipart uploads included), only allowed headers, credentials never
// following a redirect to another host, Set-Cookie readable, the in-app platform adapter's pass-throughs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeRequest, responseFrom, bridgeFetch, toBase64, fromBase64, publicHttps } from './wire.js';
import { browserTransport, nativeTransport } from '../lib/native-fetch.js';
import * as web from '../../engine/platform/web.mjs';

test('requests: a FormData upload becomes its exact multipart bytes; host / origin / cookie-jar headers never cross', async () => {
  const f = new FormData(); f.append('image', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), 'p.jpeg'); f.append('api_key', 'k');
  const r = await serializeRequest('https://serpapi.com/image', { method: 'POST', body: f, headers: { accept: 'application/json', host: 'evil', origin: 'x', 'accept-encoding': 'br' } });
  assert.match(r.headers['content-type'], /^multipart\/form-data; boundary=/); assert.deepEqual(Object.keys(r.headers).sort(), ['accept', 'content-type']);
  assert.ok(new TextDecoder().decode(fromBase64(r.body)).includes('name="api_key"'));
  await assert.rejects(serializeRequest('https://a.example.com/', { method: 'DELETE' }), /blocked_method/);
  for (const bad of ['http://a.example.com/', 'https://10.0.0.1/', 'https://localhost/', 'https://nas.local/', 'https://a.example.com:444/', 'https://u:p@a.example.com/']) assert.equal(publicHttps(bad), null, bad);
});

test('answers: the body bytes as sent (a page in EUC-KR stays bytes), only a few headers, set-cookie readable', async () => {
  const bytes = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]);
  const res = responseFrom({ status: 200, headers: { 'content-type': 'text/html; charset=euc-kr', 'set-cookie': ['region=KR; Path=/'], 'x-private': 'no' }, body: toBase64(bytes) });
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  assert.equal(res.headers.get('x-private'), null); assert.deepEqual(res.headers.getSetCookie(), ['region=KR; Path=/']); assert.equal(res.headers.get('content-type'), 'text/html; charset=euc-kr');
  assert.throws(() => responseFrom({ status: 0 }), /network_error/);
});

test('redirects: manual hands the 3xx back, error refuses it, follow re-checks the host and drops credentials on another host', async () => {
  const seen = [];
  const f = bridgeFetch(async q => { seen.push(q); return q.url.includes('one.') ? { status: 302, headers: { location: q.url.includes('bad') ? 'https://127.0.0.1/' : 'https://two.example.com/x' }, body: '' } : { status: 200, headers: {}, body: toBase64(new TextEncoder().encode('ok')) }; });
  assert.equal(await (await f('https://one.example.com/', { headers: { authorization: 'Bearer s', cookie: 'c=1' } })).text(), 'ok');
  assert.equal(seen[1].headers.authorization, undefined); assert.equal(seen[1].headers.cookie, undefined);
  assert.equal((await f('https://one.example.com/', { redirect: 'manual' })).status, 302);
  await assert.rejects(f('https://one.example.com/', { redirect: 'error' }), /redirect_refused/);
  await assert.rejects(f('https://one.bad.example.com/'), /redirect_refused/, 'a redirect to an IP literal is refused');
  const bare = bridgeFetch(async () => ({ status: 302, headers: {}, body: '' }));
  assert.equal((await bare('https://x.example.com/')).status, 302, 'a 3xx without a Location is the answer itself');
});

test('abort: the request is cancelled on the native side too', async () => {
  const cancelled = []; let release;
  const f = bridgeFetch(q => new Promise(r => { release = () => r({ status: 200, headers: {}, body: '' }); void q; }), id => cancelled.push(id));
  const ac = new AbortController(), p = f('https://slow.example.com/', { signal: ac.signal });
  await new Promise(r => setTimeout(r, 5)); ac.abort();
  await assert.rejects(p); assert.equal(cancelled.length, 1); release();
});

test('transports: the iPhone handler, the Android port, a plain browser; none outside the apps', async () => {
  assert.equal(nativeTransport({}), null);
  const posted = [];
  const ios = nativeTransport({ webkit: { messageHandlers: { howmuchFetch: { postMessage: async m => { posted.push(m); return { status: 204, headers: {} }; } } } } });
  assert.equal(ios.kind, 'ios'); assert.deepEqual(await ios.send({ id: 'a', url: 'https://x.example.com/' }), { status: 204, headers: {} }); assert.equal(posted[0].op, 'fetch');
  const g = { HowMuchFetch: { send(s) { const m = JSON.parse(s); setTimeout(() => g.__howmuchFetchReply(JSON.stringify({ id: m.id, status: 200, headers: {}, body: '' })), 1); }, cancel() {} } };
  const android = nativeTransport(g); assert.equal(android.kind, 'android');
  assert.equal((await android.send({ id: 'b', url: 'https://x.example.com/' })).status, 200);
  const b = browserTransport(async (url, init) => { assert.equal(init.credentials, 'omit'); return new Response('hi', { status: 200, headers: { 'content-type': 'text/plain', 'x-y': '1' } }); });
  const reply = await b.send({ id: 'c', url: 'https://api.openai.com/v1/models', method: 'GET', headers: {}, body: '', timeoutMs: 1000 });
  assert.deepEqual(reply.headers, { 'content-type': 'text/plain' }); assert.equal(new TextDecoder().decode(fromBase64(reply.body)), 'hi');
});

test('in-app platform adapter: no async context, no DNS (the bridge enforces public https hosts)', async () => {
  const s = new web.AsyncLocalStorage(); assert.equal(s.run({ a: 1 }, () => s.getStore()), undefined);
  assert.deepEqual(await web.resolveHost('example.com'), []); assert.equal(web.platform, 'web');
});
