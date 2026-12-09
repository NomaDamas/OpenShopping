// "Connect your keys" (BYOK) in a real Chromium tab, server stubbed (the key check never reaches a provider):
//  1. onboarding: language → where you shop → "Connect your keys" (why, privacy, links, fields); "Check" saves the keys on this
//     browser encrypted (IndexedDB + a non-extractable WebCrypto key: nothing in localStorage) and shows a chip per key → login.
//  2. a scan without keys on a server that needs them: the card says "키를 연결해야 가격을 찾을 수 있어요" (no research request);
//     its button opens Settings → 내 API 키; connecting the keys there runs the waiting search, which carries `byok`.
//  3. with keys: research, sellers and observe requests carry `byok`; a 401 byok_invalid shows "your key was refused".
//  4. a server that did not say it needs keys answers byok_required: the card turns into "connect your keys" too.
//  5. no key ever appears in an analytics event (PostHog intercepted) or in localStorage; Settings → remove keys.
// Usage: node scripts/byok-browser.mjs   (HOWMUCH_SHOTS=dir saves screenshots)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
process.env.VITE_POSTHOG_KEY = 'phc_byok_test'; process.env.VITE_POSTHOG_HOST = 'https://ph.test';   // read by Vite at start
const { createServer } = await import('vite');
const shots = process.env.HOWMUCH_SHOTS;
const server = await createServer({ cacheDir: 'node_modules/.vite-howmuch-byok', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
let browser;
const KEY = 'sk-test-BROWSERSECRET0123456789', SERP = 'serpBROWSER0123456789abcdef0123456789';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const now = () => new Date().toISOString();
const offer = (id, price) => ({ id, title: 'Galaxy Buds 3', url: `https://shop-${id}.example.org/p/${id}`, merchant: `shop-${id}.example.org`, condition: 'new', availability: 'in_stock', price, currency: 'KRW', checkedAt: now(), evidence: ['seen'], confidence: .8 });
const answer = () => { const o = offer('a', 159000); return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Galaxy Buds 3', brand: 'Samsung', model: 'Galaxy Buds 3', confidence: .9, category: 'electronics' }],
  identity: { brand: 'Samsung', model: 'Galaxy Buds 3', category: 'electronics' }, offers: [o], lowest: o.id, highest: o.id, representative: { min: 159000, median: 159000, max: 159000, currency: 'KRW', sampleCount: 1, basis: 'item' }, startedAt: now(), completedAt: now(), tools: ['fixture'] }; };

/** One browser profile. required: what /api/byok/status says; research(body) → { status, json } for /api/research. */
async function open({ onboarded = true, lang = 'en', required = true, research = () => ({ json: answer() }) } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul' });
  await ctx.addInitScript(([onboarded, lang]) => {
    if (onboarded) localStorage.setItem('howmuch-onboarded', '1'); localStorage.setItem('howmuch-lang', lang); localStorage.setItem('howmuch-region', 'KR');
    const c = document.createElement('canvas'); c.width = 480; c.height = 720; const g = c.getContext('2d');
    setInterval(() => { g.fillStyle = '#384858'; g.fillRect(0, 0, 480, 720); g.fillStyle = '#c9d4de'; g.fillRect(120, 250, 150, 150); }, 100);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => c.captureStream(10) });
  }, [onboarded, lang]);
  const events = [], calls = { research: [], sellers: [], observe: [], check: [], jobs: [] };
  await ctx.route('https://ph.test/**', r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    try { events.push(...JSON.parse(r.request().postData() || '{}').batch); } catch { /* not a batch */ } return r.fulfill({ status: 200, headers: CORS, json: { status: 1 } }); });
  await ctx.route('**/api/byok/status', r => r.fulfill({ json: { required, customBase: false } }));
  await ctx.route('**/api/byok/check', r => { const b = r.request().postDataJSON(); calls.check.push(b);
    return r.fulfill({ json: { ...(b.byok?.apiKey ? { model: { status: b.byok.apiKey === KEY ? 'ok' : 'invalid', search: true } } : {}), ...(b.byok?.serpApiKey ? { serp: { status: 'ok', searchesLeft: 99 } } : {}) } }); });
  await ctx.route('**/api/auth/**', r => { const u = new URL(r.request().url()); if (u.pathname === '/api/auth/providers') return r.fulfill({ json: { providers: [] } }); return r.fulfill({ status: 401, json: { error: 'not_logged_in' } }); });
  await ctx.route('**/agent/track', r => r.fulfill({ json: { track: { ok: false } } }));
  await ctx.route('**/api/github/**', r => r.fulfill({ status: 501, json: { enabled: false } }));
  await ctx.route('**/api/memory/sync', r => r.fulfill({ json: {} }));
  const sel = { x: .25, y: .33, width: .2, height: .2, kind: 'product', polygon: [{ x: .25, y: .33 }, { x: .45, y: .33 }, { x: .45, y: .53 }, { x: .25, y: .53 }] };
  await ctx.route('**/agent/segment', r => r.fulfill({ json: { selections: [sel], selection: sel, model: 'stub' } }));
  await ctx.route('**/api/research', r => { const b = r.request().postDataJSON(); calls.research.push(b); const out = research(b); return r.fulfill({ status: out.status || 200, json: out.json }); });
  await ctx.route('**/api/jobs**', r => { calls.jobs.push(r.request().postData()); return r.fulfill({ status: 404, json: {} }); });
  await ctx.route('**/api/sellers', r => { calls.sellers.push(r.request().postDataJSON()); return r.fulfill({ headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ offers: [] }) + '\n' + JSON.stringify({ done: true }) + '\n' }); });
  await ctx.route('**/api/observe', r => { calls.observe.push(r.request().postDataJSON()); return r.fulfill({ json: { aisle: '', items: [] } }); });
  await ctx.route('**/api/decide', r => r.abort());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  return { ctx, page, errors, events, calls };
}
const btn = (f, name) => f.page.getByRole('button', { name, exact: true });
const scan = async f => { await f.page.locator('.crosshair').waitFor(); await f.page.mouse.click(180, 320); };
/** Whatever the page keeps in localStorage and IndexedDB (the vault's records as the page sees them). */
const storageOf = f => f.page.evaluate(async () => {
  const ls = JSON.stringify(Object.entries(localStorage));
  const idb = await new Promise(res => { const r = indexedDB.open('howmuch-vault', 1); r.onerror = () => res(null);
    r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('kv')) return res({ empty: true }); const t = db.transaction('kv', 'readonly'), s = t.objectStore('kv'), out = {};
      const qk = s.get('key'), qb = s.get('box'); t.oncomplete = () => { const k = qk.result, b = qb.result; out.key = k ? { type: k.type, extractable: k.extractable, algorithm: k.algorithm?.name, usages: k.usages } : null;
        out.box = b ? { iv: b.iv?.length, ct: b.ct?.byteLength, text: new TextDecoder('latin1').decode(new Uint8Array(b.ct)) } : null; res(out); }; }; });
  const exported = await (async () => { try { const r = await new Promise(res => { const q = indexedDB.open('howmuch-vault', 1); q.onsuccess = () => res(q.result); });
    const k = await new Promise(res => { const g = r.transaction('kv').objectStore('kv').get('key'); g.onsuccess = () => res(g.result); }); await crypto.subtle.exportKey('raw', k); return 'exported'; } catch (e) { return e.name; } })();
  return { ls, idb, exported };
});
const leaks = text => [KEY, SERP].filter(k => String(text).includes(k));

try {
  await server.listen(); browser = await chromium.launch();

  // 1. Onboarding: language → where you shop → Connect your keys → Check → login
  {
    const f = await open({ onboarded: false });
    await btn(f, 'Next').click(); await f.page.getByRole('heading', { name: 'Where do you shop?' }).waitFor(); await btn(f, 'Next').click();
    await f.page.getByRole('heading', { name: 'Connect your keys' }).waitFor();
    const page1 = (await f.page.locator('.ob-keys').innerText()).replace(/\s+/g, ' ');
    for (const s of ['your own AI and search keys', 'stay on this phone, encrypted', 'never stored on our server', 'SerpApi key — Google Lens (required)', 'Price search, pictures and labels all work.'])
      assert.ok(page1.includes(s), 'keys page says: ' + s);
    assert.equal(await f.page.locator('.ob-keys a[href="https://platform.openai.com/api-keys"]').count(), 1, 'how to get an OpenAI key');
    assert.equal(await f.page.locator('.ob-keys a[href="https://serpapi.com/manage-api-key"]').count(), 1, 'how to get a SerpApi key');
    await btn(f, 'Google Gemini').click(); assert.match(await f.page.locator('.keys-note.warn').innerText(), /Cannot search prices/, 'Gemini says it cannot search prices');
    await btn(f, 'OpenAI').click();
    assert.equal(await f.page.locator('[data-part="model"]').getAttribute('data-status'), 'missing');
    await f.page.getByRole('textbox', { name: 'API key', exact: true }).fill(KEY);   // type=password inputs keep the textbox role through aria-label
    await f.page.getByRole('textbox', { name: 'SerpApi key — Google Lens (required)', exact: true }).fill(SERP);
    if (shots) await f.page.screenshot({ path: shots + '/byok-onboarding.png' });
    await btn(f, 'Check').click();
    await f.page.locator('[data-part="model"][data-status="ok"]').waitFor(); await f.page.locator('[data-part="serp"][data-status="ok"]').waitFor();
    assert.match(await f.page.locator('[data-part="serp"]').innerText(), /99 searches left/);
    assert.equal(f.calls.check.length, 1); assert.equal(f.calls.check[0].byok.apiKey, KEY); assert.equal(f.calls.check[0].byok.provider, 'openai'); assert.equal(f.calls.check[0].byok.serpApiKey, SERP);
    assert.equal(await f.page.getByRole('textbox', { name: 'API key', exact: true }).inputValue(), '', 'the field empties; the saved key shows masked');
    assert.equal(await f.page.getByRole('textbox', { name: 'API key', exact: true }).getAttribute('placeholder'), '••••' + KEY.slice(-4));
    const st = await storageOf(f);
    assert.equal(leaks(st.ls).length, 0, 'no key in localStorage');
    assert.equal(st.idb.key.extractable, false); assert.equal(st.idb.key.algorithm, 'AES-GCM'); assert.equal(st.exported, 'InvalidAccessError', 'the vault key cannot be read out');
    assert.ok(st.idb.box.ct > 40 && st.idb.box.iv === 12); assert.equal(leaks(st.idb.box.text).length, 0, 'the vault holds ciphertext only');
    await btn(f, 'Next').click(); await f.page.getByRole('heading', { name: 'Log in' }).waitFor();
    for (let i = 0; i < 40 && !f.events.some(e => e.event === 'onboarding_page' && e.properties.page === 'keys'); i++) await f.page.waitForTimeout(250);
    assert.ok(f.events.some(e => e.event === 'onboarding_page' && e.properties.page === 'keys'), 'the keys page is counted (onboarding_page)');
    assert.equal(leaks(JSON.stringify(f.events)).length, 0, 'no key in any analytics event');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 2. Korean, server needs keys, none on this phone: the card says so, no research request; connecting runs the waiting search
  {
    const f = await open({ lang: 'ko', required: true });
    await f.page.waitForTimeout(300);
    await scan(f);
    const card = f.page.locator('.card[data-phase="needKeys"]'); await card.waitFor();
    assert.match(await card.innerText(), /키를 연결해야 가격을 찾을 수 있어요/);
    assert.equal(f.calls.research.length, 0, 'no research request without keys'); assert.equal(f.calls.observe.length, 0, 'no background read without keys');
    if (shots) await f.page.screenshot({ path: shots + '/byok-need-keys.png' });
    await card.getByRole('button', { name: '키 연결하기' }).click();
    const sheet = f.page.getByRole('dialog', { name: '내 API 키' }); await sheet.waitFor();
    await sheet.getByRole('textbox', { name: 'API 키', exact: true }).fill(KEY); await sheet.getByRole('textbox', { name: 'SerpApi 키 — Google Lens (필수)', exact: true }).fill(SERP);
    await sheet.getByRole('button', { name: '확인', exact: true }).click();
    await sheet.locator('[data-part="model"][data-status="ok"]').waitFor();
    await f.page.locator('.card[data-phase="complete"]').waitFor({ timeout: 15000 });
    assert.equal(f.calls.research.length, 1, 'the waiting search ran once');
    assert.deepEqual(f.calls.research[0].byok, { provider: 'openai', apiKey: KEY, model: 'gpt-6.1-terra', serpApiKey: SERP }, 'the request carries byok');
    // the detail asks for sellers with the keys
    await f.page.keyboard.press('Escape'); await f.page.locator('.card[data-phase="complete"] .card-main').click();
    await f.page.waitForTimeout(600);
    if (f.calls.sellers.length) assert.equal(f.calls.sellers.at(-1).byok?.apiKey, KEY, 'sellers carry byok');
    for (const o of f.calls.observe) assert.equal(o.byok?.apiKey, KEY, 'observe carries byok');
    assert.equal(leaks(JSON.stringify(f.events)).length, 0, 'no key in any analytics event');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }

  // 3. A refused key (401 byok_invalid) and 4. a server that answers byok_required without having said so
  {
    let mode = 'invalid';
    const f = await open({ required: false, research: () => mode === 'invalid' ? { status: 401, json: { error: 'byok_invalid' } } : { status: 401, json: { error: 'byok_required' } } });
    await f.page.waitForTimeout(300);
    await scan(f);
    await f.page.locator('.card[data-phase="needKeys"]').waitFor();
    assert.equal(f.calls.research.length, 1, 'no keys required: the search was sent');
    assert.ok(!('byok' in f.calls.research[0]), 'nothing to attach without keys');
    assert.match(await f.page.locator('.card[data-phase="needKeys"]').innerText(), /key was refused/);
    mode = 'required'; await f.page.locator('.card .card-dismiss').first().click(); await f.page.waitForTimeout(400);
    await f.page.mouse.click(200, 340);
    await f.page.locator('.card[data-phase="needKeys"]').waitFor();
    assert.match(await f.page.locator('.card[data-phase="needKeys"]').innerText(), /Connect your keys to find prices/);
    // the app learnt that this server needs keys: the next scan sends nothing
    const n = f.calls.research.length; await f.page.locator('.card .card-dismiss').first().click(); await f.page.waitForTimeout(400); await f.page.mouse.click(170, 330); await f.page.locator('.card[data-phase="needKeys"]').waitFor();
    assert.equal(f.calls.research.length, n, 'no request once the server said it needs keys');
    // Settings → My API keys: connect, then remove
    await f.page.getByRole('button', { name: 'Settings' }).click();
    await f.page.locator('[data-row="keys"]').click();
    const sheet = f.page.getByRole('dialog', { name: 'My API keys' }); await sheet.waitFor();
    await sheet.getByRole('textbox', { name: 'API key', exact: true }).fill(KEY); await btn(f, 'Check').click(); await sheet.locator('[data-part="model"][data-status="ok"]').waitFor();
    assert.equal(await sheet.locator('[data-part="serp"]').getAttribute('data-status'), 'missing', 'SerpApi not connected yet');
    await sheet.getByRole('button', { name: 'Remove keys' }).click(); await sheet.locator('[data-part="model"][data-status="missing"]').waitFor();
    const st = await storageOf(f); assert.equal(leaks(st.ls + JSON.stringify(st.idb)).length, 0);
    assert.equal(leaks(JSON.stringify(f.events)).length, 0, 'no key in any analytics event');
    assert.deepEqual(f.errors, []); await f.ctx.close();
  }
  console.log('byok browser: ok');
} finally { await browser?.close(); await server.close(); }
