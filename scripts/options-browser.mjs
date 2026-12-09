// Run with node scripts/options-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// Product options (lib/options.js) in a real Chromium tab, providers stubbed:
//  1. an offer unsure of its option with prices ≥ 10 % apart: the card shows the range, the detail shows chips; a tap sets the
//     price on the detail and the card (and what the compare / ask agent gets), can be changed again, and is remembered;
//     a typed command naming an option picks it without asking the agent; seller rows name their option.
//  2. the label size the card knows ("150g", typed here) picks the one option that fits, silently.
//  3. options under 10 % apart: the range only, no chips.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-options', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const now = () => new Date().toISOString();
const offer = (id, price, extra = {}) => ({ id, title: 'Test product ' + id, url: `https://shop-${id}.example.org/p/${id}`, merchant: `shop-${id}.example.org`, condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8, ...extra });
const research = (model, offers) => ({ status: 'complete', pricingMode: 'exact_model', candidates: [{ name: model, brand: 'Test', model, confidence: .9 }], identity: { brand: 'Test', model, brandEvidence: ['label'], modelEvidence: ['label'] }, offers, lowest: offers[0].id, highest: offers.at(-1).id, representative: { min: offers[0].price, median: offers[0].price, max: offers.at(-1).price, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: offers.length }, tools: ['agent_web_search'], startedAt: now(), completedAt: now() });

/** A fresh phone-sized page whose research answers `result` and whose seller search streams `sellers`. */
async function open(result, sellers = []) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    localStorage.setItem('howmuch-onboarded', '1');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  });
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: r.request().method() === 'GET' ? 200 : 501, json: { enabled: false } }));   // never a real star
  const sel = { x: .25, y: .33, width: .2, height: .2, kind: 'product', polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  await ctx.route('**/api/research', r => r.fulfill({ json: result }));
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ offers: sellers }) + '\n' + JSON.stringify({ done: true }) + '\n' }));
  const decide = [];
  await ctx.route('**/api/decide', r => { decide.push(r.request().postDataJSON()); return r.abort(); });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.crosshair').waitFor();
  await page.mouse.click(180, 320);
  await page.locator('.card[data-phase="complete"]').waitFor();
  return { ctx, page, errors, decide };
}
const text = async (page, selector) => (await page.locator(selector).first().innerText()).trim();
const openDetail = async page => { await page.locator('.card .card-main').click(); await page.locator('.dt-panel').waitFor(); };
const closeDetail = async page => { await page.keyboard.press('Escape'); await page.locator('.dt-panel').waitFor({ state: 'detached' }); };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. Chips: 1 pack ₩19,900 · 2 pack ₩29,900 (50 % apart)
  {
    const packs = [{ name: '1개', price: 19900 }, { name: '2개입', price: 29900 }];
    const { ctx, page, errors, decide } = await open(research('Option Gum', [offer('a', 19900, { optionUnsure: true, options: packs }), offer('b', 25000, { option: '2개입' })]),
      [offer('s1', 33000, { option: '3개입', seller: 'Seller One' })]);
    assert.equal(await text(page, '.card .card-price'), '₩19,900~29,900', 'the card shows the options’ range');
    assert.equal(await text(page, '.card .card-opt'), 'Price depends on the option');
    await openDetail(page);
    assert.equal(await text(page, '.dt-price'), '₩19,900~29,900');
    await page.locator('.dt-options').waitFor();
    assert.equal(await text(page, '.dt-options .dt-cap'), 'Choose an option');
    assert.equal(await page.locator('.dt-options .opt-chip').count(), 2, 'one chip per option');
    assert.match(await text(page, '.dt-options .opt-chip >> nth=1'), /2개입\s*₩29,900/, 'chip: name + price');
    if (shots) await page.screenshot({ path: shots + '/options-1-chips.png' });
    await page.locator('.opt-chip', { hasText: '2개입' }).click();
    await page.waitForFunction(() => document.querySelector('.dt-price')?.textContent === '₩29,900');
    assert.equal(await page.locator('.opt-chip', { hasText: '2개입' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await text(page, '.dt-opt'), 'Option: 2개입');
    const rows = await page.locator('.dt-res').allInnerTexts();
    assert.ok(rows.some(r => /Option: 2개입/.test(r) && /₩29,900/.test(r)), 'the priced row shows the picked option and its price: ' + rows.join(' | '));
    assert.ok(rows.some(r => /Option: 3개입/.test(r)), 'a seller offer with an option names it');
    assert.match(rows[0], /₩25,000/, 'rows rank by the price they show: the picked ₩29,900 goes below ₩25,000');
    if (shots) await page.screenshot({ path: shots + '/options-2-picked.png' });
    await closeDetail(page);
    assert.equal(await text(page, '.card .card-price'), '₩29,900', 'the card follows the pick');
    assert.equal(await text(page, '.card .card-opt'), 'Option: 2개입');
    const remembered = await page.evaluate(() => JSON.parse(localStorage.getItem('howmuch-option-picks') || '{}'));
    assert.ok(Object.values(remembered).some(v => v.name === '2개입'), 'the pick is remembered for this product');
    // can be changed again
    await openDetail(page);
    await page.locator('.opt-chip', { hasText: '1개' }).click();
    await page.waitForFunction(() => document.querySelector('.dt-price')?.textContent === '₩19,900');
    await closeDetail(page);
    assert.equal(await text(page, '.card .card-price'), '₩19,900');
    // a short command in the ask bar names an option: picked here, the agent is not asked
    await page.locator('.ask-input').fill('2개입으로');
    await page.locator('.ask-send').click();
    await page.waitForFunction(() => document.querySelector('.card .card-price')?.textContent === '₩29,900');
    assert.equal(decide.length, 0, 'an option command does not go to the agent');
    // a real question goes to the agent with the picked price (what the compare / pick agent works with)
    await page.locator('.ask-input').fill('is this a good deal?');
    await page.locator('.ask-send').click();
    for (let i = 0; i < 40 && !decide.length; i++) await page.waitForTimeout(100);
    const entry = decide[0]?.history?.find(h => String(h.id).startsWith('j-'));
    assert.equal(entry?.onlinePrice, 29900, 'compared by the picked option'); assert.equal(entry?.onlinePriceText, '₩29,900');
    // a request that names an option is still a request: it goes to the agent
    await page.locator('.ask-input').fill('2개입 추천해줘');
    await page.locator('.ask-send').click();
    for (let i = 0; i < 40 && decide.length < 2; i++) await page.waitForTimeout(100);
    assert.equal(decide.length, 2, '"2개입 추천해줘" goes to the agent');
    // the dock folded away: the card is not on screen, so "1개" is not an option command
    await page.locator('.dock-handle').waitFor();
    await page.locator('.dock-handle').click();
    await page.locator('.dock.collapsed').waitFor();
    await page.locator('.ask-input').fill('1개');
    await page.locator('.ask-send').click();
    for (let i = 0; i < 40 && decide.length < 3; i++) await page.waitForTimeout(100);
    assert.equal(decide.length, 3, 'with the dock folded the command goes to the agent');
    await page.locator('.card .card-price').waitFor();
    assert.equal(await text(page, '.card .card-price'), '₩29,900', 'the hidden card kept its pick');
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 2. Auto: the size the card knows picks the one option that fits
  {
    const { ctx, page, errors } = await open(research('Option Toothpaste', [offer('a', 6900, { optionUnsure: true, options: [{ name: '120g', price: 6900 }, { name: '150g', price: 7900 }] })]));
    assert.equal(await text(page, '.card .card-price'), '₩6,900~7,900');
    await openDetail(page);
    await page.getByRole('button', { name: 'Type info' }).click();
    await page.locator('.info-input').fill('150g');
    await page.getByRole('button', { name: 'Search with this' }).click();
    await page.waitForFunction(() => document.querySelector('.card .card-price')?.textContent === '₩7,900' || document.querySelector('.dt-price')?.textContent === '₩7,900', null, { timeout: 5000 });
    if (await page.locator('.dt-panel').count()) await closeDetail(page);
    assert.equal(await text(page, '.card .card-price'), '₩7,900', 'auto-picked from the size');
    assert.equal(await text(page, '.card .card-opt'), 'Option: 150g');
    if (shots) await page.screenshot({ path: shots + '/options-3-auto.png' });
    await openDetail(page);
    assert.equal(await text(page, '.dt-opt'), 'Option: 150g · picked automatically');
    assert.equal(await page.locator('.opt-chip', { hasText: '150g' }).getAttribute('aria-pressed'), 'true', 'the auto pick can still be changed');
    await closeDetail(page);
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 3. Under 10 % apart: the range, no chips
  {
    const { ctx, page, errors } = await open(research('Option Shirt', [offer('a', 10000, { optionUnsure: true, options: [{ name: 'S', price: 10000 }, { name: 'M', price: 10500 }] })]));
    assert.equal(await text(page, '.card .card-price'), '₩10,000~10,500');
    assert.equal(await page.locator('.card .card-opt').count(), 0, 'nothing to ask on the card');
    await openDetail(page);
    assert.equal(await text(page, '.dt-price'), '₩10,000~10,500');
    assert.equal(await page.locator('.opt-chip').count(), 0, 'no chips under 10 %');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  console.log('options browser checks passed');
} finally {
  await browser?.close(); await server.close();
}
