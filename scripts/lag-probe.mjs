// How smooth the camera screen stays while N searches run at once (owner, 2026-12-09: "5개 이상 조사하면 렉"). A phone-size Chromium
// tab with the CPU slowed 4× (a mid phone), server stubbed: each search answers after a few seconds with progress lines on the way.
// Prints the main thread's long tasks and the worst frame gaps. Usage: node scripts/lag-probe.mjs [items=6] [cpu slowdown=4]
import { chromium } from 'playwright';
const N = Number(process.argv[2] || 6), SLOW = Number(process.argv[3] || 4), APP = process.env.APP === '1';   // APP=1: the store app (background jobs, polled)
const { createServer } = await import('vite');
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-lag', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen(); const browser = await chromium.launch();
const now = () => new Date().toISOString();
const answer = (name, price) => ({ status: 'complete', pricingMode: 'exact_model', candidates: [{ name, brand: 'B', model: name, confidence: .9, category: 'grocery' }], identity: { brand: 'B', model: name, category: 'grocery' },
  offers: [{ id: 'a', title: name, url: 'https://shop.example.org/p/1', merchant: 'shop.example.org', condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 }],
  lowest: 'a', highest: 'a', representative: { min: price, median: price, max: price, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 3, timezoneId: 'Asia/Seoul', ...(APP ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 HowMuchApp/0.2.0' } : {}) });
  await ctx.addInitScript(() => {
    localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 720; c.height = 1280; const g = c.getContext('2d'); let t = 0;
    setInterval(() => { t++; g.fillStyle = '#384858'; g.fillRect(0, 0, 720, 1280); for (let i = 0; i < 8; i++) { g.fillStyle = `hsl(${i * 45},50%,60%)`; g.fillRect(60 + (i % 3) * 220 + Math.sin(t / 9) * 6, 200 + Math.floor(i / 3) * 300, 160, 220); } }, 33);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(30) });
    globalThis.__lag = { long: [], gaps: [] };
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) __lag.long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch {}
    let last = 0; const f = ts => { if (last && __lag.on) __lag.gaps.push(ts - last); last = ts; requestAnimationFrame(f); }; requestAnimationFrame(f);
  });
  await ctx.route('**/api/experiment', r => r.fulfill({ json: { on: false } }));
  await ctx.route('**/api/byok/status', r => r.fulfill({ json: { required: false, customBase: false } }));
  await ctx.route('**/api/auth/**', r => r.fulfill(new URL(r.request().url()).pathname === '/api/auth/providers' ? { json: { providers: [] } } : { status: 401, json: { error: 'not_logged_in' } }));
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  let segN = 0;
  await ctx.route('**/agent/segment', r => { const i = segN++ % 8, x = .08 + (i % 3) * .3, y = .15 + Math.floor(i / 3) * .24;
    const sel = { x, y, width: .22, height: .17, kind: 'product', polygon: [{ x, y }, { x: x + .22, y }, { x: x + .22, y: y + .17 }, { x, y: y + .17 }] };
    return r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }); });
  let resN = 0;
  await ctx.route('**/api/research', async r => { const k = resN++; const lines = [{ phase: 'identifying' }, { phase: 'researching', candidate: { name: '상품 ' + k } }];
    for (let s = 0; s < 6; s++) lines.push({ phase: 'progress', activity: [{ kind: 'search', text: '검색 ' + s }] });
    await new Promise(res => setTimeout(res, 7000 + k * 300)); lines.push({ result: answer('상품 ' + k, 1000 * (k + 3)) });
    return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: lines.map(l => JSON.stringify(l)).join('\n') + '\n' }); });
  const jobs = new Map(); let polls = 0;
  await ctx.route('**/api/jobs**', r => { const u = new URL(r.request().url());
    if (r.request().method() === 'POST') { const k = resN++, id = 'j' + k; jobs.set(id, { k, at: Date.now() }); return r.fulfill({ status: 202, json: { jobId: id, events: '/api/jobs/' + id + '/events', status: '/api/jobs/' + id } }); }
    polls++; const j = jobs.get(u.pathname.split('/').pop()); if (!j) return r.fulfill({ status: 404, json: {} });
    const age = Date.now() - j.at, done = age > 7000 + j.k * 300;
    return r.fulfill({ json: done ? { status: 'completed', result: answer('상품 ' + j.k, 1000 * (j.k + 3)) } : { status: 'running', candidate: { name: '상품 ' + j.k }, activity: [{ kind: 'search', text: '검색 ' + Math.floor(age / 700) }] } }); });
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
  await page.goto(server.resolvedUrls.local[0]); await page.locator('.crosshair').waitFor({ timeout: 60000 }); await page.waitForTimeout(2500);
  await page.evaluate(() => { __lag.long.length = 0; __lag.gaps.length = 0; __lag.on = true; });
  for (let i = 0; i < N; i++) { const x = 70 + (i % 3) * 120, y = 220 + Math.floor(i / 3) * 200; await page.mouse.click(x, y); await page.waitForTimeout(900); }
  await page.waitForTimeout(14000);
  const m = await page.evaluate(() => ({ long: __lag.long, gaps: __lag.gaps }));
  const g = m.gaps.sort((a, b) => b - a), total = m.long.reduce((a, b) => a + b, 0), secs = m.gaps.reduce((a, b) => a + b, 0) / 1000;
  const cards = await page.locator('.card, .dock-item, .strip-item').count();
  console.log(JSON.stringify({ items: N, cpuSlowdown: SLOW, seconds: Math.round(secs), fps: Math.round(m.gaps.length / secs), longTasks: m.long.length, longTaskMs: total, worstFramesMs: g.slice(0, 6).map(Math.round), framesOver100ms: g.filter(x => x > 100).length, searches: resN, polls: typeof polls === 'number' ? polls : 0, segments: segN, cards, errors: errs.slice(0, 3) }));
} finally { await browser?.close(); await server.close(); }
