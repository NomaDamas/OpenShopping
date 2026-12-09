// Report math (scripts/experiment-report.mjs) on fixed rows: Korea-time days, a 2nd different product, coming back on a later
// day, the fake-door click rate, the waitlist and spend (own-key calls left out).
import test from 'node:test';
import assert from 'node:assert/strict';
import { experimentReport, formatReport, rowsFrom, daysBetween, parseEnvFile, kstDay } from './experiment-report.mjs';

const at = iso => Date.parse(iso);
const rows = [
  // A: two different products on day 1 (Korea), back on day 2, ran out, pressed the fake door, joined the waitlist (wants paid)
  { id: 'A', event: 'app_opened', t: at('2026-12-09T15:30:00Z') },                                  // 12-10 00:30 KST
  { id: 'A', event: 'scan_completed', t: at('2026-12-09T15:31:00Z'), productKey: 'p1', trial: true },
  { id: 'A', event: 'scan_completed', t: at('2026-12-10T02:00:00Z'), productKey: 'p2', trial: true },
  { id: 'A', event: 'scan_completed', t: at('2026-12-10T16:00:00Z'), productKey: 'p2', trial: true },  // 12-11 KST
  { id: 'A', event: 'experiment_limit', t: at('2026-12-10T16:01:00Z'), kind: 'device_total' },
  { id: 'A', event: 'paywall_view', t: at('2026-12-10T16:01:00Z') },
  { id: 'A', event: 'paywall_click', t: at('2026-12-10T16:02:00Z') },
  { id: 'A', event: 'waitlist_submitted', t: at('2026-12-10T16:03:00Z'), wantsPaid: true },
  // B: the same product twice, one day only; ran out, did not press; joined without paying
  { id: 'B', event: 'scan_completed', t: at('2026-12-10T03:00:00Z'), productKey: 'p9', trial: true },
  { id: 'B', event: 'scan_completed', t: at('2026-12-10T04:00:00Z'), productKey: 'p9', trial: false },
  { id: 'B', event: 'experiment_limit', t: at('2026-12-10T04:01:00Z'), kind: 'device_total' },
  { id: 'B', event: 'waitlist_submitted', t: at('2026-12-10T04:05:00Z'), wantsPaid: false },
  // C: first seen on the last day (cannot have come back yet); a day-limit hit
  { id: 'C', event: 'scan_completed', t: at('2026-12-11T05:00:00Z'), productKey: 'p3', trial: true },
  { id: 'C', event: 'experiment_limit', t: at('2026-12-11T05:01:00Z'), kind: 'device_day' },
  // outside the period
  { id: 'D', event: 'scan_completed', t: at('2026-12-09T14:59:00Z'), productKey: 'p4', trial: true },   // 12-09 KST
  // spend: server calls count, own-key calls do not; engine rows have no person
  { id: 'engine', event: 'llm_call', t: at('2026-12-10T02:00:00Z'), cost: 0.02, searches: 4, keys: 'server' },
  { id: 'A', event: 'llm_call', t: at('2026-12-10T16:00:00Z'), cost: 0.01, searches: 0, keys: '' },
  { id: 'B', event: 'llm_call', t: at('2026-12-10T04:00:00Z'), cost: 5, searches: 10, keys: 'byok' },
];

test('report math on fixtures', () => {
  const days = daysBetween('2026-12-10', '2026-12-11');
  assert.deepEqual(days, ['2026-12-10', '2026-12-11']);
  const r = experimentReport(rows, { days, budgetUsd: 10 });
  assert.equal(r.scanners, 3); assert.equal(r.scans, 6); assert.equal(r.trialScans, 5);
  assert.equal(r.second, 1, 'only A scanned two different products');
  assert.equal(r.returnBase, 2, 'C started on the last day'); assert.equal(r.returned, 1, 'A came back on 12-11');
  assert.equal(r.doorBase, 2); assert.equal(r.doorClicks, 1);
  assert.equal(r.waitlist, 2); assert.equal(r.wantsPaid, 1);
  assert.ok(Math.abs(r.spend - (0.02 + 4 * 0.005 + 0.01)) < 1e-9, 'own-key spend left out');
  assert.deepEqual(r.days.map(d => [d.day, d.scanners, d.scans, d.limits, d.clicks, d.waitlist]), [['2026-12-10', 2, 4, 1, 0, 1], ['2026-12-11', 2, 2, 2, 1, 1]]);
  const text = formatReport(r);
  for (const s of ['스캔한 사람 3명', '다른 상품을 2개 이상 스캔: 1/3명 (33%)', '다시 옴 (D2–D7): 1/2명 (50%)', '가격 버튼 누름: 1/2명 (50%) · 월 4,900원 1명 · 연 39,000원 0명 · 유료면 안 씀 0명', '대기자 명단: 2명 (그중 유료로 쓰겠다 1명)', 'AI 비용: $0.05 / 예산 $10.00'])
    assert.ok(text.includes(s), s + '\n' + text);
});
test('rows from HogQL, env file, Korea days', () => {
  const [r] = rowsFrom([['x', 'scan_completed', 1765300000, 'k', '', 'true', 'false', '0.1', '3', 'server']]);
  assert.deepEqual([r.id, r.t, r.productKey, r.wantsPaid, r.trial, r.cost, r.searches], ['x', 1765300000000, 'k', true, false, 0.1, 3]);
  assert.equal(rowsFrom([['x', 'scan_completed', 1, null, null, null, null, null, null, null]])[0].trial, null);
  assert.deepEqual(parseEnvFile('# c\nPOSTHOG_PROJECT_ID=123\nexport POSTHOG_APP_HOST="https://eu.posthog.com"\n'), { POSTHOG_PROJECT_ID: '123', POSTHOG_APP_HOST: 'https://eu.posthog.com' });
  assert.equal(kstDay(at('2026-12-09T15:00:00Z')), '2026-12-10');
});
test('engagement and channels', async () => {
  const { engagement, channelsOf, median } = await import('./experiment-report.mjs');
  const extra = [
    { id: 'A', event: 'app_opened', t: at('2026-12-09T15:29:00Z'), utm: 'instagram', ref: 'l.instagram.com' },
    { id: 'B', event: 'app_opened', t: at('2026-12-10T02:59:00Z'), ref: 'threads.net' },
    { id: 'C', event: 'app_opened', t: at('2026-12-11T04:59:00Z') },
    ...[1, 2, 3, 4].map(i => ({ id: 'A', event: 'app_heartbeat', t: at('2026-12-09T15:30:00Z') + i * 30e3, session: 's1' })),
    { id: 'B', event: 'app_heartbeat', t: at('2026-12-10T03:00:30Z'), session: 's2' }, { id: 'B', event: 'app_backgrounded', t: at('2026-12-10T03:04:00Z'), session: 's2', seconds: 200 },
    { id: 'C', event: 'app_backgrounded', t: at('2026-12-11T05:02:00Z'), session: 's3', seconds: 60 },
    { id: 'A', event: 'feature_used', t: at('2026-12-10T02:01:00Z'), feature: 'detail_open' }, { id: 'B', event: 'feature_used', t: at('2026-12-10T03:01:00Z'), feature: 'detail_open' },
    { id: 'A', event: 'question_asked', t: at('2026-12-10T02:02:00Z') }, { id: 'B', event: 'cart_add', t: at('2026-12-10T03:02:00Z') },
    { id: 'A', event: 'research_completed', t: at('2026-12-09T15:31:00Z'), latency: 9000 }, { id: 'A', event: 'research_completed', t: at('2026-12-10T02:00:00Z'), latency: 5000 },
    { id: 'B', event: 'research_completed', t: at('2026-12-10T03:00:00Z'), latency: 7000 },
  ];
  const all = [...rows, ...extra], days = daysBetween('2026-12-10', '2026-12-11');
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.equal(median([]), null);
  const ch = channelsOf(all); assert.deepEqual([ch.get('A'), ch.get('B'), ch.get('C')], ['instagram', 'threads.net', 'direct']);
  const e = engagement(all, days);
  assert.deepEqual(e.dau.map(d => d.users), [2, 2]); assert.equal(e.wau, 3); assert.equal(e.active, 3);
  assert.equal(e.medianSessionS, 120, 'sessions 120 s (4 beats), 200 s, 60 s'); assert.equal(e.sessions, 3);
  assert.equal(e.scansPerUser, 2); assert.equal(e.firstPriceMs, 8000, 'first per person: A 9 s, B 7 s'); assert.equal(e.priceMs, 7000);
  assert.deepEqual(e.features.slice(0, 1), [{ name: 'detail_open', users: 2, share: 2 / 3 }]);
  const r = experimentReport(all, { days });
  assert.deepEqual(r.channels.map(c => [c.channel, c.active, c.scanners, c.second, c.waitlist]), [['instagram', 1, 1, 1, 1], ['threads.net', 1, 1, 0, 1], ['direct', 1, 1, 0, 0]]);
  const text = formatReport(r);
  for (const s of ['WAU 3명', '세션 길이 중앙값: 2분 0초', '한 사람당 스캔 2.0번', '첫 가격까지: 8초', '상세 보기 2명(67%)', '채널별', 'instagram', 'threads.net']) assert.ok(text.includes(s), s + '\n' + text);
});
test('money and paywall funnels: people in order, conversions, marked purchases', async () => {
  const { funnel, MONEY_FUNNEL, PAYWALL_FUNNEL, purchases } = await import('./experiment-report.mjs');
  const days = daysBetween('2026-12-10', '2026-12-11'), T = iso => at('2026-12-10T' + iso + 'Z');
  const f = [
    // P: the whole money funnel, two shops marked bought (KRW)
    { id: 'P', event: 'app_opened', t: T('01:00:00') }, { id: 'P', event: 'scan_completed', t: T('01:01:00') },
    { id: 'P', event: 'cart_add', t: T('01:02:00'), total: 0 }, { id: 'P', event: 'checkout_start', t: T('01:03:00'), total: 30000, currency: 'KRW' },
    { id: 'P', event: 'checkout_shop_open', t: T('01:04:00'), total: 12000, currency: 'KRW' },
    { id: 'P', event: 'purchase_marked', t: T('01:05:00'), total: 12000, currency: 'KRW' }, { id: 'P', event: 'purchase_marked', t: T('01:06:00'), total: 18000, currency: 'KRW' },
    // Q: up to a shop opened under the old event name, never marked
    { id: 'Q', event: 'app_opened', t: T('02:00:00') }, { id: 'Q', event: 'scan_completed', t: T('02:01:00') }, { id: 'Q', event: 'cart_add', t: T('02:02:00') },
    { id: 'Q', event: 'checkout_start', t: T('02:03:00') }, { id: 'Q', event: 'checkout_shop_opened', t: T('02:04:00') },
    // R: added to cart but checkout came BEFORE the add (out of order: stops at cart); marked bought in USD out of order
    { id: 'R', event: 'app_opened', t: T('03:00:00') }, { id: 'R', event: 'scan_completed', t: T('03:01:00') },
    { id: 'R', event: 'checkout_start', t: T('03:01:30') }, { id: 'R', event: 'cart_add', t: T('03:02:00') },
    { id: 'R', event: 'purchase_marked', t: T('03:01:40'), total: 9.5, currency: 'USD' },
    // S: visited only; hit the day limit, then the total limit, saw and pressed the paywall, joined
    { id: 'S', event: 'app_opened', t: T('04:00:00') },
    { id: 'S', event: 'experiment_limit', t: T('04:01:00'), kind: 'device_total' }, { id: 'S', event: 'paywall_view', t: T('04:01:00') },
    { id: 'S', event: 'paywall_click', t: T('04:02:00') }, { id: 'S', event: 'waitlist_submitted', t: T('04:03:00') },
    // U: limit, paywall seen, not pressed; V: limit (day) only; W: clicked without a limit in the period (not counted past step 1)
    { id: 'U', event: 'experiment_limit', t: T('05:00:00'), kind: 'device_total' }, { id: 'U', event: 'paywall_view', t: T('05:00:00') },
    { id: 'V', event: 'experiment_limit', t: T('06:00:00'), kind: 'device_day' },
    { id: 'W', event: 'paywall_click', t: T('07:00:00') },
    // outside the period and the engine: never counted
    { id: 'X', event: 'purchase_marked', t: at('2026-12-09T10:00:00Z'), total: 50000, currency: 'KRW' },
    { id: 'engine', event: 'llm_call', t: T('01:00:00'), cost: 0.01 },
  ];
  const money = funnel(f, days, MONEY_FUNNEL);
  assert.deepEqual(money.map(s => [s.step, s.people]), [['visitors', 7], ['scanned', 3], ['cart', 3], ['checkout', 2], ['shop_open', 2], ['purchased', 1]]);
  assert.equal(money[1].conversion, 3 / 7); assert.equal(money[3].conversion, 2 / 3); assert.equal(money[5].conversion, 1 / 2); assert.equal(money[5].overall, 1 / 7);
  assert.equal(money[0].conversion, null);
  const pay = funnel(f, days, PAYWALL_FUNNEL);
  assert.deepEqual(pay.map(s => [s.step, s.people]), [['limit', 3], ['paywall_view', 2], ['paywall_click', 1], ['waitlist', 1]]);
  assert.equal(pay[1].conversion, 2 / 3); assert.equal(pay[2].conversion, 1 / 2); assert.equal(pay[3].overall, 1 / 3);
  assert.deepEqual(purchases(f, days), { marks: 3, people: 2, totals: { KRW: 30000, USD: 9.5 } });
  assert.deepEqual(funnel([], days, MONEY_FUNNEL).map(s => [s.people, s.conversion, s.overall]), MONEY_FUNNEL.map(() => [0, null, null]));
  const text = formatReport(experimentReport(f, { days }));
  for (const s of ['방문 7명 → 스캔 3명 (43%) → 장바구니 담기 3명 (100%) → 구매하러 가기 2명 (67%) → 쇼핑몰 열기 2명 (100%) → 구매함 표시 1명 (50%)',
    '한도 도달 3명 → 4,900원 화면 2명 (67%) → 4,900원 누름 1명 (50%) → 대기자 등록 1명 (100%)', '구매함 표시: 3번 · 2명 · 합계 30,000원 + 9.5 USD'])
    assert.ok(text.includes(s), s + '\n' + text);
  const [row] = rowsFrom([['p', 'purchase_marked', 1765300000, null, null, null, null, null, null, null, null, null, null, null, null, null, '12000', 'KRW']]);
  assert.deepEqual([row.total, row.currency], [12000, 'KRW']);
});
