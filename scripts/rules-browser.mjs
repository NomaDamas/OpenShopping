// Run with node scripts/rules-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// "내 규칙" (my rules) in a real Chromium tab, providers stubbed:
//  1. a rule said in the ask bar ("나 땅콩 알레르기 있어") is saved without asking the agent; Settings → 내 규칙 shows it, a chip adds 우유.
//  2. scanning a product whose label read lists 땅콩: the card says 주의 · 땅콩 포함; the detail explains each rule and the price.
//  3. no rules, store tag ₩12,300 vs verified online ₩10,000: 비쌈 · 온라인보다 2,300원 비쌈.
//  4. an ingredient rule, ingredients not read: the card offers 성분표 찍기, which opens the ingredients scan.
//  5. shelf mode: the row whose name breaks a rule is marked; comparing rows adds a "내 규칙" row to the table.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { sanitizeShelf, buildMultiCompare } from '../server/decide.mjs';
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-rules', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const now = () => new Date().toISOString();
const offer = (id, price, title = 'Crunch 120g') => ({ id, title, url: `https://shop-${id}.example.org/p/${id}`, merchant: `shop-${id}.example.org`, condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 });
const research = (model, price) => { const o = offer('a', price); return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: model, brand: 'Test', model, confidence: .9, category: 'food' }],
  identity: { brand: 'Test', model, category: 'food', brandEvidence: ['label'], modelEvidence: ['label'] }, offers: [o], lowest: o.id, highest: o.id,
  representative: { min: price, median: price, max: price, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'] }; };
const label = extra => ({ hasLabel: true, modelHint: 'Peanut Crunch', key: 'peanut crunch', storePrice: 12300, sizeText: '120g', origin: '', grade: '', ingredients: '', nutrition: {}, hasIngredients: false, ingredientsNeeded: false, category: 'food', subcategory: '과자', observedAt: now(), ...extra });

async function open({ rules = null, labelRead, shelf = null, model = 'Peanut Crunch' }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(r => {
    localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', 'ko'); localStorage.setItem('howmuch-region', 'KR');
    if (r && !localStorage.getItem('howmuch-my-rules')) localStorage.setItem('howmuch-my-rules', JSON.stringify(r));
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); let k = 0;
    setInterval(() => { k++; g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); g.fillStyle = '#111'; g.font = 'bold 14px sans-serif'; g.fillText('땅콩 ' + (k % 30), 130, 300); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  }, rules);
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: r.request().method() === 'GET' ? 200 : 501, json: { enabled: false } }));   // never a real star
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  const sel = { x: .25, y: .33, width: .2, height: .2, kind: 'product', polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  // The store price of a + scan comes from the shelf tag matched by its text (src/lib/price-tag.js): here the engine read it in
  // the frame (web path), the label read's own price is no longer used for it.
  const tag = labelRead?.storePrice ? { source: 'server', count: 1, ms: 900, matched: 0, list: [{ text: `${model} 120g ${labelRead.storePrice.toLocaleString('en-US')}원`, price: labelRead.storePrice, box: { x: .25, y: .56, width: .2, height: .06 } }] } : null;
  await ctx.route('**/api/research', r => r.fulfill({ json: { ...research(model, 10000), ...(tag ? { tags: tag } : {}) } }));
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ offers: [] }) + '\n' + JSON.stringify({ done: true }) + '\n' }));
  const observe = [];
  await ctx.route('**/api/observe', r => { const b = r.request().postDataJSON(); observe.push(b.mode);
    if (b.mode === 'shelf') return r.fulfill({ json: shelf || { aisle: '', items: [] } });
    if (b.mode === 'label' || b.mode === 'ingredients') return r.fulfill({ json: labelRead || { hasLabel: false } });
    return r.fulfill({ json: { aisle: '', items: [] } }); });
  const decide = [];
  await ctx.route('**/api/decide', r => { const b = r.request().postDataJSON(); decide.push(b);
    if (b.compareIds) return r.fulfill({ json: buildMultiCompare(b.compareIds.map(id => b.history.find(h => h.id === id)), '', true, { currency: 'KRW', lang: 'ko', priceBasis: 'store' }) });
    return r.abort(); });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.crosshair').waitFor();
  return { ctx, page, errors, decide, observe };
}
const scan = async page => { await page.mouse.click(180, 320); await page.locator('.card[data-phase="complete"]').waitFor(); };
const text = async (page, selector) => (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ').trim();
const ask = async (page, q) => { await page.locator('.ask-input').fill(q); await page.locator('.ask-send').click(); };

try {
  await server.listen(); browser = await chromium.launch();

  // 1 + 2. Say a rule, see it in Settings, add one by chip; scan a product whose label lists 땅콩 → 주의
  {
    const { ctx, page, errors, decide } = await open({ labelRead: label({ ingredients: '밀가루(밀:미국산), 설탕, 땅콩(국산), 식물성유지, 정제소금', hasIngredients: true }) });
    await ask(page, '나 땅콩 알레르기 있어');
    await page.waitForFunction(() => document.querySelector('.hint')?.textContent?.includes('내 규칙에 추가했어요: 땅콩'));
    assert.equal(decide.length, 0, 'a rules command never goes to the agent');
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('howmuch-my-rules'))).avoid, ['peanut'], 'saved on the phone');
    await page.getByRole('button', { name: '설정' }).click();
    await page.locator('.row[data-row="rules"]').click();
    await page.locator('h2', { hasText: '내 규칙' }).waitFor();
    assert.equal(await page.locator('.rule-chips .site-chip', { hasText: '땅콩' }).getAttribute('aria-pressed'), 'true', 'the spoken rule shows in Settings');
    await page.locator('.rule-chips .site-chip', { hasText: '우유' }).click();
    assert.equal(await page.locator('.rule-chips .site-chip', { hasText: '우유' }).getAttribute('aria-pressed'), 'true');
    if (shots) await page.screenshot({ path: shots + '/rules-1-settings.png' });
    await page.keyboard.press('Escape');
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('howmuch-my-rules'))).avoid, ['peanut', 'milk']);
    await scan(page);
    await page.locator('.card .card-verdict[data-verdict="caution"]').waitFor({ timeout: 8000 });
    assert.equal(await text(page, '.card .card-verdict'), '주의 땅콩 포함', 'the card: caution with the reason');
    if (shots) await page.screenshot({ path: shots + '/rules-2-card-caution.png' });
    await page.locator('.card .card-main').click(); await page.locator('.dt-rules').waitFor();
    const lines = await page.locator('.dt-rules .rule-line').allInnerTexts();
    assert.ok(lines.some(l => /땅콩 — 들어 있어요/.test(l)), 'detail: 땅콩 found: ' + lines.join(' | '));
    assert.ok(lines.some(l => /우유 — 성분표에 없어요/.test(l)), 'detail: 우유 not in the ingredients');
    assert.ok(lines.some(l => /온라인 최저 10,000원보다 2,300원 비싸요 \(\+23%\)/.test(l)), 'detail: the price line');
    if (shots) await page.screenshot({ path: shots + '/rules-3-detail.png' });
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 3. No rules: the store tag is ≥ 15 % above the verified online lowest → 비쌈 with the gap
  {
    const { ctx, page, errors } = await open({ labelRead: label({}) });
    await scan(page);
    await page.locator('.card .card-verdict[data-verdict="overpriced"]').waitFor({ timeout: 8000 });
    assert.equal(await text(page, '.card .card-verdict'), '비쌈 온라인보다 2,300원 비쌈');
    assert.equal(await page.locator('.card-rules').count(), 0, 'no rule asks for the ingredients');
    if (shots) await page.screenshot({ path: shots + '/rules-4-overpriced.png' });
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 4. An ingredient rule, the ingredients were not read: no rule verdict, the card offers the ingredients scan
  {
    const { ctx, page, errors, observe } = await open({ rules: { avoid: ['peanut'] }, model: 'Rice Crunch', labelRead: label({ storePrice: 10500, modelHint: 'Rice Crunch', key: 'rice crunch' }) });
    await scan(page);
    await page.locator('.card-rules').waitFor({ timeout: 8000 });
    assert.equal(await page.locator('.card .card-verdict').count(), 0, 'unknown: no verdict (₩10,500 vs ₩10,000 is a fair price)');
    if (shots) await page.screenshot({ path: shots + '/rules-5-scan-offer.png' });
    await page.locator('.card-rules button', { hasText: '성분표 찍기' }).click();
    await page.getByRole('button', { name: '취소' }).waitFor();
    assert.match(await text(page, '.hint'), /성분표/, 'the ingredients scan opened');
    for (let i = 0; i < 60 && !observe.includes('ingredients'); i++) await page.waitForTimeout(100);
    await page.getByRole('button', { name: '취소' }).click().catch(() => {});
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 5. Shelf: the row whose name breaks a rule is marked; a comparison gets a "내 규칙" row
  {
    const shelfOut = sanitizeShelf({ aisle: '과자', people: false, items: [
      { name: '허니 땅콩 스낵', category: 'food', storePrice: 2500, sizeText: '120g', box: { x: .05, y: .3, width: .2, height: .25 } },
      { name: '쌀과자 오리지널', category: 'food', storePrice: 2200, sizeText: '100g', box: { x: .3, y: .3, width: .2, height: .25 } },
      { name: '감자칩 소금맛', category: 'food', storePrice: 1900, sizeText: '60g', box: { x: .55, y: .3, width: .2, height: .25 } }] }, { currency: 'KRW', lang: 'ko', region: 'KR' });
    const { ctx, page, errors } = await open({ rules: { avoid: ['peanut'] }, shelf: shelfOut });
    await page.getByRole('button', { name: /스캔 모드: 타겟 모드/ }).click();
    await page.locator('.shelf-row').nth(2).waitFor({ timeout: 15000 });
    const bad = page.locator('.shelf-row.rule-bad');
    assert.equal(await bad.count(), 1, 'one row breaks a rule');
    assert.match(await bad.innerText(), /허니 땅콩 스낵[\s\S]*주의[\s\S]*땅콩 포함/);
    if (shots) await page.screenshot({ path: shots + '/rules-6-shelf.png' });
    await page.locator('.shelf-row', { hasText: '허니 땅콩 스낵' }).click();
    await page.locator('.shelf-row', { hasText: '쌀과자' }).click();
    await page.getByRole('button', { name: /선택한 2개 비교|2개 비교/ }).click();
    await page.locator('.compare-card').waitFor();
    await page.locator('.cmp-lab[data-row="rules"]').waitFor();
    const cells = await page.locator('.cmp-td[data-row="rules"]').allInnerTexts();
    assert.ok(cells.some(c => /주의[\s\S]*땅콩 포함/.test(c)), 'the compare table: a "내 규칙" row: ' + cells.join(' | '));
    if (shots) await page.screenshot({ path: shots + '/rules-7-compare.png' });
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  console.log('rules browser checks passed');
} finally {
  await browser?.close(); await server.close();
}
