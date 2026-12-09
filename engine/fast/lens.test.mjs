// Google Lens as the identifier (lens.mjs + the lane in index.mjs): title cleaning, trust and fallback rules, the phone's printed
// numbers against Lens's, Lens's candidate pages verified before they count, no identify calls when Lens names it, timing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLensTitle, lensName, productLike, printedConflict, numberAttrs, userSerpKey, serpKeyFor, lensLocale, lensImageFor, lensLookup, lensImageUrl } from './lens.mjs';
import { createFastLane, createFastResearch } from './index.mjs';

const KR = { region: 'KR', name: 'South Korea', currency: 'KRW', lang: 'Korean', words: { price: '가격', lowest: '최저가' }, commodityUnit: 'kg' };
const json = d => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
const html = body => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const ld = obj => `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body>x</body></html>`;
const answer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
const env = (o = {}) => ({ VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '100', FAST_THIN_WAIT_MS: '100', FAST_RETRY: 'off', ...o });
const wait = ms => new Promise(r => setTimeout(r, ms));
const price = n => ({ value: '₩' + n.toLocaleString('en-US'), extracted_value: n, currency: '₩' });
const match = (title, link, p) => ({ title, link, source: new URL(link).hostname, ...(p ? { price: price(p) } : {}) });

// What Lens answered for a photo of AirPods Pro 2 (shape of SerpApi's google_lens answer; titles as Korean shops list them).
const airpods = () => ({ knowledge_graph: [{ title: 'AirPods Pro (2nd generation)', subtitle: 'Earbuds' }], visual_matches: [
  match('Apple 에어팟 프로 2세대 USB-C 블루투스 이어폰 : 다나와 가격비교', 'https://prod.danawa.com/info/?pcode=1', 329000),
  match('[쿠팡 단독] Apple 에어팟 프로 2세대 USB-C | 쿠팡', 'https://www.coupang.com/vp/products/2', 299000),
  match('애플 에어팟 프로 2세대 C타입 MTJV3KH/A 정품 안심 거래', 'https://shopa.invalid/products/3', 305000),
  match('Apple 에어팟 프로 2세대 맥세이프 충전 케이스 단품 실리콘 케이스', 'https://shopb.invalid/products/4', 10400),   // an accessory, far cheaper
  match('Apple 에어팟 프로 2세대 USB-C 중고 A급', 'https://shopc.invalid/products/5', 190000),                  // used
  match('Apple 에어팟 프로 2세대 USB-C', 'https://shopd.invalid/goods/6', 309000),
  match('Apple 에어팟 프로 2세대 USB-C', 'https://shope.invalid/goods/7', 312000),
  match('Apple 에어팟 프로 2세대 무선 이어폰', 'https://shopf.invalid/item/8'),
] });
const recipes = () => ({ visual_matches: [match('감자 효능과 칼로리', 'https://blog.invalid/post/1'), match('감자조림 레시피 만드는 법', 'https://recipe.invalid/r/2'), match('감자 - 나무위키', 'https://namu.invalid/w/3')] });

/** Model calls (identify, the one quick check, searches) and page reads, recorded with their time. */
function world({ pages = {}, searchDelay = 0, reading = null, check = null } = {}) {
  const t0 = Date.now(), calls = { identify: [], check: [], search: [], pages: [] };
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body), text = b.input[0].content[0].text;
    if (!b.tools && /Identify the object/.test(text)) { calls.identify.push({ at: Date.now() - t0, model: b.model }); return json({ output: [{ type: 'message', content: [{ text: JSON.stringify(reading || {}) }] }] }); }
    if (!b.tools) { calls.check.push({ at: Date.now() - t0, text }); return json({ output: [{ type: 'message', content: [{ text: JSON.stringify(check ? check(text) : {}) }] }] }); }
    calls.search.push({ at: Date.now() - t0, text, domains: b.tools[0].filters?.allowed_domains || null });
    if (searchDelay) await wait(searchDelay);
    return json(answer([], []));
  };
  const pageFetch = async url => { calls.pages.push({ at: Date.now() - t0, url }); const p = pages[url]; return p ? html(p) : new Response('not found', { status: 404 }); };
  return { calls, fetchImpl, pageFetch, t0 };
}
const lensAnswer = (data, ms = 0) => (ms ? wait(ms) : Promise.resolve()).then(() => ({ data, ms: ms || 1, via: 'upload' }));
const agents = lane => Promise.all(['compare', 'open', 'malls'].map(f => lane.runAgent(f)));
const product = (name, price, o = {}) => ld({ '@type': 'Product', name, offers: { '@type': 'Offer', price, priceCurrency: 'KRW', availability: 'https://schema.org/InStock', ...o } });

test('title cleaning: shop suffixes, bracket noise, shop words and a cut-off last word go; a brand or generation in brackets stays', () => {
  assert.equal(cleanLensTitle('Apple 에어팟 프로 2세대 USB-C 블루투스 이어폰 : 다나와 가격비교'), 'Apple 에어팟 프로 2세대 USB-C 블루투스 이어폰');
  assert.equal(cleanLensTitle('[쿠팡 단독] Apple 에어팟 프로 2세대 USB-C | 쿠팡'), 'Apple 에어팟 프로 2세대 USB-C');
  assert.equal(cleanLensTitle('애플 에어팟 프로 2세대 C타입 MTJV3KH/A 정품 안심 거래'), '애플 에어팟 프로 2세대 C타입 MTJV3KH/A');
  assert.equal(cleanLensTitle('Apple 에어팟 프로 2세대 맥세이프 충전 케이스 USB-C 국내정품 무료배...'), 'Apple 에어팟 프로 2세대 맥세이프 충전 케이스 USB-C');
  assert.equal(cleanLensTitle('[삼성전자] 갤럭시 버즈3 프로 SM-R630N (정품) - 11번가'), '삼성전자 갤럭시 버즈3 프로 SM-R630N');
  assert.equal(cleanLensTitle('AirPods Pro (2nd generation) - Apple (KR)'), 'AirPods Pro (2nd generation)');
  assert.equal(cleanLensTitle('AirPods Pro - 2nd generation'), 'AirPods Pro - 2nd generation', 'a segment that is no shop stays');
  assert.equal(cleanLensTitle('Dyson V15 Detect Absolute 무선청소기 | 네이버 쇼핑'), 'Dyson V15 Detect Absolute 무선청소기');
  assert.equal(cleanLensTitle('LEGO 42096 Porsche 911 RSR - Amazon.com'), 'LEGO 42096 Porsche 911 RSR');
  assert.equal(cleanLensTitle('쿠팡! | 다이슨 V15 디텍트'), '다이슨 V15 디텍트');
  assert.equal(cleanLensTitle('【당일발송】 [무료배송] 나이키 에어포스 1 07 CW2288-111'), '나이키 에어포스 1 07 CW2288-111');
});

test('the name: the title most top matches share, its brand and other spellings, a model code; recipes are no product', () => {
  const n = lensName(airpods());
  assert.equal(n.brand, 'Apple'); assert.match(n.name, /^Apple 에어팟 프로 2세대/); assert.equal(n.model, n.name.slice('Apple '.length));
  assert.ok(n.brandAliases.includes('애플'), 'the Korean spelling of the brand: ' + n.brandAliases);
  assert.ok(n.modelAliases.includes('MTJV3KH/A') && n.code === 'MTJV3KH/A');
  assert.ok(!n.name.includes('다나와') && !n.name.includes('쿠팡'));
  assert.equal(n.category, 'electronics'); assert.equal(n.subcategory, 'Earbuds');
  assert.ok(productLike(airpods()));
  assert.equal(productLike(recipes()), false, 'recipes and articles: no product');
  assert.equal(productLike({ visual_matches: [] }), false); assert.equal(lensName({ visual_matches: [] }), null);
});

test('printed numbers: one printed value replaces Lens\'s; several, none Lens\'s, stay unresolved; sizes and generations, not networks', () => {
  assert.deepEqual(numberAttrs('갤럭시 S24 5G 256GB 2세대 44mm 2nd gen').map(a => a.unit + a.value), ['gb256', 'gen2', 'mm44', 'gen2']);
  const one = printedConflict('Apple Watch SE 2세대 44mm', ['Apple Watch', 'GPS 40mm']);
  assert.equal(one.name, 'Apple Watch SE 2세대 40mm'); assert.deepEqual(one.fixed, [{ unit: 'mm', lens: 44, printed: 40 }]);
  assert.equal(printedConflict('Apple Watch SE 44mm', ['44mm', 'GPS']).fixed.length, 0, 'the print agrees');
  assert.equal(printedConflict('에어팟 프로 3세대', ['AirPods Pro 2nd generation']).name, '에어팟 프로 2세대');
  const two = printedConflict('Apple Watch SE 44mm', ['40mm', '41mm']);
  assert.equal(two.unresolved.length, 1); assert.deepEqual(two.unresolved[0].printed, [40, 41]);
  assert.equal(printedConflict('Samsung 990 PRO 2TB', []).fixed.length, 0, 'no print, nothing to correct');
});

test('BYOK key and image: the shopper\'s key first (shape-checked), else the server\'s; the image under 500 KB; Google locale per market', () => {
  const mine = 'a'.repeat(64);
  assert.equal(serpKeyFor({ byok: { serpApiKey: mine } }, { SERPAPI_KEY: 'server' }), mine);
  assert.equal(serpKeyFor({ byok: { serpApiKey: 'x y' } }, { SERPAPI_KEY: 'server' }), 'server');
  assert.equal(serpKeyFor({}, {}), ''); assert.equal(userSerpKey('short'), ''); assert.equal(userSerpKey('<script>' + 'a'.repeat(40)), '');
  const small = 'data:image/jpeg;base64,' + Buffer.alloc(1000).toString('base64'), big = 'data:image/png;base64,' + Buffer.alloc(600 * 1024).toString('base64');
  assert.equal(lensImageFor({ cutoutDataUrl: big, labelDataUrl: small }).bytes.length, 1000, 'a cut-out over 500 KB: the close-up');
  assert.equal(lensImageFor({ lensDataUrl: small, cutoutDataUrl: big }).type, 'image/jpeg');
  assert.equal(lensImageFor({ cutoutDataUrl: big }), null);
  assert.equal(lensImageUrl({ lensImageUrl: 'http://x.y/a.jpg' }), ''); assert.equal(lensImageUrl({ lensImageUrl: 'https://u:p@x.y/a.jpg' }), '');
  assert.deepEqual(lensLocale(KR), { hl: 'ko', country: 'kr' }); assert.deepEqual(lensLocale({ region: 'GB' }), { hl: 'en', country: 'uk' });
});

test('Lens call: the image is uploaded (image_id), then searched; "no results" is empty; errors never carry the key', async () => {
  const key = 'b'.repeat(64), seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method || 'GET', form: init.body instanceof FormData ? [...init.body.keys()] : null, key: init.body instanceof FormData ? init.body.get('api_key') : null });
    if (String(url).startsWith('https://serpapi.com/image')) return json({ image_id: 'img123' });
    return json({ visual_matches: [match('Apple 에어팟 프로 2세대', 'https://shopd.invalid/goods/6', 309000)] });
  };
  const image = lensImageFor({ cutoutDataUrl: 'data:image/jpeg;base64,' + Buffer.alloc(10).toString('base64') });
  const r = await lensLookup({ image }, { key, market: KR, fetchImpl });
  assert.equal(r.via, 'upload'); assert.equal(r.data.visual_matches.length, 1);
  assert.equal(seen[0].method, 'POST'); assert.deepEqual(seen[0].form, ['image', 'api_key']); assert.equal(seen[0].key, key);
  const q = new URL(seen[1].url).searchParams; assert.equal(q.get('engine'), 'google_lens'); assert.equal(q.get('image_id'), 'img123'); assert.equal(q.get('hl'), 'ko'); assert.equal(q.get('country'), 'kr'); assert.equal(q.get('url'), null);
  const none = await lensLookup({ imageId: 'abc123' }, { key, market: KR, fetchImpl: async () => json({ error: "Google Lens hasn't returned any results for this query." }) });
  assert.deepEqual(none.data.visual_matches, []);
  const bad = await lensLookup({ imageId: 'abc123' }, { key, market: KR, fetchImpl: async () => { throw Error('fetch failed for https://serpapi.com/search.json?api_key=' + key); } });
  assert.deepEqual(Object.keys(bad).sort(), ['error', 'ms']); assert.ok(!JSON.stringify(bad).includes(key));
  const keep = setTimeout(() => {}, 1000);   // AbortSignal.timeout does not keep the test process alive
  const slow = await lensLookup({ imageId: 'abc123' }, { key, market: KR, ms: 30, fetchImpl: (u, init) => new Promise((_, j) => init.signal.addEventListener('abort', () => j(init.signal.reason))) });
  clearTimeout(keep); assert.equal(slow.error, 'timeout');
});

test('Lens names it: exact, no model reads the picture, the searches use Lens\'s name, the name is shown at once', async () => {
  const w = world(), names = [];
  const lane = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, onName: n => names.push(n), lens: lensAnswer(airpods()) });
  const v = await lane.verdict; await agents(lane);
  assert.equal(v.level, 'exact'); assert.equal(v.lens, true); assert.equal(v.id.brand, 'Apple'); assert.match(v.id.model, /^에어팟 프로 2세대/);
  assert.equal(w.calls.identify.length, 0, 'no identify call when Lens names it');
  assert.equal(w.calls.check.length, 0);
  assert.ok(w.calls.search.length >= 3 && w.calls.search.every(c => /Apple 에어팟 프로 2세대/.test(c.text)), w.calls.search.map(c => c.text).join('\n'));
  assert.match(names[0], /^Apple 에어팟 프로 2세대/);
  const s = lane.lensStats(); assert.equal(s.ran, true); assert.equal(s.named, true); assert.equal(s.fallback_reason, '');
});

test('fallback to the readings: Lens failed, found nothing, or shows no product (recipes)', async () => {
  const reading = { kind: 'product', level: 'exact', brand: 'Samsung', model: '990 PRO 2TB', koreanName: '삼성전자 990 PRO 2TB', type: 'SSD', confidence: .95 };
  for (const [make, reason] of [[() => Promise.resolve({ error: 'timeout', ms: 7000 }), 'timeout'], [() => lensAnswer({ visual_matches: [] }), 'empty'], [() => lensAnswer(recipes()), 'not_product'], [() => Promise.reject(Error('x')), 'error']]) {
    const lens = make();
    const w = world({ reading });
    const lane = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, lens });
    const v = await lane.verdict; await agents(lane);
    assert.ok(w.calls.identify.length >= 2, reason + ': the readings run'); assert.equal(v.level, 'exact'); assert.ok(!v.lens);
    assert.equal(lane.lensStats().fallback_reason, reason); assert.equal(lane.lensStats().named, false);
    assert.ok(w.calls.search.some(c => /990 PRO/.test(c.text)), reason + ': the reading\'s name is searched (the agents asked before Lens answered)');
  }
});

test('the phone\'s print contradicts Lens\'s size: the printed value is used (no model call); unresolvable by text: one quick look', async () => {
  const watch = () => ({ visual_matches: ['Apple 워치 SE 2세대 GPS 44mm 미드나이트', 'Apple 워치 SE 2세대 GPS 44mm', '애플워치 SE 2세대 44mm GPS'].map((t, i) => match(t, `https://shop${i}.invalid/products/${i}`, 329000)) });
  const w = world();
  const lane = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, printed: ['Apple Watch SE', 'GPS 40mm'], lens: lensAnswer(watch()) });
  const v = await lane.verdict; await agents(lane);
  assert.match(v.id.query, /40mm/); assert.doesNotMatch(v.id.query, /44mm/); assert.ok(!v.id.otherNames.some(n => /44mm/.test(n)), 'no alias with Lens\'s size');
  assert.equal(w.calls.identify.length + w.calls.check.length, 0); assert.equal(lane.lensStats().conflict, 'printed');
  assert.ok(w.calls.search.every(c => !/44mm/.test(c.text)));
  // Two printed sizes, neither Lens's: one quick check picks one.
  const w2 = world({ check: () => ({ value: 41 }) });
  const lane2 = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w2.fetchImpl, pageFetch: w2.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, printed: ['40mm', '41mm'], lens: lensAnswer(watch()) });
  const v2 = await lane2.verdict;
  assert.match(v2.id.query, /41mm/); assert.equal(w2.calls.check.length, 1); assert.equal(w2.calls.identify.length, 0); assert.equal(lane2.lensStats().conflict, 'checked');
  // The check cannot tell: the readings run.
  const w3 = world({ check: () => ({ value: null }), reading: { kind: 'product', level: 'type', type: '스마트워치', confidence: .5 } });
  const lane3 = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w3.fetchImpl, pageFetch: w3.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, printed: ['40mm', '41mm'], lens: lensAnswer(watch()) });
  await lane3.verdict;
  assert.equal(lane3.lensStats().fallback_reason, 'conflict'); assert.ok(w3.calls.identify.length >= 2);
});

test('Lens\'s candidate pages count only when the shop\'s own page confirms them: no accessory, used, walled-off shop or other product', async () => {
  const pages = {
    'https://shopa.invalid/products/3': product('애플 에어팟 프로 2세대 USB-C', 305000),
    'https://shopd.invalid/goods/6': product('Apple 에어팟 프로 2세대 USB-C', 289000),                 // the page's price corrects Lens's
    'https://shope.invalid/goods/7': product('Apple 에어팟 프로 2세대 USB-C', 312000, { availability: 'https://schema.org/OutOfStock' }),
    'https://shopb.invalid/products/4': product('에어팟 프로 2세대 실리콘 케이스', 10400),
    'https://shopc.invalid/products/5': product('Apple 에어팟 프로 2세대 USB-C', 190000, { itemCondition: 'https://schema.org/UsedCondition' }),
  };
  const w = world({ pages }), prelim = [];
  const lane = createFastLane({ env: env(), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, lens: lensAnswer(airpods()), onPreliminary: p => prelim.push(p) });
  const out = await agents(lane);
  const offers = out.filter(Boolean).flatMap(r => r.offers);
  const opened = w.calls.pages.map(p => p.url);
  assert.ok(!opened.some(u => /coupang|danawa/.test(u)), 'search_only shops are never opened');
  assert.ok(!opened.includes('https://shopb.invalid/products/4') && !opened.includes('https://shopc.invalid/products/5'), 'the accessory and the used one are left out before any page');
  assert.deepEqual(offers.map(o => o.url).sort(), ['https://shopa.invalid/products/3', 'https://shopd.invalid/goods/6']);
  assert.ok(offers.every(o => o.verified === true), 'every Lens price was checked on the shop\'s page');
  assert.equal(offers.find(o => o.url.includes('shopd')).price, 289000);
  assert.ok(!offers.some(o => o.price === 299000 || o.price === 329000 || o.price === 10400), 'never Lens\'s price as is');
  assert.equal(new Set(out.filter(Boolean).filter(r => r.offers.length).map((r, i) => i)).size >= 1, true);
  const s = lane.lensStats(); assert.equal(s.candidates, 5); assert.equal(s.verified, 2); assert.ok(s.pages <= 4);
  assert.ok(prelim.length && prelim[0].count === 2, 'the confirmed Lens prices are the first price shown');
  // Two shops' confirmed pages go to two agents (independent sources for the core's agreement rule).
  const holders = out.filter(r => r?.offers.some(o => /shopa|shopd/.test(o.url))); assert.equal(holders.length, 2);
});

test('timing: Lens runs first; the name shows the moment it answers; its pages are read while the searches run', async () => {
  const pages = { 'https://shopd.invalid/goods/6': product('Apple 에어팟 프로 2세대 USB-C', 309000) };
  const w = world({ pages, searchDelay: 250 }), events = [];
  const lane = createFastLane({ env: env({ FAST_WAIT_COMPARE_MS: '400', FAST_THIN_WAIT_MS: '50' }), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, lens: lensAnswer(airpods(), 120), onName: () => events.push(Date.now() - w.t0) });
  assert.equal(w.calls.search.length + w.calls.identify.length, 0, 'nothing else waits for Lens but the name; no model call before it');
  await agents(lane);
  const firstSearch = Math.min(...w.calls.search.map(c => c.at)), firstPage = Math.min(...w.calls.pages.map(p => p.at));
  assert.ok(events[0] >= 110 && events[0] < 220, 'the name at Lens\'s answer: ' + events[0]);
  assert.ok(firstSearch >= 110 && firstSearch < 220, 'the searches start with Lens\'s name: ' + firstSearch);
  assert.ok(firstPage >= 110 && firstPage < firstSearch + 250, 'the candidate pages are read before the searches answer: ' + firstPage);
  assert.equal(w.calls.identify.length, 0);
});

test('end to end with the core: the shopper\'s own SerpApi key, the photo uploaded, exact answer, lens telemetry; no key → the readings', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research || !marketFor) return;
  const key = 'c'.repeat(64), serp = [], ids = [], searches = [];
  const urls = { compare: ['https://search.shopping.naver.com/catalog/11'], open: ['https://shopx.invalid/products/12'], malls: ['https://www.coupang.com/vp/products/13', 'https://www.11st.co.kr/products/14'] };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://serpapi.com/')) { serp.push({ u, key: init.body instanceof FormData ? init.body.get('api_key') : new URL(u).searchParams.get('api_key') }); return u.startsWith('https://serpapi.com/image') ? json({ image_id: 'img9' }) : json(airpods()); }
    if (init.method === 'GET') return new Response('nf', { status: 404 });
    const b = JSON.parse(init.body), text = b.input[0].content[0].text;
    if (!b.tools) { ids.push(text); return json({ output: [{ type: 'message', content: [{ text: JSON.stringify({ kind: 'product', level: 'exact', brand: 'Apple', model: 'AirPods Pro 2', koreanName: 'Apple 에어팟 프로 2', type: '이어폰', confidence: .95 }) }] }] }); }
    searches.push(text);
    const allowed = b.tools[0].filters?.allowed_domains, focus = !allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare', list = urls[focus];
    return json(answer(list.map((x, i) => ({ title: 'Apple 에어팟 프로 2세대 USB-C', price: 299000 + i * 1000, url: x, seller: 's', quote: (299000 + i * 1000).toLocaleString('en-US') + '원' })), list));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '50', FAST_GRACE_MS: '50', FAST_RETRY: 'off', FAST_VERIFY: 'off' } });
  const img = 'data:image/jpeg;base64,' + Buffer.alloc(64).toString('base64');
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR', byok: { serpApiKey: key } });
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model'); assert.equal(r.candidates[0].brand, 'Apple');
  assert.equal(ids.length, 0, 'no identify call');
  assert.deepEqual(serp.map(s => s.u.split('?')[0]), ['https://serpapi.com/image', 'https://serpapi.com/search.json']); assert.ok(serp.every(s => s.key === key));
  assert.equal(r.lens.ran, true); assert.equal(r.lens.named, true); assert.equal(r.lens.via, 'upload'); assert.ok(Number.isFinite(r.lens.ms));
  assert.ok(!JSON.stringify(r).includes(key), 'the key is never echoed');
  // No key anywhere: Lens is skipped, the readings name it.
  serp.length = 0;
  const r2 = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' });
  assert.equal(serp.length, 0); assert.ok(ids.length >= 2); assert.deepEqual(r2.lens, { ran: false, fallback_reason: 'no_key' });
  // A typed name needs no Lens.
  const r3 = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR', modelHint: 'AirPods Pro 2', byok: { serpApiKey: key } });
  assert.equal(serp.length, 0); assert.equal(r3.lens.fallback_reason, 'typed');
});

test('review: the name is never a one-word title or a rare accessory; a repeated title wins; shop words are whole words', () => {
  const sony = { visual_matches: [...Array(4)].map((_, i) => match('Sony WH-1000XM5', `https://s${i}.invalid/products/${i}`, 400000)).concat([match('Sony WH-1000XM5 Carrying Case', 'https://c1.invalid/products/1', 30000), match('Sony WH-1000XM5 Carrying Case', 'https://c2.invalid/products/2', 31000), match('Apple Store | Apple', 'https://www.apple.invalid/kr/')]) };
  assert.equal(lensName(sony).name, 'Sony WH-1000XM5');
  const apple = { visual_matches: [match('Apple', 'https://a.invalid/'), ...['Apple 에어팟 프로 2세대', 'Apple 에어팟 프로 2세대 USB-C', '애플 에어팟 프로 2세대'].map((t, i) => match(t, `https://x${i}.invalid/products/${i}`, 300000))] };
  assert.match(lensName(apple).name, /에어팟 프로 2세대/);
  assert.equal(cleanLensTitle('Patagonia Baggies Shorts - Small'), 'Patagonia Baggies Shorts - Small');
  assert.equal(cleanLensTitle('[몰스킨] 클래식 노트'), '몰스킨 클래식 노트');
  assert.equal(cleanLensTitle('[롯데] 가나초콜릿'), '롯데 가나초콜릿');
  assert.equal(cleanLensTitle('가나초콜릿 | 롯데ON'), '가나초콜릿');
});

test('review: conflict offsets stay right after an earlier fix; nutrition claims are no size; a 5× weight gap asks the picture', () => {
  const c = printedConflict('Galaxy Tab 128GB 11inch', ['64GB', '12inch', '13inch']);
  assert.equal(c.name, 'Galaxy Tab 64GB 11inch'); assert.equal(c.unresolved.length, 1);
  const { applyValue } = { applyValue: (n, u, v) => n.slice(0, u.start) + n.slice(u.start, u.end).replace(u.digits, String(v)) + n.slice(u.end) };
  assert.equal(applyValue(c.name, c.unresolved[0], 12), 'Galaxy Tab 64GB 12inch');
  assert.equal(printedConflict('마이프로틴 임팩트 웨이 500g', ['단백질 20g', 'IMPACT WHEY']).name, '마이프로틴 임팩트 웨이 500g', 'a claim is no size');
  const far = printedConflict('마이프로틴 임팩트 웨이 500g', ['20g']); assert.equal(far.fixed.length, 0); assert.equal(far.unresolved.length, 1, '25× off: the picture decides');
  assert.equal(printedConflict('햇반 210g', ['200g']).name, '햇반 200g', 'close sizes: the print wins');
});

test('review: an image_id from the phone is searched, not uploaded again; the code of Lens\'s variant goes when the print changes it', async () => {
  const seen = [];
  const fetchImpl = async url => { seen.push(String(url).split('?')[0]); return json({ visual_matches: [] }); };
  const r = await lensLookup({ image: lensImageFor({ cutoutDataUrl: 'data:image/jpeg;base64,AAAA' }), imageId: 'phone_img_1' }, { key: 'd'.repeat(64), market: KR, fetchImpl });
  assert.equal(r.via, 'image_id'); assert.deepEqual(seen, ['https://serpapi.com/search.json']);
  const watch = { visual_matches: ['Apple 워치 SE 2세대 44mm MXE73KH/A', 'Apple 워치 SE 2세대 44mm MXE73KH/A', 'Apple 워치 SE 2세대 44mm'].map((t, i) => match(t, `https://w${i}.invalid/products/${i}`, 329000)) };
  const w = world();
  const lane = createFastLane({ env: env({ FAST_VERIFY: 'off' }), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: KR, printed: ['40mm'], lens: lensAnswer(watch) });
  const v = await lane.verdict; await agents(lane);
  assert.match(v.id.query, /40mm/); assert.equal(v.id.code, ''); assert.ok(!v.id.otherNames.includes('MXE73KH/A'));
});

test('review: euro prices with a decimal comma or thousands dots count; a page selling new and used gives the new price', async () => {
  const EU = { region: 'EU', name: 'Europe', currency: 'EUR', lang: 'English', words: { price: 'Preis', lowest: 'bester Preis' }, commodityUnit: 'kg' };
  const data = { visual_matches: ['Sony WH-1000XM5 Kopfhörer', 'Sony WH-1000XM5', 'Sony WH-1000XM5 Schwarz'].map((t, i) => ({ title: t, link: `https://e${i}.invalid/products/${i}`, source: 'e', price: { value: ['249,99 €', '1.299 €', '259,00 €'][i], extracted_value: [249.99, 1299, 259][i], currency: '€' } })) };
  const pages = { 'https://e0.invalid/products/0': ld({ '@type': 'Product', name: 'Sony WH-1000XM5', offers: [{ '@type': 'Offer', price: 249.99, priceCurrency: 'EUR', itemCondition: 'https://schema.org/NewCondition', availability: 'InStock' }, { '@type': 'Offer', price: 150, priceCurrency: 'EUR', itemCondition: 'https://schema.org/UsedCondition', availability: 'InStock' }] }) };
  const w = world({ pages });
  const lane = createFastLane({ env: env(), fetchImpl: w.fetchImpl, pageFetch: w.pageFetch })(['data:image/png;base64,AAAA'], { market: EU, lens: lensAnswer(data) });
  const out = await agents(lane), offers = out.filter(Boolean).flatMap(r => r.offers);
  assert.equal(lane.lensStats().candidates, 3, 'both euro formats read (a decimal comma, thousands dots)');
  const e0 = offers.find(o => o.url.includes('e0')); assert.equal(e0?.price, 249.99, 'the new price, not the used seller\'s');
});

test('review: the shopper\'s SerpApi key never reaches the core', async () => {
  let seen = null;
  const core = { marketFor: () => KR, agentResearch: async (body) => { seen = body; return { status: 'no_result', candidates: [], offers: [] }; } };
  const run = createFastResearch({ core, fetchImpl: async () => json({}), env: { FAST_LANE: 'off' } });
  await run({ cutoutDataUrl: 'data:image/png;base64,AAAA', imageDataUrl: 'data:image/png;base64,AAAA', byok: { serpApiKey: 'e'.repeat(64) } });
  assert.equal(seen.byok, undefined);
});
