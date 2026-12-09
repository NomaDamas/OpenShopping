// Shelf mode against the live server, with a camera that pans across a real shelf photo like a hand would (move, hold, move…).
// Usage: HOWMUCH_OPS_TOKEN=… node scripts/shelf-live.mjs <shelf.jpg> [more.jpg…] [--server https://how-much.jinminseong.com] [--seconds 60] [--shots dir]
// Prints, per photo, how many shelf rows were caught over time and which products. Real model calls: costs a little.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright');
const { createServer } = await import(require.resolve('vite'));

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : d; };
const live = opt('--server', 'https://how-much.jinminseong.com'), seconds = Number(opt('--seconds', '60')), shots = opt('--shots', '');
const token = process.env.HOWMUCH_OPS_TOKEN || '';
if (!args.length) { console.error('usage: shelf-live.mjs <shelf.jpg>…'); process.exit(2); }

const root = new URL('..', import.meta.url).pathname;
const server = await createServer({ root, configFile: root + 'vite.config.js', cacheDir: root + 'node_modules/.vite-howmuch-shelflive', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  for (const file of args) {
    const img = 'data:image/jpeg;base64,' + readFileSync(file).toString('base64');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(src => {
      localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-region', 'KR');
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1440; const g = c.getContext('2d'); const im = new Image(); im.src = src;
      // pan: hold 3 s, move ~1.5 s, hold 3 s … across the photo (portrait window over a wide shelf), with a little hand shake
      let t0 = performance.now();
      setInterval(() => {
        if (!im.complete || !im.naturalWidth) return;
        const W = im.naturalWidth, H = im.naturalHeight, win = Math.min(W, H * 0.75), span = Math.max(0, W - win), t = (performance.now() - t0) / 1000;
        const step = Math.floor(t / 4.5), inStep = t % 4.5, stops = 4, from = Math.min(step, stops) / stops, to = Math.min(step + 1, stops) / stops;
        const k = inStep < 3 ? from : from + (to - from) * Math.min(1, (inStep - 3) / 1.5);
        const sx = span * k + Math.sin(t * 9) * 2, sy = Math.cos(t * 7) * 2;
        g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(im, sx, Math.max(0, sy), win, H, 0, 0, c.width, c.height);
      }, 66);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(15) });
    }, img);
    for (const r of ['**/agent/segment', '**/agent/track', '**/api/memory/sync', '**/api/research', '**/api/jobs**', '**/api/sellers']) await ctx.route(r, x => x.fulfill({ json: {} }));
    let reads = 0, failed = 0;
    await ctx.route('**/api/observe', async route => {
      const req = route.request();
      if (JSON.parse(req.postData() || '{}').mode !== 'shelf') return route.fulfill({ json: { aisle: '', items: [] } });
      reads++;
      try {
        const res = await route.fetch({ url: live + '/api/observe', headers: { ...req.headers(), 'user-agent': 'Mozilla/5.0 HowMuchApp shelf-live', ...(token ? { 'x-howmuch-ops': token } : {}), origin: live } });
        if (!res.ok()) failed++;
        await route.fulfill({ response: res });
      } catch { failed++; await route.fulfill({ json: { aisle: '', items: [] } }); }
    });
    const page = await ctx.newPage();
    await page.goto(server.resolvedUrls.local[0]); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    await page.getByRole('button', { name: /스캔 모드: 타겟 모드/ }).click();   // → shelf mode
    const timeline = [];
    for (let s = 5; s <= seconds; s += 5) { await page.waitForTimeout(5000); timeline.push(`${s}s:${await page.locator('.shelf-row').count()}`); }
    const names = await page.locator('.shelf-row .shelf-name strong').allInnerTexts();
    const prices = await page.locator('.shelf-row').evaluateAll(rows => rows.filter(r => /[₩\d]/.test(r.querySelector('.shelf-price, .shelf-cost, b, span:last-child')?.innerText || '')).length);
    if (shots) await page.screenshot({ path: `${shots}/shelf-live-${file.split('/').pop()}.png` });
    console.log(`${file.split('/').pop()}: reads ${reads} (failed ${failed}) · rows over time ${timeline.join(' ')} · final ${names.length} (${prices} with a price)\n  ${names.join(' | ')}`);
    await ctx.close();
  }
} finally { await browser.close(); await server.close(); }
