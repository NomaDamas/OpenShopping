// The phone's own engine (src/engine-local/) in a real Chromium tab, as in the iPhone shell: the page has the native fetch bridge
// (a stand-in for window.webkit.messageHandlers.howmuchFetch answering from scripts/fixtures/outside-stub.js) and the shopper's keys
// in the Keychain stand-in. Checks:
//  1. a tap on a product: the engine runs in a Web Worker; the card shows Lens's name, then the price the shop's own page
//     confirmed — no request to /api/research (or any engine route) and none to the SAM segmenter; keys go only to their hosts.
//  2. ?engine=server forces the server path even with the bridge (the setting for testing).
//  3. a static copy of the web app (no engine behind it, no bridge): "run it on your PC or install the app".
// Usage: node scripts/local-engine-browser.mjs   (HOWMUCH_SHOTS=dir saves screenshots)
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const { createServer } = await import('vite');
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-local-engine', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
const STUB = fileURLToPath(new URL('./fixtures/outside-stub.js', import.meta.url));
const KEY = 'sk-local-BROWSERSECRET0123456789', SERP = 'serpLOCAL0123456789abcdef0123456789abcd';
let browser;

async function open({ bridge = true, keys = true, query = '', staticSite = false, android = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul' });
  await ctx.addInitScript(() => {
    localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  });
  if (bridge && android) {
    // The Android shell's bridges: HowMuchFetch.send(json) → __howmuchFetchReply(json), HowMuchKeys (the Keystore vault)
    await ctx.addInitScript({ path: STUB });
    await ctx.addInitScript(([k, s]) => {
      window.__bridgeCalls = 0;
      window.HowMuchFetch = { send: json => { const req = JSON.parse(json); window.__bridgeCalls++; void globalThis.__outsideStub(req).then(rep => window.__howmuchFetchReply(JSON.stringify({ id: req.id, ...rep }))); }, cancel: () => {} };
      window.HowMuchKeys = { get: () => JSON.stringify({ provider: 'openai', apiKey: k, model: 'gpt-5.1', serpApiKey: s }), set: () => true, clear: () => {} };
    }, [KEY, SERP]);
  } else if (bridge) {
    await ctx.addInitScript({ path: STUB });
    await ctx.addInitScript(([keys, k, s]) => {
      const record = keys ? JSON.stringify({ provider: 'openai', apiKey: k, model: 'gpt-5.1', serpApiKey: s }) : '';
      window.__bridgeCalls = 0;
      window.webkit = { messageHandlers: {
        howmuchFetch: { postMessage: async m => { if (m.op === 'cancel') return true; window.__bridgeCalls++; return globalThis.__outsideStub(m); } },
        howmuchKeys: { postMessage: async m => m.op === 'get' ? record : true },
      } };
    }, [keys, KEY, SERP]);
  }
  const calls = { engine: [], segment: [], track: [] };
  await ctx.route('**/api/auth/**', r => r.fulfill({ status: 401, json: { error: 'not_logged_in' } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  await ctx.route('**/agent/segment', r => { calls.segment.push(1); const sel = { x: .25, y: .33, width: .2, height: .2, polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] }; return r.fulfill({ json: { selections: [sel] } }); });
  await ctx.route('**/agent/track', r => { calls.track.push(1); return r.fulfill({ json: { track: { ok: false } } }); });
  await ctx.route(/\/api\/(research|jobs|decide|observe|sellers|byok\/status|byok\/check|fx|image-search\/status)/, r => {
    const path = new URL(r.request().url()).pathname; calls.engine.push(path);
    if (staticSite) return r.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404</title>' });
    if (path === '/api/byok/status') return r.fulfill({ json: { required: true, customBase: false } });
    if (path === '/api/research') return r.fulfill({ status: 503, json: { error: 'agent_unavailable' } });
    return r.fulfill({ status: 503, json: { error: 'agent_unavailable' } });
  });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  const workers = []; page.on('worker', w => workers.push(w.url()));
  await page.goto(server.resolvedUrls.local[0] + query);
  return { ctx, page, errors, calls, workers };
}
const scan = async f => { await f.page.locator('.crosshair').waitFor(); await f.page.mouse.click(180, 320); };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. In the app with keys: the engine runs on the phone
  {
    const f = await open();
    await f.page.waitForTimeout(400);
    await scan(f);
    const card = f.page.locator('.card').first(); await card.waitFor({ timeout: 15000 });
    // the name shows while the price is still being found
    let named = null;
    for (let i = 0; i < 150 && !named; i++) { const p = await card.getAttribute('data-phase'), txt = await card.innerText().catch(() => ''); if (/에어팟 프로 2세대/.test(txt)) named = { phase: p, txt }; else await f.page.waitForTimeout(40); }
    assert.ok(named, 'the card shows Lens\'s name');
    await f.page.locator('.card[data-phase="complete"]').waitFor({ timeout: 20000 });
    const done = await f.page.locator('.card[data-phase="complete"]').innerText();
    assert.match(done, /289,000/, 'the price the shop page confirmed: ' + done.replace(/\s+/g, ' '));
    if (shots) await f.page.screenshot({ path: shots + '/local-engine-scan.png' });
    assert.ok(named.phase !== 'complete' || !/289,000/.test(named.txt), 'the name came before the price');
    assert.ok(f.workers.some(u => /engine-local\/worker\.js/.test(u)), 'the engine ran in a Web Worker: ' + f.workers.join(','));
    assert.deepEqual(f.calls.engine, [], 'no engine request left the page for a server');
    assert.equal(f.calls.segment.length, 0, 'no SAM server in the app: the box around the tap');
    const seen = await f.page.evaluate(() => globalThis.__outsideSeen.map(s => ({ host: s.host, path: s.path, auth: s.hasAuth })));
    for (const h of ['serpapi.com', 'api.openai.com', 'www.11st.co.kr']) assert.ok(seen.some(s => s.host === h), 'went out through the bridge to ' + h);
    assert.ok(seen.filter(s => s.host !== 'api.openai.com').every(s => !s.auth), 'the model key goes to the model provider only');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 1b. Shelf mode in the app (iPhone bridge, then Android's): every tag on the shelf read by the phone's engine (one plain answer,
  //     no stream through the bridge), listed by unit price; nothing goes to a server
  for (const android of [false, true]) {
    const f = await open({ android });
    await f.page.waitForTimeout(400);
    await f.page.getByRole('button', { name: /스캔 모드: 타겟 모드/ }).click();
    await f.page.locator('.shelf-row').nth(3).waitFor({ timeout: 30000 });
    const names = await f.page.locator('.shelf-row .shelf-name strong').allInnerTexts();
    assert.ok(names.some(n => /진라면/.test(n)) && names.length >= 4, 'the shelf rows show (' + (android ? 'Android' : 'iPhone') + '): ' + names.join(', '));
    const prices = await f.page.locator('.shelf-row .shelf-price b').allInnerTexts();
    assert.ok(prices.some(p => /3,980/.test(p)), 'with their tag prices: ' + prices.join(', '));
    if (shots) await f.page.screenshot({ path: shots + `/local-engine-shelf-${android ? 'android' : 'ios'}.png` });
    const shelfCalls = await f.page.evaluate(() => globalThis.__outsideSeen.filter(s => s.path === 'shelf'));
    assert.ok(shelfCalls.length >= 1 && shelfCalls.every(c => !c.stream), 'the in-app engine asks for one plain answer (no stream through the bridge)');
    assert.deepEqual(f.calls.engine.filter(p => p === '/api/observe'), [], 'no shelf read went to a server');
    assert.ok(await f.page.evaluate(() => window.__bridgeCalls) > 0, 'through the ' + (android ? 'Android' : 'iPhone') + ' bridge');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2. ?engine=server: the server path, even in the app
  {
    const f = await open({ query: '?engine=server' });
    await f.page.waitForTimeout(400); await scan(f);
    for (let i = 0; i < 100 && !f.calls.engine.includes('/api/research') && !f.calls.engine.includes('/api/jobs'); i++) await f.page.waitForTimeout(50);
    assert.ok(f.calls.engine.some(p => p === '/api/research' || p === '/api/jobs'), 'the research went to the server: ' + f.calls.engine.join(','));
    assert.equal(await f.page.evaluate(() => window.__bridgeCalls), 0, 'nothing through the phone engine');
    await f.page.evaluate(() => localStorage.removeItem('howmuch-engine'));
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 3. A static copy of the web app with no engine behind it
  {
    const f = await open({ bridge: false, staticSite: true });
    const note = f.page.locator('.engine-none'); await note.waitFor({ timeout: 8000 });
    assert.match(await note.innerText(), /npm run demo/);
    if (shots) await f.page.screenshot({ path: shots + '/local-engine-none.png' });
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }
  console.log('local engine browser checks passed');
} finally { await browser?.close(); await server.close(); }
