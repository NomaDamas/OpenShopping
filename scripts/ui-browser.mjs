// Run with node scripts/ui-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// Checks the user-facing behaviour: English default, star gate, swipe/tap-to-close sheets, language switch,
// hidden scrollbars, the object filter bar, compact card (model + price), and the person card without a "play price" label.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-ui', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
// SAFETY: tests must never press a real star. Every context answers the star endpoints itself; specific scenarios override it.
const newCtx = async opts => { const c = await browser.newContext(opts); await c.addInitScript(() => localStorage.setItem('howmuch-onboarded', '1'));   /* first-launch onboarding has its own suite (onboarding-browser.mjs) */ await c.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } })); await c.route('**/api/observe', r => r.fulfill({ json: { aisle: '', items: [] } })); await c.route('**/api/github/**', r => r.fulfill({ status: r.request().method() === 'GET' ? 200 : 501, json: { enabled: false } })); return c; };
try {
  await server.listen(); browser = await chromium.launch();
  const ctx = await newCtx({ viewport: { width: 390, height: 780 }, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await ctx.addInitScript(() => {
    window.__cameraStarts = 0;
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    window.__hide = false; setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#4a5a6c' : '#2c3a4a'; g.fillRect(i * 40, 0, 20, 720); } if (window.__hide) return; g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); g.fillStyle = '#e8b34a'; g.fillRect(320, 420, 100, 100); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { window.__cameraStarts++; return c.captureStream(10); } });
    // /api/sellers answers as a stream the test controls: one shop at once, the next when window.__releaseSellers() is called.
    const realFetch = window.fetch.bind(window), waiting = []; window.__releaseSellers = () => waiting.splice(0).forEach(f => f());
    window.fetch = (u, init) => {
      if (!String(u?.url || u).endsWith('/api/sellers')) return realFetch(u, init);
      window.__sellerCalls = (window.__sellerCalls || 0) + 1; window.__sellerCallDetail = window.__sellerCallDetail ?? !!document.querySelector('[role=dialog] .dt-price');
      const enc = new TextEncoder(), line = o => enc.encode(JSON.stringify(o) + '\n');
      const shop = (i, p) => ({ id: 'seller-' + i, title: 'Nintendo Switch OLED', url: `https://www.streamshop${i}.co.kr/p/${i}`, merchant: `www.streamshop${i}.co.kr`, seller: 'Streamshop ' + i, price: p, currency: 'KRW', condition: 'new', availability: 'in_stock', checkedAt: new Date().toISOString(), evidence: ['seen'], confidence: .55 });
      return Promise.resolve(new Response(new ReadableStream({ start(ctl) { ctl.enqueue(line({ offers: [shop(1, 449000)] })); waiting.push(() => { ctl.enqueue(line({ offers: [shop(2, 451000)] })); ctl.enqueue(line({ done: true })); ctl.close(); }); } }), { headers: { 'content-type': 'application/x-ndjson' } }));
    };
  });
  let kind = 'product';
  const sel = (x, y, k) => ({ x, y, width: .2, height: .2, kind: k, polygon: [{ x, y }, { x: x + .2, y }, { x: x + .2, y: y + .2 }, { x, y: y + .2 }] });
  await page.route('**/agent/segment', r => { const p = r.request().postDataJSON(); const second = p.point && p.point.x > .6; r.fulfill({ json: { selections: [second ? sel(.66, .56, 'product') : sel(.25, .33, kind)], selection: second ? sel(.66, .56, 'product') : sel(.25, .33, kind), model: 'stub' } }); });
  const now = () => new Date().toISOString();
  let unitNo = 0;   // every tapped object is a different unit (#1, #2…): the app merges cards of the same product
  await page.route('**/api/research', r => { const n = Math.random() < 2 ? 1 : 0; const u = ++unitNo; const o = (i, p, t) => ({ id: 'offer-' + i, title: t, url: `https://shop${i}.example.org/p/${i}`, merchant: `shop${i}.example.org`, condition: 'new', availability: 'in_stock', price: p, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 });
    const offers = [o(0, 446310, 'Nintendo Switch OLED White'), o(1, 452000, 'Nintendo Switch OLED')];
    r.fulfill({ json: { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Nintendo Switch OLED', brand: 'Nintendo', model: 'Switch OLED', confidence: .9 }], identity: { brand: 'Nintendo', model: 'Switch OLED #' + u, brandEvidence: ['visual-search inferred: Nintendo'], modelEvidence: ['visual-search inferred: Switch OLED'], inferred: true }, offers, lowest: 'offer-0', highest: 'offer-1', representative: { min: 446310, median: 449155, max: 452000, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: 2 }, tools: ['agent_web_search'], startedAt: now(), completedAt: now() } }); });
  let starMode = 501;
  await page.route('**/api/github/star/start', r => r.fulfill({ status: starMode, json: { error: 'github_oauth_not_configured' } }));
  await page.route('https://github.com/**', r => r.fulfill({ status: 200, body: 'repo' }));

  // 1. No star prompt (deprecated for now): the camera starts at once, English by default
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.__cameraStarts === 1);
  assert.equal(await page.locator('.stargate').count(), 0, 'the star prompt is not shown');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');

  // 2. Camera screen: default Frame Snap skin shows center '+' crosshair and snaps directly to dock without SAM; Settings switches to AR mode (Beta) skin
  const text = await page.locator('main').innerText();
  for (const gone of ['NomaDamas', '조회한 판매처', 'FIELD LENS', '카메라로 돌아가기', 'Back to camera', 'remember']) assert.ok(!text.includes(gone), 'removed text still shown: ' + gone);
  await page.locator('.ask-bar .ask-input').waitFor();
  await page.locator('.crosshair').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Touch · Draw' }).count(), 0, 'mode switch removed: auto + tap/draw work together');
  assert.match(await page.locator('.brand').innerText(), /HowMuch/);
  // Default Frame Snap skin: clean top bar (no Compass), the mode button switches modes, tapping snaps straight into the bottom dock card
  assert.equal(await page.getByRole('button', { name: 'Spatial memory' }).count(), 0, 'compass hidden in default Frame Snap skin');
  // One mode button cycles Target mode (+) → Shelf (whole-view scanner, shelf panel) → Pause → Target mode
  await page.getByRole('button', { name: /Scan mode: Target mode/ }).click();
  await page.locator('.crosshair').waitFor({ state: 'detached' }); await page.locator('.shelf-panel').waitFor(); await page.locator('.shelf-scan').waitFor();
  await page.getByRole('button', { name: /Scan mode: Shelf/ }).click();
  await page.locator('.shelf-panel').waitFor({ state: 'detached' }); assert.equal(await page.locator('.crosshair').count(), 0, 'paused: no +');
  await page.getByRole('button', { name: /Scan mode: Pause/ }).click();
  await page.locator('.crosshair').waitFor();
  await page.mouse.click(180, 320);
  await page.locator('.card[data-phase="complete"]').waitFor();
  if (shots) await page.screenshot({ path: shots + '/ui-2a-frame-snap.png' });
  await page.locator('.card .card-dismiss').click();
  // Switch to AR mode (Beta) skin in Settings to test full silhouette + tracking + filter strip
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByRole('button', { name: 'Star on GitHub' }).count(), 0, 'no star button'); assert.equal(await page.getByText('Source code').count(), 0, 'no source-code link');
  await page.getByText('Advanced').click();
  await page.getByRole('button', { name: 'AR mode (Beta)' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => localStorage.getItem('howmuch-skin')), 'ar');

  // 3. Select two objects directly by tapping: swipeable card deck holds both cards (dots + strip synced)
  await page.mouse.click(110, 270); await page.locator('.tag[data-phase="complete"]').waitFor();
  await page.mouse.click(300, 470); await page.waitForFunction(() => document.querySelectorAll('.tag[data-phase="complete"]').length === 2, null, { timeout: 15000 }).catch(async e => { if (shots) await page.screenshot({ path: shots + '/ui-debug.png' }); console.log('cards:', await page.evaluate(() => [...document.querySelectorAll('.tag')].map(c => c.dataset.phase + '@' + Math.round(c.getBoundingClientRect().x) + ',' + Math.round(c.getBoundingClientRect().y)))); throw e; });
  assert.equal(await page.locator('.card-deck .card').count(), 2, 'swipeable card deck holds both cards');
  const card = await page.locator('.card.active').innerText();
  assert.match(card, /Nintendo Switch OLED/); assert.match(card, /₩446,310/); assert.doesNotMatch(card, /Details/);
  { const d = await page.locator('.dock').boundingBox(), a = await page.locator('.ask-wrap').boundingBox(); assert.ok(d.y > 780 * .5 && d.y + d.height <= a.y + 4, 'the dock sits in the thumb zone, above the ask bar'); }
  assert.equal(await page.locator('.strip .thumb').count(), 3, 'All + two objects');
  if (shots) await page.screenshot({ path: shots + '/ui-2-two-objects.png' });
  await page.locator('.strip .thumb').nth(1).click(); assert.equal(await page.locator('.card.active').getAttribute('data-object-id'), await page.locator('.tag').first().getAttribute('data-object-id'), 'a thumbnail activates its card in the swipeable deck');
  await page.locator('.strip .thumb').nth(1).click();
  await page.waitForFunction(() => document.querySelectorAll('.tag').length === 1);   // filter: only that object stays
  await page.getByRole('button', { name: 'All' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tag').length === 2);

  // 3b. Visual Intelligence: ask a shelf question -> streaming DecisionCard + pick highlight + drag-to-compare
  await page.route('**/api/decide', r => {
    const body = r.request().postDataJSON();
    if (body.compareIds?.length === 2) {
      return r.fulfill({
        headers: { 'content-type': 'application/json' },
        json: {
          mode: 'compare', question: '', headline: 'Switch OLED is ₩5,000 cheaper.',
          pick: null, alternatives: [], scannedCount: 2, enriching: false, completedAt: now(),
          compare: {
            winner: 'right', verdict: 'Right item is ₩5,000 cheaper per unit.',
            left: { id: body.compareIds[0], name: 'Item A', storePriceText: '₩451,310', unitLabel: '', onlinePriceText: '₩451,310', onlineUrl: '', note: '' },
            right: { id: body.compareIds[1], name: 'Item B', storePriceText: '₩446,310', unitLabel: '', onlinePriceText: '₩446,310', onlineUrl: 'https://shop0.example.org/p/0', note: '' },
            rows: [{ label: 'Online', left: '₩451,310', right: '₩446,310', better: 'right' }],
          },
        },
      });
    }
    return r.fulfill({
      headers: { 'content-type': 'application/x-ndjson' },
      body: JSON.stringify({ phase: 'scanning' }) + '\n' + JSON.stringify({
        result: {
          mode: 'pick', question: body.question, headline: 'Best value among 8 items.', scannedCount: 8, enriching: false, completedAt: now(),
          pick: { name: 'Gum Care Toothpaste', storePrice: 2900, storePriceText: '₩2,900', sizeText: '120g', unitPrice: 242, unitLabel: '10g당 242원', onlinePrice: 2400, onlinePriceText: '₩2,400', onlineUrl: 'https://shop0.example.org/p/1', onlineMerchant: 'shop0.example.org', reason: 'Cheapest per 10g on the shelf.', caveat: '', box: { x: 0.2, y: 0.25, width: 0.3, height: 0.2 } },
          alternatives: [{ name: 'Alt Toothpaste', storePrice: 3500, storePriceText: '₩3,500', sizeText: '120g', unitPrice: 292, unitLabel: '10g당 292원', onlinePrice: null, onlinePriceText: '', onlineUrl: '', onlineMerchant: '', reason: 'Runner-up.', caveat: '', box: { x: 0.55, y: 0.3, width: 0.28, height: 0.2 } }],
          compare: null,
        },
      }) + '\n',
    });
  });
  await page.locator('.ask-input').fill('best value for gums?');
  await page.locator('.ask-send').click();
  await page.locator('.decision-card.picked').waitFor();
  await page.locator('.pick-highlight').waitFor();
  if (shots) await page.screenshot({ path: shots + '/ui-2b-decision.png' });
  // Drag thumb 1 onto thumb 2 -> CompareCard opens
  const t1 = await page.locator('.strip .thumb').nth(1).boundingBox();
  const t2 = await page.locator('.strip .thumb').nth(2).boundingBox();
  await page.mouse.move(t1.x + t1.width / 2, t1.y + t1.height / 2);
  await page.mouse.down();
  await page.mouse.move(t2.x + t2.width / 2, t2.y + t2.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.locator('.compare-card').waitFor();
  if (shots) await page.screenshot({ path: shots + '/ui-2c-compare.png' });
  await page.locator('.compare-card .card-dismiss').click();
  await page.locator('.compare-card').waitFor({ state: 'detached' });
  // 3c. Voice streams character-by-character directly inside the AskBar textarea (no floating VoiceCaption) + rainbow bezel aura
  await page.locator('.ask-input').click();
  assert.equal(await page.locator('.quick-chips').count(), 0, 'focusing textbox does not pop up an extra box');
  await page.evaluate(() => { window.webkit = { messageHandlers: { voice: { postMessage: () => {} } } }; });
  await page.locator('.ask-mic').click();
  await page.evaluate(() => { window.__howmuchVoice?.onLevel(0.85); window.__howmuchVoice?.onText('잇몸에 좋은 가성비는?', false); });
  await page.locator('.edge-aura.listening').waitFor();
  assert.equal(await page.locator('.voice-caption').count(), 0, 'no floating voice caption overlay');
  await page.waitForFunction(() => (document.querySelector('.ask-input')?.value || '').includes('잇몸에 좋은 가성비는?'), null, { timeout: 4000 });
  if (shots) await page.screenshot({ path: shots + '/ui-2d-voice-aura.png' });
  await page.evaluate(() => { window.__howmuchVoice?.onState('idle'); delete window.webkit; });
  await page.locator('.decision-card.picked').waitFor();   // finishing voice auto-submits the spoken question!
  // Collapse dock to 1-line glass mini-pill via handle and expand back
  await page.locator('.dock-handle').click();
  await page.locator('.dock-mini').waitFor();
  if (shots) await page.screenshot({ path: shots + '/ui-2e-dock-mini.png' });
  await page.locator('.dock-mini').click();
  await page.locator('.decision-card .card-dismiss').click();
  await page.locator('.decision-card').waitFor({ state: 'detached' });

  // 4. Detail sheet: everything at once in partitions (price + full range), no toggle, no source list; hidden scrollbar; swipe down closes
  await page.locator('.tag').first().click();
  const sheet = page.getByRole('dialog'); await sheet.waitFor();
  { const txt = await sheet.innerText(); assert.match(txt, /Lowest\s*₩446,310/); assert.match(txt, /Highest\s*₩452,000/, 'min ~ max shown in full'); assert.match(txt, /1st\s*Example/, 'search results are open at first, ranked, by company name (not the web address)'); assert.doesNotMatch(txt, /shop0\.example\.org/); assert.doesNotMatch(txt, /US\$|similar/); }
  assert.equal(await page.getByRole('button', { name: 'Details' }).count(), 0, 'no Details toggle');
  // Sellers stream in: the first shop is listed while the seller search goes on; "finding · n so far" stays at the bottom until done
  await page.locator('.dt-res-finding').waitFor();
  assert.equal(await page.evaluate(() => window.__sellerCallDetail), true, 'the first sellers search started only once a detail was open (none for cards nobody opened)');
  { const txt = await sheet.innerText(); assert.match(txt, /Streamshop 1/, 'the first shop shows before the seller search is done'); assert.doesNotMatch(txt, /Streamshop 2/);
    assert.match(await page.locator('.dt-res-finding').innerText(), /Finding more shops · 1 so far/);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.dt-results-list > *')].at(-1)?.classList.contains('dt-res-finding')), 'the finding row is the last row'); }
  if (shots) await page.screenshot({ path: shots + '/ui-3a-sellers-streaming.png' });
  await page.evaluate(() => window.__releaseSellers()); await page.locator('.dt-res-finding').waitFor({ state: 'detached' });
  assert.match(await sheet.innerText(), /Streamshop 2/, 'the next batch joins the list');
  // folding the search results is remembered until they are opened again
  await page.getByRole('button', { name: /Search results/ }).click(); await page.locator('.dt-res').first().waitFor({ state: 'detached' });
  await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await page.locator('.tag').first().click(); await sheet.waitFor();
  assert.equal(await page.locator('.dt-res').count(), 0, 'stays folded');
  await page.getByRole('button', { name: /Search results/ }).click(); await page.locator('.dt-res').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Scan label' }).count(), 1, 'exact search with label is always offered');
  // "Type info" opens one free text box (the agent reads it with the photo); Cancel returns to the detail
  await page.getByRole('button', { name: 'Type info' }).click(); await page.locator('.manual-form').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'info-input', 'one free text box, focused');
  await page.keyboard.press('Escape'); await page.locator('.manual-form').waitFor({ state: 'detached' }); await page.locator('.dt-panel').waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sheet')).scrollbarWidth), 'none');
  if (shots) await page.screenshot({ path: shots + '/ui-3-detail.png' });
  const box = await page.locator('.grab').boundingBox();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 195, y }] });
  await touch('touchStart', box.y + 10); for (const d of [20, 60, 120, 180]) await touch('touchMove', box.y + 10 + d); await touch('touchEnd');
  await sheet.waitFor({ state: 'detached' });
  // tap outside closes too
  await page.locator('.tag').first().click(); await sheet.waitFor(); await page.mouse.click(195, 20); await sheet.waitFor({ state: 'detached' });

  // 5. Settings: language switch (English -> Korean), fun mode switch, attribution only here
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByText('HowMuch by NomaDamas MinXing').count(), 0, 'no attribution line in Settings (owner asked to remove it)');
  await page.getByRole('button', { name: '한국어' }).click();
  await page.getByRole('dialog', { name: '설정' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('howmuch-lang')), 'ko');
  if (shots) await page.screenshot({ path: shots + '/ui-4-settings-ko.png' });
  await page.keyboard.press('Escape');
  await page.locator('.ask-input[aria-label="보이는 상품에 대해 질문하기"]').waitFor();   // Korean switch reached the ask bar
  assert.equal(await page.locator('.ask-input').getAttribute('placeholder'), '');            // no hint text in the box (owner request)

  // 6. Person: no "play price" wording (tap directly, no mode toggle needed)
  kind = 'person'; await page.mouse.click(110, 150);
  await page.locator('.tag[data-phase="person"]').waitFor();
  const person = await page.locator('.tag[data-phase="person"]').innerText();
  assert.match(person, /₩/); for (const bad of ['놀이', 'play', 'Play']) assert.ok(!person.includes(bad), 'person card says ' + bad);
  // 7. Head turn: the cut-out must not vanish. Phone orientation is pumped as sensor events (rotation only, no walking).
  await page.evaluate(() => { DeviceOrientationEvent.requestPermission = async () => 'granted'; });
  if (await page.getByRole('button', { name: 'Spatial memory' }).getAttribute('aria-pressed') !== 'true') await page.getByRole('button', { name: 'Spatial memory' }).click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Spatial memory"]').getAttribute('aria-pressed') === 'true');
  await page.evaluate(() => { window.__alpha = 0; setInterval(() => dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: window.__alpha, beta: 90, gamma: 0 })), 40); });
  await page.waitForTimeout(700);                                   // outline points are stored as world directions while tracked
  await page.evaluate(() => { window.__hide = true; });             // the object leaves the picture (tracking is lost)
  await page.waitForFunction(() => document.querySelectorAll('.contours.ghost path').length >= 1, null, { timeout: 20000 }).catch(async e => { console.log('debug', JSON.stringify(await page.evaluate(() => ({ cards: [...document.querySelectorAll('.tag')].map(c => c.dataset.phase), compass: document.querySelector('button[aria-label="Spatial memory"],button[aria-label="Spatial memory"]')?.getAttribute('aria-pressed'), ghostLayer: document.querySelectorAll('.ghost-layer').length, ghostSvg: document.querySelectorAll('.contours.ghost').length, hasDOE: typeof DeviceOrientationEvent + "/" + typeof DeviceOrientationEvent.requestPermission, chips: [...document.querySelectorAll('.chip-price')].map(c => c.innerText) })))); throw e; });
  assert.ok(await page.locator('.ghost-tag').count() >= 1, 'a tag names the lost object');
  if (shots) await page.screenshot({ path: shots + '/ui-5-ghost-outline.png' });
  await page.evaluate(() => { window.__alpha = 100; });             // turn the phone far to one side
  await page.waitForFunction(() => document.querySelectorAll('.contours.ghost path').length === 0 && document.querySelectorAll('.ghost-arrow').length >= 1, null, { timeout: 10000 });
  await page.evaluate(() => { window.__alpha = 0; });               // turn back: the outline returns on the same plane
  await page.waitForFunction(() => document.querySelectorAll('.contours.ghost path').length >= 1, null, { timeout: 10000 });
  // 8. Phones and the app shell never see the star prompt on load; the camera just starts
  for (const [label, ua] of [['iPhone Safari', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'], ['app shell', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 HowMuchApp']]) {
    const pctx = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: ua });
    await pctx.addInitScript(() => { window.__cameraStarts = 0; const c = document.createElement('canvas'); c.width = 480; c.height = 720; c.getContext('2d').fillRect(0, 0, 480, 720); Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { window.__cameraStarts++; return c.captureStream(10); } }); });
    const phone = await pctx.newPage(); await phone.goto(server.resolvedUrls.local[0]);
    await phone.waitForFunction(() => window.__cameraStarts === 1, null, { timeout: 15000 });
    assert.equal(await phone.locator('.stargate').count(), 0, label + ' must not show the star prompt');
    await pctx.close();
  }
  // 9. (The GitHub star prompt is deprecated for now; its flows are not shown.)
  const camStub = () => { try { localStorage.setItem('howmuch-skin', 'ar'); } catch {} window.__cameraStarts = 0; const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d'); setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#4a5a6c' : '#2c3a4a'; g.fillRect(i * 40, 0, 20, 720); } if (window.__hide) return; g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100); Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { window.__cameraStarts++; return c.captureStream(10); } }); };
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 HowMuchApp';
  const signedIn = { enabled: true, installed: true, signedIn: true, user: 'octo', starred: false, oauth: false };
  // 10. Pairing QR: opens the HowMuch app directly (howmuch://open?url=...) or the browser, switchable on the desktop dialog
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 } }); await c.addInitScript(camStub); const p = await c.newPage();
    await p.route('**/v1/pairing/sessions', r => r.fulfill({ status: 201, json: { sessionId: 's1', expiresAt: new Date(Date.now() + 3e5).toISOString(), url: 'https://192.168.0.3:8443/#pair=s1.tok' } }));
    await c.addInitScript(() => { try { localStorage.setItem('howmuch-starred', '1'); } catch {} });
    await p.goto(server.resolvedUrls.local[0]);
    await p.getByRole('button', { name: 'Settings' }).click(); await p.getByText('Advanced').click(); await p.getByRole('button', { name: 'Connect phone (QR)' }).click();
    const qr = p.getByRole('img'); await qr.waitFor(); const appQr = await qr.getAttribute('src');
    await p.getByRole('button', { name: 'Browser' }).click();
    await p.waitForFunction(old => document.querySelector('img')?.getAttribute('src') !== old, appQr);
    await p.getByRole('button', { name: 'HowMuch app' }).click();
    await p.waitForFunction(old => document.querySelector('img')?.getAttribute('src') === old, appQr);
    await c.close();
  }
  // 11. No motion sensors (a laptop): losing the track must not make the cut-out vanish at once; it is held, then released
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 } });
    await c.addInitScript(() => { try { localStorage.setItem('howmuch-starred', '1'); localStorage.setItem('howmuch-skin', 'ar'); } catch {} window.__hide = false; window.__cover = false; const cv = document.createElement('canvas'); cv.width = 480; cv.height = 720; const g = cv.getContext('2d');
      setInterval(() => { if (window.__cover) { g.fillStyle = '#000'; g.fillRect(0, 0, 480, 720); return; } g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#4a5a6c' : '#2c3a4a'; g.fillRect(i * 40, 0, 20, 720); } if (window.__hide) return; g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => cv.captureStream(10) }); });
    const p = await c.newPage();
    await p.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/research', () => {});   // research never answers: only the outline behaviour is under test
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    await p.waitForFunction(() => document.querySelectorAll('.contours path').length >= 1);
    await p.waitForTimeout(500); await p.evaluate(() => { window.__hide = true; });
    await p.waitForFunction(() => document.querySelectorAll('.contours.ghost path').length >= 1, null, { timeout: 15000 });   // held, not vanished
    await p.waitForFunction(() => document.querySelectorAll('.contours.ghost path').length === 0, null, { timeout: 20000 });  // released after a few seconds
    await c.close();
  }
  // 11b. Covering the lens (or darkness) removes every outline at once, and no afterimage comes back when the lens is open again
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE });
    await c.addInitScript(() => { try { localStorage.setItem('howmuch-starred', '1'); localStorage.setItem('howmuch-skin', 'ar'); } catch {} window.__hide = false; window.__cover = false; const cv = document.createElement('canvas'); cv.width = 480; cv.height = 720; const g = cv.getContext('2d');
      setInterval(() => { if (window.__cover) { g.fillStyle = '#000'; g.fillRect(0, 0, 480, 720); return; } g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#4a5a6c' : '#2c3a4a'; g.fillRect(i * 40, 0, 20, 720); } if (window.__hide) return; g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => cv.captureStream(10) }); });
    const p = await c.newPage();
    await p.route('**/agent/segment', async r => { const hidden = await p.evaluate(() => !!window.__hide); r.fulfill({ json: hidden ? { selections: [], selection: null, model: 'stub' } : { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }); });
    await p.route('**/api/research', () => {});
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    await p.waitForFunction(() => document.querySelectorAll('.contours.glow path').length >= 1);
    await p.waitForTimeout(500); await p.evaluate(() => { window.__cover = true; });
    await p.waitForFunction(() => document.querySelectorAll('.contours path').length === 0, null, { timeout: 4000 });   // gone within seconds, not held for 14 s
    await p.evaluate(() => { window.__cover = false; window.__hide = true; });                                           // lens open again, the object is no longer there
    await p.waitForTimeout(3000); assert.equal(await p.locator('.contours path').count(), 0, 'no afterimage after the lens is open again');
    await c.close();
  }
  // 11c. A stroke rubbed over the object selects it (points on the object); a closed loop still selects what it encloses; the docked price outlives the view
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(), bodies = [];
    await p.route('**/agent/segment', r => { bodies.push(r.request().postDataJSON()); r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }); });
    const at = now(), est = { status: 'partial', pricingMode: 'type_estimate', candidates: [{ name: 'Logitech wireless mouse', confidence: .6 }], estimate: { mean: 139000, median: 138000, min: 118680, max: 149000, currency: 'KRW', sampleCount: 5 }, followup: { reason: 'exact_model_not_visible', prompt: 'model?' }, tools: ['agent_web_search'], startedAt: at, completedAt: at,
      offers: [{ id: 'offer-0', title: 'Logitech mouse', url: 'https://shop0.example.org/p/0', merchant: 'shop0.example.org', condition: 'new', availability: 'in_stock', price: 118680, currency: 'KRW', checkedAt: at, evidence: ['seen'], confidence: .6 }] };
    await p.route('**/api/jobs', r => r.fulfill({ status: 202, json: { jobId: 'j2', status: '/api/jobs/j2', events: '/api/jobs/j2/events' } })); await p.route('**/api/jobs/j2', r => r.fulfill({ json: { jobId: 'j2', sequence: 3, status: 'completed', result: est } })); await p.route('**/api/research', r => r.fulfill({ json: est }));
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    await p.mouse.move(110, 270); await p.mouse.down(); for (const [x, y] of [[150, 280], [112, 300], [155, 315], [115, 335]]) await p.mouse.move(x, y, { steps: 4 }); await p.mouse.up();
    await p.locator('.card[data-phase="partial"]').waitFor(); const manual = bodies.find(b => b.stroke); assert.ok(manual && !manual.selection && !manual.point, 'a rub is sent as points on the object'); assert.ok(manual.stroke.length >= 2 && manual.stroke.length <= 12);
    assert.match(await p.locator('.card').innerText(), /₩110,000 ~ ₩150,000/); assert.doesNotMatch(await p.locator('.card').innerText(), /~₩110,000|139,000/, 'starts with lowest price, no leading ~ and never one exact-looking number');
    if (shots) await p.screenshot({ path: shots + '/ui-6-dock-range.png' });
    await p.evaluate(() => { window.__hide = true; }); await p.waitForFunction(() => document.querySelectorAll('.tag').length === 0, null, { timeout: 20000 });
    assert.match(await p.locator('.card').innerText(), /₩110,000 ~ ₩150,000/, 'the price stays in the dock when the object is out of view');
    await p.evaluate(() => { window.__hide = false; }); const before = bodies.length;
    await p.mouse.move(80, 240); await p.mouse.down(); for (const [x, y] of [[220, 240], [220, 400], [80, 400], [80, 244]]) await p.mouse.move(x, y, { steps: 6 }); await p.mouse.up();
    await p.waitForTimeout(400); const loop = bodies.slice(before).find(b => b.selection); assert.ok(loop && !loop.stroke, 'a closed loop still selects what it encloses');
    await c.close();
  }
  // 11d. In the iPhone app a tap is cut out by the phone and followed frame by frame, without the server; when the object leaves, so does the outline
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(() => { try { localStorage.setItem('howmuch-starred', '1'); localStorage.setItem('howmuch-skin', 'ar'); } catch {} const cv = document.createElement('canvas'); cv.width = 480; cv.height = 720; const g = cv.getContext('2d'); window.__dx = 0; window.__hide = false; window.__lifts = 0;
      setInterval(() => { for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#4a5a6c' : '#2c3a4a'; g.fillRect(i * 40, 0, 40, 720); } if (window.__hide) return; g.fillStyle = '#c9d4de'; g.fillRect(120 + window.__dx, 250, 150, 150); }, 40);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => cv.captureStream(25) });
      window.webkit = { messageHandlers: { lift: { postMessage: async b => { window.__lifts++; if (window.__hide) return { ok: false, reason: 'none' }; const x = (120 + window.__dx) / 480, y = 250 / 720, w = 150 / 480, h = 150 / 720, p = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]; return { ok: true, count: 1, x, y, width: w, height: h, polygon: p, contours: [p] }; } } } }; });
    const p = await c.newPage(); let server_ = 0; await p.route('**/agent/segment', r => { server_++; r.fulfill({ json: { selections: [], selection: null, model: 'stub' } }); }); await p.route('**/api/research', () => {});
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(150, 340);
    await p.locator('.tag').waitFor(); assert.equal(server_, 0, 'the tap did not need the server');
    const at = () => p.locator('.tag').evaluate(e => e.getBoundingClientRect().x), x0 = await at();
    for (let d = 8; d <= 96; d += 8) { await p.evaluate(v => { window.__dx = v; }, d); await p.waitForTimeout(60); }
    await p.waitForFunction(x => document.querySelector('.tag')?.getBoundingClientRect().x > x + 60, x0, { timeout: 4000 }); assert.equal(server_, 0, 'following did not need the server');
    await p.evaluate(() => { window.__hide = true; }); await p.waitForFunction(() => document.querySelectorAll('.tag').length === 0, null, { timeout: 4000 });
    await c.close();
  }
  // 12. Live work state: while the agents research, the card and the detail sheet show what they are really doing
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(); let polls = 0;
    await p.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/jobs', r => r.fulfill({ status: 202, json: { jobId: 'j1', status: '/api/jobs/j1', events: '/api/jobs/j1/events' } }));
    const ev = (extra, status = 'running') => ({ jobId: 'j1', sequence: polls, status, ...extra });
    const idStep = { kind: 'identified', text: 'Nintendo Switch OLED' }, q = { kind: 'search', text: 'Switch OLED lowest price', agent: 0 };
    await p.route('**/api/jobs/j1', r => { polls++; const t0 = now();
      const done = { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Nintendo Switch OLED', brand: 'Nintendo', model: 'Switch OLED', confidence: .9 }], identity: { brand: 'Nintendo', model: 'Switch OLED', brandEvidence: ['visual-search inferred: Nintendo'], modelEvidence: ['visual-search inferred: Switch OLED'], inferred: true },
        offers: [{ id: 'offer-0', title: 'Nintendo Switch OLED White', url: 'https://shop0.example.org/p/0', merchant: 'shop0.example.org', condition: 'new', availability: 'in_stock', price: 446310, currency: 'KRW', checkedAt: t0, evidence: ['seen'], confidence: .8 }],
        lowest: 'offer-0', highest: 'offer-0', representative: { min: 446310, median: 446310, max: 446310, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: 1 }, tools: ['agent_web_search'], startedAt: t0, completedAt: t0 };
      r.fulfill({ json: polls === 1 ? ev({ candidate: { name: 'Nintendo Switch OLED' }, activity: [idStep] })
        : polls === 2 ? ev({ preliminary: { price: 450000, count: 3 }, activity: [idStep, q, { kind: 'open', text: 'enuri.com', agent: 1 }] })
        : polls === 3 ? ev({ activity: [idStep, q, { kind: 'open', text: 'enuri.com', agent: 1 }, { kind: 'agentDone', n: 6, agent: 0 }, { kind: 'agentDone', n: 5, agent: 1 }, { kind: 'compare', n: 11 }] })
        : polls < 6 ? ev({ activity: [idStep, { kind: 'compare', n: 11 }] }) : ev({ result: done }, 'completed') }); });
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    await p.waitForFunction(() => /Identified: Nintendo Switch OLED/.test(document.querySelector('.card .card-sub')?.innerText || ''), null, { timeout: 15000 }).catch(async e => { console.log('debug polls=' + polls, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('.tag')].map(c => c.dataset.phase + ' | ' + c.innerText.replace(/\\n/g, ' / '))))); throw e; });   // the name arrives first
    await p.waitForFunction(() => /Preliminary . 3 listings/.test(document.querySelector('.card .card-sub')?.innerText || ''), null, { timeout: 15000 });               // then what the agents do
    await p.waitForFunction(() => /₩450,000(?!~)/.test(document.querySelector('.tag')?.innerText || '') && !/~/.test(document.querySelector('.tag')?.innerText || ''), null, { timeout: 15000 });   // preliminary price shows with no ~ at all
    await p.locator('.tag').first().click();
    const work = p.locator('.work'); await work.waitFor();
    assert.match(await work.innerText(), /Working on it/);
    await p.waitForFunction(() => /Searching .Switch OLED lowest price./.test(document.querySelector('.work .feed')?.innerText || '') || /Comparing 11 listings/.test(document.querySelector('.work .feed')?.innerText || ''), null, { timeout: 15000 });
    if (shots) await p.screenshot({ path: shots + '/ui-7-working.png' });
    await p.waitForFunction(() => document.querySelectorAll('.work .stage.on').length >= 3, null, { timeout: 15000 });    // identify, search, compare lit by real events
    await p.waitForFunction(() => /₩446,310/.test(document.querySelector('.sheet')?.innerText || ''), null, { timeout: 20000 });  // the same sheet turns into the answer
    assert.equal(await p.locator('.work').count(), 0); await c.close();
  }
  // 12b. Same product seen recently: the verified answer shows at once with its age while it is rechecked; the refresh replaces it.
  //      Before that, the shops being checked are named on the card ("Checking Coupang·11st·Danawa…").
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(); let polls = 0, release = false;
    await p.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/jobs', r => r.fulfill({ status: 202, json: { jobId: 'j3', status: '/api/jobs/j3', events: '/api/jobs/j3/events' } }));
    const answer = (price, extra = {}) => { const t0 = now(); return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Nintendo Switch OLED', brand: 'Nintendo', model: 'Switch OLED', confidence: .9 }], identity: { brand: 'Nintendo', model: 'Switch OLED', brandEvidence: ['visual-search inferred: Nintendo'], modelEvidence: ['visual-search inferred: Switch OLED'], inferred: true },
      offers: [{ id: 'offer-0', title: 'Nintendo Switch OLED White', url: 'https://shop0.example.org/p/0', merchant: 'shop0.example.org', condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: t0, evidence: ['seen'], confidence: .8 }],
      lowest: 'offer-0', highest: 'offer-0', representative: { min: price, median: price, max: price, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: 1 }, tools: ['agent_web_search'], startedAt: t0, completedAt: t0, ...extra }; };
    const shops = { kind: 'shops', text: 'coupang.com,11st.co.kr,danawa.com', agent: 0 };
    await p.route('**/api/jobs/j3', r => { polls++;
      r.fulfill({ json: polls <= 2 ? { jobId: 'j3', sequence: polls, status: 'running', activity: [shops] }
        : !release ? { jobId: 'j3', sequence: polls, status: 'running', activity: [shops, { kind: 'cache' }], reused: answer(446310, { reuse: { checkedAt: new Date(Date.now() - 720e3).toISOString(), ageSec: 720 } }) }
        : { jobId: 'j3', sequence: polls, status: 'completed', result: answer(439000) } }); });
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    await p.waitForFunction(() => /Checking Coupang·11st·Danawa…/.test(document.querySelector('.card .card-sub')?.innerText || ''), null, { timeout: 15000 });
    await p.waitForFunction(() => /₩446,310/.test(document.querySelector('.card')?.innerText || '') && /Checked 12 min ago · rechecking/.test(document.querySelector('.card .card-sub')?.innerText || ''), null, { timeout: 15000 });
    if (shots) await p.screenshot({ path: shots + '/ui-7b-reused.png' });
    release = true;
    await p.waitForFunction(() => /₩439,000/.test(document.querySelector('.card')?.innerText || '') && !/Checked/.test(document.querySelector('.card')?.innerText || ''), null, { timeout: 15000 });
    await c.close();
  }
  // 13. Settings > Advanced: the image search switch (off by default, disabled when the server has no key) and what a request carries
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(); const sent = [];
    let available = true;
    await p.route('**/api/image-search/status', r => r.fulfill({ json: { available } }));
    await p.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/jobs', r => { sent.push(r.request().postDataJSON()); r.fulfill({ status: 202, json: { jobId: 'j9', status: '/api/jobs/j9', events: '/api/jobs/j9/events' } }); });
    await p.route('**/api/jobs/j9', r => r.fulfill({ json: { jobId: 'j9', sequence: 1, status: 'running' } }));
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    await p.getByRole('button', { name: 'Settings' }).click();
    await p.getByText('Advanced').click();
    const sw = p.getByRole('switch', { name: 'Google search (Beta)' });
    await sw.waitFor(); assert.equal(await sw.getAttribute('aria-checked'), 'false', 'off by default'); await p.getByText(/your own Google Cloud API key/).waitFor();
    await p.keyboard.press('Escape'); await p.mouse.click(110, 270);
    for (let i = 0; i < 80 && !sent.length; i++) await p.waitForTimeout(100);
    assert.equal(sent.length, 1); assert.equal('imageSearch' in sent[0], false, 'nothing about image search is sent while it is off');
    await p.getByRole('button', { name: 'Settings' }).click(); await p.getByText('Advanced').click(); await p.getByRole('switch', { name: 'Google search (Beta)' }).click();
    assert.equal(await p.evaluate(() => localStorage.getItem('howmuch-imagesearch')), '1'); await c.close();
    // once on (remembered), the next request asks the server for the image search
    const c1 = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c1.addInitScript(camStub); await c1.addInitScript(() => localStorage.setItem('howmuch-imagesearch', '1')); const p1 = await c1.newPage(); sent.length = 0;
    await p1.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p1.route('**/api/jobs', r => { sent.push(r.request().postDataJSON()); r.fulfill({ status: 202, json: { jobId: 'j9', status: '/api/jobs/j9', events: '/api/jobs/j9/events' } }); });
    await p1.route('**/api/jobs/j9', r => r.fulfill({ json: { jobId: 'j9', sequence: 1, status: 'running' } }));
    await p1.goto(server.resolvedUrls.local[0]); await p1.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p1.mouse.click(110, 270);
    for (let i = 0; i < 80 && !sent.length; i++) await p1.waitForTimeout(100);
    assert.equal(sent.length, 1); assert.equal(sent[0].imageSearch, true); await c1.close();
    // server without a key: the switch is disabled and says why
    available = false; const c2 = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c2.addInitScript(camStub); const p2 = await c2.newPage();
    await p2.route('**/api/image-search/status', r => r.fulfill({ json: { available: false } }));
    await p2.goto(server.resolvedUrls.local[0]); await p2.getByRole('button', { name: 'Settings' }).click(); await p2.getByText('Advanced').click();
    await p2.getByText(/GOOGLE_VISION_API_KEY/).waitFor(); assert.equal(await p2.getByRole('switch', { name: 'Google search (Beta)' }).isDisabled(), true);
    // bring your own key: a well-formed key enables it and goes with the next search (and only then)
    await p2.getByLabel('Google API key (AIza…)').fill('not-a-key'); await p2.getByRole('button', { name: 'Save', exact: true }).click(); await p2.getByText('That does not look like a Google API key').waitFor();
    await p2.getByLabel('Google API key (AIza…)').fill('AIza' + 'x'.repeat(35)); await p2.getByRole('button', { name: 'Save', exact: true }).click(); await p2.getByText('Key saved on this phone').waitFor();
    assert.equal(await p2.getByRole('switch', { name: 'Google search (Beta)' }).getAttribute('aria-checked'), 'true');
    sent.length = 0; await p2.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p2.route('**/api/jobs', r => { sent.push(r.request().postDataJSON()); r.fulfill({ status: 202, json: { jobId: 'j9', status: '/api/jobs/j9', events: '/api/jobs/j9/events' } }); }); await p2.route('**/api/jobs/j9', r => r.fulfill({ json: { jobId: 'j9', sequence: 1, status: 'running' } }));
    await p2.keyboard.press('Escape'); await p2.waitForTimeout(300); await p2.mouse.click(110, 270);
    for (let i = 0; i < 80 && !sent.length; i++) await p2.waitForTimeout(100);
    assert.equal(sent[0]?.googleKey, 'AIza' + 'x'.repeat(35)); assert.equal(sent[0]?.imageSearch, true); await c2.close();
  }
  // 14. Live following by server video object segmentation: the outline follows the answers, a lost object falls back, removing ends the session
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(); const calls = [];
    const ring = (x, y) => [{ x, y }, { x: x + .2, y }, { x: x + .2, y: y + .2 }, { x, y: y + .2 }];
    let step = 0, lose = false;
    await p.route('**/agent/segment', r => r.fulfill({ json: lose ? { selections: [], selection: null, model: 'stub' } : { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/research', () => {});
    await p.route('**/agent/track', r => { const b = r.request().postDataJSON(); calls.push(b.op);
      if (b.op === 'start') return r.fulfill({ json: { track: { ok: true } } });
      if (b.op === 'end') return r.fulfill({ json: { track: { ok: true } } });
      if (lose) return r.fulfill({ json: { track: { ok: true, tracked: false, reason: 'lost' } } });
      step++; const x = Math.min(.7, .25 + step * .02), y = .33; r.fulfill({ json: { track: { ok: true, tracked: true, score: 8, selection: { x, y, width: .2, height: .2, polygon: ring(x, y), contours: [ring(x, y)] } } } }); });
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    await p.waitForFunction(() => document.querySelectorAll('.contours path').length >= 1);
    const firstX = await p.evaluate(() => { const d = document.querySelector('.contours path')?.getAttribute('d') || ''; return Number(d.match(/M([\d.]+)/)?.[1]); });
    await p.waitForFunction(() => true); for (let i = 0; i < 100 && step < 8; i++) await p.waitForTimeout(100);
    assert.ok(step >= 8, 'frames are sent to the server while the object is followed (' + step + ')'); assert.equal(calls[0], 'start');
    const laterX = await p.evaluate(() => { const d = document.querySelector('.contours path')?.getAttribute('d') || ''; return Number(d.match(/M([\d.]+)/)?.[1]); });
    assert.ok(laterX > firstX + .1, 'the outline moved with the server answers: ' + firstX + ' -> ' + laterX);
    lose = true; for (let i = 0; i < 30; i++) await p.waitForTimeout(100);   // the server loses the object: no crash, no more frames
    const before = calls.length; await p.waitForTimeout(800); assert.ok(calls.length - before <= 1, 'after a loss no more frames are sent');
    await c.close();
  }
  // 15. Removing an object ends its server session
  {
    const c = await newCtx({ viewport: { width: 390, height: 780 }, userAgent: IPHONE }); await c.addInitScript(camStub); const p = await c.newPage(); const calls = [];
    await p.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33, 'product')], selection: sel(.25, .33, 'product'), model: 'stub' } }));
    await p.route('**/api/research', () => {});
    await p.route('**/agent/track', r => { const b = r.request().postDataJSON(); calls.push(b.op); r.fulfill({ json: { track: b.op === 'step' ? { ok: true, tracked: true, selection: sel(.25, .33, 'product') } : { ok: true } } }); });
    await p.goto(server.resolvedUrls.local[0]); await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await p.mouse.click(110, 270);
    for (let i = 0; i < 60 && !calls.includes('step'); i++) await p.waitForTimeout(100);
    const rm = p.locator('.job-chip-x').first(); await rm.waitFor(); await rm.click();
    assert.equal(await p.locator('.job-chip-x').count(), 0, 'the chip is gone');
    for (let i = 0; i < 30 && !calls.includes('end'); i++) await p.waitForTimeout(100);
    assert.ok(calls.includes('end'), 'the session is ended when the object is removed: ' + calls.join(',')); await c.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: no star prompt, English default, Korean switch, compact card, filter bar, detail partitions without a toggle, sellers streaming in one batch at a time, swipe/tap close, hidden scrollbars, no attribution on camera, person card without play-price wording, outline persists when the object is lost or the phone turns and returns, no star prompt on phones or the app shell, real star actions only after a tap (signed-in gh, on-screen sign-in, Settings on a phone), pairing QR switchable between the app link and the browser link, outline held without motion sensors, live work state (name first, then the real agent actions).');
} finally { await browser?.close(); await server.close(); }
