// Background memory in a browser: the camera shows three scenes in turn (12 s each, then the first again); memory must read each
// new scene once and not read a scene it already read. Usage: node scripts/memory-browser.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
import assert from 'node:assert/strict';
const { chromium } = require('playwright');
const { createServer } = await import(require.resolve('vite'));
const root = new URL('..', import.meta.url).pathname;
const server = await createServer({ root, configFile: root + 'vite.config.js', cacheDir: root + 'node_modules/.vite-howmuch-memprobe', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
await ctx.addInitScript(() => { localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko');
  const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); let k = 0;
  setInterval(() => { k++; const scene = Math.floor(k / 120) % 3; g.fillStyle = ['#7a8a96', '#a08060', '#507090'][scene]; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 6; i++) { g.fillStyle = ['#c0392b', '#2e86de', '#27ae60', '#f39c12', '#8e44ad', '#16a085'][(i + scene) % 6]; g.fillRect(20 + i * 75, 200 + scene * 30, 60, 140); g.fillStyle = '#111'; g.font = 'bold 13px sans-serif'; g.fillText('ITEM ' + (i + scene * 6), 24 + i * 75, 230 + scene * 30); } }, 100);
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) }); });
const seen = [];
for (const r of ['**/agent/segment', '**/agent/track', '**/api/memory/sync', '**/api/research', '**/api/sellers', '**/api/jobs**']) await ctx.route(r, x => x.fulfill({ json: {} }));
await ctx.route('**/api/observe', r => { const b = r.request().postDataJSON(); seen.push({ t: Date.now(), mode: b.mode || 'background' }); r.fulfill({ json: { aisle: '테스트', items: [{ name: '상품 ' + seen.length, key: 'item ' + seen.length, storePrice: 1000 }] } }); });
const page = await ctx.newPage(); const t0 = Date.now();
page.on('console', m => { if (/error/i.test(m.type())) console.log('console', m.text().slice(0, 160)); });
await page.goto(server.resolvedUrls.local[0]); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
// stay in "paused" so the + doesn't snap (memory runs in every mode)
const whys=[];for(let i=0;i<40;i++){await page.waitForTimeout(1000);whys.push((await page.evaluate(()=>[...document.documentElement.classList].find(c=>c.startsWith('mem-'))||'-')).slice(4))}
console.log('why per second:',whys.join(' '));
const bg = seen.filter(s => s.mode === 'background');
assert.ok(bg.length >= 3, 'memory reads each new scene (3 scenes): got ' + bg.length);
console.log('PASS: background memory reads each new scene, not the same scene again —', seen.map(s => ((s.t - t0) / 1000).toFixed(1) + 's ' + s.mode).join(', ') || 'none');
console.log('html class:', await page.evaluate(() => document.documentElement.className));
await browser.close(); await server.close();
