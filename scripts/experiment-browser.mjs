// The free-trial experiment in a real Chromium tab (phone size), server stubbed (src/Experiment.jsx, src/lib/experiment.js):
//  1. the "무료 스캔 N번 남음" counter; 2 scans → the 3rd shows the device_day screen (no error toast, the card waits calmly);
//     scan_completed carries a hashed product_key (never the name)
//  2. all free scans used (device_total) → fake door "월 4,900원으로 계속 쓰기" → waitlist "가격이 정해지면 알려드릴게요" → consent →
//     submit: POST /api/waitlist {email, wantsPaid:true, priceSeen:4900, source}; paywall_view / paywall_click / waitlist_view /
//     waitlist_submitted {wantsPaid} in analytics — and the email in no event
//  3. the daily cap screen (a 429 experiment_limit kind=daily from the server)
//  4. the ended screen: waitlist, GitHub link, "내 키로 계속 쓰기" (opens My API keys); 5. onboarding says keys are optional
// Usage: node scripts/experiment-browser.mjs   (HOWMUCH_SHOTS=dir saves screenshots)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
process.env.VITE_POSTHOG_KEY = 'phc_experiment_test'; process.env.VITE_POSTHOG_HOST = 'https://ph.test';
const { createServer } = await import('vite');
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-experiment', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const EMAIL = 'trial.person@mailbox.test';
const now = () => new Date().toISOString();
const answer = name => { const o = { id: 'a', title: name, url: 'https://shop.example.org/p/1', merchant: 'shop.example.org', condition: 'new', availability: 'in_stock', price: 159000, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 };
  return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name, brand: 'Samsung', model: name, confidence: .9, category: 'electronics' }], identity: { brand: 'Samsung', model: name, category: 'electronics' },
    offers: [o], lowest: 'a', highest: 'a', representative: { min: 159000, median: 159000, max: 159000, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'] }; };
const tomorrow = () => new Date(Date.now() + 86400e3).toISOString();

/** One phone browser. exp: { perDay, perTotal, usedToday, usedTotal, limit } — the stub server's state; research(body, exp) → { status, json }. */
async function open({ onboarded = true, lang = 'ko', exp, research, app = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul', ...(app ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 HowMuchApp/0.2.0' } : {}) });
  await ctx.addInitScript(([onboarded, lang]) => {
    if (onboarded) localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', lang); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  }, [onboarded, lang]);
  const events = [], calls = { research: [], waitlist: [], status: 0, sellers: [] };
  const status = () => ({ on: true, open: !exp.limit, perDay: exp.perDay, perTotal: exp.perTotal, left: { today: Math.max(0, Math.min(exp.perDay - exp.usedToday, exp.perTotal - exp.usedTotal)), total: Math.max(0, exp.perTotal - exp.usedTotal) }, limit: exp.limit || null, endsAt: null, verify: null });
  await ctx.route('https://ph.test/**', r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    try { events.push(...JSON.parse(r.request().postData() || '{}').batch); } catch { /* not a batch */ } return r.fulfill({ status: 200, headers: CORS, json: { status: 1 } }); });
  await ctx.route('**/api/experiment', r => { calls.status++; return r.fulfill({ json: status() }); });
  await ctx.route('**/api/waitlist', r => { calls.waitlist.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await ctx.route('**/api/byok/status', r => r.fulfill({ json: { required: false, customBase: false } }));
  await ctx.route('**/api/auth/**', r => { const u = new URL(r.request().url()); if (u.pathname === '/api/auth/providers') return r.fulfill({ json: { providers: [] } }); return r.fulfill({ status: 401, json: { error: 'not_logged_in' } }); });
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  const sel = { x: .25, y: .33, width: .2, height: .2, kind: 'product', polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  await ctx.route('**/api/research', r => { const b = r.request().postDataJSON(); calls.research.push(b); const out = research(b, exp); return r.fulfill({ status: out.status || 200, json: out.json }); });
  await ctx.route('**/api/jobs**', r => r.fulfill({ status: 404, json: {} }));
  await ctx.route('**/api/sellers', r => { calls.sellers.push(r.request().postDataJSON()); return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' }); });
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  await ctx.route('**/api/decide', r => r.abort());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  return { ctx, page, errors, events, calls };
}
/** The stub server's research: counts a scan while there is room, else the structured limit (as server/experiment.mjs). */
const counting = names => (b, exp) => {
  if (exp.limit) return { status: 429, json: { error: 'experiment_limit', kind: exp.limit.kind, resetAt: exp.limit.resetAt ?? null } };
  if (exp.usedTotal >= exp.perTotal) return { status: 429, json: { error: 'experiment_limit', kind: 'device_total', resetAt: null } };
  if (exp.usedToday >= exp.perDay) return { status: 429, json: { error: 'experiment_limit', kind: 'device_day', resetAt: tomorrow() } };
  exp.usedToday++; exp.usedTotal++; return { json: answer(names[(exp.usedTotal - 1) % names.length]) };
};
const scanAt = async (f, x = 180, y = 320) => { await f.page.locator('.crosshair').waitFor(); await f.page.mouse.click(x, y); };
const dismissCards = async f => { for (let i = 0; i < 6 && await f.page.locator('.card .card-dismiss').count(); i++) { await f.page.locator('.card .card-dismiss').first().click(); await f.page.waitForTimeout(250); } };
const waitEvent = async (f, name, ok = () => true) => { for (let i = 0; i < 60 && !f.events.some(e => e.event === name && ok(e.properties)); i++) await f.page.waitForTimeout(250); return f.events.find(e => e.event === name && ok(e.properties)); };
const noErrorToast = async f => { const hint = await f.page.locator('.hint').allInnerTexts(); assert.ok(!hint.some(h => /실패|failed|experiment_limit|429/i.test(h)), 'no error toast: ' + hint.join(' | ')); };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. counter, two scans, then the day's limit
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 0 };
    const f = await open({ exp, research: counting(['Galaxy Buds 3', 'Galaxy Watch 7']) });
    const counter = f.page.locator('.trial-counter'); await counter.waitFor();
    assert.equal(await counter.innerText(), '무료 스캔 2번 남음');
    if (shots) await f.page.screenshot({ path: shots + '/experiment-counter.png' });
    for (const n of [1, 2]) {
      await scanAt(f); await f.page.locator('.card[data-phase="complete"]').waitFor({ timeout: 15000 });
      for (let i = 0; i < 40 && (await counter.innerText()) !== (n === 1 ? '무료 스캔 1번 남음' : '무료 스캔 0번 남음'); i++) await f.page.waitForTimeout(150);
      assert.equal(await counter.innerText(), n === 1 ? '무료 스캔 1번 남음' : '무료 스캔 0번 남음', 'the counter after scan ' + n);
      await dismissCards(f);
    }
    const done = await waitEvent(f, 'scan_completed'); assert.ok(done, 'scan_completed sent');
    const keys = f.events.filter(e => e.event === 'scan_completed').map(e => e.properties.product_key);
    assert.equal(keys.length, 2); assert.ok(keys.every(k => /^[0-9a-f]{16}$/.test(k)), 'a hash: ' + keys); assert.notEqual(keys[0], keys[1], 'two different products');
    assert.ok(!JSON.stringify(f.events.filter(e => e.event === 'scan_completed')).includes('Galaxy'), 'no product name in scan_completed');
    assert.equal(f.events.find(e => e.event === 'scan_completed').properties.trial, true);
    await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="device_day"]'); await sheet.waitFor({ timeout: 15000 });
    const text = (await sheet.innerText()).replace(/\s+/g, ' ');
    for (const s of ['오늘 무료 스캔 2번을 다 쓰셨어요', '내일 0시에 다시 2번 열려요', '출시 알림 받기']) assert.ok(text.includes(s), 'device_day says: ' + s + ' — ' + text);
    assert.equal(f.calls.research.length, 2, 'the app knew the day was used up: no third request');
    await noErrorToast(f);
    if (shots) await f.page.screenshot({ path: shots + '/experiment-device-day.png' });
    assert.ok(await waitEvent(f, 'experiment_limit', p => p.kind === 'device_day'));
    await f.page.getByRole('button', { name: '닫기', exact: true }).click(); await sheet.waitFor({ state: 'detached' });
    const card = f.page.locator('.card[data-phase="needKeys"]'); await card.waitFor();
    assert.match(await card.innerText(), /무료 스캔을 다 썼어요/, 'the card waits calmly (no "failed")');
    await card.getByRole('button', { name: '자세히' }).click(); await f.page.locator('.exp-sheet[data-kind="device_day"]').waitFor();
    await f.page.getByRole('button', { name: '출시 알림 받기' }).click();
    await f.page.locator('.exp-wl[data-source="device_day"]').waitFor();
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 1b. the server says the day is used up before the app knew (status lagging): same screen from the 429
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 0 };
    const f = await open({ exp, research: (b, e) => ({ status: 429, json: { error: 'experiment_limit', kind: 'device_day', resetAt: tomorrow() } }) });
    await f.page.locator('.trial-counter').waitFor(); await scanAt(f);
    await f.page.locator('.exp-sheet[data-kind="device_day"]').waitFor({ timeout: 15000 });
    assert.equal(f.calls.research.length, 1); await noErrorToast(f);
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2. all free scans used → fake door → waitlist with consent
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 3 };
    const f = await open({ exp, research: counting(['Galaxy Buds 3']) });
    await f.page.locator('.trial-counter').waitFor(); assert.equal(await f.page.locator('.trial-counter').innerText(), '무료 스캔 1번 남음', 'bounded by what is left in all');
    await scanAt(f); await f.page.locator('.card[data-phase="complete"]').waitFor({ timeout: 15000 }); await dismissCards(f);
    await scanAt(f, 200, 340);
    const sheet = f.page.locator('.exp-sheet[data-kind="device_total"]'); await sheet.waitFor({ timeout: 15000 });
    const text = (await sheet.innerText()).replace(/\s+/g, ' ');
    assert.ok(text.includes('무료 체험 4번을 다 쓰셨어요'), text);
    const door = f.page.getByRole('button', { name: '월 4,900원으로 계속 쓰기' }); await door.waitFor();
    await sheet.getByRole('button', { name: '연 39,000원 (34% 할인)' }).waitFor(); await f.page.waitForTimeout(600);   // the yearly plan next to the monthly one
    if (shots) await f.page.screenshot({ path: shots + '/experiment-device-total.png' });
    assert.ok(await waitEvent(f, 'paywall_view'), 'paywall_view');
    await door.click();
    const wl = f.page.locator('.exp-wl[data-source="device_total"]'); await wl.waitFor();
    assert.ok((await wl.innerText()).includes('가격이 정해지면 알려드릴게요'));
    await wl.getByRole('textbox', { name: '이메일' }).fill(EMAIL);
    await wl.getByRole('button', { name: '알림 받기' }).click();
    assert.match(await wl.locator('.exp-msg').innerText(), /동의에 체크해 주세요/, 'consent first'); assert.equal(f.calls.waitlist.length, 0, 'nothing sent without consent');
    await wl.locator('.exp-consent input').check();
    if (shots) await f.page.screenshot({ path: shots + '/experiment-waitlist.png' });
    await wl.getByRole('button', { name: '알림 받기' }).click();
    await wl.locator('.exp-done').waitFor();
    assert.equal(f.calls.waitlist.length, 1);
    const sent = f.calls.waitlist[0]; assert.equal(sent.email, EMAIL); assert.equal(sent.wantsPaid, true); assert.equal(sent.priceSeen, 4900); assert.equal(sent.source, 'device_total'); assert.equal(sent.consent, true);
    for (const e of ['paywall_click', 'waitlist_view']) assert.ok(await waitEvent(f, e), e);
    const sub = await waitEvent(f, 'waitlist_submitted'); assert.equal(sub.properties.wantsPaid, true);
    await f.page.waitForTimeout(5500);   // the analytics batch flushes every 5 s
    assert.ok(!JSON.stringify(f.events).includes('mailbox.test'), 'the email never reaches analytics');
    assert.ok(await waitEvent(f, 'experiment_limit', p => p.kind === 'device_total'));
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2b. the yearly plan: its own click and price on the waitlist
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 4 };
    const f = await open({ exp, research: counting(['Galaxy Buds 3']) });
    await f.page.locator('.crosshair').waitFor(); await f.page.waitForTimeout(800); await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="device_total"]'); await sheet.waitFor({ timeout: 15000 });
    await sheet.getByRole('button', { name: '연 39,000원 (34% 할인)' }).click();
    const wl = f.page.locator('.exp-wl[data-source="device_total"]'); await wl.waitFor();
    assert.ok((await wl.innerText()).includes('연 39,000원으로 계속 쓰기'), 'the waitlist names the yearly plan');
    await wl.getByRole('textbox', { name: '이메일' }).fill(EMAIL); await wl.locator('.exp-consent input').check();
    await wl.getByRole('button', { name: '알림 받기' }).click(); await wl.locator('.exp-done').waitFor();
    assert.equal(f.calls.waitlist[0].priceSeen, 39000);
    const click = await waitEvent(f, 'paywall_click'); assert.equal(click.properties.plan, 'yearly'); assert.equal(click.properties.price, 39000);
    assert.equal((await waitEvent(f, 'waitlist_submitted')).properties.plan, 'yearly');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2d. inside the store apps: the prices are a survey (nothing sold), with "I wouldn't pay"
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 4 };
    const f = await open({ exp, research: counting(['Galaxy Buds 3']), app: true });
    await f.page.locator('.crosshair').waitFor(); await f.page.waitForTimeout(800); await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="device_total"]'); await sheet.waitFor({ timeout: 15000 }); await f.page.waitForTimeout(600);
    const text = (await sheet.innerText()).replace(/\s+/g, ' ');
    for (const s of ['짧은 설문', '월 4,900원', '연 39,000원', '유료면 안 쓸래요', '판매나 결제는 없어요']) assert.ok(text.includes(s), 'app survey says: ' + s + ' — ' + text);
    assert.ok(!/계속 쓰기|할인/.test(text), 'no selling words in the app: ' + text);
    if (shots) await f.page.screenshot({ path: shots + '/experiment-app-survey.png' });
    assert.equal((await waitEvent(f, 'paywall_view')).properties.surface, 'app_survey');
    await sheet.getByRole('button', { name: '유료면 안 쓸래요' }).click();
    assert.ok(await waitEvent(f, 'paywall_decline', p => p.surface === 'app_survey'), 'paywall_decline');
    await f.page.locator('.exp-wl[data-source="device_total"]').waitFor();
    await f.page.getByRole('button', { name: '닫기' }).first().click().catch(() => {});
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 4 };
    const f = await open({ exp, research: counting(['Galaxy Buds 3']), app: true });
    await f.page.locator('.crosshair').waitFor(); await f.page.waitForTimeout(800); await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="device_total"]'); await sheet.waitFor({ timeout: 15000 });
    await sheet.getByRole('button', { name: '연 39,000원' }).click();
    const wl = f.page.locator('.exp-wl[data-source="device_total"]'); await wl.waitFor();
    assert.ok((await wl.innerText()).includes('답해 주셔서 고마워요'), 'thanks, not a sale');
    const click = await waitEvent(f, 'paywall_click'); assert.equal(click.properties.plan, 'yearly'); assert.equal(click.properties.surface, 'app_survey');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2c. before the beta opens: the card says it opens soon — never "used up", never "my own keys"
  {
    const exp = { perDay: 12, perTotal: 60, usedToday: 0, usedTotal: 0, limit: { kind: 'soon', resetAt: tomorrow() } };
    const f = await open({ exp, research: counting(['Galaxy Buds 3']) });
    await f.page.locator('.crosshair').waitFor(); await f.page.waitForTimeout(800); await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="soon"]'); await sheet.waitFor({ timeout: 15000 });
    await f.page.getByRole('button', { name: '닫기', exact: true }).click(); await sheet.waitFor({ state: 'detached' });
    const card = f.page.locator('.card[data-phase="needKeys"]'); await card.waitFor();
    const text = await card.innerText();
    assert.ok(!/다 썼어요|내 키로/.test(text), 'soon card: ' + text);
    assert.equal(await card.getByRole('button', { name: '자세히' }).count(), 1);
    if (shots) await f.page.screenshot({ path: shots + '/experiment-soon-card.png' });
    assert.equal(f.calls.research.length, 0, 'no request before the start');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 3. the daily cap (everyone's free scans for today are gone)
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 0 };
    const f = await open({ exp, research: () => ({ status: 429, json: { error: 'experiment_limit', kind: 'daily', resetAt: tomorrow() } }) });
    await f.page.locator('.trial-counter').waitFor(); await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="daily"]'); await sheet.waitFor({ timeout: 15000 });
    const text = (await sheet.innerText()).replace(/\s+/g, ' ');
    for (const s of ['오늘 체험 인원이 마감됐어요', '내일 0시(한국 시간)에 다시 열려요', '알림 받기']) assert.ok(text.includes(s), 'daily says: ' + s);
    await noErrorToast(f);
    if (shots) await f.page.screenshot({ path: shots + '/experiment-daily.png' });
    await sheet.getByRole('button', { name: '알림 받기' }).click(); await f.page.locator('.exp-wl[data-source="daily"]').waitFor();
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 4. ended: waitlist, GitHub, continue with my own keys (English too)
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 0, limit: { kind: 'ended', resetAt: null } };
    const f = await open({ exp, research: counting(['x']) });
    await f.page.waitForTimeout(600); assert.equal(await f.page.locator('.trial-counter').count(), 0, 'no counter once it has ended');
    await scanAt(f);
    const sheet = f.page.locator('.exp-sheet[data-kind="ended"]'); await sheet.waitFor({ timeout: 15000 });
    assert.equal(f.calls.research.length, 0, 'no request once it has ended');
    const text = (await sheet.innerText()).replace(/\s+/g, ' ');
    for (const s of ['체험이 끝났어요', '출시 알림 받기', 'GitHub에서 보기', '내 키로 계속 쓰기']) assert.ok(text.includes(s), 'ended says: ' + s);
    assert.equal(await sheet.locator('a[href="https://github.com/NomaDamas/OpenShopping"]').count(), 1);
    if (shots) await f.page.screenshot({ path: shots + '/experiment-ended.png' });
    await sheet.getByRole('button', { name: '내 키로 계속 쓰기' }).click();
    await f.page.getByRole('dialog', { name: '내 API 키' }).waitFor();
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 5. onboarding: during the free beta there is no keys page at all (it runs on our keys) — Where do you shop → the next page is not "Connect your keys"
  {
    const exp = { perDay: 2, perTotal: 4, usedToday: 0, usedTotal: 0 };
    const f = await open({ onboarded: false, lang: 'en', exp, research: counting(['x']) });
    await f.page.getByRole('button', { name: 'Next', exact: true }).click(); await f.page.getByRole('heading', { name: 'Where do you shop?' }).waitFor();
    await f.page.getByRole('button', { name: 'Next', exact: true }).click(); await f.page.waitForTimeout(600);
    assert.equal(await f.page.getByRole('heading', { name: 'Connect your keys' }).count(), 0, 'no keys page during the beta');
    assert.equal(await f.page.locator('.ob-keys').count(), 0);
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }
  console.log('experiment browser: ok');
} finally { await browser?.close(); await server.close(); }
