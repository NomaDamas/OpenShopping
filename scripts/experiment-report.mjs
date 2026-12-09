// The demand experiment's numbers, in short Korean, per Korea-time day and in total (PostHog HogQL API; docs/ANALYTICS.md):
//   people who scanned · scans · a 2nd different product (scan_completed.product_key) · came back on a later day (D2–D7) ·
//   after the free scans ran out (experiment_limit kind=device_total) pressed "월 4,900원" (paywall_click) · waitlist (and "wantsPaid") ·
//   AI spend from llm_call (cost_usd + $0.005 × web_searches; calls on the shopper's own key left out) against the budget;
//   engagement — DAU / WAU, median session length (app_heartbeat every 30 s, app_backgrounded.session_seconds, per session_id),
//   scans per person, features used per person (feature_used, cart_add, question_asked, decision_shown), time to the first price
//   (research_completed.latency_ms); and every core number split by channel (the first app_opened's utm_source, else its
//   referrer host, else "direct"); and two funnels (people, in order, each step after the one before it):
//   money — visitors → scanned → added to cart → "구매하러 가기" (checkout_start) → a shop's page opened (checkout_shop_open)
//   → marked "구매함" (purchase_marked; its totals per currency); paywall — limit reached (experiment_limit) → paywall_view →
//   paywall_click → waitlist_submitted.
// Run:  node scripts/experiment-report.mjs [--from 2026-12-10] [--to 2026-12-16]   (Korea-time days, inclusive)
//   The period defaults to HOWMUCH_EXPERIMENT_START / _END, else the last 7 days.
//   Reads ~/.howmuch/posthog.env (POSTHOG_PERSONAL_KEY with query:read, POSTHOG_PROJECT_ID, POSTHOG_APP_HOST). The key is never printed.
//   HOWMUCH_EXPERIMENT_BUDGET_USD: the AI budget (default 10, the xAI prepaid credit; SerpApi is a fixed $25 plan).
//   --rows file.json runs on saved rows (the shape of rowsFrom()) instead of PostHog.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const KST = 9 * 3600e3, DAY = 86400e3;
export const kstDay = t => new Date(t + KST).toISOString().slice(0, 10);
export const EVENTS = ['app_opened', 'scan_completed', 'experiment_limit', 'paywall_view', 'paywall_click', 'paywall_decline', 'waitlist_view', 'waitlist_submitted', 'llm_call',
  'app_heartbeat', 'app_backgrounded', 'feature_used', 'cart_add', 'question_asked', 'decision_shown', 'research_completed',
  'checkout_start', 'checkout_shop_open', 'checkout_shop_opened', 'purchase_marked'];
/** The funnels: each step is the events that count for it (checkout_shop_opened: the name before build 202612091). */
export const MONEY_FUNNEL = [
  { step: 'visitors', label: '방문', events: null },
  { step: 'scanned', label: '스캔', events: ['scan_completed'] },
  { step: 'cart', label: '장바구니 담기', events: ['cart_add'] },
  { step: 'checkout', label: '구매하러 가기', events: ['checkout_start'] },
  { step: 'shop_open', label: '쇼핑몰 열기', events: ['checkout_shop_open', 'checkout_shop_opened'] },
  { step: 'purchased', label: '구매함 표시', events: ['purchase_marked'] },
];
export const PAYWALL_FUNNEL = [
  { step: 'limit', label: '한도 도달', events: ['experiment_limit'] },
  { step: 'paywall_view', label: '4,900원 화면', events: ['paywall_view'] },
  { step: 'paywall_click', label: '4,900원 누름', events: ['paywall_click'] },
  { step: 'waitlist', label: '대기자 등록', events: ['waitlist_submitted'] },
];
export const HEARTBEAT_S = 30;
const truthy = v => v === true || v === 'true' || v === 1 || v === '1';

/** HogQL result rows → objects. Columns as in query() below. */
export const rowsFrom = results => results.map(([id, event, t, productKey, kind, wantsPaid, trial, cost, searches, keys, utm, ref, session, seconds, latency, feature, total, currency, plan]) => ({ plan: plan === 'yearly' ? 'yearly' : plan === 'monthly' ? 'monthly' : '', id: String(id || ''), event, t: Number(t) * 1000,
  productKey: productKey || '', kind: kind || '', wantsPaid: truthy(wantsPaid), trial: trial == null || trial === '' ? null : truthy(trial), cost: Number(cost) || 0, searches: Number(searches) || 0, keys: keys || '',
  utm: utm || '', ref: ref || '', session: session || '', seconds: Number(seconds) || 0, latency: Number(latency) || 0, feature: feature || '',
  total: Number(total) || 0, currency: currency || '' }));
export const median = list => { const a = list.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
/** A person's channel: the first app_opened's utm_source, else its referrer host, else "direct". */
export function channelsOf(rows) {
  const ch = new Map();
  for (const r of [...rows].sort((a, b) => a.t - b.t)) if (r.event === 'app_opened' && r.id && !ch.has(r.id)) ch.set(r.id, r.utm || r.ref || 'direct');
  return ch;
}
/** Engagement over the period: DAU per day, WAU (the last 7 days), median session, scans per person, features per person, time to price. */
export function engagement(rows, days) {
  const inDays = new Set(days), client = rows.filter(r => r.id && r.id !== 'engine' && r.event !== 'llm_call' && inDays.has(kstDay(r.t)));
  const dau = new Map(days.map(d => [d, new Set()])); for (const r of client) dau.get(kstDay(r.t)).add(r.id);
  const week = new Set(days.slice(-7)), wau = new Set(client.filter(r => week.has(kstDay(r.t))).map(r => r.id));
  const sessions = new Map();
  for (const r of client) { if (!r.session) continue; const s = sessions.get(r.session) || { beats: 0, seconds: 0 }; sessions.set(r.session, s);
    if (r.event === 'app_heartbeat') s.beats++; if (r.event === 'app_backgrounded') s.seconds = Math.max(s.seconds, r.seconds); }
  const lengths = [...sessions.values()].map(s => Math.max(s.seconds, s.beats * HEARTBEAT_S)).filter(x => x > 0);
  const scans = client.filter(r => r.event === 'scan_completed'), scanners = new Set(scans.map(r => r.id));
  const features = new Map(), add = (name, id) => (features.get(name) || features.set(name, new Set()).get(name)).add(id);
  for (const r of client) { if (r.event === 'feature_used' && r.feature) add(r.feature, r.id); else if (['cart_add', 'question_asked', 'decision_shown'].includes(r.event)) add(r.event, r.id); }
  const done = client.filter(r => r.event === 'research_completed' && r.latency > 0).sort((a, b) => a.t - b.t), firstBy = new Map();
  for (const r of done) if (!firstBy.has(r.id)) firstBy.set(r.id, r.latency);
  const active = new Set(client.map(r => r.id));
  return { dau: days.map(d => ({ day: d, users: dau.get(d).size })), wau: wau.size, active: active.size, sessions: lengths.length, medianSessionS: median(lengths),
    scansPerUser: scanners.size ? scans.length / scanners.size : 0,
    features: [...features.entries()].map(([name, ids]) => ({ name, users: ids.size, share: active.size ? ids.size / active.size : 0 })).sort((a, b) => b.users - a.users),
    priceMs: median(done.map(r => r.latency)), firstPriceMs: median([...firstBy.values()]) };
}

/** A funnel over the period's days: per step the people who reached it in order — a person reaches step k at the first of
 *  its events at or after the moment they reached step k-1 (visitors: their first client event). conversion: of the step
 *  before; overall: of the first step. */
export function funnel(rows, days, steps) {
  const inDays = new Set(days), client = rows.filter(r => r.id && r.id !== 'engine' && r.event !== 'llm_call' && inDays.has(kstDay(r.t))).sort((a, b) => a.t - b.t);
  const byId = new Map(); for (const r of client) (byId.get(r.id) || byId.set(r.id, []).get(r.id)).push(r);
  const counts = steps.map(() => 0);
  for (const list of byId.values()) {
    let at = -Infinity;
    for (let k = 0; k < steps.length; k++) {
      const hit = list.find(r => r.t >= at && (steps[k].events ? steps[k].events.includes(r.event) : true));
      if (!hit) break; at = hit.t; counts[k]++;
    }
  }
  return steps.map((s, k) => ({ step: s.step, label: s.label, people: counts[k], conversion: k ? (counts[k - 1] ? counts[k] / counts[k - 1] : null) : null, overall: counts[0] ? counts[k] / counts[0] : null }));
}
/** What was marked bought ("구매함"): marks and their shop totals per currency, in the period. */
export function purchases(rows, days) {
  const inDays = new Set(days), out = { marks: 0, people: new Set(), totals: {} };
  for (const r of rows) if (r.event === 'purchase_marked' && r.id && inDays.has(kstDay(r.t))) { out.marks++; out.people.add(r.id); if (r.currency && r.total > 0) out.totals[r.currency] = Math.round(((out.totals[r.currency] || 0) + r.total) * 100) / 100; }
  return { marks: out.marks, people: out.people.size, totals: out.totals };
}

/** The numbers. rows: from rowsFrom(); days: Korea-time days of the period, in order. Also engagement and the split by channel. */
export function experimentReport(rows, opts = {}) {
  const all = coreNumbers(rows, opts), ch = channelsOf(rows), groups = new Map();
  for (const r of rows) { if (!r.id || r.id === 'engine' || r.event === 'llm_call') continue; const c = ch.get(r.id) || 'direct'; (groups.get(c) || groups.set(c, []).get(c)).push(r); }
  const channels = [...groups.entries()].map(([channel, list]) => { const n = coreNumbers(list, opts), e = engagement(list, opts.days); return { channel, active: e.active, ...n }; }).sort((a, b) => b.active - a.active || b.scanners - a.scanners);
  return { ...all, engagement: engagement(rows, opts.days), channels,
    funnels: { money: funnel(rows, opts.days, MONEY_FUNNEL), paywall: funnel(rows, opts.days, PAYWALL_FUNNEL) }, purchases: purchases(rows, opts.days) };
}
function coreNumbers(rows, { days, budgetUsd = 10, searchUsd = 0.005 } = {}) {
  const inDays = new Set(days), per = new Map(days.map(d => [d, { scanners: new Set(), scans: 0, trialScans: 0, spend: 0, limits: 0, clicks: 0, waitlist: 0 }]));
  const products = new Map(), activeDays = new Map(), limitedTotal = new Set(), clicked = new Set(), byPlan = { monthly: new Set(), yearly: new Set() }, declined = new Set(), shown = new Set(), joined = new Map();
  let spend = 0, scans = 0, trialScans = 0;
  const people = id => id && id !== 'engine';
  for (const r of rows) {
    const d = kstDay(r.t); if (!inDays.has(d)) continue; const day = per.get(d);
    if (r.event === 'llm_call') { if (r.keys === 'byok') continue; const usd = Math.max(0, r.cost) + Math.max(0, r.searches) * searchUsd; spend += usd; day.spend += usd; continue; }
    if (!people(r.id)) continue;
    if (r.event === 'app_opened' || r.event === 'scan_completed') (activeDays.get(r.id) || activeDays.set(r.id, new Set()).get(r.id)).add(d);
    if (r.event === 'scan_completed') { scans++; day.scans++; day.scanners.add(r.id); if (r.trial !== false) { trialScans++; day.trialScans++; } if (r.productKey) (products.get(r.id) || products.set(r.id, new Set()).get(r.id)).add(r.productKey); else products.has(r.id) || products.set(r.id, new Set()); }
    else if (r.event === 'experiment_limit') { day.limits++; if (r.kind === 'device_total') limitedTotal.add(r.id); }
    else if (r.event === 'paywall_view') shown.add(r.id);
    else if (r.event === 'paywall_click') { clicked.add(r.id); day.clicks++; byPlan[r.plan === 'yearly' ? 'yearly' : 'monthly'].add(r.id); }
    else if (r.event === 'paywall_decline') declined.add(r.id);
    else if (r.event === 'waitlist_submitted') { day.waitlist++; joined.set(r.id, r.wantsPaid || joined.get(r.id) === true); }
  }
  const scanners = [...products.keys()];
  const second = scanners.filter(id => products.get(id).size >= 2).length;
  // came back: active on a later Korea day than the first one seen; only people whose first day leaves a later day in the period
  const last = days.at(-1), canReturn = scanners.filter(id => [...activeDays.get(id) || []].sort()[0] < last);
  const returned = canReturn.filter(id => (activeDays.get(id)?.size || 0) >= 2).length;
  const doorBase = new Set([...limitedTotal, ...shown]), doorClicks = [...clicked].filter(id => doorBase.has(id)).length;
  return { days: days.map(d => ({ day: d, scanners: per.get(d).scanners.size, scans: per.get(d).scans, trialScans: per.get(d).trialScans, spend: per.get(d).spend, limits: per.get(d).limits, clicks: per.get(d).clicks, waitlist: per.get(d).waitlist })),
    scanners: scanners.length, scans, trialScans, second, returnBase: canReturn.length, returned, doorBase: doorBase.size, doorClicks,
    doorMonthly: byPlan.monthly.size, doorNo: declined.size, doorYearly: byPlan.yearly.size, waitlist: joined.size, wantsPaid: [...joined.values()].filter(Boolean).length, spend, budgetUsd };
}
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
const usd = v => '$' + v.toFixed(2);
const money = (v, c) => c === 'KRW' ? Math.round(v).toLocaleString('en-US') + '원' : (Math.round(v * 100) / 100).toLocaleString('en-US') + ' ' + c;
const secs = s => s == null ? '–' : s >= 60 ? Math.floor(s / 60) + '분 ' + Math.round(s % 60) + '초' : Math.round(s) + '초';
const FEATURE_KO = { question_asked: '질문', decision_shown: '추천·비교 답', cart_add: '장바구니 담기', detail_open: '상세 보기', sellers_open: '판매처 목록', label_scan: '라벨 스캔', shelf_mode: '진열대 모드', snap_auto: '자동 스캔', snap_tap: '탭 스캔', snap_draw: '그려서 스캔', ask_voice: '음성 질문', ask_text: '글 질문', compare_ask: '비교 질문', settings_open: '설정' };
/** The report in short Korean. */
export function formatReport(r) {
  const lines = [`HowMuch 체험 리포트 · ${r.days[0]?.day} ~ ${r.days.at(-1)?.day} (한국 시간)`, '', '날짜        스캔한 사람  스캔(무료)   비용     한도  4,900원  대기자'];
  for (const d of r.days) lines.push(`${d.day.slice(5)}       ${String(d.scanners).padStart(4)}명   ${String(d.scans).padStart(3)}(${String(d.trialScans).padStart(3)})   ${usd(d.spend).padStart(6)}   ${String(d.limits).padStart(3)}   ${String(d.clicks).padStart(3)}     ${String(d.waitlist).padStart(3)}`);
  lines.push('', `합계 · 스캔한 사람 ${r.scanners}명 · 스캔 ${r.scans}번 (무료 체험 ${r.trialScans}번)`,
    `· 다른 상품을 2개 이상 스캔: ${r.second}/${r.scanners}명 (${pct(r.second, r.scanners)})`,
    `· 다른 날 다시 옴 (D2–D7): ${r.returned}/${r.returnBase}명 (${pct(r.returned, r.returnBase)})`,
    `· 무료 체험을 다 쓴 뒤 가격 버튼 누름: ${r.doorClicks}/${r.doorBase}명 (${pct(r.doorClicks, r.doorBase)}) · 월 4,900원 ${r.doorMonthly ?? 0}명 · 연 39,000원 ${r.doorYearly ?? 0}명 · 유료면 안 씀 ${r.doorNo ?? 0}명`,
    `· 대기자 명단: ${r.waitlist}명 (그중 유료로 쓰겠다 ${r.wantsPaid}명)`,
    `· AI 비용: ${usd(r.spend)} / 예산 ${usd(r.budgetUsd)} (${pct(r.spend, r.budgetUsd)})`);
  const e = r.engagement;
  if (e) {
    lines.push('', '참여', `· DAU: ${e.dau.map(d => d.day.slice(5) + ' ' + d.users).join(' · ')} · WAU ${e.wau}명`,
      `· 세션 길이 중앙값: ${secs(e.medianSessionS)} (세션 ${e.sessions}개) · 한 사람당 스캔 ${e.scansPerUser.toFixed(1)}번`,
      `· 첫 가격까지: ${secs(e.firstPriceMs == null ? null : e.firstPriceMs / 1000)} (모든 스캔 중앙값 ${secs(e.priceMs == null ? null : e.priceMs / 1000)})`,
      `· 쓴 기능 (사람 수): ${e.features.slice(0, 8).map(f => `${FEATURE_KO[f.name] || f.name} ${f.users}명(${pct(f.users, e.active)})`).join(' · ') || '–'}`);
  }
  const fmt = list => list.map((s, k) => `${s.label} ${s.people}명` + (k ? ` (${pct(s.people, list[k - 1].people)})` : '')).join(' → ');
  if (r.funnels) {
    lines.push('', '퍼널 (사람 수, 앞 단계 대비)', `· 돈: ${fmt(r.funnels.money)}`, `· 유료 의향: ${fmt(r.funnels.paywall)}`);
    const tot = Object.entries(r.purchases?.totals || {});
    if (r.purchases) lines.push(`· 구매함 표시: ${r.purchases.marks}번 · ${r.purchases.people}명 · 합계 ${tot.length ? tot.map(([c, v]) => money(v, c)).join(' + ') : '–'}`);
  }
  if (r.channels?.length) {
    lines.push('', '채널별 (처음 들어온 경로)', '채널              방문  스캔한  2개+   재방문   4,900원   대기자');
    for (const c of r.channels.slice(0, 10)) lines.push(`${c.channel.slice(0, 16).padEnd(16)}  ${String(c.active).padStart(4)}  ${String(c.scanners).padStart(5)}  ${pct(c.second, c.scanners).padStart(5)}  ${pct(c.returned, c.returnBase).padStart(6)}  ${pct(c.doorClicks, c.doorBase).padStart(7)}  ${String(c.waitlist).padStart(5)}`);
  }
  return lines.join('\n');
}
/** Korea-time days from..to inclusive ('YYYY-MM-DD'). */
export function daysBetween(from, to) { const out = []; for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z') && out.length < 120; t += DAY) out.push(new Date(t).toISOString().slice(0, 10)); return out; }
/** KEY=value lines (optional quotes, comments). */
export function parseEnvFile(text) { const out = {}; for (const line of String(text).split('\n')) { const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line); if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); } return out; }

async function query(env, fromIso, toIso) {
  const host = String(env.POSTHOG_APP_HOST || 'https://us.posthog.com').replace(/\/+$/, ''), project = String(env.POSTHOG_PROJECT_ID || '');
  if (!env.POSTHOG_PERSONAL_KEY || !/^\d+$/.test(project)) throw Error('~/.howmuch/posthog.env needs POSTHOG_PERSONAL_KEY and POSTHOG_PROJECT_ID');
  const q = `select distinct_id, event, toUnixTimestamp(timestamp), properties.product_key, properties.kind, toString(properties.wantsPaid), toString(properties.trial),
    toFloatOrNull(toString(properties.cost_usd)), toFloatOrNull(toString(properties.web_searches)), properties.keys, properties.utm_source, properties.referrer_host, properties.session_id,
    toFloatOrNull(toString(properties.session_seconds)), toFloatOrNull(toString(properties.latency_ms)), properties.feature, toFloatOrNull(toString(properties.total)), properties.currency, properties.plan from events
    where timestamp >= toDateTime('${fromIso}', 'UTC') and timestamp < toDateTime('${toIso}', 'UTC') and event in (${EVENTS.map(e => `'${e}'`).join(', ')})
    order by timestamp limit 200000`.replace(/\s+/g, ' ');
  const r = await fetch(host + '/api/projects/' + project + '/query/', { method: 'POST', headers: { authorization: 'Bearer ' + env.POSTHOG_PERSONAL_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ query: { kind: 'HogQLQuery', query: q } }), signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw Error('PostHog query failed: HTTP ' + r.status);   // the body may echo the request: never printed
  return rowsFrom((await r.json()).results || []);
}

async function main() {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
  let fileEnv = {}; try { fileEnv = parseEnvFile(readFileSync(join(homedir(), '.howmuch', 'posthog.env'), 'utf8')); } catch { /* --rows only */ }
  const env = { ...fileEnv, ...Object.fromEntries(['POSTHOG_PERSONAL_KEY', 'POSTHOG_PROJECT_ID', 'POSTHOG_APP_HOST'].filter(k => process.env[k]).map(k => [k, process.env[k]])) };
  const startIso = process.env.HOWMUCH_EXPERIMENT_START, endIso = process.env.HOWMUCH_EXPERIMENT_END, now = Date.now();
  const from = arg('--from') || (startIso && kstDay(Date.parse(startIso))) || kstDay(now - 6 * DAY);
  const to = arg('--to') || (endIso && kstDay(Date.parse(endIso) - 1)) || kstDay(now);
  const days = daysBetween(from, to); if (!days.length) throw Error('--from must be on or before --to (YYYY-MM-DD)');
  const fromIso = new Date(Date.parse(from + 'T00:00:00Z') - KST).toISOString().slice(0, 19).replace('T', ' '), toIso = new Date(Date.parse(to + 'T00:00:00Z') + DAY - KST).toISOString().slice(0, 19).replace('T', ' ');
  const rows = arg('--rows') ? JSON.parse(readFileSync(arg('--rows'), 'utf8')) : await query(env, fromIso, toIso);
  console.log(formatReport(experimentReport(rows, { days, budgetUsd: Number(process.env.HOWMUCH_EXPERIMENT_BUDGET_USD) || 10 })));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('리포트 실패: ' + String(e?.message || e).slice(0, 200)); process.exit(1); });
