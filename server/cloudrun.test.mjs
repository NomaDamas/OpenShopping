// Cloud Run pieces (docs/EXPERIMENT_GCP.md): the SSRF guard (server/ssrf-guard.mjs), the state bucket copy (server/gcs-state.mjs),
// the client address behind Google's front end and the box segmenter used when no segmenter runs (server/analyze.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockedAddress, blockedName, urlProblem, guardFetch, installSsrfGuard } from './ssrf-guard.mjs';
import { createGcsState } from './gcs-state.mjs';
import { clientIp } from './cloudrun.mjs';
import { boxSegment } from './analyze.mjs';

test('blocked addresses: metadata, private, loopback, link-local, CGNAT, mapped / NAT64 / 6to4 forms; public ones pass', () => {
  for (const a of ['169.254.169.254', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::1', 'fd00:ec2::254', 'fe80::1', 'fc00::1', 'ff02::1', '2001:db8::1', 'not-an-ip'])
    assert.equal(blockedAddress(a), true, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '142.250.196.110', '2607:f8b0:4004:c07::64', '2404:6800:4004:80c::200e', '::ffff:8.8.8.8'])
    assert.equal(blockedAddress(a), false, a);
  for (const n of ['metadata.google.internal', 'metadata', 'METADATA.GOOGLE.INTERNAL.', 'localhost', 'foo.localhost', 'x.internal', 'printer.local']) assert.equal(blockedName(n), true, n);
  assert.equal(blockedName('shop.example.com'), false);
  assert.equal(urlProblem('http://169.254.169.254/computeMetadata/v1/'), 'blocked_address');
  assert.equal(urlProblem('http://[::ffff:169.254.169.254]/'), 'blocked_address');
  assert.equal(urlProblem('http://metadata.google.internal/'), 'blocked_name');
  assert.equal(urlProblem('file:///etc/passwd'), 'scheme'); assert.equal(urlProblem('https://u:p@shop.example.com/'), 'credentials');
  assert.equal(urlProblem('https://shop.example.com/p/1'), '');
  assert.equal(urlProblem('http://127.0.0.1:18791/agent/research', new Set(['http://127.0.0.1:18791'])), '', 'the local engine is allowed by exact origin');
  assert.equal(urlProblem('http://127.0.0.1:18792/', new Set(['http://127.0.0.1:18791'])), 'blocked_address');
});
test('guarded fetch: every redirect hop is checked; credentials are not carried to another origin', async () => {
  const seen = [];
  const fake = async (url, init) => { seen.push([url, init.redirect, new Headers(init.headers || {}).get('authorization')]);
    if (url === 'https://shop.example.com/a') return new Response('', { status: 302, headers: { location: 'https://cdn.example.net/b' } });
    if (url === 'https://cdn.example.net/b') return new Response('', { status: 301, headers: { location: 'http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token' } });
    if (url === 'https://shop.example.com/ok') return new Response('', { status: 303, headers: { location: '/final' } });
    return new Response('page'); };
  const f = guardFetch(fake, { allow: new Set() });
  await assert.rejects(f('https://shop.example.com/a', { headers: { authorization: 'Bearer x' } }), e => e.cause?.code === 'ESSRF');
  assert.deepEqual(seen.map(s => s[0]), ['https://shop.example.com/a', 'https://cdn.example.net/b'], 'the metadata hop was never requested');
  assert.equal(seen[1][2], null, 'authorization dropped across origins'); assert.ok(seen.every(s => s[1] === 'manual'));
  assert.equal(await (await f('https://shop.example.com/ok', { method: 'POST', body: 'x' })).text(), 'page');
  await assert.rejects(f('http://metadata.google.internal/'), e => e.cause?.code === 'ESSRF');
  const loop = guardFetch(async u => new Response('', { status: 302, headers: { location: u + 'x' } }), { allow: new Set(), maxRedirects: 3 });
  await assert.rejects(loop('https://shop.example.com/'), /fetch failed/);
});
test('process-wide guard: a name that resolves to a private address fails at lookup; fetch refuses private literals', async t => {
  const real = dns.lookup;
  dns.lookup = (host, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } const list = host === 'rebind.example' ? [{ address: '10.0.0.7', family: 4 }] : host === 'mixed.example' ? [{ address: '169.254.169.254', family: 4 }, { address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }];
    return opts.all ? process.nextTick(cb, null, list) : process.nextTick(cb, null, list[0].address, list[0].family); };
  const app = http.createServer((q, r) => r.end('engine')); app.listen(0, '127.0.0.1'); await once(app, 'listening'); t.after(() => app.close());
  const port = app.address().port;
  installSsrfGuard({ env: { HOWMUCH_SSRF_ALLOW: 'http://127.0.0.1:' + port } });
  const look = (h, o = {}) => new Promise(r => dns.lookup(h, o, (e, a) => r(e ? e.code : a)));
  assert.equal(await look('rebind.example'), 'ESSRF');
  assert.equal(await look('metadata.google.internal'), 'ESSRF');
  assert.equal(await look('mixed.example'), '93.184.216.34', 'only the public answer is used');
  assert.deepEqual(await new Promise(r => dns.lookup('mixed.example', { all: true }, (e, l) => r(l))), [{ address: '93.184.216.34', family: 4 }]);
  assert.equal(await (await fetch('http://127.0.0.1:' + port + '/')).text(), 'engine', 'the allowed local engine');
  await assert.rejects(fetch('http://127.0.0.1:' + (port + 1) + '/'), e => e.cause?.code === 'ESSRF');
  await assert.rejects(fetch('http://169.254.169.254/computeMetadata/v1/'), e => e.cause?.code === 'ESSRF');
  void real;
});

test('state bucket: restore before start, upload only what changed, waitlist file kept 0600', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-gcs-')), store = new Map([['experiment/experiment.json', '{"v":1,"total":3,"devices":{},"days":{}}']]), calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); calls.push([init.method || 'GET', u.pathname + u.search, init.headers?.authorization]);
    if (u.pathname.startsWith('/upload/')) { store.set(u.searchParams.get('name'), Buffer.from(init.body).toString()); return new Response('{}'); }
    const name = decodeURIComponent(u.pathname.split('/o/')[1]); return store.has(name) ? new Response(store.get(name)) : new Response('', { status: 404 });
  };
  const s = createGcsState({ bucket: 'proj-howmuch-state', dir, token: async () => 'tok', fetchImpl, log: { error() {} } });
  await s.restore();
  assert.equal(JSON.parse(readFileSync(join(dir, 'experiment.json'), 'utf8')).total, 3); assert.equal(statSync(join(dir, 'experiment.json')).mode & 0o777, 0o600);
  assert.equal(s.dirty(), false);
  writeFileSync(join(dir, 'waitlist.jsonl'), '{"email":"a@b.co"}\n', { mode: 0o600 });
  assert.equal(s.dirty(), true); await s.flush(); assert.equal(s.dirty(), false);
  assert.equal(store.get('experiment/waitlist.jsonl'), '{"email":"a@b.co"}\n');
  const uploads = () => calls.filter(c => c[0] === 'POST').length; const n = uploads();
  await s.flush(); assert.equal(uploads(), n, 'nothing changed: nothing sent');
  writeFileSync(join(dir, 'experiment.json'), '{"v":1,"total":4,"devices":{},"days":{}}'); utimesSync(join(dir, 'experiment.json'), new Date(), new Date(Date.now() + 5000));
  await s.flush(); assert.equal(JSON.parse(store.get('experiment/experiment.json')).total, 4);
  assert.ok(calls.every(c => c[2] === 'Bearer tok'));
  assert.throws(() => createGcsState({ bucket: 'Bad/Bucket', dir }), /gcs_bucket_invalid/);
  const failing = createGcsState({ bucket: 'b-ok', dir: mkdtempSync(join(tmpdir(), 'hm-gcs-')), token: async () => 't', fetchImpl: async () => new Response('', { status: 403 }) });
  await assert.rejects(failing.restore(), /gcs_restore_403/, 'never start with empty counters when the bucket cannot be read');
});
test('client address on Cloud Run: the last X-Forwarded-For entry (what the client sent first is ignored)', () => {
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, socket: {} }), '203.0.113.9');
  assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '::1' } }), '::1');
});
test('no segmenter: a box around the tap, the stroke, or the selection', () => {
  const a = boxSegment({ point: { x: .5, y: .5 } }).selection; assert.deepEqual([a.x, a.y, a.width, a.height], [.36, .38, .28, .24]); assert.equal(a.polygon.length, 4);
  const b = boxSegment({ stroke: [{ x: .1, y: .2 }, { x: .4, y: .7 }] }).selection; assert.deepEqual([b.x, b.y, b.width, b.height], [.1, .2, .3, .5]);
  const c = boxSegment({ point: { x: 1, y: 1 } }).selection; assert.ok(c.x + c.width <= 1 && c.y + c.height <= 1);
});
test('review: a flush asked during an upload resolves only after its own change is uploaded', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-gcs-')), stored = new Map(); let release;
  const gate = new Promise(r => { release = r; });
  const fetchImpl = async (url, init = {}) => { const u = new URL(url); if (!u.pathname.startsWith('/upload/')) return new Response('', { status: 404 });
    if (u.searchParams.get('name').endsWith('experiment.json')) await gate; stored.set(u.searchParams.get('name'), Buffer.from(init.body).toString()); return new Response('{}'); };
  const s = createGcsState({ bucket: 'b-ok', dir, token: async () => 't', fetchImpl, log: { error() {} } });
  writeFileSync(join(dir, 'experiment.json'), '{}');
  const first = s.flush();
  writeFileSync(join(dir, 'waitlist.jsonl'), '{"email":"x@y.co"}\n');
  const second = s.flush(); release(); await first; await second;
  assert.equal(stored.get('experiment/waitlist.jsonl'), '{"email":"x@y.co"}\n');
});

test('holdEnd: the answer ends only after queued analytics / state work (bounded)', async () => {
  const { holdEnd } = await import('./cloudrun.mjs');
  let ended = false, flushed = false;
  const res = { end: () => { ended = true; } };
  holdEnd(res, () => [new Promise(ok => setTimeout(() => { flushed = true; ok(); }, 30))]);
  res.end('x'); assert.equal(ended, false);
  await new Promise(ok => setTimeout(ok, 60)); assert.equal(flushed, true); assert.equal(ended, true);
  let ended2 = false; const res2 = { end: () => { ended2 = true; } };
  holdEnd(res2, () => [new Promise(() => {})], 20); res2.end();
  await new Promise(ok => setTimeout(ok, 50)); assert.equal(ended2, true, 'never waits longer than the bound');
  let ended3 = false; const res3 = { end: () => { ended3 = true; } }; holdEnd(res3, () => [null, undefined]); res3.end(); assert.equal(ended3, true);
});

test('fromEdge: the Worker secret unlocks the visitor address; a wrong or missing secret does not; the headers are removed', async () => {
  const { fromEdge } = await import('./cloudrun.mjs');
  const r1 = { headers: { 'x-howmuch-edge': 's3cret-value', 'x-howmuch-client-ip': '1.2.3.4' } };
  assert.equal(fromEdge(r1, 's3cret-value'), '1.2.3.4'); assert.equal(r1.headers['x-howmuch-edge'], undefined); assert.equal(r1.headers['x-howmuch-client-ip'], undefined);
  assert.equal(fromEdge({ headers: { 'x-howmuch-edge': 'wrong-value!', 'x-howmuch-client-ip': '1.2.3.4' } }, 's3cret-value'), null);
  assert.equal(fromEdge({ headers: { 'x-howmuch-client-ip': '1.2.3.4' } }, 's3cret-value'), null);
  assert.equal(fromEdge({ headers: { 'x-howmuch-edge': '', 'x-howmuch-client-ip': '1.2.3.4' } }, ''), null, 'no secret configured: never trusted');
});

test('public site: security headers on every answer', async () => {
  const { publicHandler, SECURITY_HEADERS } = await import('./analyze.mjs');
  const set = {}; const res = { setHeader: (k, v) => { set[k] = v; }, writeHead() { return this; }, end() {} , headersSent: false };
  const h = publicHandler({ api: { public: () => {} }, publicHost: 'how-much.test', appOnly: false });
  try { h({ url: '/nope', method: 'GET', headers: { host: 'how-much.test' } }, res); } catch {}
  for (const [k] of SECURITY_HEADERS) assert.ok(set[k], k);
  assert.equal(set['x-frame-options'], 'DENY');
});
