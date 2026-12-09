// Run with node scripts/travel-browser.mjs  (HOWMUCH_SHOTS=dir saves screenshots).
// Two countries (src/lib/country.js), end to end in a browser:
//  A. In Tokyo (time zone Asia/Tokyo, location Tokyo), living in Korea (chosen from the one-line question, nothing
//     preselected): no country chip on the camera screen, Japan's shops are searched in yen, the first result card asks
//     "원화로도 볼까요?", yes → ≈ won on the card, the detail, a label scan and shelf rows; "한국이랑 비교해줘" searches Korea for
//     the same product and shows its lowest price, the verdict and the footnote. Settings: one row per country, each opens the
//     country list (a bottom sheet); "다른 통화로도 보기" off → yen only again.
//  B. Nothing known (UTC, location refused) → the shopper must pick the country.
//  C. Bangkok (no shop search) → tag reading in baht only; the won line only after yes.
//  E. The owner's phone (2026-12-08): English (en-US) in Seoul, no native storefront → the residence is NOT the US: won only,
//     no "$ ≈ ₩", no conversion question; the only thing asked is where they live, once.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { sanitizeShelf } from '../server/decide.mjs';
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-travel', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const FX = { rates: { JPY: 160, KRW: 1500, THB: 38, USD: 1.08 }, date: '2026-12-07', source: 'https://www.ecb.europa.eu' };
const now = () => new Date().toISOString();
const sel = (x, y) => ({ x, y, width: .2, height: .2, kind: 'product', polygon: [{ x, y }, { x: x + .2, y }, { x: x + .2, y: y + .2 }, { x, y: y + .2 }] });
/** A phone in a given place; grant: location already allowed; returns the page and what it sent. */
async function phone({ timezoneId, geolocation, grant = true, locale = 'ko-KR', lang = 'ko' }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, deviceScaleFactor: 2, timezoneId, locale, ...(geolocation ? { geolocation } : {}), permissions: grant ? ['geolocation'] : [] });
  await ctx.addInitScript(([lang]) => {
    if (!sessionStorage.getItem('t-init')) { sessionStorage.setItem('t-init', '1'); localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', lang); }
    window.__cameraStarts = 0;
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { window.__cameraStarts++; return c.captureStream(10); } });
  }, [lang]);
  const sent = { research: [], observe: [], decide: [], sellers: [], tag: null };   // tag: the price the next label read finds
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: r.request().method() === 'GET' ? 200 : 501, json: { enabled: false } }));
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel(.25, .33)], selection: sel(.25, .33), model: 'stub' } }));
  await ctx.route('**/api/fx', r => r.fulfill({ json: FX }));
  await ctx.route('**/api/sellers', r => { sent.sellers.push(r.request().postDataJSON()); r.fulfill({ json: { offers: [] } }); });
  await ctx.route('**/api/decide', r => { sent.decide.push(r.request().postDataJSON()); r.fulfill({ json: { mode: 'none', headline: '' } }); });
  const shelf = sanitizeShelf({ aisle: '음료', people: false, items: [{ name: 'お〜いお茶 500ml', storePrice: 298, sizeText: '500ml', box: { x: .1, y: .3, width: .2, height: .3 } }, { name: '伊右衛門 525ml', storePrice: 198, sizeText: '525ml', box: { x: .5, y: .3, width: .2, height: .3 } }] }, { currency: 'JPY', lang: 'ko', region: 'JP' });
  await ctx.route('**/api/observe', r => { const b = r.request().postDataJSON(); sent.observe.push(b);
    if (b.mode === 'label') return r.fulfill({ json: sent.tag ? { hasLabel: true, modelHint: '', storePrice: sent.tag, sizeText: '500ml' } : { hasLabel: false } });
    r.fulfill({ json: b.mode === 'shelf' ? shelf : { aisle: '', items: [] } }); });
  let unit = 0;
  await ctx.route('**/api/research', r => {
    const b = r.request().postDataJSON(); sent.research.push(b); const u = ++unit, kr = b.region === 'KR', cur = kr ? 'KRW' : 'JPY';
    const o = (i, p) => ({ id: 'offer-' + i, title: 'Nintendo Switch OLED', url: `https://shop${i}.example.${kr ? 'kr' : 'jp'}/p/${i}`, merchant: `shop${i}.example.${kr ? 'kr' : 'jp'}`, condition: 'new', availability: 'in_stock', price: p, currency: cur, comparePrice: p, compareCurrency: cur, checkedAt: now(), evidence: ['seen'], confidence: .8 });
    const offers = kr ? [o(0, 415000), o(1, 419000)] : [o(0, 37980), o(1, 38500)];
    r.fulfill({ json: { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Nintendo Switch OLED', brand: 'Nintendo', model: 'Switch OLED', confidence: .9 }],
      identity: { brand: 'Nintendo', model: kr ? 'Switch OLED' : 'Switch OLED #' + u, brandEvidence: ['visual-search inferred: Nintendo'], modelEvidence: ['visual-search inferred: Switch OLED'], inferred: true },
      offers, lowest: 'offer-0', highest: 'offer-1', representative: { min: offers[0].price, median: offers[0].price, max: offers[1].price, currency: cur, condition: 'new', basis: 'item_only', sampleCount: 2 },
      tools: ['agent_web_search'], startedAt: now(), completedAt: now() } });
  });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]); await page.waitForFunction(() => window.__cameraStarts >= 1);
  return { ctx, page, sent, errors };
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: shots + '/' + name }); };
const noCoords = (x, what) => assert.doesNotMatch(JSON.stringify(x).replace(/data:image[^"]+/g, ''), /35\.68|139\.7|13\.75|100\.5|latitude|longitude/, what + ': coordinates never leave the phone');

try {
  await server.listen(); browser = await chromium.launch();

  // ── A. Tokyo, living in Korea ───────────────────────────────────────────────────────────────────────────────────────
  {
    const { page, sent, errors } = await phone({ timezoneId: 'Asia/Tokyo', geolocation: { latitude: 35.6812, longitude: 139.7671 } });
    // the web asks once where the shopper lives (ko-KR phone, Japanese time zone): a one-line banner at the top, nothing
    // preselected; "고르기" opens the country list
    const res = page.locator('.country-bar .country-prompt[aria-label="어느 나라에 사세요?"]'); await res.waitFor();
    assert.equal(await res.locator('select').count(), 0, 'no preselected guess');
    await page.waitForTimeout(400); await shot(page, 'travel-0-residence-banner.png');
    await res.getByRole('button', { name: '고르기' }).click();
    const rs = page.getByRole('dialog', { name: '사는 나라' }); await rs.waitFor();
    await rs.getByRole('option', { name: '🇰🇷 한국' }).click(); await rs.waitFor({ state: 'detached' }); await res.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.country-chip').count(), 0, 'no country chip on the camera screen');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /35\.68|139\.76/, 'coordinates are not stored');
    // first scan: Japan's shops, yen; the shopper's residence travels with the request; nothing converted yet
    await page.mouse.click(180, 320);
    const card = page.locator('.card[data-phase="complete"]').first(); await card.waitFor();
    let b = sent.research.at(-1);
    assert.equal(b.region, 'JP'); assert.equal(b.currency, 'JPY'); assert.equal(b.residence, 'KR'); assert.equal(b.residenceCurrency, 'KRW'); assert.equal(b.convert, false); noCoords(b, 'research');
    assert.match(await card.innerText(), /¥37,980/);
    const ask = card.locator('.card-ask'); await ask.waitFor(); assert.match(await ask.innerText(), /원화로도 볼까요\?/);
    await shot(page, 'travel-1-ask-in-card.png');
    await ask.getByRole('button', { name: '네' }).click(); await ask.waitFor({ state: 'detached' });
    await card.locator('.card-conv').waitFor();
    assert.equal(await card.locator('.card-conv').innerText(), '≈ ₩356,063', '¥37,980 × 1500 / 160, in code');
    await shot(page, 'travel-2-converted-card.png');
    // "한국이랑 비교해줘": Korea's shops for the same product; verdict ≥ 10 % with the footnote
    await page.locator('.ask-input').fill('한국이랑 비교해줘'); await page.locator('.ask-input').press('Enter');
    const home = card.locator('.card-home.found'); await home.waitFor();
    b = sent.research.at(-1);
    assert.equal(b.region, 'KR'); assert.equal(b.currency, 'KRW'); assert.equal(b.modelHint, 'Nintendo Switch OLED #1'); assert.equal(b.extraRegions, undefined);
    assert.match(await home.innerText(), /🇰🇷 한국 최저 ₩415,000/); assert.match(await home.innerText(), /여기가 14% 싸요/);
    assert.equal(sent.decide.length, 0, 'a country command is not sent to the agent');
    await shot(page, 'travel-3-compare-home.png');
    // detail: ≈ won under the price, the Korean lowest, verdict, footnote and the rate date
    await card.locator('.card-main').click();
    const dlg = page.getByRole('dialog'); await dlg.locator('.dt-home').waitFor();
    assert.equal(await dlg.locator('.dt-conv').innerText(), '≈ ₩356,063');
    const dt = await dlg.locator('.dt-home').innerText();
    for (const x of ['한국 최저', '₩415,000', '여기가 14% 싸요', '단순 환율 기준 · 세금/배송비 별도', '환율 2026-12-07 기준']) assert.ok(dt.includes(x), 'detail shows ' + x + ': ' + dt);
    await shot(page, 'travel-4-detail.png');
    // label scan: the tag's yen price shows with won
    sent.tag = 1480; await dlg.getByRole('button', { name: '라벨 찍기' }).click();
    await page.getByRole('dialog').locator('.dt-price').waitFor({ timeout: 20000 });
    assert.equal(sent.observe.filter(x => x.mode === 'label').at(-1).region, 'JP'); assert.equal(sent.observe.filter(x => x.mode === 'label').at(-1).convert, true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => /¥1,480/.test(document.querySelector('.card .card-price')?.textContent || ''));
    assert.equal(await page.locator('.card .card-conv').first().innerText(), '≈ ₩13,875', 'label price ¥1,480 → ₩13,875');
    // shelf rows
    await page.getByRole('button', { name: /스캔 모드: 타겟/ }).click();
    await page.locator('.shelf-row').nth(1).waitFor({ timeout: 20000 });
    const rows = await page.locator('.shelf-row .shelf-price b').allInnerTexts();
    assert.ok(rows.includes('¥298 ≈ ₩2,794') && rows.includes('¥198 ≈ ₩1,856'), 'shelf rows: ' + rows.join(' | '));
    assert.equal(sent.observe.filter(x => x.mode === 'shelf').at(-1).currency, 'JPY');
    await shot(page, 'travel-5-shelf.png');
    // English; Settings: one row per country, each opens the country list (a scrolling bottom sheet); the second-currency
    // toggle is on (the card's yes for this trip) — off → yen only
    await page.evaluate(() => localStorage.setItem('howmuch-lang', 'en')); await page.reload(); await page.waitForFunction(() => window.__cameraStarts >= 1);
    assert.equal(await page.locator('.country-chip').count(), 0, 'no country chip');
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' }); await settings.waitFor();
    const curRow = settings.locator('[data-row="current"]'), resRow = settings.locator('[data-row="residence"]');
    assert.match(await curRow.innerText(), /Shopping country\s+🇯🇵 Japan/); assert.match(await resRow.innerText(), /Country you live in\s+🇰🇷 Korea/);
    const sw = settings.getByRole('switch', { name: 'Also show another currency' }); assert.equal(await sw.getAttribute('aria-checked'), 'true', 'on for this trip (the card\'s yes)');
    assert.match(await settings.innerText(), /A smaller ≈ won line under prices abroad/i);
    await shot(page, 'travel-9-settings.png');
    await curRow.click(); await settings.waitFor({ state: 'detached' });
    const cl = page.getByRole('dialog', { name: 'Shopping country' }); await cl.waitFor();
    const list = cl.getByRole('listbox'); assert.ok(await list.getByRole('option').count() >= 25, 'many countries');
    assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto'), 'the list scrolls');
    await shot(page, 'travel-10-country-sheet.png');
    await page.keyboard.press('Escape'); await settings.waitFor();   // closing the list returns to Settings
    await resRow.click(); await page.getByRole('dialog', { name: 'Country you live in' }).getByRole('option', { name: 'Same as shopping country' }).waitFor();
    await page.keyboard.press('Escape'); await settings.waitFor();
    await sw.click(); assert.equal(await sw.getAttribute('aria-checked'), 'false'); await page.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => localStorage.getItem('howmuch-second-currency')), '0');
    assert.deepEqual(errors, []);
  }

  // ── B. Nothing known: UTC, location refused → the shopper picks the country ─────────────────────────────────────────
  {
    const { page, sent, errors } = await phone({ timezoneId: 'UTC', grant: false, locale: 'en-US', lang: 'en' });
    const picker = page.getByRole('dialog', { name: 'Which country are you shopping in?' }); await picker.waitFor();
    await shot(page, 'travel-6-picker.png');
    await picker.getByRole('option', { name: /Thailand/ }).click(); await picker.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.country-chip').count(), 0, 'no country chip');
    assert.equal(await page.evaluate(() => localStorage.getItem('howmuch-region')), 'TH');
    assert.equal(sent.research.length, 0); assert.deepEqual(errors, []);
  }

  // ── C. Bangkok: no shop search → tag reading + automatic conversion ─────────────────────────────────────────────────
  {
    const { page, sent, errors } = await phone({ timezoneId: 'Asia/Bangkok', geolocation: { latitude: 13.7563, longitude: 100.5018 } });
    const res = page.locator('.country-prompt[aria-label="어느 나라에 사세요?"]'); await res.waitFor(); await res.getByRole('button', { name: '고르기' }).click();
    await page.getByRole('dialog', { name: '사는 나라' }).getByRole('option', { name: '🇰🇷 한국' }).click();
    assert.equal(await page.locator('.country-chip').count(), 0);
    // the tag-reading note: one line at the top for a few seconds (one currency: nothing promised in won)
    await page.locator('.country-bar .country-prompt.note').waitFor(); assert.match(await page.locator('.country-prompt.note').innerText(), /가격표를 비추면 읽어 드려요/);
    await page.mouse.click(180, 320);
    const card = page.locator('.card[data-phase="tagOnly"]'); await card.waitFor();
    assert.match(await card.innerText(), /가격표를 비춰 주세요/); assert.equal(sent.research.length, 0, 'no online search');
    await card.locator('.card-main').click();
    sent.tag = 120; await page.getByRole('dialog').getByRole('button', { name: '라벨 찍기' }).click();
    await page.getByRole('dialog').waitFor({ timeout: 20000 }); await page.keyboard.press('Escape');
    await page.waitForFunction(() => /฿120/.test(document.querySelector('.card .card-price')?.textContent || ''));
    assert.equal(await page.locator('.card .card-conv').count(), 0, 'baht only by default');
    const ask = page.locator('.card .card-ask'); await ask.waitFor(); await ask.getByRole('button', { name: '네' }).click();
    assert.equal(await page.locator('.card .card-conv').first().innerText(), '≈ ₩4,737', 'won after yes');
    await page.waitForFunction(() => !document.querySelector('.country-prompt.note'), null, { timeout: 8000 });   // the note goes away by itself
    assert.equal(sent.research.length, 0, 'still no online search after the tag');
    await shot(page, 'travel-7-tag-mode.png');
    assert.deepEqual(errors, []);
  }
  // ── D. First launch in Tokyo: "어디서 쇼핑하세요?" preselected from the time zone; "위치로 찾을게요" → reason first → location ──
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, timezoneId: 'Asia/Tokyo', locale: 'ko-KR', geolocation: { latitude: 35.6812, longitude: 139.7671 }, permissions: ['geolocation'] });
    await ctx.addInitScript(() => { localStorage.setItem('howmuch-lang', 'ko');
      const q = navigator.permissions.query.bind(navigator.permissions);   // a phone that was never asked answers "prompt"
      navigator.permissions.query = async d => d?.name === 'geolocation' && !window.__asked ? { state: 'prompt' } : q(d);
      const c = document.createElement('canvas'); c.width = 48; c.height = 72; Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(5) }); });
    await ctx.route('**/api/github/**', r => r.fulfill({ status: 200, json: { enabled: false } }));
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.resolvedUrls.local[0]);
    // onboarding v5: language page → "어느 나라에서 쇼핑하세요?" with Japan (time zone) preselected, not Korea (ko-KR language)
    await page.getByRole('button', { name: '다음' }).click();
    await page.getByRole('heading', { name: '어느 나라에서 쇼핑하세요?' }).waitFor();
    assert.equal(await page.locator('.ob-country.on').getAttribute('aria-label'), '일본', 'preselected from the time zone (not the ko-KR language)');
    assert.match(await page.locator('.ob-csel').innerText(), /일본/);
    await page.waitForTimeout(500); await shot(page, 'travel-8-onboarding.png');
    await page.getByRole('button', { name: '이 질문 건너뛰기' }).click();   // skipped: the reason first, then the location
    const why = page.locator('.country-prompt.inline'); await why.waitFor(); assert.match(await why.innerText(), /대략적인 위치를 한 번 확인할게요/);
    await page.evaluate(() => { window.__asked = true; }); await why.getByRole('button', { name: '확인' }).click(); await page.getByRole('heading', { name: '내 키 연결' }).waitFor();   // answered: on to the next page (connect your keys, src/Keys.jsx)
    const st = await page.evaluate(() => [localStorage.getItem('howmuch-region'), JSON.parse(localStorage.getItem('howmuch-country-gps') || 'null')?.code]);
    assert.deepEqual(st, [null, 'JP'], 'no choice kept; the location says Japan');
    assert.deepEqual(errors, []); await ctx.close();
  }
  // ── E. The owner's phone: English (en-US) in Seoul, no native storefront (an older iOS shell) ────────────────────────
  {
    const { page, sent, errors } = await phone({ timezoneId: 'Asia/Seoul', geolocation: { latitude: 37.57, longitude: 126.98 }, locale: 'en-US', lang: 'en' });
    const res = page.locator('.country-bar .country-prompt[aria-label="Which country do you live in?"]'); await res.waitFor();
    await page.mouse.click(180, 320);
    const card = page.locator('.card[data-phase="complete"]').first(); await card.waitFor();
    const b = sent.research.at(-1);
    assert.equal(b.region, 'KR'); assert.equal(b.currency, 'KRW'); assert.equal(b.residence, 'KR', 'the language region is not the residence'); assert.equal(b.convert, false);
    assert.match(await card.innerText(), /₩415,000/); assert.doesNotMatch(await card.innerText(), /\$|≈/, 'one currency');
    assert.equal(await card.locator('.card-conv').count(), 0); assert.equal(await card.locator('.card-ask').count(), 0, 'no conversion question on a guess');
    assert.equal(await page.locator('.country-chip').count(), 0);
    await res.getByRole('button', { name: 'Later' }).click(); await res.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    assert.match(await settings.locator('[data-row="residence"]').innerText(), /Same as shopping country/);
    assert.equal(await settings.getByRole('switch', { name: 'Also show another currency' }).getAttribute('aria-checked'), 'false', 'off by default');
    assert.deepEqual(errors, []);
  }
  console.log('PASS: travel — Tokyo + Korean residence: no chip, residence asked once (one-line banner, nothing preselected), Japan searched in yen with the residence in every request, "원화로도 볼까요?" in the first card, yes → ≈ won on card / detail / label / shelf, "한국이랑 비교해줘" → Korean lowest + verdict + footnote; nothing known → country picker; Settings rows open the country list, second currency off → one currency; Bangkok → tag reading, won only after yes; en-US in Seoul → won only, residence not the US; onboarding preselects the time-zone country and "위치로 찾을게요" asks with the reason first.');
} finally { await browser?.close(); await server.close(); }
