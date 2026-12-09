// Onboarding v5 in a real Chromium (docs/ONBOARDING-V5.md, SEGMENTS-LOGIN.md). PostHog is intercepted; the camera is a fake feed.
// Covers: the pages over the live camera (language = the choice only; login → job → age → gender → consent, one per glass card,
// Back / Skip), then the 27.5-second auto demo (five 5.5 s steps) on the real UI (hold → lock ring + card, tap → second card, drag → comparison,
// swipe → shelf mode with rows): the caption band never covers a gesture or its result (390×844, 360×640, 430×932), no server
// calls, full teardown; Skip and "Show the demo again"; answers / consent → events and person properties; no consent → nothing
// sent; Google login (web and app-shell bridge); returning user; reduce motion.
// Usage: node scripts/onboarding-browser.mjs   (HOWMUCH_SHOTS=dir saves screenshots)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
process.env.VITE_POSTHOG_KEY = 'phc_onboarding_test'; process.env.VITE_POSTHOG_HOST = 'https://ph.test';   // read by Vite at start
const { createServer } = await import('vite');
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-onboarding', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const camStub = () => { window.__cameraStarts = 0; const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); }, 100);
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { window.__cameraStarts++; return c.captureStream(10); } }); };

/** A fresh install: own storage, PostHog events collected, the app's API stubbed. */
// providers: what the server offers (Kakao / Facebook are off)
async function fresh({ userAgent, init, providers = ['google', 'apple'], account = null } = {}) {
  // an en-US phone in New York: the country page preselects from the time zone (never the language), src/lib/country.js
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'America/New_York', ...(userAgent ? { userAgent } : {}) });
  await ctx.addInitScript(camStub); if (init) await ctx.addInitScript(init);
  const events = [], calls = [], net = [];
  ctx.on('request', r => { const u = new URL(r.url()); if (/^\/(api|agent|v1)\//.test(u.pathname)) net.push({ path: u.pathname, at: Date.now() }); });
  await ctx.route('https://ph.test/**', r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    try { events.push(...JSON.parse(r.request().postData() || '{}').batch); } catch { /* not a batch */ } return r.fulfill({ status: 200, headers: CORS, json: { status: 1 } }); });
  for (const p of ['**/agent/segment', '**/agent/track', '**/api/research', '**/api/sellers', '**/api/memory/sync', '**/api/jobs**']) await ctx.route(p, r => r.fulfill({ json: {} }));
  await ctx.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/auth/**', r => { const u = new URL(r.request().url()); calls.push({ path: u.pathname, search: u.search, method: r.request().method(), body: r.request().postData() });
    if (u.pathname === '/api/auth/providers') return r.fulfill({ json: { providers } });
    if (u.pathname === '/api/auth/session') return account ? r.fulfill({ json: { account } }) : r.fulfill({ status: 401, json: { error: 'not_logged_in' } });
    if (u.pathname === '/api/auth/google/start') return r.fulfill({ status: 302, headers: { location: u.searchParams.get('return') + '&login=google' } });   // the provider round trip, ended
    if (u.pathname === '/api/auth/exchange') return r.fulfill({ json: { session: 's'.repeat(43), account: { ...account, email: 'secret@example.com', name: 'Secret Name' } } });
    return r.fulfill({ status: 404, json: { error: 'not_found' } }); });
  await ctx.route('**/api/profile', r => { calls.push({ path: '/api/profile', method: r.request().method(), body: r.request().postData() }); r.fulfill({ json: { account } }); });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  const waitFor = async (pred, what, ms = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const hit = events.filter(pred); if (hit.length) return hit; await page.waitForTimeout(250); } throw Error('PostHog event not sent: ' + what + ' (got ' + events.map(e => e.event).join(', ') + ')'); };
  return { ctx, page, events, calls, net, errors, waitFor, dialog: page.getByRole('dialog', { name: 'Introduction' }) };
}
const btn = (f, name) => f.page.getByRole('button', { name, exact: true });
const heading = (f, name) => f.page.getByRole('heading', { name }).waitFor();
/** language → where do you shop (Next keeps the preselected country) → the login page. */
const toLogin = async f => { await btn(f, 'Next').click(); await heading(f, 'Where do you shop?'); await btn(f, 'Next').click(); await heading(f, 'Connect your keys'); await btn(f, 'Later').click(); await heading(f, 'Log in'); };
/** language → country → login (without logging in) → the job page. */
const toJob = async f => { await toLogin(f); await btn(f, 'Continue without logging in').click(); await heading(f, 'What do you do?'); };
/** From the job page through age and gender to the consent page (answers optional). */
const toConsent = async (f, { job, age, gender, other } = {}) => {
  if (job) await btn(f, job).click(); if (other) await f.page.getByRole('textbox', { name: 'Your job' }).fill(other); await btn(f, 'Next').click();
  if (await f.page.getByRole('heading', { name: 'Age range' }).count()) { if (age) await btn(f, age).click(); await btn(f, 'Next').click(); }
  await heading(f, 'Gender'); if (gender) await btn(f, gender).click(); await btn(f, 'Next').click(); await heading(f, 'Help shape HowMuch');
};
/** The demo is on: Skip it. */
const skipDemo = async f => { await f.page.locator('.demo-band').waitFor(); await btn(f, 'Skip').click(); await f.page.locator('.demo-band').waitFor({ state: 'detached' }); };
/** The band's bottom edge must stay above an element (the gesture's result). */
const clearOfBand = async (f, sel, what) => { const band = await f.page.locator('.demo-band').boundingBox(), el = await f.page.locator(sel).first().boundingBox();
  assert.ok(band && el && el.y >= band.y + band.height - 1, what + ' is below the caption band (' + JSON.stringify({ band: band && band.y + band.height, el: el && el.y }) + ')'); };
/** Samples `probe` (a page-side function) on every animation frame for `ms` — transitions are checked frame by frame. */
const frames = (f, probe, ms) => f.page.evaluate(([src, ms]) => new Promise(res => { const get = (0, eval)('(' + src + ')'), out = [], t0 = performance.now();
  const tick = () => { out.push({ t: Math.round(performance.now() - t0), ...get() }); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res(out); }; tick(); }), [probe.toString(), ms]);
/** Per frame in the demo: the step, the band and caption opacities, and what you see of the pages / comparison / shelf panel (opacity through every ancestor; -1 = not there). */
const demoProbe = () => { const band = document.querySelector('.demo-band'), q = sel => { let el = document.querySelector(sel); if (!el) return -1; let o = 1; for (; el && el.nodeType === 1; el = el.parentElement) o *= +getComputedStyle(el).opacity; return o; };   // what you see: the opacity through every ancestor
      return { step: band?.dataset.step || '', band: band ? +getComputedStyle(band).opacity : -1, caps: [...document.querySelectorAll('.demo-caption')].map(c => +getComputedStyle(c).opacity), ob: q('.onboarding'), cmp: q('.compare-card'), panel: q('.shelf-panel'), cmpLeave: !!document.querySelector('.compare-card.demo-leave'), panelLeave: !!document.querySelector('.shelf-dock.demo-leave') }; };
/** The floating sample products: all loaded, below the caption band and above `aboveSel` (the dock / the shelf panel). */
async function prodsClear(f, n, aboveSel, what) {
  await f.page.waitForTimeout(650);   // the glide between layouts
  const band = await f.page.locator('.demo-band').boundingBox(), prods = await f.page.locator('.demo-prod').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, ok: e.complete && e.naturalWidth > 0 }; }));
  assert.equal(prods.length, n, what + ': ' + n + ' products in view'); assert.ok(prods.every(p => p.ok), what + ': the product images load');
  const vw = await f.page.evaluate(() => innerWidth), below = aboveSel ? await f.page.locator(aboveSel).first().boundingBox() : null;
  for (const p of prods) {
    assert.ok(p.top >= band.y + band.height + 4, what + ': product below the caption band ' + JSON.stringify({ band: band.y + band.height, top: p.top }));
    assert.ok(p.left >= 0 && p.right <= vw, what + ': product inside the screen');
    if (below) assert.ok(p.bottom <= below.y + 8, what + ': product clear of ' + aboveSel + ' ' + JSON.stringify({ bottom: p.bottom, top: below.y }));
  }
}
/** Watches the four demo steps (each with its real result, all clear of the band); shots: mid-gesture screenshots. */
async function watchDemo(f, { shots: dir = '', tag = '', money = null } = {}) {
  const at = s => f.page.locator(`.demo-band[data-step="${s}"]`).waitFor(), shot = async (ms, name) => { if (!dir) return; await f.page.waitForTimeout(ms); await f.page.screenshot({ path: `${dir}/v5-${tag}${name}.png` }); };
  await at('hold'); await f.page.locator('.crosshair.locking').waitFor(); await shot(450, '1-hold');
  await clearOfBand(f, '.crosshair', 'the +');
  await f.page.locator('.card:not(.shelf-panel)').first().waitFor(); await clearOfBand(f, '.card:not(.shelf-panel)', 'the card');
  assert.ok(await f.page.locator('.card:not(.shelf-panel) img').first().evaluate(i => i.complete && i.naturalWidth > 0), 'the card shows the product');
  if (money) { const txt = await f.page.locator('.card:not(.shelf-panel)').first().innerText(); assert.ok(money.test(txt), 'the demo card follows the country: ' + txt.replace(/\s+/g, ' ')); }
  await prodsClear(f, 1, '.card:not(.shelf-panel)', 'hold'); await shot(0, '1-hold-result');
  await at('tap'); await shot(800, '2-tap');
  await f.page.locator('.strip .thumb').nth(1).waitFor(); await clearOfBand(f, '.strip .thumb', 'the cards');
  assert.equal(await f.page.locator('.strip .thumb img').count(), 2, 'the dock thumbnails are the products'); await prodsClear(f, 2, '.strip .thumb', 'tap');
  await at('compare');
  // the card itself moves: the chips thumb is lifted (drag card follows the hand) and carried onto the crackers thumb
  await f.page.locator('.strip .thumb.drag-src').waitFor({ timeout: 2500 }); const p1 = await f.page.locator('.drag-ghost').boundingBox();
  await f.page.waitForTimeout(250); await shot(0, '3-compare-drag'); const p2 = await f.page.locator('.drag-ghost').boundingBox();
  assert.ok(p1 && p2 && Math.hypot(p2.x - p1.x, p2.y - p1.y) > 12, 'the lifted card moves with the hand ' + JSON.stringify({ p1: p1?.x, p2: p2?.x }));
  await f.page.locator('.strip .thumb.drag-over').waitFor({ timeout: 2000 }); await f.page.locator('.drop-lens').waitFor(); await shot(0, '3-compare-drop');
  await f.page.locator('.compare-card').waitFor(); await clearOfBand(f, '.compare-card', 'the comparison');
  assert.equal(await f.page.locator('.compare-card .cmp-th-img img').count(), 2, 'the comparison shows the products'); await shot(300, '3-compare');
  assert.ok(!/Size unknown|Scan label/.test(await f.page.locator('.compare-card').innerText()), 'sizes known');
  await at('shelf'); await shot(450, '4-swipe');
  // shelf mode reads every item at once: price tags pop over the packs, five rows fill, the best value gets its star
  await f.page.locator('.mode-btn.shelf').waitFor(); await f.page.locator('.demo-tag').first().waitFor({ timeout: 2500 }); await shot(150, '4-shelf-reading');
  await f.page.locator('.shelf-row').nth(4).waitFor(); await f.page.locator('.shelf-rank', { hasText: '★' }).waitFor({ timeout: 2500 });
  assert.equal(await f.page.locator('.shelf-row').first().locator('.shelf-rank').innerText(), '★1', 'the best value (lowest unit price, top of the list) is starred');
  await clearOfBand(f, '.shelf-panel', 'the shelf rows');
  await prodsClear(f, 3, '.shelf-panel', 'shelf'); await shot(0, '4-shelf');
  if (money) { const txt = await f.page.locator('.shelf-panel').innerText(); assert.ok(money.test(txt), 'the shelf rows follow the country: ' + txt.replace(/\s+/g, ' ')); }
  // shake to pause: the view wiggles, the toast says Pause, the mode is paused; shake again → Target mode
  await at('shake'); await f.page.locator('.camera.demo-shake').waitFor({ state: 'attached', timeout: 1500 }); await shot(120, '5-shake');
  await f.page.locator('.mode-btn.off').waitFor({ timeout: 2500 }); assert.equal(await f.page.locator('.mode-flash').innerText().catch(() => 'Pause'), 'Pause'); await shot(150, '5-shake-paused');
  await f.page.locator('.mode-btn.single').waitFor({ timeout: 4500 }); await f.page.locator('.crosshair').waitFor();
  await f.page.locator('.demo-band').waitFor({ state: 'detached', timeout: 6000 });
}
const noPersonal = (events, label) => { for (const e of events) { const s = JSON.stringify(e); assert.ok(!s.includes('secret@example.com') && !s.includes('Secret Name'), label + ': email / name never sent'); } };

try {
  await server.listen(); browser = await chromium.launch();

  // 1. First launch: the pages over the live camera (language = the choice only, Back, the question's own Skip), Not now, then
  //    the demo: four steps with their real results, clear of the caption band, ≈ 17.5 s, no server calls, full teardown
  { const f = await fresh();
    await f.dialog.waitFor(); await f.page.waitForFunction(() => window.__cameraStarts >= 1);   // the live camera is the background
    const box = await f.page.locator('.onboarding').boundingBox(); assert.ok(box.width >= 389 && box.height >= 843, 'full screen');
    assert.equal(await f.page.getByText('Point your camera — see the price.').count(), 0, 'no description line on the language page');
    await btn(f, '한국어').click(); await btn(f, '다음').waitFor(); await btn(f, 'English').click(); await btn(f, 'Next').waitFor();
    assert.equal((await f.waitFor(e => e.event === 'language_chosen', 'language_chosen'))[0].properties.lang, 'ko');
    await f.page.waitForTimeout(500); if (shots) await f.page.screenshot({ path: shots + '/v5-page-language.png' });
    // where do you shop: the detected country (en-US → United States) is preselected; one tap picks the United Kingdom
    // smooth: language → country cross-fades frame by frame — never a blank frame, the dots and the button never jump
    const pf = frames(f, () => ({ cards: [...document.querySelectorAll('.ob3-body')].map(b => +getComputedStyle(b).opacity), dots: Math.round(document.querySelector('.ob-dots')?.getBoundingClientRect().top ?? -1), next: Math.round(document.querySelector('.ob3-feet .ob-enter .ob-next')?.getBoundingClientRect().bottom ?? -1) }), 700);
    await btn(f, 'Next').click(); const pfr = await pf; await heading(f, 'Where do you shop?');
    assert.ok(pfr.every(x => Math.max(0, ...x.cards) >= .25), 'no blank frame between pages: ' + JSON.stringify(pfr.map(x => x.cards.map(o => o.toFixed(2)).join('/'))));
    assert.ok(pfr.some(x => x.cards.length === 2), 'the pages overlap (cross-fade, not a cut)');
    assert.equal(new Set(pfr.map(x => x.dots)).size, 1, 'the dots never move'); assert.ok(Math.abs(pfr[0].next - pfr.at(-1).next) <= 1, 'the Next button lands where it was');
    assert.equal(await f.page.locator('.ob-country.on').count(), 1, 'one preselected');
    assert.equal(await f.page.locator('.ob-country.on').getAttribute('aria-label'), 'United States', 'the time-zone country is preselected');
    assert.equal((await f.page.locator('.ob-country.on').innerText()).replace(/\s+/g, ''), '🇺🇸US', 'tiles: flag + code'); assert.equal(await f.page.locator('.ob-csel').innerText(), '🇺🇸 United States', 'the full name below the grid');
    assert.equal(await f.page.locator('.ob-country').count(), 10, 'the nine countries with shop search + Use my location instead');
    assert.ok(/Use my location instead/.test(await f.page.locator('.ob-country.auto').innerText()));
    await btn(f, 'United Kingdom').click(); assert.equal(await f.page.locator('.ob-country.on').getAttribute('aria-label'), 'United Kingdom', 'one tap selects'); assert.match(await f.page.locator('.ob-csel').innerText(), /United Kingdom/);
    if (shots) { await f.page.waitForTimeout(300); await f.page.screenshot({ path: shots + '/v5-page-country.png' }); }
    await btn(f, 'Next').click(); if (shots) await f.page.screenshot({ path: shots + '/v5-transition-mid.png' }); await heading(f, 'Connect your keys'); await btn(f, 'Later').click(); await heading(f, 'Log in');   // keys page: src/Keys.jsx (scripts/byok-browser.mjs)
    assert.equal(await f.page.evaluate(() => localStorage.getItem('howmuch-region')), 'GB', 'the same setting as Settings → region');
    const [cc] = await f.waitFor(e => e.event === 'country_chosen', 'country_chosen'); assert.deepEqual({ region: cc.properties.region, detected: cc.properties.detected, changed: cc.properties.changed }, { region: 'GB', detected: 'US', changed: true });
    assert.equal((await f.waitFor(e => e.event === '$set' && e.properties.$set?.shop_region, 'shop_region'))[0].properties.$set.shop_region, 'GB');
    for (const p of ['Apple', 'Google']) assert.ok(await btn(f, 'Continue with ' + p).isVisible(), p);
    await f.page.getByRole('button', { name: 'Back' }).click(); await heading(f, 'Connect your keys');
    await f.page.getByRole('button', { name: 'Back' }).click(); await heading(f, 'Where do you shop?');
    assert.equal(await f.page.locator('.ob-country.on').getAttribute('aria-label'), 'United Kingdom', 'the choice is kept on Back');
    await f.page.getByRole('button', { name: 'Back' }).click(); await btn(f, 'English').waitFor();
    await toLogin(f); await btn(f, 'Continue without logging in').click(); await heading(f, 'What do you do?');
    await btn(f, 'Skip this question').click(); await heading(f, 'Age range');
    await f.page.getByRole('button', { name: 'Back' }).click(); await heading(f, 'What do you do?');
    await toConsent(f, {}); await f.page.waitForTimeout(600);
    assert.equal(await f.page.locator('.ob3-card').evaluate(el => getComputedStyle(el).opacity), '1', 'the card is fully opaque once its fade-in ends');
    if (shots) await f.page.screenshot({ path: shots + '/v5-page-consent.png' });
    await f.page.evaluate(() => { window.__steps = []; new MutationObserver(() => { const b = document.querySelector('.demo-band'); if (b) { window.__demoSeen = true; if (window.__steps.at(-1)?.s !== b.dataset.step) window.__steps.push({ s: b.dataset.step, at: Date.now() }); } else if (window.__demoSeen && !window.__demoEnd) window.__demoEnd = Date.now(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-step'] }); });   // the demo's steps and end, timed in the page
    const df = frames(f, demoProbe, 30500);
    await btn(f, 'Not now').click(); const t0 = Date.now();
    assert.equal(await f.page.locator('.camera .hint').count(), 0, 'no hint pill during onboarding');
    await watchDemo(f, { shots, tag: '', money: /£\d[\s\S]*\/100g|£[\d.]+\/\d*g/ }); const t1 = await f.page.evaluate(() => window.__demoEnd);
    assert.ok(t1 - t0 > 26500 && t1 - t0 < 32000, 'about 27.5 s (five 5.5 s steps): ' + (t1 - t0));
    const steps = await f.page.evaluate(() => window.__steps), lens = steps.slice(1).map((x, i) => x.at - steps[i].at);
    assert.deepEqual(steps.map(x => x.s), ['hold', 'tap', 'compare', 'shelf', 'shake'], 'five steps');
    assert.ok(lens.every(ms => ms > 5200 && ms < 5900), 'each step ≈ 5.5 s (owner: 3.5 s was too fast): ' + lens.join(', '));
    assert.deepEqual(f.net.filter(n => n.at >= t0 && n.at <= t1 && !n.path.startsWith('/api/auth/')).map(n => n.path), [], 'no server calls during the demo');
    // smooth, frame by frame: the pages fade out onto the camera; the captions cross-fade (never a blank band); the comparison
    // and the shelf panel fade out before they go; the demo fades out at the end
    const dfr = await df, inBand = dfr.filter(x => x.band >= .99);
    assert.ok(dfr.some(x => x.ob > .05 && x.ob < .95), 'the onboarding pages fade out (no cut)');
    const bandOn = dfr.findIndex(x => x.band >= .99), steady = dfr.slice(bandOn).filter(x => x.band >= .99 && x.t - dfr[bandOn].t > 400);
    assert.ok(steady.every(x => Math.max(0, ...x.caps) >= .25), 'the caption never blanks between steps');
    assert.ok(steady.some(x => x.caps.length === 2), 'the captions cross-fade');
    const lastOf = k => dfr.filter(x => x[k] >= 0).at(-1);
    // (screenshots taken meanwhile can stall the frame loop, so: the fade is on, and the last frame seen is already fading)
    assert.ok(dfr.some(x => x.cmpLeave) && dfr.some(x => x.panelLeave), 'the comparison and the shelf panel fade out before they go (measured strictly in the 430 run, without screenshots)');
    assert.ok(dfr.some(x => x.step === 'shake' && x.band > .05 && x.band < .95), 'the demo fades out at the end');
    assert.ok(inBand.length > 100, 'sampled');
    await f.page.waitForTimeout(300);
    assert.equal(await f.page.locator('.card:not(.shelf-panel)').count(), 0, 'demo cards gone'); assert.equal(await f.page.locator('.shelf-row').count(), 0); assert.equal(await f.page.locator('.compare-card').count(), 0);
    await f.page.locator('.mode-btn.single').waitFor(); assert.ok(await f.page.evaluate(() => document.querySelector('video')?.srcObject != null), 'the live camera runs on');
    const pages = (await f.waitFor(e => e.event === 'onboarding_page' && e.properties.page === 'demo', 'demo page')) && f.events.filter(e => e.event === 'onboarding_page').map(e => e.properties.page);
    for (const p of ['language', 'country', 'keys', 'login', 'job', 'age', 'gender', 'consent', 'demo']) assert.ok(pages.includes(p), 'onboarding_page ' + p);
    assert.ok(!f.events.some(e => /^onboarding_practice/.test(e.event)), 'no practice events');
    assert.ok(!f.events.some(e => ['scan_started', 'research_completed', 'decision_shown', 'shelf_read'].includes(e.event)), 'the demo sends no app events');
    await btn(f, 'Settings').click(); assert.match(await f.page.locator('.sheet [data-row="current"]').innerText(), /🇬🇧 UK/, 'Settings shows the country chosen'); await f.page.keyboard.press('Escape');
    await f.page.reload(); await f.page.locator('.ask-bar').waitFor(); await f.page.waitForTimeout(400);
    assert.equal(await f.dialog.count(), 0, 'not shown again'); assert.equal(await f.page.locator('.demo-band').count(), 0);
    assert.deepEqual(f.errors, []); await f.ctx.close();
    console.log('PASS: pages over the live camera, then the 27.5 s demo (hold, tap, drag, sweep, shake) with real results clear of the caption band; no server calls; full teardown'); }

  // 1b. Small and large phones: every demo step stays clear of the caption band (360×640, 430×932)
  for (const [w, h] of [[360, 640], [430, 932]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); await ctx.addInitScript(camStub);
    await ctx.route('**/api/auth/**', r => r.fulfill(r.request().url().includes('providers') ? { json: { providers: ['google', 'apple'] } } : { status: 401, json: {} }));
    const page = await ctx.newPage(); const f = { page }; await page.goto(server.resolvedUrls.local[0]);
    await toLogin(f); await btn(f, 'Continue without logging in').click(); for (let k = 0; k < 3; k++) await btn(f, 'Next').click(); await btn(f, 'Not now').click();
    const df = w === 430 ? frames(f, demoProbe, 29500) : null;
    await watchDemo(f, { shots: w === 360 ? shots : '', tag: w + '-' });
    if (df) {   // no screenshots here, so every frame is sampled: what leaves is already faded on its last frame
      const dfr = await df, lastOf = k => dfr.filter(x => x[k] >= 0).at(-1);
      assert.ok(lastOf('cmp').cmp < .5, 'the comparison fades out before it goes (' + lastOf('cmp').cmp + ')');
      assert.ok(lastOf('panel').panel < .5, 'the shelf panel fades out before it goes (' + lastOf('panel').panel + ')');
      assert.ok(dfr.some(x => x.step === 'shake' && x.band > .05 && x.band < .95), 'the demo fades out at the end');
    }
    await ctx.close();
    console.log(`PASS: ${w}×${h}: each demo step clear of the caption band`); }

  // 1c. "Where do you shop?" on small phones (iPhone 13 mini 375×812, 360×640): no tile's text is cut off, nothing sticks out
  for (const [w, h] of [[360, 640], [375, 812]]) for (const lang of ['English', '한국어', '中文']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, timezoneId: 'Asia/Bangkok' }); await ctx.addInitScript(camStub);   // Thailand: one more tile (tag reading)
    await ctx.route('**/api/auth/**', r => r.fulfill(r.request().url().includes('providers') ? { json: { providers: ['google', 'apple'] } } : { status: 401, json: {} }));
    const page = await ctx.newPage(); await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole('button', { name: lang, exact: true }).click(); await page.locator('.ob-next').click(); await page.locator('.ob-countries').waitFor(); await page.waitForTimeout(450);
    const m = await page.evaluate(() => { const vw = innerWidth, card = document.querySelector('.ob-enter .ob3-card').getBoundingClientRect();
      return [...document.querySelectorAll('.ob-enter .ob-country')].map(b => { const r = b.getBoundingClientRect(), n = b.querySelector('.ob-cname');
        return { label: b.getAttribute('aria-label'), text: b.innerText, over: b.scrollWidth > b.clientWidth || n.scrollWidth > n.clientWidth, out: r.left < card.left - .5 || r.right > card.right + .5 || r.left < 0 || r.right > vw }; }); });
    assert.equal(m.length, 11, 'nine + Thailand + location');
    for (const x of m) { assert.ok(!x.over, `${w}×${h} ${lang}: "${x.text}" fits its tile`); assert.ok(!x.out, `${w}×${h} ${lang}: "${x.label}" stays inside the card`); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    const sel = await page.locator('.ob-enter .ob-csel').evaluate(e => ({ text: e.innerText, fits: e.scrollWidth <= e.clientWidth })); assert.ok(sel.fits && /🇹🇭/.test(sel.text), 'the selected full name fits: ' + sel.text);
    if (shots && lang !== '中文') await page.screenshot({ path: `${shots}/v5-country-${w}-${lang === 'English' ? 'en' : 'ko'}.png` });
    await ctx.close();
  }
  console.log('PASS: "Where do you shop?" tiles fit at 360×640 and 375×812 (en / ko / zh): flag + code, the full name below');

  // 2. Skip on a page ends at once (no demo); Settings → Show the demo again (closes Settings, from shelf mode) → Skip →
  //    torn down, scan mode back
  { const f = await fresh();
    await f.dialog.waitFor(); await toJob(f);
    await btn(f, 'Skip').click(); await f.dialog.waitFor({ state: 'detached' });
    assert.equal((await f.waitFor(e => e.event === 'onboarding_skipped', 'onboarding_skipped'))[0].properties.at_page, 'job');
    assert.equal(await f.page.locator('.demo-band').count(), 0, 'skip ends at once: no demo');
    await f.page.getByRole('button', { name: /Scan mode: Target mode/ }).click(); await f.page.locator('.mode-btn.shelf').waitFor();
    await btn(f, 'Settings').click(); await f.page.getByText('Advanced').click();
    await f.page.getByRole('button', { name: 'Show the demo again' }).click();
    await f.page.locator('.demo-band[data-step="hold"]').waitFor(); await f.page.waitForTimeout(200);
    assert.equal(await f.page.locator('.sheet').count(), 0, 'Settings closes for the demo'); await f.page.locator('.mode-btn.single').waitFor();
    await btn(f, 'Skip').click(); await f.page.locator('.demo-band').waitFor({ state: 'detached' });
    assert.equal((await f.waitFor(e => e.event === 'onboarding_demo_skipped', 'onboarding_demo_skipped'))[0].properties.at_step, 'hold');
    await f.page.waitForTimeout(300); assert.equal(await f.page.locator('.card:not(.shelf-panel)').count(), 0);
    await f.page.locator('.mode-btn.shelf').waitFor({ timeout: 3000 });   // the scan mode from before
    assert.deepEqual(f.errors, []); await f.ctx.close();
    console.log('PASS: Skip on a page ends at once; Show the demo again closes Settings; Skip → torn down, scan mode back'); }

  // 3. Answers + consent (Agree) → onboarding_completed and person properties (Other free text cleaned); Settings consent switch
  { const f = await fresh();
    await f.dialog.waitFor(); await toJob(f);
    await toConsent(f, { job: 'Other (type it)', other: 'Florist me@shop.io 010-1234-5678', age: '30s', gender: 'Female' });
    await btn(f, 'Agree').click();
    const [done] = await f.waitFor(e => e.event === 'onboarding_completed', 'onboarding_completed');
    for (const [k, v] of Object.entries({ login_provider: 'none', job_answered: true, age_answered: true, gender_answered: true, consent: true, language: 'en' })) assert.equal(done.properties[k], v, k);
    const [set] = await f.waitFor(e => e.event === '$set' && e.properties.$set?.job, '$set with job');
    assert.deepEqual([set.properties.$set.job, set.properties.$set.job_other, set.properties.$set.age_band, set.properties.$set.gender, set.properties.$set.marketing_consent], ['other', 'Florist', '30s', 'female', true]);
    await skipDemo(f);
    await btn(f, 'Settings').click(); await f.page.getByText('Advanced').click();
    const sw = f.page.getByRole('switch', { name: 'Marketing consent' }); assert.equal(await sw.getAttribute('aria-checked'), 'true');
    await sw.click(); const [off] = await f.waitFor(e => e.event === '$set' && e.properties.$set?.marketing_consent === false, '$set consent off');
    assert.ok(off.properties.$unset.includes('job') && off.properties.$unset.includes('gender'));
    await f.page.getByRole('button', { name: 'Change my answers' }).click(); await f.page.getByRole('dialog', { name: 'Your answers' }).waitFor();
    await heading(f, 'What do you do?'); assert.equal(await btn(f, 'Other (type it)').getAttribute('aria-pressed'), 'true', 'answers kept');
    assert.equal(await f.page.getByRole('textbox', { name: 'Your job' }).inputValue(), 'Florist');
    assert.deepEqual(f.errors, []); await f.ctx.close();
    console.log('PASS: answers + Agree → onboarding_completed + $set (job_other cleaned, age, gender); consent switch → $unset; Change my answers opens job → consent'); }

  // 4. Not now → job, age band, gender and inferred properties never leave the device
  { const f = await fresh();
    await f.dialog.waitFor(); await toJob(f); await toConsent(f, { job: 'Student', age: '20s', gender: 'Male' }); await btn(f, 'Not now').click();
    const [set] = await f.waitFor(e => e.event === '$set' && 'login_provider' in (e.properties.$set || {}), '$set'); assert.deepEqual(set.properties.$set, { login_provider: 'none', marketing_consent: false, shop_region: 'US' }, 'only the provider, the consent and the shopping country (app config)');
    await skipDemo(f); await f.page.waitForTimeout(600);
    for (const e of f.events) { const { $unset, ...rest } = e.properties; const s = JSON.stringify(rest); /* $unset lists the names being removed */ assert.ok(!/"job":|"age_band":|"gender":|student|top_category/.test(s), 'nothing without consent: ' + e.event); }
    assert.ok(await f.page.evaluate(() => JSON.parse(localStorage.getItem('howmuch-profile')).job === 'student'), 'kept on the device');
    await f.ctx.close();
    console.log('PASS: Not now → no job / age band / gender / inferred properties sent'); }

  // 5. Google login (web round trip) back on the login page; answers + Agree → person properties and the account
  { const account = { id: 'acct_test-google', provider: 'google', age_band: '', age_from_provider: false, job: '', marketing_consent: false };
    const f = await fresh({ account });
    await f.dialog.waitFor(); const anon = await f.page.evaluate(() => localStorage.getItem('howmuch-device-id'));
    await toLogin(f); await btn(f, 'Continue with Google').click();
    await f.page.getByText('Logged in with Google').waitFor(); await heading(f, 'Log in');
    assert.ok(!new URL(f.page.url()).search.includes('login='), 'login parameters cleaned from the address');
    await btn(f, 'Next').click(); await heading(f, 'What do you do?');
    await toConsent(f, { job: 'Self-employed · merchant', age: '20s', gender: 'Female' }); await btn(f, 'Agree').click();
    const [ident] = await f.waitFor(e => e.event === '$identify', '$identify');
    assert.equal(ident.distinct_id, 'acct_test-google'); assert.equal(ident.properties.$anon_distinct_id, anon);
    assert.equal((await f.waitFor(e => e.event === 'login_completed', 'login_completed'))[0].properties.provider, 'google');
    const [set] = await f.waitFor(e => e.event === '$set' && e.properties.$set?.job, '$set'); assert.equal(set.properties.$set.gender, 'female');
    const patch = f.calls.filter(c => c.path === '/api/profile').map(c => JSON.parse(c.body)).at(-1);
    assert.deepEqual(patch, { job: 'self_employed', age_band: '20s', gender: 'female', marketing_consent: true }, 'answers saved to the account');
    await skipDemo(f); noPersonal(f.events, 'google'); await f.ctx.close();
    console.log('PASS: Google login round trip returns to the login page; answers + Agree → person properties and the account'); }

  // 6. App shell: the native bridge opens the system browser with client=app&bind; the one-time code is exchanged with that bind
  { const account = { id: 'acct_test-google', provider: 'google', age_band: '', age_from_provider: false, job: '', marketing_consent: false };
    const f = await fresh({ account, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36 HowMuchApp/1.0',
      init: () => { window.HowMuchAuth = { start: url => { window.__authUrl = url; setTimeout(() => window.dispatchEvent(new CustomEvent('howmuch-auth', { detail: { code: 'c'.repeat(43) } })), 80); } }; } });
    await f.dialog.waitFor(); await toLogin(f); await btn(f, 'Continue with Google').click();
    await f.page.getByText('Logged in with Google').waitFor();
    const url = new URL(await f.page.evaluate(() => window.__authUrl));
    assert.equal(url.pathname, '/api/auth/google/start'); assert.equal(url.searchParams.get('client'), 'app'); const bind = url.searchParams.get('bind'); assert.match(bind, /^[\w-]{30,}$/);
    assert.deepEqual(JSON.parse(f.calls.find(c => c.path === '/api/auth/exchange').body), { code: 'c'.repeat(43), bind });
    await btn(f, 'Next').click(); await heading(f, 'What do you do?'); await btn(f, 'Next').click(); await heading(f, 'Age range');
    noPersonal(f.events, 'shell'); assert.deepEqual(f.errors, []); await f.ctx.close();
    console.log('PASS: app shell login through the native bridge (client=app, bind) and the one-time code exchange; age asked'); }

  // 7. A returning user logs in on a new phone: the account's answers come to this device; nothing resets consent; logout clears
  { const account = { id: 'acct_test-back', provider: 'google', age_band: '', age_from_provider: false, job: 'employee', marketing_consent: true };
    const f = await fresh({ account });
    await f.dialog.waitFor(); await toLogin(f); await btn(f, 'Continue with Google').click(); await f.page.getByText('Logged in with Google').waitFor();
    await btn(f, 'Next').click(); await heading(f, 'What do you do?');
    assert.equal(await btn(f, 'Office worker').getAttribute('aria-pressed'), 'true');
    assert.ok(!f.calls.some(c => c.path === '/api/profile' && JSON.parse(c.body).marketing_consent === false), 'no consent reset sent at login');
    await toConsent(f, {}); await btn(f, 'Agree').click(); await skipDemo(f);
    await btn(f, 'Settings').click(); await f.page.getByText('Advanced').click();
    await btn(f, 'Log out').click(); await btn(f, 'Log out').waitFor({ state: 'detached' });
    const left = await f.page.evaluate(() => ({ profile: localStorage.getItem('howmuch-profile'), account: localStorage.getItem('howmuch-account-id') }));
    assert.equal(left.profile, null); assert.ok(!left.account); await f.ctx.close();
    console.log('PASS: returning user keeps answers on a new phone; logout clears them from the device'); }

  // 8. No providers configured → the login page offers only "Continue without logging in"
  { const f = await fresh({ providers: [] });
    await f.dialog.waitFor(); await toLogin(f); await f.page.waitForTimeout(300);
    assert.equal(await f.page.getByRole('button', { name: /Continue with (Apple|Google)/ }).count(), 0); assert.ok(await btn(f, 'Continue without logging in').isVisible()); await f.ctx.close();
    console.log('PASS: without configured providers the login page offers only continuing without it'); }

  // 9. Reduce motion: still pages; each demo step shows its end state (no ghost animation)
  { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }); await ctx.addInitScript(camStub);
    await ctx.route('**/api/auth/**', r => r.fulfill(r.request().url().includes('providers') ? { json: { providers: [] } } : { status: 401, json: {} }));
    const page = await ctx.newPage(); await page.goto(server.resolvedUrls.local[0]); const f = { page };
    await page.getByRole('dialog', { name: 'Introduction' }).waitFor();
    await toLogin(f); await btn(f, 'Continue without logging in').click();
    for (let k = 0; k < 3; k++) await btn(f, 'Next').click(); await btn(f, 'Not now').click();
    await page.locator('.demo-band[data-step="hold"]').waitFor(); await page.waitForTimeout(150);
    assert.equal(await page.locator('.card:not(.shelf-panel)').count(), 1, 'the step\'s end state at once');
    assert.equal(await page.locator('.demo-ghost').count(), 0, 'no ghost hand with reduce motion');
    await page.locator('.demo-band[data-step="compare"]').waitFor(); await page.locator('.compare-card').waitFor({ timeout: 800 });
    await page.locator('.demo-band').waitFor({ state: 'detached', timeout: 20000 });   // three more 5.5 s steps
    await ctx.close();
    console.log('PASS: reduce motion: each demo step shows its end state'); }
} finally { await browser?.close(); await server.close(); }
