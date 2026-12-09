// Run with node scripts/criteria-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// The shopper's criteria (#94) in a real Chromium tab, providers stubbed:
//  1. "리뷰 좋은 걸로" about the card in view: not sent to the agent; the same product is searched again with the criteria; the card
//     and the detail show the chip, the best-fit shop with one line why ("rated 4.8 · 1,200 reviews, ₩500 more"), the rows in the
//     criteria's order and the alternatives; tapping the chip removes it (lowest price again, no new search).
//  2. a code-only criterion ("under ₩12,800") ranks at once, with no new search (no agent added).
//  3. a question about what is in view goes to the agent with its criteria; the answer shows the chip; removing it asks again
//     with criteria: [].
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-criteria', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const now = () => new Date().toISOString();
const offer = (id, price, extra = {}) => ({ id, title: 'Test Cola 500ml ' + id, url: `https://shop${id}.com/p/${id}`, merchant: `shop${id}.com`, condition: 'new', availability: 'in_stock', price, shipping: 0, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8, ...extra });
const research = (offers, extra = {}) => ({ status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Test Cola', brand: 'Test', model: 'Cola', confidence: .9 }], identity: { brand: 'Test', model: 'Cola', brandEvidence: ['label'], modelEvidence: ['label'] }, offers, lowest: offers[0].id, highest: offers.at(-1).id, representative: { min: offers[0].price, median: offers[0].price, max: offers.at(-1).price, currency: 'KRW', condition: 'new', basis: 'delivered', sampleCount: offers.length }, tools: ['agent_web_search'], startedAt: now(), completedAt: now(), ...extra });

async function open() {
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
  const searches = [];
  await ctx.route('**/api/research', r => {
    const body = r.request().postDataJSON(); searches.push(body);
    if (!body.criteria) return r.fulfill({ json: research([offer('a', 12500), offer('b', 13000)]) });
    if (body.criteria.some(c => c.key === 'condition')) {   // a used price: used listings only
      const u = research([offer('u1', 7000, { condition: 'used' }), offer('u2', 7500, { condition: 'used' })], { criteria: body.criteria }); u.representative.condition = 'used';
      return r.fulfill({ json: u });
    }
    // with the criteria the agents report the evidence (ratings) and the alternatives specialist other products
    return r.fulfill({ json: research([offer('a', 12500, { rating: 4.1, reviewCount: 30 }), offer('b', 13000, { rating: 4.8, reviewCount: 1200, option: '500ml x 1' })], {
      criteria: body.criteria, alternatives: [{ name: 'Other Cola Zero', title: 'Other Cola Zero 500ml', url: 'https://shopc.com/p/c', merchant: 'shopc.com', price: 11000, currency: 'KRW', condition: 'new', availability: 'in_stock', checkedAt: now(), rating: 4.9, reviewCount: 900, quote: '11,000원' }] }) });
  });
  await ctx.route('**/api/sellers', r => r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' }));
  const decide = [];
  await ctx.route('**/api/decide', r => { const b = r.request().postDataJSON(); decide.push(b);
    return r.fulfill({ json: { mode: 'pick', question: b.question, headline: 'Zero Cola has no sugar', pick: { name: 'Zero Cola', storePrice: 1800, storePriceText: '₩1,800', reason: '“무설탕” on the label', box: { x: .2, y: .3, width: .2, height: .2 } }, alternatives: [], scannedCount: 3, completedAt: now() } }); });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.crosshair').waitFor();
  await page.mouse.click(180, 320);
  await page.locator('.card[data-phase="complete"]').waitFor();
  return { ctx, page, errors, searches, decide };
}
const text = async (page, selector) => (await page.locator(selector).first().innerText()).trim().replace(/\s+/g, ' ');
const ask = async (page, q) => { await page.locator('.ask-input').fill(q); await page.locator('.ask-send').click(); };
const until = async (fn, what) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('timed out: ' + what); };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. Criteria about the card in view
  {
    const { ctx, page, errors, searches, decide } = await open();
    assert.equal(searches.length, 1); assert.equal(searches[0].criteria, undefined, 'a plain scan carries no criteria (no extra agent)');
    assert.equal(await page.locator('.card-crit').count(), 0);
    await ask(page, '리뷰 좋은 걸로');
    await until(() => searches.length === 2, 'the criteria search');
    assert.deepEqual(searches[1].criteria, [{ key: 'rating' }], 'searched again with the criteria');
    assert.equal(searches[1].modelHint, 'Test Cola', 'the same product');
    assert.equal(decide.length, 0, 'a criterion about the card is not a question for the agent');
    await page.waitForFunction(() => /Best fit/.test(document.querySelector('.card-crit .crit-pick')?.textContent || ''));
    assert.equal(await text(page, '.card-crit .crit-chip'), 'Well reviewed');
    const pick = await text(page, '.card-crit .crit-pick');
    assert.match(pick, /Shopb.*₩13,000/, 'the well-reviewed shop, not the cheapest: ' + pick);
    assert.match(pick, /Option: 500ml x 1/, 'the exact option is part of the recommendation');
    assert.match(pick, /rated 4\.8 · 1,200 reviews, ₩500 more/, 'one line why');
    assert.equal(await text(page, '.card .card-price'), '₩12,500', 'the lowest real total stays the card\'s price');
    if (shots) await page.screenshot({ path: shots + '/criteria-1-card.png' });
    await page.locator('.card .card-main').click(); await page.locator('.dt-panel').waitFor();
    assert.match(await text(page, '.dt-crit-pick'), /Shopb.*₩13,000.*rated 4\.8 · 1,200 reviews, ₩500 more/);
    const rows = await page.locator('.dt-results-list').first().locator('.dt-res').allInnerTexts();
    assert.match(rows[0], /Shopb/, 'rows in the criteria\'s order: ' + rows.join(' | ')); assert.match(rows[0], /rated 4\.8 · 1,200 reviews/);
    assert.match(await text(page, '.dt-alts'), /Fits your criteria better.*Other Cola Zero.*rated 4\.9 · 900 reviews.*₩11,000/);
    if (shots) await page.screenshot({ path: shots + '/criteria-2-detail.png', fullPage: true });
    // tap the chip: removed, the lowest price leads again, no new search
    await page.locator('.dt-crit .crit-chip').click();
    await page.locator('.dt-crit').waitFor({ state: 'detached' });
    assert.match((await page.locator('.dt-results-list').first().locator('.dt-res').allInnerTexts())[0], /Shopa/, 'lowest real total again');
    await page.keyboard.press('Escape'); await page.locator('.dt-panel').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.card-crit').count(), 0);
    assert.equal(searches.length, 2, 'removing a chip searches nothing');
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 2. A code-only criterion: ranked at once, no search
  {
    const { ctx, page, errors, searches, decide } = await open();
    await ask(page, 'under 12800 please');
    await page.locator('.card-crit').waitFor();
    assert.equal(await text(page, '.card-crit .crit-chip'), 'Under ₩12,800');
    assert.match(await text(page, '.card-crit .crit-pick'), /Shopa.*₩12,500/);
    await page.waitForTimeout(400);
    assert.equal(searches.length, 1, 'a budget is checked in code: no agent');
    assert.equal(decide.length, 0);
    // a second criterion joins the first; "over budget" listings fall out
    await ask(page, 'under 12000');
    await page.waitForFunction(() => /No listing fits/.test(document.querySelector('.card-crit')?.textContent || ''));
    assert.equal(await page.locator('.card-crit .crit-chip').count(), 1, 'a new budget replaces the old one');
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 4. "중고로": the used price, said to be used; the chip removed → the card's own new price again (never a used price without it)
  {
    const { ctx, page, errors, searches } = await open();
    await ask(page, '중고로 사면 얼마야');
    await until(() => searches.length === 2, 'the used search');
    assert.deepEqual(searches[1].criteria, [{ key: 'condition', value: 'used' }]);
    await page.waitForFunction(() => document.querySelector('.card .card-price')?.textContent === '₩7,000');
    assert.equal(await text(page, '.card-crit .crit-chip'), 'Used');
    await page.locator('.card-crit .crit-chip').click();
    await page.waitForFunction(() => document.querySelector('.card .card-price')?.textContent === '₩12,500');
    assert.equal(await page.locator('.card-crit').count(), 0);
    assert.equal(searches.length, 2);
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 3. A question about what is in view: to the agent with its criteria; chips on the answer, removable
  {
    const { ctx, page, errors, decide } = await open();
    await ask(page, 'which of these visible has no sugar?');
    await until(() => decide.length === 1, 'the decide call');
    assert.deepEqual(decide[0].criteria, [{ key: 'ingredient', value: 'no_sugar' }]);
    await page.locator('.decision-card .crit-chip').waitFor();
    assert.equal(await text(page, '.decision-card .crit-chip'), 'No sugar');
    if (shots) await page.screenshot({ path: shots + '/criteria-3-decision.png' });
    await page.locator('.decision-card .crit-chip').click();
    await until(() => decide.length === 2, 'asked again');
    assert.deepEqual(decide[1].criteria, [], 'asked again without the removed criterion');
    assert.equal(decide[1].question, decide[0].question);
    await page.waitForFunction(() => !document.querySelector('.decision-card .crit-chip'));
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  console.log('criteria browser checks passed');
} finally {
  await browser?.close(); await server.close();
}
