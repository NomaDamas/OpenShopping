// Shelf price tags on a + scan, in a real Chromium tab (phone size): src/lib/price-tag.js + src/lib/scan-tags.js + the card.
//  iPhone app (the phone's own text reader faked over the whole frame):
//   1. one tag below: the request carries the phone's tags, a small Lens picture (product + tag) and Lens's text query; the
//      camera shows an amber outline on the tag that merges into the box (≤ 600 ms); the card reads "매장 … · 온라인 …"
//   2. a tag above: matched the same way
//   3. three tags: the right one by its text (매운맛), not the one right under the product (신라면)
//   4. ambiguous (the same text above and below, equally near): no store price at all
//  Web browser (no text reader): the request carries the downscaled frame (≤ 1024 px) and the product-only Lens picture; the
//   server-read tags arrive AFTER the name; the store price lands on the card with an amber outline on its thumbnail.
//  research_completed carries name_ms, first_price_ms, lens_bytes / lens_union / lens_q, tag_source / tag_count / tag_matched /
//  tag_ms, store_price_shown, name_corrected_by_tag.
// Usage: node scripts/price-tag-browser.mjs   (HOWMUCH_SHOTS=dir saves screenshots)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
process.env.VITE_POSTHOG_KEY = 'phc_price_tag_test'; process.env.VITE_POSTHOG_HOST = 'https://ph.test';
const { createServer } = await import('vite');
const shots = process.env.HOWMUCH_SHOTS;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
const PRODUCT = { x: .35, y: .3, width: .3, height: .36 };   // the product's box in the frame (the segmenter's answer)
const now = () => new Date().toISOString();
const NAME = '오뚜기 진라면 매운맛 120g 5개';

// The research stub streams like the gateway: the name, (web) the server-read tags later, then the answer.
let plan = null; const bodies = [];
const result = () => { const o = { id: 'a', title: NAME, url: 'https://shop.example.org/p/1', merchant: 'shop.example.org', condition: 'new', availability: 'in_stock', price: 3450, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 };
  return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: NAME, brand: '오뚜기', model: '진라면 매운맛 120g 5개', confidence: .9, category: 'food' }], identity: { brand: '오뚜기', model: '진라면 매운맛 120g 5개', category: 'food' },
    offers: [o], lowest: 'a', highest: 'a', representative: { min: 3450, median: 3450, max: 3450, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'], ...(plan?.resultTags ? { tags: plan.resultTags } : {}) }; };
const stub = { name: 'research-stub', configureServer(server) {
  server.middlewares.use('/api/research', (req, res) => {
    let raw = ''; req.on('data', c => { raw += c; }); req.on('end', async () => {
      let b = {}; try { b = JSON.parse(raw); } catch { /* none */ } bodies.push({ body: b, at: Date.now() });
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      const send = e => res.write(JSON.stringify(e) + '\n'), sleep = ms => new Promise(r => setTimeout(r, ms));
      send({ phase: 'identifying' }); await sleep(250);
      send({ phase: 'researching', candidate: { name: NAME, confidence: .5 } });
      if (plan?.serverTags) { await sleep(plan.tagDelay || 900); send({ phase: 'tags', source: 'server', tags: plan.serverTags, matched: plan.serverMatched ?? -1, ms: 1150 }); }
      await sleep(plan?.resultDelay ?? 300); send({ result: result() }); res.end();
    });
  });
} };
const server = await createServer({ plugins: [stub], cacheDir: 'node_modules/.vite-howmuch-price-tag', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;

// Frame 480×720: the product (a red pack with its name) and white shelf tags, drawn where the lines below say they are.
const drawFrame = tagBoxes => {
  const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
  const draw = () => { g.fillStyle = '#5b6470'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c0392b'; g.fillRect(.35 * 480, .3 * 720, .3 * 480, .36 * 720); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText('진라면', .4 * 480, .4 * 720);
    for (const t of tagBoxes) { g.fillStyle = '#fffbe8'; g.fillRect(t.x * 480, t.y * 720, t.w * 480, t.h * 720); g.fillStyle = '#111'; g.font = '11px sans-serif'; g.fillText(t.t1, t.x * 480 + 4, t.y * 720 + 14); g.font = 'bold 16px sans-serif'; g.fillText(t.t2, t.x * 480 + 4, t.y * 720 + 34); } };
  draw(); setInterval(draw, 100); Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
};
/** A tag as the phone reads it: two lines (name, price) in frame coordinates. */
const tagAt = (x, y, name, price) => ({ box: { x, y, w: .28, h: .085 }, lines: [{ t: name, x: x + .01, y: y + .005, w: .25, h: .025 }, { t: price, x: x + .01, y: y + .035, w: .15, h: .04 }] });

async function open({ ocrTags = null, drawn = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul' });
  const boxes = [...(ocrTags || []), ...drawn].map(t => ({ ...t.box, t1: t.lines[0].t, t2: t.lines[1].t }));
  await ctx.addInitScript(([boxes, lines, product]) => {
    localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR'); localStorage.setItem('howmuch-starred', '1');
    window.__snapLog = [];
    addEventListener('DOMContentLoaded', () => new MutationObserver(() => { const f = document.querySelector('.snap-frame'); window.__snapLog.push({ t: performance.now(), frame: Boolean(f), cls: f?.className || '', tag: Boolean(document.querySelector('.snap-tag')) }); }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }));
    if (lines) {
      const pack = [{ t: '진라면', x: product.x + .05, y: product.y + .08, w: .15, h: .04 }, { t: '매운맛', x: product.x + .05, y: product.y + .14, w: .1, h: .03 }];
      window.webkit = { messageHandlers: { ocr: { postMessage: async b => b.mode === 'frame' ? { ok: true, lines: [...pack, ...lines], ms: 40 } : b.mode === 'lines' ? { ok: true, lines: pack.map(l => ({ ...l, x: .1, y: l.y })), barcodes: [], ms: 20 } : { ok: true, chars: 9 } } } };
    }
  }, [boxes, ocrTags ? ocrTags.flatMap(t => t.lines) : null, PRODUCT]);
  await ctx.addInitScript(`(${drawFrame.toString()})(${JSON.stringify(boxes)})`);
  const events = [];
  await ctx.route('https://ph.test/**', r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS }); try { events.push(...JSON.parse(r.request().postData() || '{}').batch); } catch { /* not a batch */ } return r.fulfill({ status: 200, headers: CORS, json: { status: 1 } }); });
  await ctx.route('**/api/byok/status', r => r.fulfill({ json: { required: false, customBase: false } }));
  await ctx.route('**/api/experiment', r => r.fulfill({ status: 404, json: {} }));
  await ctx.route('**/api/auth/**', r => r.fulfill({ status: 401, json: { error: 'not_logged_in' } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  const sel = { ...PRODUCT, kind: 'product', polygon: [{ x: .35, y: .3 }, { x: .65, y: .3 }, { x: .65, y: .66 }, { x: .35, y: .66 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: r.request().postDataJSON()?.mode === 'label' ? { hasLabel: true, modelHint: '진라면', storePrice: 9990, guidance: '' } : { aisle: '', items: [] } }));
  await ctx.route('**/api/decide', r => r.abort());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await page.waitForTimeout(500);
  return { ctx, page, errors, events };
}
const scan = async f => { await f.page.locator('.crosshair').waitFor(); bodies.length = 0; await f.page.mouse.click(195, 380); };
const cardText = f => f.page.locator('.card').first().innerText().catch(() => '');
const doneCard = async f => { await f.page.locator('.card[data-phase="complete"]').waitFor({ timeout: 15000 }); await f.page.waitForTimeout(150); return (await cardText(f)).replace(/\s+/g, ' '); };
const completed = async f => { for (let i = 0; i < 80; i++) { const e = f.events.find(x => x.event === 'research_completed'); if (e) return e.properties; await f.page.waitForTimeout(250); } return null; };
const bytes = u => { const m = /^data:[^;]+;base64,(.*)$/.exec(u || ''); return m ? Buffer.from(m[1], 'base64').length : 0; };
const jpegSize = url => { const b = Buffer.from(String(url).split(',')[1] || '', 'base64'); for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + len; } return null; };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. iPhone: one tag below
  {
    plan = {};
    const f = await open({ ocrTags: [tagAt(.36, .7, '오뚜기 진라면 매운맛 120g 5입', '3,980원')] });
    await scan(f);
    for (let i = 0; i < 100 && !bodies.length; i++) await f.page.waitForTimeout(30);
    const b = bodies[0].body;
    assert.equal(b.tags?.length, 1, 'the phone\'s tag goes with the request'); assert.equal(b.tags[0].price, 3980); assert.ok(Number.isFinite(b.tagMs));
    assert.equal(b.tagFrameDataUrl, undefined, 'the phone read the tags: no frame for the server');
    assert.ok(b.lensDataUrl && bytes(b.lensDataUrl) <= 160 * 1024, 'a small Lens picture: ' + bytes(b.lensDataUrl));
    const ls = jpegSize(b.lensDataUrl); assert.ok(ls && Math.max(ls.w, ls.h) <= 1024 && ls.h > ls.w * 1.2, 'product + tag (taller than the product alone): ' + JSON.stringify(ls));
    assert.equal(b.lensQ, '오뚜기 진라면 매운맛 120g 5입', 'Lens\'s text query: the tag\'s words');
    await f.page.waitForTimeout(900);
    const log = await f.page.evaluate(() => window.__snapLog);
    assert.ok(log.some(x => x.tag), 'an amber outline on the tag in the camera view');
    const on = log.filter(x => x.frame), t0 = on[0]?.t, t1 = log.find(x => x.t > t0 && !x.frame)?.t;
    assert.ok(t0 && t1 && t1 - t0 <= 680, 'the whole animation within ~600 ms: ' + Math.round(t1 - t0));
    assert.ok(log.some(x => /merge/.test(x.cls)), 'the tag and the box merge into one');
    const txt = await doneCard(f);
    assert.match(txt, /매장 ₩3,980 · 온라인 ₩3,450/, 'store and online price on the card: ' + txt);
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-1-below.png' });
    const p = await completed(f);
    assert.ok(p, 'research_completed sent');
    assert.equal(p.tag_source, 'device'); assert.equal(p.tag_count, 1); assert.equal(p.tag_matched, true); assert.equal(p.store_price_shown, true);
    assert.equal(p.lens_union, true); assert.equal(p.lens_q, true); assert.ok(p.lens_bytes > 0 && p.lens_bytes <= 160 * 1024);
    assert.ok(p.name_ms > 0 && p.first_price_ms >= p.name_ms, 'name_ms / first_price_ms: ' + p.name_ms + ' / ' + p.first_price_ms); assert.ok(Number.isFinite(p.tag_ms)); assert.equal(p.name_corrected_by_tag, false);
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2. iPhone: a tag above
  {
    plan = {};
    const f = await open({ ocrTags: [tagAt(.36, .17, '오뚜기 진라면 매운맛 5입', '판매가 3,980원')] });
    await scan(f);
    const txt = await doneCard(f);
    assert.match(txt, /매장 ₩3,980/, 'the tag above is this product\'s: ' + txt);
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-2-above.png' });
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 3. iPhone: three tags, the right one by its text (not the one right under the product)
  {
    plan = {};
    const f = await open({ ocrTags: [tagAt(.36, .7, '농심 신라면 120g 5입', '4,150원'), tagAt(.03, .7, '오뚜기 진라면 순한맛 5입', '3,880원'), tagAt(.69, .7, '오뚜기 진라면 매운맛 5입', '3,980원')] });
    await scan(f);
    for (let i = 0; i < 100 && !bodies.length; i++) await f.page.waitForTimeout(30);
    assert.equal(bodies[0].body.tags.length, 3);
    const txt = await doneCard(f);
    assert.match(txt, /매장 ₩3,980/, 'the 매운맛 tag: ' + txt); assert.doesNotMatch(txt, /4,150|3,880/);
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-3-three.png' });
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 4. iPhone: ambiguous — the same words above and below, equally near: no store price
  {
    plan = {};
    const f = await open({ ocrTags: [tagAt(.36, .69, '오뚜기 진라면 매운맛 5입', '3,980원'), tagAt(.36, .185, '오뚜기 진라면 매운맛 5입', '4,280원')] });
    await scan(f);
    for (let i = 0; i < 100 && !bodies.length; i++) await f.page.waitForTimeout(30);
    assert.equal(bodies[0].body.lensQ, undefined, 'no text query without a confident match');
    const txt = await doneCard(f);
    assert.doesNotMatch(txt, /매장/, 'no store price: ' + txt); assert.doesNotMatch(txt, /9,990/, 'never the label read\'s guess'); assert.match(txt, /₩3,450/);
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-4-ambiguous.png' });
    const p = await completed(f); assert.equal(p.tag_matched, false); assert.equal(p.store_price_shown, false); assert.equal(p.tag_count, 2);
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 5. Web browser: the server reads the tags; they arrive after the name
  {
    const serverTags = [{ text: '농심 신라면 5입 4,150원', price: 4150, box: { x: .03, y: .7, width: .28, height: .085 } }, { text: '오뚜기 진라면 매운맛 120g 5입 3,980원', price: 3980, box: { x: .36, y: .7, width: .28, height: .085 } }];
    plan = { serverTags, serverMatched: 1, tagDelay: 1100, resultDelay: 900 };
    const f = await open({ drawn: [tagAt(.03, .7, '농심 신라면 5입', '4,150원'), tagAt(.36, .7, '오뚜기 진라면 매운맛 120g 5입', '3,980원')] });
    await scan(f);
    for (let i = 0; i < 100 && !bodies.length; i++) await f.page.waitForTimeout(30);
    const b = bodies[0].body;
    assert.equal(b.tags, undefined); const fs = jpegSize(b.tagFrameDataUrl); assert.ok(fs && Math.max(fs.w, fs.h) <= 1024, 'the downscaled frame for the server: ' + JSON.stringify(fs));
    const ls = jpegSize(b.lensDataUrl); assert.ok(bytes(b.lensDataUrl) <= 160 * 1024 && ls && Math.abs(ls.h - PRODUCT.height * 720) < 6 && Math.abs(ls.w - PRODUCT.width * 480) < 6, 'the product-only Lens picture: ' + JSON.stringify(ls)); assert.equal(b.lensQ, undefined);
    // the name first, the store price later
    let named = null, priced = null; const t0 = Date.now();
    for (let i = 0; i < 200 && !priced; i++) { const txt = await cardText(f); if (!named && /진라면/.test(txt)) named = { at: Date.now() - t0, txt }; if (/₩3,980/.test(txt)) priced = { at: Date.now() - t0, txt }; await f.page.waitForTimeout(25); }
    assert.ok(named && priced && named.at < priced.at, 'the name shows before the server-read tag: ' + JSON.stringify({ named: named?.at, priced: priced?.at }));
    assert.doesNotMatch(named.txt, /3,980/);
    await f.page.locator('.card .card-tagthumb .tag-ring').waitFor({ timeout: 5000 });
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-5-web-ring.png' });
    const txt = await doneCard(f);
    assert.match(txt, /매장 ₩3,980 · 온라인 ₩3,450/, 'web: ' + txt);
    const log = await f.page.evaluate(() => window.__snapLog); assert.ok(!log.some(x => x.tag), 'no tag on the camera view on the web (known only later)');
    const p = await completed(f);
    assert.equal(p.tag_source, 'server'); assert.equal(p.tag_count, 2); assert.equal(p.tag_matched, true); assert.equal(p.tag_ms, 1150); assert.equal(p.store_price_shown, true); assert.equal(p.lens_union, false); assert.equal(p.lens_q, false);
    if (shots) await f.page.screenshot({ path: shots + '/price-tag-5-web-done.png' });
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 6. the sanity band: a matched tag far from the verified online price is not shown
  {
    plan = { serverTags: [{ text: '오뚜기 진라면 매운맛 120g 5입 39,800원', price: 39800, box: { x: .36, y: .7, width: .28, height: .085 } }], serverMatched: 0, tagDelay: 300, resultDelay: 300 };
    const f = await open({});
    await scan(f);
    const txt = await doneCard(f);
    assert.doesNotMatch(txt, /매장|39,800/, 'outside 0.3×–3× of the online price: not used: ' + txt);
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }
  console.log('PASS: price tags — one below, one above, three by text, ambiguous → none, web server-read tag after the name (thumbnail outline), sanity band, telemetry');
} finally { await browser?.close(); await server.close(); }
