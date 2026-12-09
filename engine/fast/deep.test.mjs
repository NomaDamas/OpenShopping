// Look deeper only when needed: one more step on a price-less page, several wordings in one quick search, one retry on a thin
// result, and the bookshops read directly for a book (in the price lane and in the sellers search).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextHop, aboutOffer, siteOf, MAX_HOPS } from './verify.mjs';
import { createVerifier, createFastLane, createFastResearch, createSellerFinder, searchQueries, cleanIdentity } from './index.mjs';

const ld = obj => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;
const html = body => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const KR = { region: 'KR', name: 'South Korea', currency: 'KRW', lang: 'Korean', words: { price: '가격', lowest: '최저가' }, commodityUnit: 'kg' };
const answer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
const json = d => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
// A request that never answers. AbortSignal.timeout's timer does not keep the process alive: a test timer does, until the abort.
const never = init => new Promise((_, j) => { const t = setTimeout(() => j(Error('test timer')), 5000); init.signal.addEventListener('abort', () => { clearTimeout(t); j(init.signal.reason); }); });

test('next hop: canonical / og:url of the same site, else a product link that names the product; never another site, a list or the same page', () => {
  const page = 'https://www.shop.co.kr/display/option?id=5';
  assert.equal(siteOf('m.11st.co.kr'), '11st.co.kr'); assert.equal(siteOf('shop.example.com'), 'example.com');
  assert.equal(nextHop('<link rel="canonical" href="https://m.shop.co.kr/goods/77">', page), 'https://m.shop.co.kr/goods/77');
  assert.equal(nextHop('<meta property="og:url" content="/goods/78">', page), 'https://www.shop.co.kr/goods/78', 'relative og:url');
  assert.equal(nextHop('<link rel="canonical" href="https://www.shop.co.kr/display/option?id=5">', page), null, 'the same page');
  assert.equal(nextHop('<link rel="canonical" href="https://www.other.com/goods/1">', page), null, 'another site');
  assert.equal(nextHop('<link rel="canonical" href="https://www.shop.co.kr/search?q=x">', page), null, 'a search page');
  const links = '<a href="/goods/1">다른 상품 에어팟</a><a href="/goods/2"><span>삼성전자 990 PRO 2TB</span></a><a href="/search?q=990">990 PRO 2TB 검색</a><a href="https://evil.com/goods/3">삼성전자 990 PRO 2TB</a>';
  assert.equal(nextHop(links, page, '삼성전자 990 PRO 2TB'), 'https://www.shop.co.kr/goods/2');
  assert.equal(nextHop('<a href="/product/detail?productId=9">990 PRO 상세보기</a>', page, '990 PRO'), 'https://www.shop.co.kr/product/detail?productId=9', 'a "상세보기" link naming one word');
  assert.equal(nextHop('<a href="/goods/9">상세보기</a><a href="/about">990 PRO 2TB</a>', page, '990 PRO 2TB'), null, 'no product words / no product path');
  assert.ok(aboutOffer({ name: '삼성전자 990 PRO 2TB' }, '990 PRO 2TB NVMe')); assert.ok(!aboutOffer({ name: '로지텍 마우스 MX Master' }, '삼성전자 990 PRO 2TB')); assert.ok(aboutOffer({ name: '' }, '990 PRO'), 'a page naming no product, an offer with words');
});

const offer = (url, price, title = '삼성전자 990 PRO 2TB') => ({ url, title, price, currency: 'KRW', condition: 'new', quote: price.toLocaleString('en-US') + '원' });
test('verifier: a price-less page is followed to the product page (≤ 2 more steps, counted); the price there corrects the offer', async () => {
  const pages = {
    'https://www.shop.co.kr/display/a': '<p>옵션을 선택하세요</p><link rel="canonical" href="https://www.shop.co.kr/display/b">',
    'https://www.shop.co.kr/display/b': '<p>상품 안내</p><a href="/goods/100">삼성전자 990 PRO 2TB 상세보기</a>',
    'https://www.shop.co.kr/goods/100': ld({ '@type': 'Product', name: '삼성전자 990 PRO 2TB', offers: { price: 287000, priceCurrency: 'KRW', availability: 'InStock' } }),
  };
  const asked = [], fetchImpl = async url => { asked.push(url); return html(pages[url] || '<p>none</p>'); };
  const v = createVerifier({ fetchImpl: async (u, i) => fetchImpl(u, i), market: KR, env: {} });
  const out = await v.check([offer('https://www.shop.co.kr/display/a', 299000)], { want: '990 PRO 2TB', exact: true });
  assert.deepEqual(asked, Object.keys(pages), 'two more steps, in order');
  assert.equal(v.stats.hops, 2); assert.equal(v.stats.pages, 1, 'steps are not pages of the budget');
  assert.equal(out[0].price, 287000); assert.equal(out[0].verified, true);
});

test('verifier: at most MAX_HOPS steps, never off the site, and the whole look stays inside the verify budget', async () => {
  assert.equal(MAX_HOPS, 2);
  let n = 0; const loop = async url => { n++; const i = Number(/p(\d+)$/.exec(url)?.[1] || 0); return html(`<link rel="canonical" href="https://www.shop.co.kr/goods/p${i + 1}">`); };
  const v = createVerifier({ fetchImpl: loop, market: KR, env: {} });
  await v.check([offer('https://www.shop.co.kr/goods/p0', 1000)], { exact: true });
  assert.equal(n, 1 + MAX_HOPS); assert.equal(v.stats.hops, MAX_HOPS);
  let slow = 0; const crawl = async (url, init) => { slow++; if (slow === 1) return html('<link rel="canonical" href="https://www.shop.co.kr/goods/next">'); return never(init); };
  const v2 = createVerifier({ fetchImpl: crawl, market: KR, env: { FAST_VERIFY_MS: '300', FAST_VERIFY_PAGE_MS: '3000' } });
  const t0 = Date.now(); const out = await v2.check([offer('https://www.shop.co.kr/goods/first', 1000)], { exact: true });
  assert.ok(Date.now() - t0 < 900, 'took ' + (Date.now() - t0)); assert.equal(out[0].price, 1000, 'nothing read: the offer stays');
  const unrelated = async url => html(url.endsWith('/a') ? '<link rel="canonical" href="https://www.shop.co.kr/goods/list">' : ld({ '@type': 'Product', name: '로지텍 MX Master 3S 마우스', offers: { price: 99000, priceCurrency: 'KRW' } }));
  const v3 = createVerifier({ fetchImpl: unrelated, market: KR, env: {} });
  const o3 = await v3.check([offer('https://www.shop.co.kr/goods/a', 289000)], { exact: true });
  assert.equal(o3[0].price, 289000, 'a page reached by a step that is about another product is not read as this one');
});

const samsung = { kind: 'product', level: 'exact', brand: 'Samsung', brandKo: '삼성전자', model: '990 PRO 2TB', printed: '990 PRO 2TB', maker: 'Samsung', code: 'MZ-V9P2T0BW', koreanName: '삼성전자 990 PRO 2TB', type: 'SSD', category: 'electronics', confidence: .95 };
test('quick search wordings: the printed name, the Latin name, the model code with the brand; repeats left out; one for a commodity', () => {
  const id = cleanIdentity(samsung);
  assert.deepEqual(searchQueries(id, 'open', KR), ['삼성전자 990 PRO 2TB 최저가', 'Samsung 990 PRO 2TB 최저가', '삼성전자 MZ-V9P2T0BW']);
  assert.deepEqual(searchQueries(id, 'open', KR, 1), ['삼성전자 990 PRO 2TB 최저가'], 'FAST_QUERIES=1: the one query of before');
  const book = cleanIdentity({ kind: 'product', level: 'exact', brand: '김영사', model: '생각에 관한 생각', printed: '생각에 관한 생각', maker: '김영사', author: '대니얼 카너먼', code: '9788934981213', type: '책', confidence: .9 });
  assert.deepEqual(searchQueries({ ...book, otherNames: ['Thinking, Fast and Slow'] }, 'malls', KR), ['김영사 생각에 관한 생각 가격', 'Thinking, Fast and Slow 가격', '김영사 9788934981213']);
  assert.equal(searchQueries(cleanIdentity({ kind: 'product', level: 'commodity', type: '감자', koreanName: '감자', unit: 'kg' }), 'open', KR).length, 1);
});

/** A fake model + search tool. reading: the identification; reply(prompt, domains) → { offers, sources } for a search. */
function fakeModel(reading, reply, { delay = 0 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (init?.method === 'GET') return html('<p>x</p>');
    const b = JSON.parse(init.body);
    if (!b.tools) return json({ output: [{ type: 'message', content: [{ text: JSON.stringify(reading) }] }] });
    const text = b.input[0].content[0].text, domains = b.tools[0].filters?.allowed_domains || null; calls.push({ text, domains, maxCalls: b.max_tool_calls });
    if (delay) await new Promise((r, j) => { const t = setTimeout(r, delay); init.signal?.addEventListener('abort', () => { clearTimeout(t); j(init.signal.reason); }); });
    const { offers = [], sources = offers.map(o => o.url) } = reply(text, domains) || {};
    return json(answer(offers, sources));
  };
  return { calls, fetchImpl };
}
const env = (o = {}) => ({ VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_MODEL: 'quick', FAST_WAIT_COMPARE_MS: '100', FAST_THIN_WAIT_MS: '100', FAST_VERIFY: 'off', ...o });
const runLane = async (lane, opts = {}) => { const l = lane(['data:image/png;base64,AAAA'], { market: KR, ...opts }); const out = await Promise.all(['compare', 'open', 'malls'].map(f => l.runAgent(f))); return { l, out }; };

test('FAST_QUERIES=3: one call with an objective and three wordings, up to 3 tool calls; the default keeps one query', async () => {
  const m = fakeModel(samsung, () => ({}));
  await runLane(createFastLane({ env: env({ FAST_QUERIES: '3', FAST_RETRY: 'off' }), fetchImpl: m.fetchImpl }));
  assert.ok(m.calls.length >= 3);
  for (const c of m.calls) { assert.equal(c.maxCalls, 3); assert.match(c.text, /^Objective: .*1\) 삼성전자 990 PRO 2TB .*2\) Samsung 990 PRO 2TB .*3\) 삼성전자 MZ-V9P2T0BW/); }
  const d = fakeModel(samsung, () => ({}));
  await runLane(createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: d.fetchImpl }));
  for (const c of d.calls) { assert.equal(c.maxCalls, 1); assert.match(c.text, /^Make exactly one web search: 삼성전자 990 PRO 2TB (최저가|가격)\n/); }
});

test('thin result: fewer than 2 listings → one more search, other wording, no domain filter, bounded; reported once, counted', async () => {
  const shop = (u, p) => ({ title: '삼성전자 990 PRO 2TB', price: p, url: u, seller: 's', quote: p.toLocaleString('en-US') + '원' });
  const m = fakeModel(samsung, (text, domains) => {
    if (/^Make exactly one web search: 990 PRO 2TB 최저가/.test(text)) return { offers: [shop('https://www.11st.co.kr/products/1', 289000), shop('https://www.kurly.com/goods/2', 291000)] };
    return domains?.includes('danawa.com') ? { offers: [shop('https://prod.danawa.com/info/?pcode=1', 290000)] } : {};
  });
  const { l, out } = await runLane(createFastLane({ env: env(), fetchImpl: m.fetchImpl }));
  const retries = m.calls.filter(c => /^Make exactly one web search: 990 PRO 2TB 최저가/.test(c.text));
  assert.equal(retries.length, 1, 'one retry for the whole request'); assert.equal(retries[0].domains, null, 'no domain filter');
  assert.deepEqual(out.map(r => r.offers.length), [1, 2, 0], 'the retry is reported by the first agent that found nothing (open)');
  assert.deepEqual([l.verifyStats().retries, l.verifyStats().retry_found], [1, 2]);
  const rich = fakeModel(samsung, (text, domains) => ({ offers: [shop(`https://www.11st.co.kr/products/${domains ? domains[0].length : 0}`, 289000)] }));
  const r2 = await runLane(createFastLane({ env: env(), fetchImpl: rich.fetchImpl }));
  assert.equal(r2.l.verifyStats().retries, 0, 'enough listings: no retry');
  const hang = fakeModel(samsung, () => ({}), { delay: 0 }), slowRetry = async (url, init) => { const b = init?.body && JSON.parse(init.body); if (b?.tools && /^Make exactly one web search: 990 PRO 2TB 최저가/.test(b.input[0].content[0].text)) return never(init); return hang.fetchImpl(url, init); };
  const t0 = Date.now(); await runLane(createFastLane({ env: env({ FAST_RETRY_MS: '200' }), fetchImpl: slowRetry }));
  assert.ok(Date.now() - t0 < 1500, 'a retry that never answers costs at most FAST_RETRY_MS: ' + (Date.now() - t0));
});

const bookReading = { kind: 'product', level: 'exact', brand: '김영사', model: '생각에 관한 생각', printed: '생각에 관한 생각', maker: '김영사', author: '대니얼 카너먼', koreanName: '김영사 생각에 관한 생각', type: '책', category: 'books', subcategory: '도서', confidence: .95 };
const shelf = [
  { url: 'https://www.yes24.com/product/goods/59580017', title: '생각에 관한 생각 | 대니얼 카너먼 | 김영사', price: 26820, currency: 'KRW', condition: 'new', quote: '26,820원', seller: 'YES24', source: 'bookshop' },
  { url: 'https://product.kyobobook.co.kr/detail/S000000597589', title: '생각에 관한 생각 | 대니얼 카너먼 | 김영사', price: 26820, currency: 'KRW', condition: 'new', quote: '26,820원', seller: '교보문고', source: 'bookshop' },
];
const fakeShops = (ms = 20, asked = []) => async (q, { onShop } = {}) => { asked.push(q); await new Promise(r => setTimeout(r, ms)); for (const o of shelf) onShop?.([o], new URL(o.url).hostname); return { offers: shelf, hits: 2, ms, tried: 2 }; };

test('a book in the price lane: the bookshops\' own prices, one shop per agent, shown at once; title, author and publisher passed', async () => {
  const m = fakeModel(bookReading, () => ({})), asked = [], events = [];
  const { l, out } = await runLane(createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: m.fetchImpl, bookshops: fakeShops(20, asked) }), { onPreliminary: p => events.push(p) });
  assert.deepEqual(out.map(r => r.offers.map(o => o.seller)), [['YES24'], ['교보문고'], []]);
  assert.deepEqual(asked[0], { name: '김영사 생각에 관한 생각', title: '생각에 관한 생각', author: '대니얼 카너먼', publisher: '김영사' });
  assert.equal(events[0]?.price, 26820);
  const s = l.verifyStats(); assert.deepEqual([s.bookshop_hits, s.bookshop_tried, s.bookshop_ms], [2, 2, 20]);
  const plain = fakeModel(samsung, () => ({})), none = [];
  await runLane(createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: plain.fetchImpl, bookshops: fakeShops(20, none) }));
  assert.equal(none.length, 0, 'not a book: no bookshop pages');
});

test('a book end to end: two bookshops agreeing make a complete answer even when every model search comes back empty', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research || !marketFor) return;   // the core is not next to this repository
  const m = fakeModel(bookReading, () => ({}));
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl: m.fetchImpl, bookshops: fakeShops(), env: env({ FAST_GRACE_MS: '50', FAST_RETRY: 'off' }) });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' });
  assert.equal(r.status, 'complete'); assert.equal(r.lowest?.price ?? r.offers?.[0]?.price, 26820);
  assert.equal(r.verify.bookshop_hits, 2);
});

test('sellers for a book: the bookshops\' own prices arrive first; no search retry when they found the book; counters', async () => {
  const batches = [], t0 = Date.now(), m = fakeModel(bookReading, () => ({}), { delay: 300 });
  const find = createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', FAST_VERIFY: 'off' }, fetchImpl: m.fetchImpl, bookshops: fakeShops(20) });
  const out = await find({ name: '김영사 생각에 관한 생각', category: 'books', market: KR }, { onOffers: list => batches.push([Date.now() - t0, list.map(o => o.seller)]) });
  assert.deepEqual(batches.map(b => b[1]), [['YES24'], ['교보문고']]); assert.ok(batches[0][0] < 250, 'before the searches answer');
  assert.equal(m.calls.length, 2, 'the two searches, no retry: the bookshops found it');
  assert.deepEqual([out.verify.bookshop_hits, out.verify.retries], [2, 0]);
  const toys = fakeModel(bookReading, () => ({})), seen = [];
  await createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', FAST_VERIFY: 'off' }, fetchImpl: toys.fetchImpl, bookshops: fakeShops(20, seen) })({ name: '레고 42096', category: 'toys', market: KR });
  assert.equal(seen.length, 0, 'not a book: no bookshop pages');
  const off = []; await createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', FAST_VERIFY: 'off', BOOKSHOP_DIRECT: 'off' }, fetchImpl: toys.fetchImpl, bookshops: fakeShops(20, off) })({ name: '사피엔스', category: 'books', market: KR });
  assert.equal(off.length, 0, 'BOOKSHOP_DIRECT=off');
});

test('review: a step to a page about another product ends the walk (no price, no quote text from it); a brand alone is not the product', async () => {
  assert.ok(!aboutOffer({ name: '삼성전자 세탁기' }, '삼성전자 990 PRO 2TB SSD'), 'brand only');
  assert.ok(!aboutOffer({ name: '삼성전자 990 PRO' }, ''), 'no offer words to compare');
  assert.ok(aboutOffer({ name: 'Galaxy' }, 'Samsung Galaxy S24'), 'a one-word name');
  const pages = {
    'https://www.shop.co.kr/display/a': '<p>옵션</p><link rel="canonical" href="https://www.shop.co.kr/goods/9">',
    'https://www.shop.co.kr/goods/9': ld({ '@type': 'Product', name: '삼성전자 세탁기 그랑데', offers: { price: 590000, priceCurrency: 'KRW' } }) + '<p>289,000원</p><a href="/goods/10">삼성전자 990 PRO 2TB</a>',
  };
  const asked = [], v = createVerifier({ fetchImpl: async url => { asked.push(url); return html(pages[url] || ld({ '@type': 'Product', name: '삼성전자 990 PRO 2TB', offers: { price: 1, priceCurrency: 'KRW' } })); }, market: KR, env: {} });
  const out = await v.check([offer('https://www.shop.co.kr/display/a', 289000)], { exact: true });
  assert.deepEqual(asked, Object.keys(pages), 'no step out of the other product\'s page');
  assert.equal(out[0].price, 289000); assert.ok(!out[0].verified, 'the other page\'s text did not confirm the quote');
});

test('review: the comparison agent keeps a late answer (a book\'s YES24 offer) after its short wait; the retry is one query', async () => {
  const m = fakeModel(bookReading, () => ({}), { delay: 300 }), asked = [];
  const t0 = Date.now(), shops = async (q, o) => { asked.push(Date.now() - t0); return fakeShops(10)(q, o); };
  const { out } = await runLane(createFastLane({ env: env({ FAST_WAIT_COMPARE_MS: '50', FAST_RETRY: 'off' }), fetchImpl: m.fetchImpl, bookshops: shops }));
  assert.deepEqual(out.map(r => r.offers.map(o => o.seller)), [['YES24'], ['교보문고'], []], 'YES24 is not lost when the comparison search is slower than its wait');
  assert.ok(asked[0] < 250, 'the bookshops start before the model search answers: ' + asked[0]);
  const thin = fakeModel(samsung, () => ({}));
  await runLane(createFastLane({ env: env({ FAST_QUERIES: '3' }), fetchImpl: thin.fetchImpl }));
  const retry = thin.calls.filter(c => c.domains === null && /^Make exactly one web search: 990 PRO 2TB/.test(c.text));
  assert.equal(retry.length, 1); assert.equal(retry[0].maxCalls, 1, 'FAST_QUERIES=3 does not widen the retry');
});

test('the phone\'s printed lines go to both identifying models on the first search (exact text, checked against the picture)', async () => {
  const { printedLines } = await import('./index.mjs');
  assert.deepEqual(printedLines({ printedLines: ['생각에 관한 생각', 'x', '  ', '대니얼 카너먼', 42, 'A'.repeat(200), 'C H A N E L'] }).map(t => t.length > 60 ? 'long' : t), ['생각에 관한 생각', '대니얼 카너먼', 'long', 'C H A N E L']);
  assert.deepEqual(printedLines({ printedLines: null }), []); assert.deepEqual(printedLines({ printedLines: '990 PRO' }), []);
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research || !marketFor) return;
  const prompts = [], base = fakeModel(bookReading, () => ({}));
  const fetchImpl = async (url, init) => { if (init?.method !== 'GET') { const b = JSON.parse(init.body); if (!b.tools) prompts.push(b.input[0].content[0].text); } return base.fetchImpl(url, init); };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, bookshops: fakeShops(), env: env({ FAST_GRACE_MS: '50', FAST_RETRY: 'off' }) });
  const img = 'data:image/png;base64,AAAA';
  await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR', printedLines: ['생각에 관한 생각', '대니얼 카너먼 지음', '김영사'] });
  const id = prompts.filter(p => /Identify the object/.test(p));
  assert.ok(id.length >= 2, 'quick and careful readings: ' + id.length);
  for (const p of id) assert.ok(p.includes('- 생각에 관한 생각') && p.includes('- 김영사') && /never translated or romanized/.test(p));
  prompts.length = 0; await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' });
  assert.ok(prompts.filter(p => /Identify the object/.test(p)).every(p => !p.includes("phone's text reader")), 'nothing added without lines');
});

// ---- One reading when the phone's print names the product (printedName): the careful model once, the search at once.
const identifyCalls = m => m.idCalls;
function countingModel(readings, reply = () => ({}), { idDelay = 0 } = {}) {
  const base = fakeModel(null, reply), calls = { id: [], search: base.calls };
  const fetchImpl = async (url, init) => {
    if (init?.method === 'GET') return html('<p>x</p>');
    const b = JSON.parse(init.body);
    if (b.tools) return base.fetchImpl(url, init);
    calls.id.push({ model: b.model, at: Date.now() });
    if (idDelay) await new Promise(r => setTimeout(r, idDelay));
    const r = typeof readings === 'function' ? readings(b.model) : readings;
    return json({ output: [{ type: 'message', content: [{ text: JSON.stringify(r) }] }] });
  };
  return { calls, fetchImpl, idCalls: calls.id };
}
test('one reading: the phone\'s print and the careful reading name the same product → exact, one model call, the search started with the print is used', async () => {
  const m = countingModel(samsung, () => ({}));
  const steps = [];
  const lane = createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: m.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, printedName: '990 PRO 2TB', printed: ['SAMSUNG', '990 PRO 2TB', 'NVMe M.2 SSD'] });
  const firstSearches = m.calls.search.length;   // started before any reading
  const out = await Promise.all(['compare', 'open', 'malls'].map(f => lane.runAgent(f, null, { onStep: s => steps.push(s) })));
  assert.equal(firstSearches, 3, 'the three searches start at once with the printed name');
  assert.equal(identifyCalls(m).length, 1, 'one identify call'); assert.equal(identifyCalls(m)[0].model, 'm', 'the careful model');
  assert.equal(m.calls.search.length, 3, 'the searches already running are used (no second round)');
  assert.ok(m.calls.search.every(c => /990 PRO 2TB/.test(c.text)));
  assert.equal((await lane.verdict).level, 'exact'); assert.equal(out[0].level, 'exact');
  assert.ok(steps.some(s => s.kind === 'shops' && /coupang\.com/.test(s.text)), 'the shops being checked are shown');
});
test('no FAST_MODEL: the quick reading uses VLM_MODEL (a self-hoster with one provider key)', async () => {
  const m = countingModel({ ...samsung, level: 'type', printed: '', model: '', brand: '', confidence: .4 });
  await createFastLane({ env: env({ FAST_RETRY: 'off', FAST_MODEL: '' }), fetchImpl: m.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, printedName: '상반기 히트 브랜드 990' }).verdict;
  assert.deepEqual(identifyCalls(m).map(c => c.model), ['m', 'm']);
});
test('one reading: unsure → the second reading runs (quick model) and the two decide as before; no print → two models as before; FAST_SINGLE_IDENTIFY=off', async () => {
  const unsure = { ...samsung, level: 'type', printed: '', model: '', brand: '', confidence: .4 };
  const m = countingModel(unsure);
  const lane = createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: m.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, printedName: '상반기 히트 브랜드 990' });
  const v = await lane.verdict;
  assert.deepEqual(identifyCalls(m).map(c => c.model), ['m', 'quick'], 'careful once, then the quick reading');
  assert.equal(v.level, 'type');
  // The quick reading comes second here: it starts no searches of its own and shows no early broad category.
  const sure2 = { ...samsung, level: 'type', confidence: .9, category: 'electronics' }, m2 = countingModel(model => model === 'm' ? unsure : sure2), names = [];
  const lane2 = createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: m2.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, printedName: '상반기 히트 브랜드 990', onName: n => names.push(n) });
  await Promise.all(['compare', 'open', 'malls'].map(f => lane2.runAgent(f)));
  const quickQuery = m2.calls.search.filter(c => /삼성전자 990 PRO 2TB/.test(c.text) && !/상반기/.test(c.text));
  assert.ok(quickQuery.length <= 3, 'the verdict\'s searches only, no speculative copies: ' + quickQuery.length);
  assert.ok(!names.some(n => /전자기기|Electronics/.test(n)), 'no early broad category: ' + names.join(','));
  const plain = countingModel(samsung);
  await createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: plain.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR }).verdict;
  assert.equal(identifyCalls(plain).length, 3, 'no print: quick + careful ×2');
  const off = countingModel(samsung);
  await createFastLane({ env: env({ FAST_RETRY: 'off', FAST_SINGLE_IDENTIFY: 'off' }), fetchImpl: off.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, printedName: '990 PRO 2TB' }).verdict;
  assert.equal(identifyCalls(off).length, 3);
  const typed = countingModel(samsung);
  await createFastLane({ env: env({ FAST_RETRY: 'off' }), fetchImpl: typed.fetchImpl })(['data:image/png;base64,AAAA'], { market: KR, hint: 'Samsung 990 PRO', printedName: '990 PRO 2TB' }).verdict;
  assert.equal(identifyCalls(typed).length, 3, 'a typed name keeps its own path');
});
test('decideOne: the print confirms the reading; a less specific print is not what is searched; a sure reading alone stands; a commodity stays one', async () => {
  const { decideOne, printedQuery, namesProduct } = await import('./index.mjs');
  const c = cleanIdentity(samsung);
  const v = decideOne(c, '990 PRO 2TB'); assert.equal(v.level, 'exact'); assert.equal(v.search.query, '990 PRO 2TB');
  const less = decideOne(c, 'SSD 부문 선정 990 PRO'); assert.equal(less.level, 'exact'); assert.equal(less.search.query, undefined, 'no size: the reading\'s own name is searched');
  const unsureRead = cleanIdentity({ ...samsung, level: 'type', confidence: .5 });
  assert.equal(decideOne(unsureRead, '990 PRO 2TB').level, 'exact', 'the phone\'s text and the reading agree on the print');
  assert.equal(decideOne(unsureRead, 'DANAWA HIT BRAND').level, 'type', 'no agreement and unsure: the second reading is asked');
  const book = cleanIdentity(bookReading); assert.equal(decideOne(book, '생각에 관한 생각').search.query, undefined, 'a book: the reading\'s name (with its author / publisher)');
  const potato = cleanIdentity({ kind: 'product', level: 'commodity', type: '감자', printed: '햇감자 국내산', koreanName: '감자', unit: 'kg', confidence: .8 });
  assert.equal(decideOne(potato, '햇감자 국내산').level, 'commodity');
  assert.equal(decideOne(null, '990 PRO'), null);
  assert.equal(printedQuery('990 PRO', ['SAMSUNG', '990 PRO', '2TB']), '990 PRO 2tb', 'a size printed on another line');
  assert.equal(printedQuery('990 PRO 1TB', ['2TB']), '990 PRO 1TB');
  assert.equal(printedQuery('코카콜라 제로', ['코카콜라 제로', '당류 0g', '500ml']), '코카콜라 제로 500ml', 'not the nutrition claim');
  assert.equal(printedQuery('Galaxy S24 Ultra', ['Galaxy S24 Ultra', '5G', '256GB']), 'Galaxy S24 Ultra 256gb', 'not the network');
  // The print must name everything the reading names: a sibling (Pro) or a size the print lacks is not confirmed by it.
  const buds = cleanIdentity({ kind: 'product', level: 'exact', brand: 'Samsung', model: 'Galaxy Buds3 Pro', printed: 'Galaxy Buds3 Pro', maker: 'SAMSUNG', type: '이어폰', confidence: .95 });
  const b1 = decideOne(buds, 'Galaxy Buds3'); assert.equal(b1.level, 'exact', 'sure on its own'); assert.equal(b1.search.query, undefined, 'the Pro is searched, not the print');
  assert.equal(decideOne({ ...buds, level: 'type', confidence: .5 }, 'Galaxy Buds3').level, 'type', 'unsure and not confirmed: the second reading');
  assert.equal(decideOne(cleanIdentity({ ...samsung, level: 'type', confidence: .5 }), 'SSD 부문 선정 990 PRO').level, 'type', 'a capacity the print does not show is not confirmed');
  assert.ok(namesProduct('생각에 관한 생각')); assert.ok(namesProduct('SSD 부문 선정 990 PRO')); assert.ok(namesProduct('Canon EOS R50')); assert.ok(namesProduct('Galaxy Buds3 Pro'));
  for (const t of ['logi', '10:09', '', 'STARtEN STANLEY', 'TECHNE CECO', 'DANAWA 2024 상반기 HIT BRAND', 'Quencher 887ml', 'LEGO 10+']) assert.ok(!namesProduct(t), t);
});
test('same product again (hosted store cache): the verified answer shows before any model answers, with its age; the refresh replaces it; another country never', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research?.reuseMatches || !marketFor) return;   // the core is not next to this repository (or an older one)
  const { openStore } = await import('../store/index.mjs');
  const store = openStore(), shop = (u, p) => ({ title: '삼성전자 990 PRO 2TB', price: p, url: u, seller: 's', quote: p.toLocaleString('en-US') + '원' });
  let price = 289000;
  const m = countingModel(samsung, (text, domains) => ({ offers: [shop(`https://www.11st.co.kr/products/${domains ? domains[0].length : 9}`, price), shop(`https://www.kurly.com/goods/${domains ? domains[0].length : 9}`, price + 1000)] }), { idDelay: 40 });
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl: m.fetchImpl, bookshops: null, env: env({ FAST_GRACE_MS: '50', FAST_RETRY: 'off' }) });
  const img = 'data:image/png;base64,AAAA', scan = { cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR', printedLines: ['SAMSUNG', '990 PRO 2TB'], printedName: '990 PRO 2TB' };
  const first = await run(scan, { cache: store.cache, env: { HOWMUCH_CACHE_TTL_MS: '60000' } });
  assert.equal(first.status, 'complete'); assert.equal(first.reuse, undefined);
  price = 279000; const phases = []; const t0 = Date.now(); let reusedAt = null, idAnswered = null;
  const again = await run(scan, { cache: store.cache, env: { HOWMUCH_CACHE_TTL_MS: '60000' }, onPhase: e => { if (e.phase === 'reused') { reusedAt ??= Date.now() - t0; phases.push(e); } if (e.phase === 'researching' && e.candidate) idAnswered ??= Date.now() - t0; } });
  assert.equal(phases.length, 1); assert.ok(phases[0].result.reuse.ageSec >= 0); assert.ok(reusedAt < 40 && (idAnswered == null || reusedAt < idAnswered), `reused at ${reusedAt} ms, named at ${idAnswered} ms`);
  assert.equal(again.reuse, undefined, 'the refresh is the answer'); assert.equal(again.offers.find(o => o.id === again.lowest).price, 279000);
  const jp = []; await run({ ...scan, region: 'JP' }, { cache: store.cache, env: { HOWMUCH_CACHE_TTL_MS: '60000' }, onPhase: e => { if (e.phase === 'reused') jp.push(e); } });
  assert.equal(jp.length, 0, 'never in another country');
});
