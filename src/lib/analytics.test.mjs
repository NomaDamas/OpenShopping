import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalytics, attributionOf, detectPlatform, classifyQuestion, researchSummary, decisionSummary, linkSummary, installDeviceHeader, analytics as appAnalytics, ID_KEY, OPT_KEY, FLUSH_MS, SESSION_GAP_MS, HEARTBEAT_MS } from './analytics.js';

function memoryStorage(init = {}) { const m = new Map(Object.entries(init)); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), map: m }; }
function fakeTimers() {
  let seq = 0; const list = new Map();
  return {
    setTimeout: (fn, ms) => { list.set(++seq, { fn, ms, repeat: false }); return seq; }, clearTimeout: id => list.delete(id),
    setInterval: (fn, ms) => { list.set(++seq, { fn, ms, repeat: true }); return seq; }, clearInterval: id => list.delete(id),
    run(kind) { for (const [id, t] of [...list]) if (t.repeat === (kind === 'interval')) { if (!t.repeat) list.delete(id); t.fn(); } },
    pending: () => list.size,
  };
}
function setup(opts = {}) {
  let t = Date.parse('2026-12-07T10:00:00Z'), n = 0;
  const sent = [], beacons = [], storage = opts.storage || memoryStorage(), timers = fakeTimers();
  const a = createAnalytics({ key: 'phc_test', host: 'https://ph.example/', storage, timers, now: () => t, newId: () => 'id-' + (++n), platform: 'ios_shell', appVersion: '1.2.3',
    context: () => ({ lang: 'ko', region: 'KR' }), fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body), init }); return { ok: true }; },
    sendBeacon: opts.beacon ? (url, blob) => { beacons.push({ url, blob }); return true; } : null, ...opts.extra });
  return { a, sent, beacons, storage, timers, tick: ms => { t += ms; } };
}

test('events are batched and sent to {host}/batch/ after the flush interval', () => {
  const { a, sent, timers } = setup();
  a.track('feature_used', { feature: 'settings_open' }); a.track('feature_used', { feature: 'detail_open' });
  assert.equal(sent.length, 0, 'nothing sent before the interval');
  assert.equal(FLUSH_MS, 5000);
  timers.run('timeout');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://ph.example/batch/');
  assert.equal(sent[0].body.api_key, 'phc_test');
  assert.deepEqual(sent[0].body.batch.map(e => e.properties.feature), ['settings_open', 'detail_open']);
  const e = sent[0].body.batch[0];
  assert.equal(e.event, 'feature_used'); assert.equal(e.timestamp, '2026-12-07T10:00:00.000Z');
  for (const [k, v] of Object.entries({ platform: 'ios_shell', app_version: '1.2.3', lang: 'ko', region: 'KR' })) assert.equal(e.properties[k], v);
  assert.ok(e.properties.session_id);
});

test('a full batch (50) is sent at once; hidden flushes through sendBeacon', () => {
  const { a, sent, beacons } = setup({ beacon: true });
  for (let i = 0; i < 50; i++) a.track('app_heartbeat', { seconds: 30 });
  assert.equal(sent.length, 1); assert.equal(sent[0].body.batch.length, 50);
  a.open(); a.visibility(true);
  assert.equal(beacons.length, 1, 'backgrounding sends what is queued with a beacon');
  assert.equal(beacons[0].url, 'https://ph.example/batch/');
});

test('the anonymous distinct id is created once and kept in localStorage', () => {
  const storage = memoryStorage();
  const { a, sent, timers } = setup({ storage });
  a.track('app_opened', { cold: true }); timers.run('timeout');
  const id = storage.map.get(ID_KEY);
  assert.ok(id); assert.equal(sent[0].body.batch[0].distinct_id, id);
  const again = setup({ storage });
  assert.equal(again.a.deviceId(), id, 'a restart keeps the same id');
  assert.deepEqual(again.a.headers(), { 'x-howmuch-device': id });
});

test('opt-out: nothing is queued or sent, no device header; opting in again works', () => {
  const { a, sent, timers, storage } = setup();
  a.track('feature_used', { feature: 'x' });
  a.setEnabled(false);
  assert.equal(storage.map.get(OPT_KEY), '0');
  assert.equal(a.queued, 0, 'pending events are dropped');
  assert.equal(a.track('feature_used', { feature: 'y' }), null);
  timers.run('timeout'); assert.equal(sent.length, 0);
  assert.deepEqual(a.headers(), {});
  a.setEnabled(true); a.track('feature_used', { feature: 'z' }); timers.run('timeout');
  assert.deepEqual(sent[0].body.batch.map(e => e.properties.feature), ['z']);
});

test('no key or host: a no-op (the browser suites build without VITE_POSTHOG_KEY)', () => {
  const sent = [];
  const a = createAnalytics({ key: '', host: '', storage: memoryStorage(), timers: fakeTimers(), fetchImpl: async () => { sent.push(1); } });
  assert.equal(a.configured(), false); assert.equal(a.enabled(), false);
  assert.equal(a.track('app_opened'), null); a.flush(); assert.equal(sent.length, 0);
  assert.deepEqual(a.headers(), {});
});

test('session: same id after a short background, a new one after 30 min hidden; heartbeats and session_seconds', () => {
  const { a, sent, timers, tick } = setup();
  a.open(); const first = a.sessionId;
  tick(HEARTBEAT_MS); timers.run('interval');
  tick(60_000); a.visibility(true);
  tick(5 * 60_000); a.visibility(false);
  assert.equal(a.sessionId, first, 'a short break keeps the session');
  tick(20_000); a.visibility(true);
  tick(SESSION_GAP_MS + 1000); a.visibility(false);
  assert.notEqual(a.sessionId, first, 'back after 30 min: new session');
  a.flush();
  const all = sent.flatMap(s => s.body.batch);
  assert.deepEqual(all.map(e => e.event), ['app_opened', 'app_heartbeat', 'app_backgrounded', 'app_backgrounded', 'app_opened']);
  assert.equal(all[0].properties.cold, true); assert.equal(all[4].properties.cold, false);
  assert.equal(all[1].properties.seconds, 30);
  assert.equal(all[2].properties.session_seconds, 90); assert.equal(all[3].properties.session_seconds, 110, 'only visible time counts');
  assert.equal(all[4].properties.session_id, a.sessionId);
});

test('scan_discarded only for an automatic scan removed within 10 s', () => {
  const { a, sent, tick } = setup();
  a.scanStarted(1, 'auto', 'single'); a.scanStarted(2, 'tap', 'single'); a.scanStarted(3, 'auto', 'single');
  tick(4000); a.cardRemoved(1); a.cardRemoved(2);
  tick(9000); a.cardRemoved(3);
  a.flush();
  const all = sent.flatMap(s => s.body.batch);
  assert.deepEqual(all.filter(e => e.event === 'feature_used').map(e => e.properties.feature), ['snap_auto', 'snap_tap', 'snap_auto']);
  const d = all.filter(e => e.event === 'scan_discarded');
  assert.equal(d.length, 1); assert.equal(d[0].properties.after_ms, 4000);
});

test('question_asked carries the raw text, classification and input; voice sessions count sentences', () => {
  const { a, sent, tick } = setup();
  a.markInput('chip'); a.question('가성비 제일 좋은 거 골라줘');
  a.question('compare these two', { byVoice: true });
  a.question('쿠팡 빼고 검색해줘', { site: true });
  a.voice('listening'); a.voice('final'); a.voice('final'); tick(12_000); a.voice('idle', 'ko-KR'); a.voice('idle');
  a.flush();
  const all = sent.flatMap(s => s.body.batch), q = all.filter(e => e.event === 'question_asked').map(e => e.properties);
  assert.deepEqual(q.map(p => [p.classification, p.input]), [['pick', 'chip'], ['compare', 'voice'], ['site', 'text']]);
  assert.equal(q[0].text, '가성비 제일 좋은 거 골라줘');
  assert.ok(all.some(e => e.properties.feature === 'compare_ask'));
  const v = all.filter(e => e.event === 'voice_session');
  assert.equal(v.length, 1); assert.deepEqual([v[0].properties.seconds, v[0].properties.sentences, v[0].properties.locale], [12, 2, 'ko-KR']);
});

test('classifier follows askDecision: commands, sites, units, criterion, memory, pick, other', () => {
  assert.equal(classifyQuestion('카드 접어'), 'command');
  assert.equal(classifyQuestion('shelf mode'), 'command');
  assert.equal(classifyQuestion('oz로 보여줘', { units: true }), 'units');
  assert.equal(classifyQuestion('which is healthier', { compareOpen: true }), 'criterion');
  assert.equal(classifyQuestion('네, 2개 중에 뭘 읽어야 될까?', { compareOpen: true }), 'pick', 'choosing one of the open items is a pick, not a new criterion');
  assert.equal(classifyQuestion('진열대 스캔'), 'command');
  assert.equal(classifyQuestion('타겟 모드로 바꿔줘'), 'command');
  assert.equal(classifyQuestion('아까 본 초록색 거 얼마였지'), 'memory');
  assert.equal(classifyQuestion('what is the cheapest'), 'pick');
  assert.equal(classifyQuestion('이거 유통기한 알려줘'), 'other');
});

test('summaries: research, decision, link', () => {
  const r = { status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Nintendo', model: 'Switch', category: 'console' },
    offers: [{ url: 'https://www.coupang.com/p/1', merchant: 'coupang', price: 100 }, { url: 'https://danawa.com/x', merchant: 'danawa', price: 120 }, { url: 'https://www.coupang.com/p/2', price: 130 }] };
  assert.deepEqual(researchSummary(r), { category: 'console', subcategory: '', brand: 'Nintendo', pricing_mode: 'exact_model', offers: 3, merchants: ['coupang.com', 'danawa.com'], status: 'complete' });
  assert.deepEqual(decisionSummary({ mode: 'compare', compare: { items: [1, 2, 3], priceBasis: 'online' } }), { mode: 'compare', items: 3, basis: 'online' });
  assert.deepEqual(decisionSummary({ mode: 'pick', alternatives: [1] }), { mode: 'pick', items: 2, basis: '' });
  const offers = [{ price: 100, currency: 'KRW' }, { price: 150, currency: 'KRW', url: 'https://www.11st.co.kr/a', seller: '11번가' }];
  assert.deepEqual(linkSummary(offers[1], { rank: 2, source: 'sellers', offers }), { merchant: '11번가', domain: '11st.co.kr', rank: 2, price: 150, currency: 'KRW', vs_lowest: 1.5, source: 'sellers' });
});

test('platform: HowMuchApp user agent on iOS / Android is the app shell, anything else web', () => {
  assert.equal(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 HowMuchApp/1.0'), 'ios_shell');
  assert.equal(detectPlatform('Mozilla/5.0 (Linux; Android 15) Chrome/130 Mobile HowMuchApp/1.0'), 'android_shell');
  assert.equal(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'), 'web');
});

test('device header goes only to our own origin, only when enabled', async () => {
  const calls = [];
  const win = { location: { href: 'https://how-much.example/', origin: 'https://how-much.example' }, fetch: async (input, init) => { calls.push({ input, init }); return {}; } };
  const { a } = setup();
  installDeviceHeader(win, a);
  await win.fetch('/api/research', { method: 'POST', headers: { 'content-type': 'application/json' } });
  await win.fetch('https://us.i.posthog.com/batch/', { method: 'POST' });
  assert.equal(calls[0].init.headers.get('x-howmuch-device'), a.deviceId());
  assert.equal(calls[0].init.headers.get('content-type'), 'application/json');
  assert.equal(calls[1].init.headers, undefined, 'other origins are untouched');
  a.setEnabled(false); await win.fetch('/api/decide', {});
  assert.equal(calls[2].init.headers, undefined);
});

test('the app instance is a no-op in tests (no VITE_POSTHOG_KEY)', () => {
  assert.equal(appAnalytics.configured(), false);
  assert.equal(appAnalytics.track('app_opened'), null);
});

test('login: $identify joins the anonymous id to the account; person properties; logout starts a new anonymous id', () => {
  const { a, sent, timers, storage } = setup(); const seen = [];
  a.onTrack((event, props) => seen.push(event));
  a.track('app_opened'); const anon = a.deviceId();
  a.identify('acct_1', { login_provider: 'kakao', marketing_consent: true, job: 'student' });
  assert.equal(a.identify('acct_1', {}), null, 'once per account');
  a.track('scan_started'); a.setPerson({ age_band: '20s' }, ['job']);
  timers.run('timeout');
  const [opened, ident, scan, set] = sent[0].body.batch;
  assert.equal(opened.distinct_id, anon);
  assert.equal(ident.event, '$identify'); assert.equal(ident.distinct_id, 'acct_1'); assert.equal(ident.properties.$anon_distinct_id, anon);
  assert.deepEqual(ident.properties.$set, { login_provider: 'kakao', marketing_consent: true, job: 'student' });
  assert.equal(scan.distinct_id, 'acct_1', 'events after login belong to the account');
  assert.equal(set.event, '$set'); assert.deepEqual(set.properties.$set, { age_band: '20s' }); assert.deepEqual(set.properties.$unset, ['job']);
  assert.deepEqual(seen, ['app_opened', '$identify', 'scan_started', '$set'], 'observers see every event');
  a.reset(); a.track('app_opened'); timers.run('timeout');
  const after = sent.at(-1).body.batch[0];
  assert.notEqual(after.distinct_id, anon); assert.notEqual(after.distinct_id, 'acct_1'); assert.ok(!storage.getItem('howmuch-account-id'));
});

test('no identify or person properties while usage data is off', () => {
  const { a, sent, timers } = setup({ storage: memoryStorage({ [OPT_KEY]: '0' }) });
  assert.equal(a.identify('acct_1', { job: 'student' }), null); assert.equal(a.setPerson({ job: 'student' }), null);
  timers.run('timeout'); assert.equal(sent.length, 0);
});

test('research_completed carries the engine verify counters when it reports them', () => {
  const s = researchSummary({ status: 'complete', offers: [], verify: { ran: true, reason: 'spread', pages: 3, confirmed: 2, corrected: 1, dropped: 0, unsure: 0, failed: 0, ms: 912.4 } });
  assert.deepEqual([s.verify_ran, s.verify_reason, s.verify_pages, s.verify_corrected, s.verify_ms], [true, 'spread', 3, 1, 912]);
  assert.equal('verify_ran' in researchSummary({ status: 'complete', offers: [] }), false, 'older engines: no verify props');
});

test('channels: utm_* from the address and the referrer host (kept for the session), on app_opened and every event; first_seen once', () => {
  const slot = (() => { let v = null; return { get: () => v, set: x => { v = x; } }; })();
  const first = attributionOf({ href: 'https://how-much.example/?utm_source=instagram&utm_medium=story&utm_campaign=exp1&x=1', referrer: 'https://l.instagram.com/some/path?u=secret', session: slot });
  assert.deepEqual(first, { utm_source: 'instagram', utm_medium: 'story', utm_campaign: 'exp1', referrer_host: 'l.instagram.com' }, 'host only: no path or query');
  assert.deepEqual(attributionOf({ href: 'https://how-much.example/', referrer: 'https://how-much.example/', session: slot }), first, 'a reload keeps the channel');
  assert.deepEqual(attributionOf({ href: 'https://how-much.example/', referrer: '' }), {}, 'direct');
  assert.deepEqual(attributionOf({ href: 'https://how-much.example/?utm_source=<script>x', referrer: 'android-app://com.kakao.talk/' }), { utm_source: 'scriptx' });
  const { a, sent, timers } = setup({ extra: { attribution: () => ({ utm_source: 'threads', referrer_host: 'threads.net' }) } });
  a.open(); a.track('scan_started', {}); timers.run('timeout');
  const [opened, scan] = sent[0].body.batch;
  assert.equal(opened.event, 'app_opened'); assert.equal(opened.properties.utm_source, 'threads'); assert.equal(opened.properties.referrer_host, 'threads.net');
  assert.deepEqual(Object.keys(opened.properties.$set_once).sort(), ['first_referrer_host', 'first_seen', 'first_utm_source']);
  assert.equal(scan.properties.utm_source, 'threads', 'the whole session carries the channel');
});
