// Run with node scripts/cart-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// The cart (issue #101 phase 1, src/lib/cart.js + src/Cart.jsx) in a real Chromium tab at 375 px, providers stubbed:
//  1. two scanned products go into the cart — one from the card's cart button, one from the detail's "Add to cart";
//     the header gets a cart button with a count; the top bar still fits at 375 px with 44 px targets.
//  2. "장바구니 보여줘" said aloud (a stubbed speech recogniser) opens the cart without asking the agent: grouped by shop,
//     per-shop shipping and subtotal, the grand total, the "buy everything at …" hint; seller switch and quantity change the totals.
//  3. the cart survives a reload; lines older than 30 minutes are checked again through the seller search at checkout and
//     a changed price is shown before continuing.
//  4. checkout opens each shop's own product page (a new window, as the iPhone shell opens outside the web view) and
//     "Bought" marks the shop's lines bought.
//  5. the money funnel reaches PostHog (a stubbed capture host): cart_add {shop, price}, checkout_start {items, shops, total},
//     checkout_shop_open {shop, total} once per shop, purchase_marked {shop, total} — never a product name or page.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
process.env.VITE_POSTHOG_KEY = 'phc_cart_test'; process.env.VITE_POSTHOG_HOST = 'https://ph.test';
const { createServer } = await import('vite');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-cart', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const now = () => new Date().toISOString();
const ALPHA = 'www.alphamart.co.kr', BETA = 'www.betashop.co.kr';
const offer = (host, slug, price, shipping, extra = {}) => ({ id: host + slug, title: 'Test ' + slug, url: `https://${host}/p/${slug}`, merchant: host, condition: 'new', availability: 'in_stock', price, shipping, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8, ...extra });
const research = (model, offers) => ({ status: 'complete', pricingMode: 'exact_model', candidates: [{ name: model, brand: 'Test', model, confidence: .9 }], identity: { brand: 'Test', model, brandEvidence: ['label'], modelEvidence: ['label'] }, offers, lowest: offers[0].id, highest: offers.at(-1).id, representative: { min: offers[0].price, median: offers[0].price, max: offers.at(-1).price, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: offers.length }, tools: ['agent_web_search'], startedAt: now(), completedAt: now() });
const GUM = () => research('Cart Gum', [offer(ALPHA, 'gum', 5000, 3000), offer(BETA, 'gum', 5500, 3000)]);
const TEA = () => research('Cart Tea', [offer(BETA, 'tea', 8000, 3000), offer(ALPHA, 'tea', 8000, 3000)]);
const text = async (page, selector) => (await page.locator(selector).first().innerText()).trim();
const touchTargets = page => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return { c: String(e.className || e.tagName), t: e.getAttribute('aria-label') || e.textContent, w: Math.round(r.width), h: Math.round(r.height) }; }).filter(r => Math.min(r.w, r.h) < 44), '.topbar button,.card-cart,.cart-step,.cart-open,.cart-bought,.cart-hint button,.cart-checkout,.dt-cart-add,.cart-seller-pick');

try {
  await server.listen(); browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 760 }, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    localStorage.setItem('howmuch-onboarded', '1');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); g.fillStyle = '#e8b34a'; g.fillRect(320, 420, 100, 100); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
    // A speech recogniser the test speaks into: window.__say(text) is heard as one final sentence.
    window.SpeechRecognition = class { start() { window.__rec = this; } stop() { this.onend?.(); } abort() {} };
    window.__say = text => window.__rec?.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
  });
  const events = [];
  await ctx.route('https://ph.test/**', r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    try { events.push(...JSON.parse(r.request().postData() || '{}').batch); } catch { /* not a batch */ } return r.fulfill({ status: 200, headers: CORS, json: { status: 1 } }); });
  const sent = name => events.filter(e => e.event === name).map(e => e.properties);
  const waitSent = async (name, n = 1) => { for (let i = 0; i < 80 && sent(name).length < n; i++) await page.waitForTimeout(250); return sent(name); };
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: r.request().method() === 'GET' ? 200 : 501, json: { enabled: false } }));   // never a real star
  const sel = (x, y) => ({ x, y, width: .2, height: .2, kind: 'product', polygon: [{ x, y }, { x: x + .2, y }, { x: x + .2, y: y + .2 }, { x, y: y + .2 }] });
  let scans = 0;
  await ctx.route('**/agent/segment', r => { const s = scans === 0 ? sel(.25, .33) : sel(.66, .56); r.fulfill({ json: { selections: [s], selection: s, model: 'stub' } }); });
  await ctx.route('**/api/research', r => r.fulfill({ json: ++scans === 1 ? GUM() : TEA() }));
  // The seller search: while scanning (streamed) nothing new; at checkout (one JSON answer) Alphamart's gum costs more now.
  const sellerAsks = [];
  await ctx.route('**/api/sellers', r => {
    const body = r.request().postDataJSON(); sellerAsks.push(body);
    if (body.stream) return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ done: true }) + '\n' });
    const offers = /Gum/.test(body.name) ? [offer(ALPHA, 'gum', 5400, 3000), offer(BETA, 'gum', 5500, 3000)] : [offer(BETA, 'tea', 8000, 3000), offer(ALPHA, 'tea', 8000, 3000)];
    return r.fulfill({ json: { offers } });
  });
  for (const h of [ALPHA, BETA]) await ctx.route(`https://${h}/**`, r => r.fulfill({ contentType: 'text/html', body: '<title>shop</title>shop page' }));
  const decide = [];
  await ctx.route('**/api/decide', r => { decide.push(r.request().postDataJSON()); return r.abort(); });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.crosshair').waitFor();

  // 1. Two products into the cart: the card's button, then the detail's
  await page.mouse.click(180, 320);
  await page.locator('.card[data-phase="complete"]').waitFor();
  assert.equal(await page.locator('.cart-btn').count(), 0, 'no cart button while the cart is empty (the top bar stays light)');
  await page.locator('.card.active .card-cart').click();
  await page.locator('.cart-btn').waitFor();
  assert.equal(await text(page, '.cart-btn b'), '1');
  assert.match(await text(page, '.hint'), /Added to cart: Test Cart Gum/);
  await page.mouse.click(300, 470);
  await page.waitForFunction(() => document.querySelectorAll('.card[data-phase="complete"]').length === 2 || /Cart Tea/.test(document.querySelector('.card.active')?.textContent || ''), null, { timeout: 15000 });
  await page.waitForFunction(() => /Cart Tea/.test(document.querySelector('.card.active .card-name')?.textContent || ''));
  await page.locator('.card.active .card-main').click();
  await page.locator('.dt-cart-add').click();
  await page.waitForFunction(() => document.querySelector('.cart-btn b')?.textContent === '2');
  assert.match(await text(page, '.dt-cart-add'), /In your cart/, 'the detail says it is in the cart');
  assert.deepEqual(await touchTargets(page), [], 'touch targets ≥ 44 px (detail open)');
  await page.keyboard.press('Escape'); await page.locator('.dt-panel').waitFor({ state: 'detached' });
  // the top bar at 375 px: the brand and the buttons do not overlap, nothing leaves the screen, targets ≥ 44 px
  const bar = await page.evaluate(() => { const b = document.querySelector('.brand').getBoundingClientRect(), btns = [...document.querySelectorAll('.topbar .actions button')].map(e => e.getBoundingClientRect()); return { brandRight: b.right, firstLeft: Math.min(...btns.map(r => r.left)), lastRight: Math.max(...btns.map(r => r.right)), n: btns.length, w: innerWidth }; });
  assert.ok(bar.brandRight + 4 <= bar.firstLeft && bar.lastRight <= bar.w, 'top bar fits at 375 px: ' + JSON.stringify(bar));
  assert.deepEqual(await touchTargets(page), [], 'touch targets ≥ 44 px (cards)');
  if (shots) await page.screenshot({ path: shots + '/cart-1-cards.png' });

  // 2. "장바구니 보여줘" by voice: the cart opens without the agent
  await page.locator('.ask-mic').click();
  await page.waitForFunction(() => Boolean(window.__rec));
  await page.evaluate(() => window.__say('장바구니 보여줘'));
  await page.locator('.cart-shop').first().waitFor({ timeout: 6000 });
  assert.equal(decide.length, 0, 'a cart command is not sent to the agent');
  const shops = async () => page.locator('.cart-shop').evaluateAll(els => els.map(e => [e.querySelector('.cart-shop-head strong').textContent, [...e.querySelectorAll('.cart-line .cart-name')].map(x => x.textContent).join('+'), e.querySelector('.cart-sub').textContent]));
  assert.deepEqual(await shops(), [['Alphamart', 'Test Cart Gum', 'Shipping (one order)₩3,000Subtotal₩8,000'], ['Betashop', 'Test Cart Tea', 'Shipping (one order)₩3,000Subtotal₩11,000']], 'grouped by shop with shipping');
  assert.equal(await text(page, '.cart-grand-total'), '₩19,000');
  assert.match(await text(page, '.cart-line[data-line] .cart-ship'), /₩5,000 · Shipping ₩3,000/);
  assert.equal(await text(page, '.cart-hint span'), 'Buy everything at Alphamart and save ₩3,000 on shipping');
  assert.deepEqual(await touchTargets(page), [], 'touch targets ≥ 44 px (cart)');
  if (shots) await page.screenshot({ path: shots + '/cart-2-sheet.png' });
  await page.locator('.cart-hint button').click();
  await page.waitForFunction(() => document.querySelectorAll('.cart-shop').length === 1);
  assert.equal(await text(page, '.cart-grand-total'), '₩16,000', 'one shop: one shipping fee');
  assert.equal(await page.locator('.cart-hint').count(), 0, 'no hint once everything is at one shop');
  assert.deepEqual(await page.locator('.cart-line .cart-total').allInnerTexts(), ['₩5,000', '₩8,000'], 'line amounts + one shipping fee add up to the subtotal');
  await page.getByRole('button', { name: 'One more Test Cart Gum' }).click();
  await page.waitForFunction(() => document.querySelector('.cart-grand-total')?.textContent === '₩21,000');
  assert.equal(await text(page, '.cart-head small'), '3 items');
  await page.getByRole('button', { name: 'One less Test Cart Gum' }).click();
  await page.waitForFunction(() => document.querySelector('.cart-grand-total')?.textContent === '₩16,000');
  await page.getByRole('combobox', { name: 'Seller for Test Cart Tea' }).selectOption(`https://${BETA}/p/tea`);
  await page.waitForFunction(() => document.querySelector('.cart-grand-total')?.textContent === '₩19,000' && document.querySelectorAll('.cart-shop').length === 2);
  await page.keyboard.press('Escape'); await page.locator('.cart-shop').first().waitFor({ state: 'detached' });

  // (5, first part) cart_add reached PostHog before the reload drops the page's queue
  const adds = await waitSent('cart_add', 2);
  assert.deepEqual(adds.map(p => [p.source, p.shop, p.price, p.currency]), [['card', 'alphamart.co.kr', 5000, 'KRW'], ['detail', 'betashop.co.kr', 8000, 'KRW']], 'cart_add: the picked shop (the cheapest delivered) and price');

  // 3. Reload: the cart is still there. Lines older than 30 minutes are checked again at checkout; a new price is shown.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('howmuch-cart')));
  assert.equal(saved.lines.length, 2);
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('howmuch-cart')); c.lines.forEach(l => { l.checkedAt -= 31 * 60 * 1000; }); localStorage.setItem('howmuch-cart', JSON.stringify(c)); });
  await page.reload(); await page.locator('.crosshair').waitFor();
  await page.locator('.cart-btn').waitFor();
  assert.equal(await text(page, '.cart-btn b'), '2', 'the cart survives a reload');
  // typed: the same command as spoken
  await page.locator('.ask-input').fill('장바구니 보여줘'); await page.locator('.ask-send').click();
  await page.locator('.cart-checkout').waitFor();
  const asked = sellerAsks.length;
  await page.locator('.cart-checkout').click();
  await page.locator('.cart-changes').waitFor();
  assert.equal(sellerAsks.length - asked, 2, 'each old line asked the seller search once');
  const changes = await page.locator('.cart-change').allInnerTexts();
  assert.deepEqual(changes, ['Test Cart Gum · Alphamart: ₩5,000 → ₩5,400'], 'the changed price is shown before continuing');
  assert.equal(await text(page, '.cart-grand-total'), '₩19,400');
  if (shots) await page.screenshot({ path: shots + '/cart-3-changed.png' });

  // 4. Checkout: each shop's own page opens in a new window; "Bought" marks the shop's lines
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('.cart-steps').waitFor();
  const opened = [];
  for (const name of ['Cart Gum', 'Cart Tea']) {
    const link = page.locator('.cart-line', { hasText: name }).locator('.cart-open');
    assert.equal(await link.getAttribute('target'), '_blank');
    const [popup] = await Promise.all([ctx.waitForEvent('page'), link.click()]);
    await popup.waitForLoadState(); opened.push(popup.url()); await popup.close();
  }
  assert.deepEqual(opened, [`https://${ALPHA}/p/gum`, `https://${BETA}/p/tea`], 'the right shop pages open');
  assert.deepEqual(await touchTargets(page), [], 'touch targets ≥ 44 px (checkout)');
  if (shots) await page.screenshot({ path: shots + '/cart-4-checkout.png' });
  await page.getByRole('button', { name: 'I bought these at Alphamart' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cart-shop').length === 1);
  await page.getByRole('button', { name: 'I bought these at Betashop' }).click();
  await page.waitForFunction(() => /All bought/.test(document.querySelector('.cart-empty')?.textContent || ''));
  assert.equal(await page.locator('.cart-btn').count(), 0, 'nothing left to buy: the header button goes');
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('howmuch-cart')));
  assert.deepEqual(after.lines.map(l => l.bought), [true, true]);
  await page.getByRole('button', { name: 'Back to cart' }).click();
  await page.locator('.cart-done-row').first().waitFor();
  assert.equal(await page.locator('.cart-done-row').count(), 2);

  // 5. The money funnel in PostHog: shops and money only
  const [start] = await waitSent('checkout_start');
  assert.deepEqual([start.items, start.lines, start.shops, start.shop_list, start.total, start.currency], [2, 2, 2, ['alphamart.co.kr', 'betashop.co.kr'], 19000, 'KRW'], 'checkout_start: pieces, shops, total (before the re-check)');
  const opens = await waitSent('checkout_shop_open', 2);
  assert.deepEqual(opens.map(p => [p.shop, p.total, p.currency, p.lines]), [['alphamart.co.kr', 8400, 'KRW', 1], ['betashop.co.kr', 11000, 'KRW', 1]], 'checkout_shop_open: once per shop with its total');
  const marks = await waitSent('purchase_marked', 2);
  assert.deepEqual(marks.map(p => [p.shop, p.total, p.currency, p.opened]), [['alphamart.co.kr', 8400, 'KRW', true], ['betashop.co.kr', 11000, 'KRW', true]], 'purchase_marked: the shop and its total');
  assert.equal(sent('checkout_shop_opened').length, 0, 'the old event name is gone');
  const funnelJson = JSON.stringify(events.filter(e => ['cart_add', 'checkout_start', 'checkout_shop_open', 'purchase_marked'].includes(e.event)));
  assert.ok(!/Cart Gum|Cart Tea|\/p\/(gum|tea)/.test(funnelJson), 'no product name or product page in the funnel events');
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('cart browser checks passed');
} finally {
  await browser?.close(); await server.close();
}
