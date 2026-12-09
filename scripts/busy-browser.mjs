// When the server is full (owner, 2026-12-09: "거절되면 모달 같은 걸"), in a phone-size Chromium tab, server stubbed:
//  1. a search refused as busy (429 {error:'busy'}) twice: the card says "사람이 많아 잠깐 기다리는 중", tries again by itself and
//     ends with its price — never "실패"
//  2. a question whose answer fails: busy → tried once more by itself → a sheet "답을 받지 못했어요" with the busy line and
//     "다시 물어보기" (asks again); a plain failure says the connection line — never a raw code like decide_failed
// Usage: node scripts/busy-browser.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const { createServer } = await import('vite');
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-busy', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen(); const browser = await chromium.launch();
const now = () => new Date().toISOString();
const answer = (name, price) => ({ status: 'complete', pricingMode: 'exact_model', candidates: [{ name, brand: 'B', model: name, confidence: .9, category: 'grocery' }], identity: { brand: 'B', model: name, category: 'grocery' },
  offers: [{ id: 'a', title: name, url: 'https://shop.example.org/p/1', merchant: 'shop.example.org', condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 }],
  lowest: 'a', highest: 'a', representative: { min: price, median: price, max: price, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul' });
  await ctx.addInitScript(() => {
    localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  });
  await ctx.route('**/api/experiment', r => r.fulfill({ json: { on: false } }));
  await ctx.route('**/api/byok/status', r => r.fulfill({ json: { required: false, customBase: false } }));
  await ctx.route('**/api/auth/**', r => r.fulfill(new URL(r.request().url()).pathname === '/api/auth/providers' ? { json: { providers: [] } } : { status: 401, json: { error: 'not_logged_in' } }));
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  const sel = { x: .25, y: .33, width: .2, height: .2, kind: 'product', polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  let research = 0;
  await ctx.route('**/api/research', r => { research++;
    if (research <= 2) return r.fulfill({ status: 429, json: { error: 'busy' } });
    return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: [{ phase: 'identifying' }, { result: answer('우유 1L', 2980) }].map(l => JSON.stringify(l)).join('\n') + '\n' }); });
  await ctx.route('**/api/jobs**', r => r.fulfill({ status: 404, json: {} }));
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  let decide = 0, decideError = 'busy';
  await ctx.route('**/api/decide', r => { decide++; return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: [{ phase: 'scanning' }, { error: decideError }].map(l => JSON.stringify(l)).join('\n') + '\n' }); });
  const page = await ctx.newPage(), errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(server.resolvedUrls.local[0]); await page.locator('.crosshair').waitFor({ timeout: 60000 }); await page.waitForTimeout(800);

  // 1. busy search → waits, retries, ends with its price
  await page.mouse.click(180, 320);
  let sawWaiting = false;
  for (let i = 0; i < 80 && research < 3; i++) { if (/기다리는 중/.test(await page.locator('body').innerText())) sawWaiting = true; await page.waitForTimeout(150); }
  assert.ok(research >= 3, 'tried again by itself: ' + research); assert.ok(sawWaiting, 'the card said it is waiting');
  await page.getByText('2,980').first().waitFor({ timeout: 15000 });
  assert.ok(!/실패|busy|429/.test(await page.locator('.dock, .card').first().innerText()), 'no failure words on the card');
  console.log('1 ok: busy search waited, retried', research - 1, 'times, showed its price');

  // 2. a question: busy → once more by itself → the sheet; "다시 물어보기" asks again; a plain failure → the connection line
  const ask = page.locator('textarea.ask-input'); await ask.fill('어느 게 더 싸?'); await ask.press('Enter');
  const sheet = page.locator('.ask-fail'); await sheet.waitFor({ timeout: 20000 });
  assert.equal(decide, 2, 'busy: tried once more before the sheet');
  assert.match(await sheet.innerText(), /답을 받지 못했어요[\s\S]*사용자가 많아요/); assert.ok(!/decide_failed|busy/.test(await page.locator('body').innerText()), 'no raw code');
  if (process.env.HOWMUCH_SHOTS) await page.screenshot({ path: process.env.HOWMUCH_SHOTS + '/ask-fail.png' });
  decideError = 'decide_failed';
  await sheet.getByRole('button', { name: '다시 물어보기' }).click();
  await page.waitForTimeout(300); await sheet.waitFor({ timeout: 20000 });
  assert.equal(decide, 3, 'asked again once'); assert.match(await sheet.innerText(), /연결이 잠깐 불안정했어요/);
  await sheet.getByRole('button', { name: '닫기' }).click(); await sheet.waitFor({ state: 'detached' });
  console.log('2 ok: question failure sheet (busy line, retry, connection line, close)');
  assert.deepEqual(errs, []);
  console.log('busy-browser: all ok');
} finally { await browser?.close(); await server.close(); }
