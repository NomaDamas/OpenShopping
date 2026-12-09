// The demand experiment's gate (server/experiment.mjs), its spend meter (server/spend-meter.mjs), the waitlist
// (server/waitlist.mjs) and their wiring in the public gateway (server/analyze.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, appendFileSync, statSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExperiment, experimentConfig, kstDay, nextKstMidnight, networkKey, signDevice, verifyDevice, researchCounts, DEVICE_COOKIE } from './experiment.mjs';
import { createSpendMeter, spendOfLine } from './spend-meter.mjs';
import { createWaitlist, cleanEmail, waitlistRecord, readWaitlist, waitlistCsv, csvCell } from './waitlist.mjs';
import { gateway } from './analyze.mjs';

const SECRET = 'test-secret-0123456789abcdef';
const tmp = () => mkdtempSync(join(tmpdir(), 'hm-exp-'));
const ENV = (more = {}) => ({ HOWMUCH_EXPERIMENT: 'on', HOWMUCH_AUTH_SECRET: SECRET, ...more });
const noSpend = { active: () => false, today: () => 0 };
const clock = iso => { let t = Date.parse(iso); const now = () => t; now.set = v => { t = Date.parse(v); }; now.add = ms => { t += ms; }; return now; };

test('Korea-time days: the day turns at 15:00 UTC; resetAt is the next Korea midnight', () => {
  assert.equal(kstDay(Date.parse('2026-12-09T14:59:59Z')), '2026-12-09');
  assert.equal(kstDay(Date.parse('2026-12-09T15:00:00Z')), '2026-12-10');
  assert.equal(nextKstMidnight(Date.parse('2026-12-09T03:00:00Z')), '2026-12-09T15:00:00.000Z');
  assert.equal(nextKstMidnight(Date.parse('2026-12-09T15:00:00Z')), '2026-12-10T15:00:00.000Z');
});
test('config: off unless HOWMUCH_EXPERIMENT=on; owner defaults (2 a day, 4 in all, 40 a day, 260 in all, $2 a day)', () => {
  assert.equal(experimentConfig({}).mode, ''); assert.equal(experimentConfig({ HOWMUCH_EXPERIMENT: 'OFF' }).mode, 'off'); assert.equal(experimentConfig({ HOWMUCH_EXPERIMENT: 'yes' }).mode, '');
  const c = experimentConfig({ HOWMUCH_EXPERIMENT: 'on' });
  assert.deepEqual([c.perDay, c.perTotal, c.perNetwork, c.daily, c.total, c.dailyUsd], [2, 4, 6, 40, 260, 2]);
  const d = experimentConfig({ HOWMUCH_EXPERIMENT_DAILY_SCANS: '10', HOWMUCH_EXPERIMENT_TOTAL_SCANS: 'x', HOWMUCH_EXPERIMENT_DAILY_USD: '0.5' });
  assert.deepEqual([d.daily, d.total, d.dailyUsd], [10, 260, 0.5]);
});
test('network key: IPv4 as is, IPv6 by /64; signed device tokens refuse tampering and expiry', () => {
  assert.equal(networkKey('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(networkKey('2001:db8:1:2:aaaa::1'), networkKey('2001:db8:1:2:ffff:1:2:3'));
  assert.notEqual(networkKey('2001:db8:1:2::1'), networkKey('2001:db8:1:3::1'));
  const now = Date.parse('2026-12-09T00:00:00Z'), tok = signDevice(SECRET, { device: 'dev-12345678', now });
  assert.equal(verifyDevice(SECRET, tok, now), 'dev-12345678');
  assert.equal(verifyDevice('another-secret-0123456789', tok, now), null);
  assert.equal(verifyDevice(SECRET, tok.replace('dev-12345678', 'dev-87654321'), now), null);
  assert.equal(verifyDevice(SECRET, tok, now + 61 * 86400e3), null);
});

test('per device: 2 a Korea day and 4 in all; the day rolls over at Korea midnight', () => {
  const now = clock('2026-12-09T05:00:00Z'), ex = createExperiment({ env: ENV(), now, dir: tmp(), spend: noSpend });
  const take = (d = 'dev-a', ip = '198.51.100.1') => ex.take(d, ip);
  assert.ok(take().ok); assert.ok(take().ok);
  const over = take(); assert.equal(over.ok, false); assert.equal(over.kind, 'device_day'); assert.equal(over.resetAt, '2026-12-09T15:00:00.000Z');
  assert.deepEqual(ex.status('dev-a', '198.51.100.1').left, { today: 0, total: 2 });
  now.set('2026-12-09T14:59:59Z'); assert.equal(take().kind, 'device_day', 'still the same Korea day');
  now.set('2026-12-09T15:00:00Z'); assert.ok(take().ok, 'a new Korea day'); assert.ok(take().ok);
  now.set('2026-12-10T16:00:00Z'); const done = take(); assert.equal(done.kind, 'device_total'); assert.equal(done.resetAt, null);
  assert.deepEqual(ex.status('dev-a', '198.51.100.1').left, { today: 0, total: 0 });
});
test('per address: 6 a day per IPv4 address or IPv6 /64, whatever the cookie says', () => {
  const ex = createExperiment({ env: ENV(), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  for (let i = 0; i < 6; i++) assert.ok(ex.take('fresh-' + i, networkKey('2001:db8:9:9::' + (i + 1))).ok);
  assert.equal(ex.take('fresh-x', networkKey('2001:db8:9:9:abcd::1')).kind, 'device_day', 'same /64');
  assert.ok(ex.take('fresh-y', networkKey('2001:db8:9:a::1')).ok, 'another /64');
});
test('global caps: daily (40 default; here 3), total (here 4), and the start / end of the period', () => {
  const now = clock('2026-12-09T05:00:00Z');
  const ex = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_DAILY_SCANS: '3', HOWMUCH_EXPERIMENT_TOTAL_SCANS: '4', HOWMUCH_EXPERIMENT_START: '2026-12-09T00:00:00Z', HOWMUCH_EXPERIMENT_END: '2026-12-16T00:00:00Z' }), now, dir: tmp(), spend: noSpend });
  for (const d of ['a1', 'a2', 'a3']) assert.ok(ex.take(d, d).ok);
  const daily = ex.take('a4', 'a4'); assert.equal(daily.kind, 'daily'); assert.equal(daily.resetAt, '2026-12-09T15:00:00.000Z');
  now.set('2026-12-10T05:00:00Z'); assert.ok(ex.take('a4', 'a4').ok); assert.equal(ex.take('a5', 'a5').kind, 'total');
  now.set('2026-12-16T00:00:00Z'); assert.equal(ex.take('a6', 'a6').kind, 'ended');
  const early = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_START: '2026-12-10T00:00:00Z' }), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  assert.deepEqual(early.take('b', 'b'), { ok: false, kind: 'soon', resetAt: '2026-12-10T00:00:00.000Z' });
});
test('refunds: a failed search or a cache hit is given back (3 a device and day); a kept answer counts', () => {
  const ex = createExperiment({ env: ENV(), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  assert.equal(researchCounts({ status: 'complete', offers: [] }), true);
  assert.equal(researchCounts({ status: 'followup_required', offers: [] }), true);
  for (const r of [{ status: 'no_result' }, { status: 'error' }, { status: 'research_unavailable' }, { status: 'complete', reuse: { ageSec: 60 } }, null]) assert.equal(researchCounts(r), false, JSON.stringify(r));
  for (let i = 0; i < 3; i++) { const g = ex.take('dev-r', 'ip-r'); assert.ok(g.ok); assert.equal(g.ticket.settle(false), true); assert.equal(g.ticket.settle(false), false, 'settled once'); }
  assert.deepEqual(ex.status('dev-r', 'ip-r').left, { today: 2, total: 4 }, 'three failures cost nothing');
  const fourth = ex.take('dev-r', 'ip-r'); assert.equal(fourth.ticket.settle(false), false, 'the fourth failure of the day counts');
  assert.deepEqual(ex.status('dev-r', 'ip-r').left, { today: 1, total: 3 });
  const kept = ex.take('dev-r', 'ip-r'); kept.ticket.settle(true); assert.deepEqual(ex.status('dev-r', 'ip-r').left, { today: 0, total: 2 });
  const s = ex.stats(); assert.equal(s.scans, 2); assert.equal(s.refunds, 3); assert.equal(s.inflight, 0);
});
test('kill switch: HOWMUCH_EXPERIMENT=off closes at once (read per request); so does the file experiment.off; no secret = closed', () => {
  const env = ENV(), dir = tmp(), now = clock('2026-12-09T05:00:00Z'), ex = createExperiment({ env, now, dir, spend: noSpend });
  assert.ok(ex.take('d', 'i').ok);
  env.HOWMUCH_EXPERIMENT = 'off'; assert.equal(ex.enabled(), true); assert.equal(ex.take('d', 'i').kind, 'ended'); assert.equal(ex.extra('d', 'i').kind, 'ended');
  env.HOWMUCH_EXPERIMENT = 'on'; assert.ok(ex.take('d', 'i').ok);
  writeFileSync(join(dir, 'experiment.off'), ''); now.add(3000); assert.equal(ex.take('e', 'j').kind, 'ended');
  const noSecret = createExperiment({ env: { HOWMUCH_EXPERIMENT: 'on' }, now, dir: tmp(), spend: noSpend });
  assert.equal(noSecret.take('d', 'i').kind, 'ended'); assert.equal(noSecret.device({ headers: {} }).id, '');
});
test('dollar cap: measured spend (tokens × prices + $0.005 per web search; own-key calls left out) closes the day', () => {
  const dir = tmp(), file = join(dir, 'spend.jsonl'), now = clock('2026-12-09T05:00:00Z');
  assert.equal(spendOfLine({ cost: 0.01, searches: 2 }), 0.02); assert.equal(spendOfLine({ cost: 1, searches: 9, keys: 'byok' }), 0); assert.equal(spendOfLine({ cost: -1, searches: 'x' }), 0);
  const meter = createSpendMeter({ file, now });
  assert.equal(meter.active(), false);
  const ex = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_DAILY_USD: '0.7' }), now, dir, spend: meter });
  writeFileSync(file, JSON.stringify({ t: Date.parse('2026-12-08T10:00:00Z'), cost: 5, searches: 0 }) + '\n', { mode: 0o600 });   // yesterday (Korea time)
  appendFileSync(file, JSON.stringify({ t: now(), cost: 0.5, searches: 20, keys: 'server' }) + '\n' + JSON.stringify({ t: now(), cost: 9, keys: 'byok' }) + '\n{torn');
  assert.equal(meter.active(), true); assert.ok(Math.abs(meter.today() - 0.6) < 1e-9);
  const g = ex.take('d1', 'i1'); assert.ok(g.ok);
  assert.equal(ex.take('d2', 'i2').kind, 'daily', 'a running scan reserves its estimated cost: 0.6 + 0.07 running + 0.07 new is over 0.7');
  g.ticket.settle(true); assert.ok(ex.take('d2', 'i2').ticket.settle(true) === false, 'settled: room again');
  appendFileSync(file, '"}\n' + JSON.stringify({ t: now(), cost: 0.5 }) + '\n');
  assert.ok(meter.today() >= 1.1); const over = ex.take('d3', 'i3'); assert.equal(over.kind, 'daily'); assert.equal(over.resetAt, '2026-12-09T15:00:00.000Z');
  now.set('2026-12-09T15:00:01Z'); assert.ok(ex.take('d3', 'i3').ok, 'a new Korea day, a new dollar budget');
});
test('without a spend file the day is estimated per scan', () => {
  const ex = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_DAILY_USD: '0.2' }), now: clock('2026-12-09T05:00:00Z'), dir: tmp() });
  assert.ok(ex.take('a', 'a').ticket.settle(true) === false); assert.ok(ex.take('b', 'b').ok);
  assert.equal(ex.take('c', 'c').kind, 'daily', '2 × $0.07 + one more would pass $0.20');
});
test('state survives a restart (0600 file in the data dir); stats for the operator', () => {
  const dir = tmp(), now = clock('2026-12-09T05:00:00Z');
  const a = createExperiment({ env: ENV(), now, dir, spend: noSpend }); a.take('dev', 'ip').ticket.settle(true); a.take('dev', 'ip').ticket.settle(true);
  assert.equal(statSync(join(dir, 'experiment.json')).mode & 0o777, 0o600);
  const b = createExperiment({ env: ENV(), now, dir, spend: noSpend });
  assert.equal(b.take('dev', 'ip').kind, 'device_day');
  const s = b.stats(); assert.equal(s.scans, 2); assert.equal(s.devices, 1); assert.equal(s.totalScans, 2); assert.equal(s.day, '2026-12-09'); assert.ok(!JSON.stringify(s).includes('"dev"'), 'no device ids');
});
test('up to 4 scans at once per device; 8 more may wait, the next is refused; reads never use up questions', async () => {
  const ex = createExperiment({ env: ENV(), dir: tmp(), spend: noSpend });
  const running = await Promise.all([1, 2, 3, 4].map(() => ex.lock('d')));
  const order = [], waiting = Array.from({ length: 8 }, (_, i) => ex.lock('d').then(r => { order.push(i); return r; }));
  await assert.rejects(ex.lock('d'), /experiment_busy/);
  const other = await ex.lock('other'); other();
  running[0](); running[0](); const w0 = await waiting[0]; assert.deepEqual(order, [0]);
  running.slice(1).forEach(r => r()); w0(); for (const p of waiting.slice(1)) (await p)();
  (await ex.lock('d'))();
  const day = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_DAILY_USD: '50' }), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  for (let i = 0; i < 120; i++) day.extra('cam', 'n', { read: true }).done();
  assert.equal(day.extra('cam', 'n', { read: true }).kind, 'device_day');
  assert.ok(day.extra('cam', 'n').ok, 'a question still goes through after the camera used all its reads');
});
test('a scan refused while busy (never ran) is always given back, without using the day\'s 3 refunds', () => {
  const ex = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_PER_DAY: '10', HOWMUCH_EXPERIMENT_PER_TOTAL: '20', HOWMUCH_EXPERIMENT_PER_NETWORK: '30' }), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  for (let i = 0; i < 5; i++) assert.equal(ex.take('d', 'n').ticket.settle(false, { neverRan: true }), true);
  assert.equal(ex.status('d', 'n').left.today, 10, 'nothing used');
  for (let i = 0; i < 3; i++) assert.equal(ex.take('d', 'n').ticket.settle(false), true);
  assert.equal(ex.take('d', 'n').ticket.settle(false), false, 'a 4th real failure counts');
});
test('Turnstile: when configured, a device must pass it once before its first scan', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, body: String(init.body) }); return { ok: true, json: async () => ({ success: init.body.get('response') === 'good-token' }) }; };
  const ex = createExperiment({ env: ENV({ TURNSTILE_SITE_KEY: '0x4AAAsite', TURNSTILE_SECRET: '0x4AAAsecret' }), dir: tmp(), spend: noSpend, fetchImpl });
  assert.equal(ex.status('d', 'i').verify, '0x4AAAsite');
  assert.deepEqual(ex.take('d', 'i'), { ok: false, verify: true });
  assert.equal(await ex.verify('d', 'bad', '1.2.3.4'), false); assert.equal(await ex.verify('d', '', '1.2.3.4'), false);
  assert.equal(await ex.verify('d', 'good-token', '1.2.3.4'), true); assert.ok(calls[0].url.startsWith('https://challenges.cloudflare.com/'));
  assert.equal(ex.status('d', 'i').verify, null); assert.ok(ex.take('d', 'i').ok);
  assert.equal(await ex.verify('d', 'x'), true, 'once per device'); assert.equal(calls.length, 2);
});

// ── the gateway ──────────────────────────────────────────────────────────────────────────────────────────────────────
const HOST = 'how-much.test', ORIGIN = 'https://' + HOST;
const image = 'data:image/png;base64,AA';
const input = { imageDataUrl: image, cutoutDataUrl: 'data:image/png;base64,AQ', selection: { x: .1, y: .1, width: .4, height: .4 }, locale: 'ko-KR' };
const BYOK = { provider: 'openai', apiKey: 'sk-test-THISISASECRET0123456789', model: 'gpt-mine' };
async function publicServer(t, opts = {}) {
  const dir = tmp(), env = opts.env || ENV(), now = opts.now || Date.now;
  const experiment = createExperiment({ env, now, dir, spend: noSpend, fetchImpl: opts.fetchImpl });
  const waitlist = createWaitlist({ dir, now });
  const routes = gateway({ publicHost: HOST, experiment, waitlist, research: opts.research || (async () => ({ status: 'complete', offers: [] })), sellers: opts.sellers || (async () => ({ offers: [] })),
    decide: async () => ({ mode: 'none' }), observe: async () => ({ aisle: '', items: [], observedAt: new Date().toISOString() }) });
  const app = http.createServer(routes.public); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); return new Promise(r => app.close(r)); });
  const port = app.address().port;
  let jar = '';
  const call = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { host: HOST, origin: ORIGIN, ...(jar ? { cookie: jar } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers } }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => text += c); res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith(DEVICE_COOKIE + '='));
        if (set && !headers.cookie) jar = set;
        let json = null; try { json = JSON.parse(text); } catch { /* ndjson or empty */ }
        resolve({ status: res.statusCode, json, text, headers: res.headers });
      });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
  return { call, dir, experiment, env, reset: () => { jar = ''; }, get jar() { return jar; } };
}

test('gateway: keyless scans are counted per signed device; over the limit a structured experiment_limit; own keys bypass', async t => {
  const s = await publicServer(t);
  const st = await s.call('GET', '/api/experiment');
  assert.equal(st.status, 200); assert.equal(st.json.on, true); assert.deepEqual(st.json.left, { today: 2, total: 4 });
  const cookie = [].concat(st.headers['set-cookie']).find(c => c.startsWith(DEVICE_COOKIE));
  assert.match(cookie, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+/); assert.ok(verifyDevice(SECRET, cookie.split(';')[0].split('=')[1]));
  assert.equal((await s.call('GET', '/api/byok/status')).json.required, false, 'keys are optional during the experiment');
  assert.equal((await s.call('POST', '/api/research', input)).status, 200);
  assert.equal((await s.call('POST', '/api/research', input)).status, 200);
  const over = await s.call('POST', '/api/research', input);
  assert.equal(over.status, 429); assert.deepEqual(Object.keys(over.json).sort(), ['error', 'kind', 'resetAt']);
  assert.equal(over.json.error, 'experiment_limit'); assert.equal(over.json.kind, 'device_day'); assert.ok(Date.parse(over.json.resetAt) > Date.now());
  assert.equal((await s.call('POST', '/api/research', { ...input, byok: BYOK })).status, 200, 'own keys: never limited');
  assert.equal((await s.call('POST', '/api/sellers', { name: 'Galaxy Buds 3', byok: BYOK })).status, 200);
  assert.equal((await s.call('POST', '/api/sellers', { name: 'Galaxy Buds 3' })).json.kind, 'device_day', 'a seller list is a scan too');
  assert.deepEqual((await s.call('GET', '/api/experiment')).json.left, { today: 0, total: 2 });
  s.reset(); assert.equal((await s.call('POST', '/api/research', input)).status, 200, 'a new browser (no cookie) is a new device');
});
test('gateway: only from the app\'s own origin; a forged cookie is a new device', async t => {
  const s = await publicServer(t);
  assert.equal((await s.call('POST', '/api/research', input, { origin: 'https://evil.example' })).status, 403);
  const noOrigin = await s.call('POST', '/api/research', input, { origin: '' }); assert.equal(noOrigin.status, 403); assert.equal(noOrigin.json.error, 'cross_origin');
  const forged = await s.call('POST', '/api/research', input, { cookie: DEVICE_COOKIE + '=v1.dev-12345678.web.9999999999.' + 'A'.repeat(43) });
  assert.equal(forged.status, 200); assert.ok([].concat(forged.headers['set-cookie']).some(c => c.startsWith(DEVICE_COOKIE)), 'a new signed cookie');
});
test('gateway: failed searches, cache hits and empty seller lists are refunded; jobs count when they finish', async t => {
  let answer = { status: 'no_result', offers: [] }, shops = [];
  const s = await publicServer(t, { research: async () => answer, sellers: async () => ({ offers: shops }) });
  await s.call('GET', '/api/experiment');
  assert.equal((await s.call('POST', '/api/research', input)).status, 200);
  answer = { status: 'complete', offers: [], reuse: { checkedAt: new Date().toISOString(), ageSec: 30 } };
  assert.equal((await s.call('POST', '/api/research', input, { accept: 'application/x-ndjson' })).status, 200);
  assert.equal((await s.call('POST', '/api/sellers', { name: 'x', stream: true })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/experiment')).json.left, { today: 2, total: 4 }, 'nothing used');
  answer = { status: 'complete', offers: [] };
  const job = await s.call('POST', '/api/jobs', input); assert.equal(job.status, 202);
  for (let i = 0; i < 50 && s.experiment.stats().inflight; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual((await s.call('GET', '/api/experiment')).json.left, { today: 1, total: 3 });
  shops = [{ url: 'https://shop.example/p/1', title: 'X', price: 1000, quote: '1,000원' }];
  assert.equal((await s.call('POST', '/api/sellers', { name: 'x' })).json.offers.length, 1);
  assert.deepEqual((await s.call('GET', '/api/experiment')).json.left, { today: 0, total: 2 });
  assert.equal((await s.call('POST', '/api/research', { bad: 1 })).status, 429, 'over the day: refused before the input is read');
});
test('gateway: kill switch, ended, daily kinds; questions and label reads use no scan; background memory never runs on our keys', async t => {
  let observed = 0;
  const s = await publicServer(t, { env: ENV({ HOWMUCH_EXPERIMENT_DAILY_SCANS: '1' }) });
  const routes = s; await routes.call('GET', '/api/experiment');
  assert.equal((await s.call('POST', '/api/decide', { question: 'which?', compareIds: ['a', 'b'] })).status !== 429, true);
  const bg = await s.call('POST', '/api/observe', { frameDataUrl: image }); assert.equal(bg.status, 200); assert.deepEqual(bg.json.items, []);
  assert.equal((await s.call('POST', '/api/research', input)).status, 200);
  s.reset(); assert.equal((await s.call('POST', '/api/research', input)).json.kind, 'daily');
  s.env.HOWMUCH_EXPERIMENT = 'off';
  const off = await s.call('POST', '/api/research', input); assert.equal(off.json.kind, 'ended'); assert.equal(off.json.resetAt, null);
  assert.equal((await s.call('POST', '/api/decide', { question: 'x' })).json.kind, 'ended');
  assert.equal((await s.call('GET', '/api/experiment')).json.limit.kind, 'ended');
  assert.equal((await s.call('POST', '/api/research', { ...input, byok: BYOK })).status, 200, 'own keys still work');
  void observed;
});
test('gateway: ops stats only with the operator token', async t => {
  const s = await publicServer(t); const before = process.env.HOWMUCH_OPS_TOKEN; process.env.HOWMUCH_OPS_TOKEN = 'ops-token-0123456789abcdef';
  t.after(() => { if (before === undefined) delete process.env.HOWMUCH_OPS_TOKEN; else process.env.HOWMUCH_OPS_TOKEN = before; });
  await s.call('POST', '/api/research', input);
  assert.equal((await s.call('GET', '/api/experiment/stats')).status, 404);
  assert.equal((await s.call('GET', '/api/experiment/stats', undefined, { 'x-howmuch-ops': 'ops-token-0123456789abcdeX' })).status, 404);
  const ok = await s.call('GET', '/api/experiment/stats', undefined, { 'x-howmuch-ops': 'ops-token-0123456789abcdef' });
  assert.equal(ok.status, 200); assert.equal(ok.json.scans, 1); assert.equal(ok.json.devices, 1); assert.equal(typeof ok.json.spendUsd, 'number');
});
test('gateway: Turnstile verify before the first scan', async t => {
  const fetchImpl = async (u, init) => ({ ok: true, json: async () => ({ success: init.body.get('response') === 'ok-token' }) });
  const s = await publicServer(t, { env: ENV({ TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret' }), fetchImpl });
  assert.equal((await s.call('GET', '/api/experiment')).json.verify, 'site');
  const need = await s.call('POST', '/api/research', input); assert.equal(need.status, 403); assert.equal(need.json.error, 'experiment_verify');
  assert.equal((await s.call('POST', '/api/experiment/verify', { token: 'nope' })).status, 403);
  assert.equal((await s.call('POST', '/api/experiment/verify', { token: 'ok-token' })).status, 200);
  assert.equal((await s.call('POST', '/api/research', input)).status, 200);
});

// ── waitlist ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('waitlist: email checked, consent required, stored 0600 in the data dir, latest per email; CSV safe for spreadsheets', () => {
  assert.equal(cleanEmail(' Kim.Shopper+hm@Example.CO.KR '), 'Kim.Shopper+hm@example.co.kr');
  for (const bad of ['', 'x', 'a@b', 'a@@b.com', 'a b@c.com', 'a@b..com', 'a@-b.com', '<a@b.com>', 'a@b.c', 'x'.repeat(65) + '@b.com', 42, null]) assert.equal(cleanEmail(bad), '', String(bad));
  assert.equal(waitlistRecord({ email: 'a@b.com', wantsPaid: true }).error, 'consent_required');
  assert.equal(waitlistRecord({ email: 'a@b.com', consent: 'yes', wantsPaid: true }).error, 'consent_required');
  assert.equal(waitlistRecord({ email: 'nope', consent: true, wantsPaid: true }).error, 'invalid_email');
  assert.equal(waitlistRecord({ email: 'a@b.com', consent: true }).error, 'invalid_input');
  const r = waitlistRecord({ email: 'a@b.com', consent: true, wantsPaid: true, priceSeen: 4900, source: 'device_total', lang: 'ko', extra: '<script>' }).record;
  assert.deepEqual(Object.keys(r).sort(), ['at', 'consent', 'email', 'lang', 'priceSeen', 'source', 'wantsPaid']);
  assert.equal(waitlistRecord({ email: 'a@b.com', consent: true, wantsPaid: false, source: 'hack' }).record.source, 'other');
  const dir = tmp(), w = createWaitlist({ dir });
  assert.deepEqual(w.add({ email: 'a@b.com', consent: true, wantsPaid: false, priceSeen: 4900, source: 'ended' }), { ok: true });
  assert.deepEqual(w.add({ email: 'A@B.com', consent: true, wantsPaid: true, priceSeen: 4900, source: 'device_total' }), { ok: true });
  assert.equal(w.add({ email: 'c@d.com', consent: false, wantsPaid: true }).ok, false);
  assert.equal(statSync(w.file).mode & 0o777, 0o600); assert.equal(statSync(dir).mode & 0o777, 0o700);
  const rows = readWaitlist(w.file); assert.equal(rows.length, 1); assert.equal(rows[0].wantsPaid, true);
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"'); assert.equal(csvCell('-1'), "'-1");
  assert.match(waitlistCsv(rows), /^email,wants_paid,price_seen,source,lang,at\nA@b\.com,true,4900,device_total,,/);
  const limited = createWaitlist({ dir: tmp(), perHour: 2 }); assert.ok(limited.allowed('k')); assert.ok(limited.allowed('k')); assert.equal(limited.allowed('k'), false); assert.ok(limited.allowed('other'));
});
test('waitlist through the gateway: stored, rate limited, and the email never reaches a log line', async t => {
  const s = await publicServer(t), email = 'secret.person@example.org', lines = [], saved = {};
  for (const k of ['log', 'error', 'warn', 'info', 'debug']) { saved[k] = console[k]; console[k] = (...a) => lines.push(a.map(String).join(' ')); }
  try {
    assert.equal((await s.call('POST', '/api/waitlist', { email, consent: true, wantsPaid: true, priceSeen: 4900, source: 'device_total' })).status, 200);
    const bad = await s.call('POST', '/api/waitlist', { email: 'not-an-email', consent: true, wantsPaid: true }); assert.equal(bad.status, 400); assert.equal(bad.json.error, 'invalid_email'); assert.ok(!bad.text.includes('not-an-email'));
    assert.equal((await s.call('POST', '/api/waitlist', { email, consent: false, wantsPaid: true })).json.error, 'consent_required');
    for (let i = 0; i < 2; i++) await s.call('POST', '/api/waitlist', { email: i + email, consent: true, wantsPaid: false });
    assert.equal((await s.call('POST', '/api/waitlist', { email: 'z' + email, consent: true, wantsPaid: false })).status, 429, '5 attempts an hour per address');
  } finally { Object.assign(console, saved); }
  assert.ok(!lines.join('\n').includes('example.org'), 'no email in any log line');
  const file = join(s.dir, 'waitlist.jsonl'); assert.ok(existsSync(file)); assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readWaitlist(file).length, 3); assert.ok(readFileSync(file, 'utf8').includes(email));
});
test('review: questions need Turnstile, have a per-address day cap and reserve their cost; the counter knows the address limit', () => {
  const ex = createExperiment({ env: ENV({ HOWMUCH_EXPERIMENT_DAILY_USD: '0.12' }), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  const open = []; let g; while ((g = ex.extra('q' + open.length, 'net-' + open.length)).ok) open.push(g);
  assert.equal(g.kind, 'daily', 'questions stop when the day\'s dollars would run out'); assert.ok(open.length >= 1 && open.length < 10, String(open.length));
  open.forEach(x => x.done()); open[0].done();
  const many = createExperiment({ env: ENV(), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  for (let i = 0; i < 150; i++) many.extra('fresh-' + i, 'net-x').done();
  assert.equal(many.extra('fresh-x', 'net-x').kind, 'device_day', 'cookie-less clients: 150 questions a day per address');
  const ts = createExperiment({ env: ENV({ TURNSTILE_SITE_KEY: 's', TURNSTILE_SECRET: 't' }), dir: tmp(), spend: noSpend });
  assert.deepEqual(ts.extra('d', 'n'), { ok: false, verify: true });
  const net = createExperiment({ env: ENV(), now: clock('2026-12-09T05:00:00Z'), dir: tmp(), spend: noSpend });
  for (let i = 0; i < 6; i++) net.take('w' + i, 'cafe').ticket.settle(true);
  assert.deepEqual(net.status('new-visitor', 'cafe').left, { today: 0, total: 4 }, 'the café Wi-Fi used its 6');
});

test('store apps may start before the launch time; every other limit still applies', async () => {
  const { createExperiment } = await import('./experiment.mjs');
  let t = Date.parse('2026-12-09T12:00:00Z');
  const env = { HOWMUCH_EXPERIMENT: 'on', HOWMUCH_EXPERIMENT_START: '2026-12-09T21:30:00Z', HOWMUCH_EXPERIMENT_END: '2026-12-16T21:30:00Z', HOWMUCH_AUTH_SECRET: 'x'.repeat(32) };
  const ex = createExperiment({ env, now: () => t, persist: false });
  assert.equal(ex.take('web1', 'n1').kind, 'soon');
  const a = ex.take('app1', 'n2', { early: true }); assert.equal(a.ok, true);
  assert.equal(ex.take('app1', 'n2', { early: true }).ok, true);
  assert.equal(ex.take('app1', 'n2', { early: true }).kind, 'device_day', 'the daily per-device limit still holds');
});

test('per-device and per-address limits come from env', async () => {
  const { createExperiment } = await import('./experiment.mjs');
  const t = Date.parse('2026-12-11T03:00:00Z');
  const ex = createExperiment({ env: { HOWMUCH_EXPERIMENT: 'on', HOWMUCH_AUTH_SECRET: 'x'.repeat(32), HOWMUCH_EXPERIMENT_PER_DAY: '5', HOWMUCH_EXPERIMENT_PER_TOTAL: '20', HOWMUCH_EXPERIMENT_PER_NETWORK: '15' }, now: () => t, persist: false });
  for (let i = 0; i < 5; i++) assert.equal(ex.take('d', 'n').ok, true);
  assert.equal(ex.take('d', 'n').kind, 'device_day');
  assert.equal(ex.status('d2', 'n2').perTotal, 20);
});
