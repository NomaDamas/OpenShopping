// Shelf mode, end to end in a browser: shelf tags read → list by unit price → offline pick for a condition → compare top 3 at store prices.
// Usage: node scripts/shelf-browser.mjs [screenshot-dir]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright');
const { createServer } = await import(require.resolve('vite'));
import { sanitizeShelf, buildMultiCompare } from '../server/decide.mjs';
const out = process.argv[2] || '';
const shot = async (page, name) => { if (out) await page.screenshot({ path: out + '/' + name }); };
const server = await createServer({ root: new URL('..', import.meta.url).pathname, configFile: new URL('../vite.config.js', import.meta.url).pathname, cacheDir: new URL('../node_modules/.vite-howmuch-shelf', import.meta.url).pathname, server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); let k = 0; setInterval(() => { k++; g.fillStyle = '#7a8a96'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 6; i++) { g.fillStyle = ['#c0392b', '#2e86de', '#27ae60', '#f39c12', '#8e44ad', '#16a085'][i]; g.fillRect(20 + i * 75 + (k % 40), 200, 60, 140); g.fillStyle = '#fff'; g.fillRect(20 + i * 75 + (k % 40), 360, 60, 30);
      g.fillStyle = '#111'; g.font = 'bold 13px sans-serif'; for (let j = 0; j < 5; j++) g.fillText(['치약', 'MINT', '120g', 'NEW', 'ABC'][j], 24 + i * 75 + (k % 40), 222 + j * 24); g.fillText('4,900', 26 + i * 75 + (k % 40), 380); } }, 100);   // printed packages and tags (real shelves are full of detail)
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) }); });
  for (const r of ['**/agent/segment', '**/agent/track', '**/api/memory/sync', '**/api/research', '**/api/sellers']) await ctx.route(r, x => x.fulfill({ json: {} }));
  const shelfRaw = { aisle: '치약·구강', people: false, items: [
    { name: '2080 진지발리스 치약', storePrice: 4900, sizeText: '120g', box: { x: .05, y: .3, width: .15, height: .25 } },
    { name: '페리오 토탈7 치약', storePrice: 5900, sizeText: '150g', promo: '1+1', box: { x: .22, y: .3, width: .15, height: .25 } },
    { name: '메디안 잇몸 치약', storePrice: 3500, sizeText: '100g', box: { x: .39, y: .3, width: .15, height: .25 } },
    { name: '센소다인 오리지널', storePrice: 8900, sizeText: '100g', box: { x: .56, y: .3, width: .15, height: .25 } },
    { name: '죽염 치약 대용량', storePrice: 9900, sizeText: '300g', box: { x: .73, y: .3, width: .15, height: .25 } } ] };
  const shelfOut = sanitizeShelf(shelfRaw, { currency: 'KRW', lang: 'ko', region: 'KR' });
  let decideBody = null;
  await ctx.route('**/api/observe', async r => { const b = r.request().postDataJSON(); r.fulfill({ json: b.mode === 'shelf' ? shelfOut : { aisle: '', items: [] } }); });
  await ctx.route('**/api/decide', async r => { const b = r.request().postDataJSON(); decideBody = b;
    if (b.shelf) { const big = b.history.find(h => /대용량/.test(h.name)), two = b.history.find(h => /페리오/.test(h.name)), three = b.history.find(h => /2080/.test(h.name));
      return r.fulfill({ json: { mode: 'pick', question: b.question, headline: '같은 양 기준 가장 싸고 대용량이에요 (100g당 3,300원).', pick: { ...big, id: big.id, reason: '' }, alternatives: [two, three], ranking: [big.id, two.id, three.id], scannedCount: 5, tradeoff: '한 번에 9,900원을 내야 해요.', enriching: false, completedAt: new Date().toISOString() } }); }
    if (b.compareIds) return r.fulfill({ json: buildMultiCompare(b.compareIds.map(id => b.history.find(h => h.id === id)), '', true, { currency: 'KRW', lang: 'ko', priceBasis: 'store' }) });
    r.fulfill({ json: { mode: 'none', headline: '' } }); });
  const page = await ctx.newPage();
  await page.goto(server.resolvedUrls.local[0]); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  await page.getByRole('button', { name: /스캔 모드: 타겟 모드/ }).click();
  await page.locator('.mode-flash').waitFor(); await shot(page, '1-mode-flash.png');
  await page.locator('.shelf-row').nth(4).waitFor({ timeout: 15000 }); await page.waitForTimeout(400);
  const names = await page.locator('.shelf-row .shelf-name strong').allInnerTexts();
  assert.deepEqual(names.slice(0, 2), ['죽염 치약 대용량', '메디안 잇몸 치약'], 'best unit price first');
  await shot(page, '2-shelf-list.png');
  await page.getByRole('button', { name: '가성비' }).click(); await page.locator('.shelf-pick').waitFor();
  assert.equal(decideBody.shelf, true); assert.ok(decideBody.history.length === 5 && decideBody.history.every(h => h.id.startsWith('sh-')), 'offline shelf list sent');
  await page.waitForTimeout(300); await shot(page, '3-shelf-pick.png');
  await page.getByRole('button', { name: /상위 3개 비교/ }).click(); await page.locator('.compare-card').waitFor();
  assert.equal(decideBody.offline, true); assert.equal(decideBody.priceBasis, 'store'); assert.equal(decideBody.compareIds.length, 3);
  await page.waitForTimeout(500); await shot(page, '4-shelf-compare.png');
  console.log('PASS: shelf read → list by unit price → offline pick → compare top 3 at store prices');
} finally { await browser.close(); await server.close(); }
