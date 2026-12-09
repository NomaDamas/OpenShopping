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
  await ctx.close();
  console.log('PASS: shelf read → list by unit price → offline pick → compare top 3 at store prices');

  // 2. The web link's path end to end: the page → the gateway (server/analyze.mjs, as on Cloud Run) → the engine in the same
  //    process (createAgentServer + createEngine) → xAI Grok only, faked as api.x.ai behaves: it refuses OpenAI-only options
  //    (a reasoning effort on a non-reasoning model, search_context_size) and streams the shelf lines as server-sent events.
  {
    const http = await import('node:http'), { mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'howmuch-shelf-')); Object.assign(process.env, { HOWMUCH_DATA_DIR: dir, HOWMUCH_AUTH_DB: join(dir, 'auth.sqlite'), HOWMUCH_PAIRING_FILE: join(dir, 'pairing.json'), HOWMUCH_METRICS: 'off' });
    const { createEngine } = await import('../engine/agent/engine.mjs'), { core } = await import('../engine/core.mjs'), { compatFetch } = await import('../engine/platform/provider-compat.mjs');
    const { createAgentServer } = await import('../server/agent-runtime.mjs');
    const SHELF = ['aisle|치약·구강|no|mart', '2080 진지발리스 치약|애경|4900|120g|||8801046000001|0.05,0.3,0.15,0.25|household|치약', '페리오 토탈7 치약|LG생활건강|5900|150g||1+1||0.22,0.3,0.15,0.25|household|치약',
      '메디안 잇몸 치약|아모레퍼시픽|3500|100g||||0.39,0.3,0.15,0.25|household|치약', '죽염 치약 대용량|LG생활건강|9900|300g||||0.73,0.3,0.15,0.25|household|치약'];
    const xaiSeen = [], OPTIONS = new Set(['model', 'input', 'stream', 'max_output_tokens', 'reasoning', 'tools', 'include', 'max_tool_calls', 'temperature', 'text', 'tool_choice', 'store']);
    const xai = async (url, init = {}) => {
      if (!String(url).startsWith('https://api.x.ai/v1/responses')) return new Response('not found', { status: 404 });
      const b = JSON.parse(init.body); xaiSeen.push(b);
      const refuse = m => new Response(JSON.stringify({ code: 'Client specified an invalid argument', error: m }), { status: 400, headers: { 'content-type': 'application/json' } });
      if (/non-reasoning/.test(b.model) && ('reasoning' in b || 'reasoning_effort' in b)) return refuse('Model does not support reasoning');
      if ((b.tools || []).some(t => 'search_context_size' in t)) return refuse('search_context_size is not supported');
      const extra = Object.keys(b).filter(k => !OPTIONS.has(k)); if (extra.length) return refuse('unknown: ' + extra.join(','));
      if (!/store shelf/.test(b.input?.[0]?.content?.[0]?.text || '')) return refuse('unexpected call');
      if (!b.stream) return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: SHELF.join('\n') + '\n' }] }] }), { headers: { 'content-type': 'application/json' } });
      const enc = new TextEncoder();
      return new Response(new ReadableStream({ async start(c) { for (const l of SHELF) { c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: l + '\n' })}\n\n`)); await new Promise(r => setTimeout(r, 60)); } c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.completed' })}\n\n`)); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    };
    const engineEnv = { VLM_BASE_URL: 'https://api.x.ai/v1', VLM_API_KEY: 'xai-shelf-test', VLM_MODEL: 'grok-4-fast-non-reasoning' };
    const engine = createEngine({ core, env: engineEnv, fetchImpl: compatFetch(xai) });
    const agent = createAgentServer(engine.research, { telemetry: null, observe: engine.observe, decide: engine.decide, sellers: engine.sellers });
    await new Promise(r => agent.listen(0, '127.0.0.1', r));
    process.env.OBSERVE_AGENT_ENDPOINT = `http://127.0.0.1:${agent.address().port}/agent/observe`;
    const { gateway } = await import('../server/analyze.mjs');
    const gw = http.createServer(gateway({ publicHost: '127.0.0.1', agentOrigin: '' }).host); await new Promise(r => gw.listen(0, '127.0.0.1', r));
    const ctx2 = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, deviceScaleFactor: 2 });
    await ctx2.addInitScript(() => { localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
      const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); let k = 0; setInterval(() => { k++; g.fillStyle = '#7a8a96'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 5; i++) { g.fillStyle = ['#c0392b', '#2e86de', '#27ae60', '#f39c12', '#8e44ad'][i]; g.fillRect(20 + i * 90, 200, 70, 140); g.fillStyle = '#fff'; g.fillRect(20 + i * 90, 360, 70, 30); g.fillStyle = '#111'; g.font = 'bold 13px sans-serif'; g.fillText('4,900', 26 + i * 90, 380); } }, 100);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) }); });
    for (const r of ['**/agent/segment', '**/agent/track', '**/api/memory/sync', '**/api/research', '**/api/sellers']) await ctx2.route(r, x => x.fulfill({ json: {} }));
    await ctx2.route('**/api/byok/status', r => r.fulfill({ json: { required: false, customBase: false } }));
    const sent = [];
    await ctx2.route('**/api/observe', async r => { const body = r.request().postData(); sent.push(JSON.parse(body)); const res = await fetch(`http://127.0.0.1:${gw.address().port}/api/observe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }); return r.fulfill({ status: res.status, json: await res.json() }); });
    const page2 = await ctx2.newPage(), errors = []; page2.on('pageerror', e => errors.push(e.message));
    await page2.goto(server.resolvedUrls.local[0]); await page2.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    await page2.getByRole('button', { name: /스캔 모드: 타겟 모드/ }).click();
    await page2.locator('.shelf-row').nth(3).waitFor({ timeout: 20000 }); await page2.waitForTimeout(300);
    const rows = await page2.locator('.shelf-row .shelf-name strong').allInnerTexts();
    assert.deepEqual(rows.slice(0, 2), ['죽염 치약 대용량', '메디안 잇몸 치약'], 'the gateway → engine → xAI read lists by unit price: ' + rows.join(', '));
    assert.ok(sent.every(b => b.mode === 'shelf'));
    assert.ok(xaiSeen.length >= 1 && xaiSeen.every(b => b.stream === true && !('reasoning' in b)), 'the server engine streams from xAI with no option xAI refuses');
    await shot(page2, '5-shelf-web-xai.png');
    assert.deepEqual(errors, []);
    await ctx2.close(); gw.close(); agent.close();
    console.log('PASS: shelf on the web path — gateway → in-process engine → xAI (streamed, xAI-safe options)');
  }
} finally { await browser.close(); await server.close(); }
