import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonLd, readMeta, readProductPage, pickVariant, sizesOf, sizeConflict, verifyReason, judgeOffer, fetchPage, availabilityOf, rankForVerify, pageText } from './verify.mjs';
import { shopRule, SHOP_RULES, createVerifier, createSellerFinder, createFastResearch, isBook } from './index.mjs';

const ld = obj => `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body>x</body></html>`;
const html = (body, headers = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const KR = { region: 'KR', name: 'South Korea', currency: 'KRW', lang: 'Korean', words: { price: '가격', lowest: '최저가' }, commodityUnit: 'kg' };

test('JSON-LD: Product + Offer, @graph, AggregateOffer with offers, hasVariant, availability', () => {
  const one = readJsonLd(ld({ '@context': 'https://schema.org', '@type': 'Product', name: '삼성전자 990 PRO 2TB', offers: { '@type': 'Offer', price: '289,000', priceCurrency: 'KRW', availability: 'https://schema.org/InStock' } }));
  assert.deepEqual([one.name, one.price, one.currency, one.availability, one.variants.length, one.source], ['삼성전자 990 PRO 2TB', 289000, 'KRW', 'in_stock', 0, 'jsonld']);
  const graph = readJsonLd(ld({ '@graph': [{ '@type': 'WebPage' }, { '@type': ['Product'], name: 'A', offers: { '@type': 'Offer', price: 1000, priceCurrency: 'KRW', availability: 'http://schema.org/OutOfStock' } }] }));
  assert.equal(graph.availability, 'out_of_stock');
  const agg = readJsonLd(ld({ '@type': 'Product', name: 'B', offers: { '@type': 'AggregateOffer', lowPrice: 9000, highPrice: 12000, priceCurrency: 'KRW', offers: [{ '@type': 'Offer', name: '1TB', price: 9000 }, { '@type': 'Offer', name: '2TB', price: 12000 }] } }));
  assert.deepEqual(agg.variants.map(v => [v.name, v.price]), [['1TB', 9000], ['2TB', 12000]]);
  const variants = readJsonLd(ld({ '@type': 'ProductGroup', name: 'C', hasVariant: [{ '@type': 'Product', name: 'C 블랙', offers: { price: 5000, priceCurrency: 'KRW', availability: 'InStock' } }, { '@type': 'Product', name: 'C 화이트', offers: { price: 5500, priceCurrency: 'KRW', availability: 'SoldOut' } }] }));
  assert.deepEqual(variants.variants.map(v => [v.name, v.price, v.availability]), [['C 블랙', 5000, 'in_stock'], ['C 화이트', 5500, 'out_of_stock']]);
  assert.equal(variants.price, 5000, 'the cheapest buyable option');
  assert.equal(readJsonLd('<script type="application/ld+json">{ broken</script>'), null);
  assert.equal(readJsonLd(`<script type="application/ld+json">{"@type":"Product","name":"line\nbreak","offers":{"price":"3900"}}</script>`).price, 3900, 'raw control characters inside strings');
});

test('meta tags: product / og price, microdata; JSON-LD wins over meta; availability words', () => {
  const m = readMeta('<meta property="og:title" content="치약 120g"><meta content="6,950" property="product:price:amount"><meta property="product:price:currency" content="KRW"><meta property="og:availability" content="oos">');
  assert.deepEqual([m.name, m.price, m.currency, m.availability, m.source], ['치약 120g', 6950, 'KRW', 'out_of_stock', 'meta']);
  assert.equal(readMeta('<span itemprop="price" content="12900"></span><meta itemprop="priceCurrency" content="KRW">').price, 12900);
  assert.equal(readMeta('<meta property="og:title" content="x">'), null);
  assert.equal(readMeta('<meta property="og:price" content="5600" />').price, 5600, 'Aladin');
  assert.equal(readProductPage('<script>alert("죄송합니다. 판매가 중지된 상품이거나 잘못된 상품번호입니다."); history.back();</script>').availability, 'out_of_stock', '11st: a stopped product');
  assert.equal(readProductPage('<p>판매가 중지된 상품</p>' + 'x'.repeat(30000)), null, 'a big page is not judged by such words');
  assert.equal(readProductPage(ld({ '@type': 'Product', offers: { price: 100 } }) + '<meta property="og:price:amount" content="200">').price, 100);
  assert.equal(availabilityOf('instock'), 'in_stock'); assert.equal(availabilityOf('품절'), 'out_of_stock'); assert.equal(availabilityOf('unavailable'), 'out_of_stock'); assert.equal(availabilityOf(''), 'unknown');
  assert.equal(pageText('<script>var a="1,000원"</script><p>판매가&nbsp;6,950원</p>'), '판매가 6,950원');
});

test('sizes: capacity, volume, weight, count; conflicts only within one kind', () => {
  assert.deepEqual(sizesOf('삼성 990 PRO 2TB'), [{ dim: 'storage', value: 2000 }]);
  assert.deepEqual(sizesOf('코카콜라 500ml x 24').map(x => x.dim + x.value), ['volume500', 'count24']);
  assert.ok(sizeConflict(sizesOf('990 PRO 1TB'), sizesOf('990 PRO 2TB')));
  assert.ok(!sizeConflict(sizesOf('990 PRO 2000GB'), sizesOf('990 PRO 2TB')));
  assert.ok(!sizeConflict(sizesOf('페리오 치약'), sizesOf('페리오 치약 120g')), 'a title naming no size does not conflict');
  assert.ok(!sizeConflict(sizesOf('치약 120g 3개'), sizesOf('치약 120g')), 'a count is no conflict when the product names none');
  assert.ok(sizeConflict(sizesOf('생수 2L'), sizesOf('생수 500ml')));
  assert.deepEqual(sizesOf('RTX 4090 1920×1080'), [], 'model numbers and resolutions are no sizes');
});

test('variants: the one that is the identified product; none or several → null; same price → any', () => {
  const v = [{ name: '990 PRO 1TB', price: 159000 }, { name: '990 PRO 2TB', price: 289000 }, { name: '990 PRO 4TB', price: 559000 }];
  assert.equal(pickVariant(v, '삼성전자 990 PRO 2TB').price, 289000);
  assert.equal(pickVariant(v, '삼성전자 990 PRO'), null, 'no size identified: unsure');
  assert.equal(pickVariant([{ name: '블랙', price: 10 }, { name: '화이트', price: 12 }], '로지텍 MX Master 3S 블랙').name, '블랙');
  assert.equal(pickVariant([{ name: '1TB 블랙', price: 10 }, { name: '1TB 화이트', price: 12 }], '990 PRO 1TB'), null, 'two of the size, prices differ');
  assert.equal(pickVariant([{ name: '1TB 블랙', price: 10 }, { name: '1TB 화이트', price: 10 }], '990 PRO 1TB').price, 10);
  assert.equal(pickVariant([{ name: '500ml', price: 10 }, { name: '1L', price: 12 }], '생수 2L'), null, 'another size never fits');
});

test('trigger: few listings, another size in a title, a big spread for an exact product — nothing otherwise', () => {
  const o = (price, title = 'x') => ({ price, title, condition: 'new' });
  assert.equal(verifyReason([]), '');
  assert.equal(verifyReason([o(1000)]), 'few');
  assert.equal(verifyReason([o(1000, '990 PRO 1TB'), o(1100, '990 PRO 2TB')], { want: '990 PRO 2TB' }), 'size');
  assert.equal(verifyReason([o(1000), o(1900)], { exact: true }), 'spread');
  assert.equal(verifyReason([o(1000), o(1900)], { exact: false }), '', 'a type estimate spreads by nature');
  assert.equal(verifyReason([o(1000), o(1700)], { exact: true }), '');
  assert.equal(verifyReason([o(1000), { ...o(3000), condition: 'used' }], { exact: true }), 'few', 'used listings do not count');
  assert.deepEqual(rankForVerify([o(1000), o(1050), o(2500), o(1100, '990 PRO 1TB')], '990 PRO 2TB').map(x => x.price), [1100, 2500, 1000, 1050], 'another size first, then the extremes');
});

test('shop rules: Coupang, Naver Shopping and comparison sites are never opened; other shops and unknown domains are', () => {
  assert.equal(shopRule('www.coupang.com'), 'search_only'); assert.equal(shopRule('m.coupang.com'), 'search_only');
  assert.equal(shopRule('search.shopping.naver.com'), 'search_only'); assert.equal(shopRule('prod.danawa.com'), 'search_only'); assert.equal(shopRule('www.enuri.com'), 'search_only');
  assert.equal(shopRule('item.gmarket.co.kr'), 'search_only'); assert.equal(shopRule('itempage3.auction.co.kr'), 'search_only'); assert.equal(shopRule('www.ssg.com'), 'search_only'); assert.equal(shopRule('www.lotteon.com'), 'search_only');
  assert.equal(shopRule('www.11st.co.kr'), 'fetch'); assert.equal(shopRule('m.11st.co.kr'), 'fetch'); assert.equal(shopRule('www.kurly.com'), 'fetch'); assert.equal(shopRule('some-new-shop.kr'), 'fetch');
  assert.ok(Object.values(SHOP_RULES).every(r => ['fetch', 'search_only'].includes(r)));
});

test('judge: same price confirmed, another price corrected, sold out dropped, several options kept as unsure, quote text last', () => {
  const offer = { url: 'https://www.11st.co.kr/products/1', title: '990 PRO', price: 289000, quote: '289,000원', currency: 'KRW' };
  const page = product => ({ status: 'ok', product, text: '' }), P = (price, extra = {}) => ({ name: '', price, currency: 'KRW', availability: 'in_stock', variants: [], ...extra });
  assert.deepEqual(judgeOffer(offer, page(P(289000))).outcome, 'confirmed');
  const c = judgeOffer(offer, page(P(299000)));
  assert.deepEqual([c.outcome, c.offer.price, c.offer.priceWas, c.offer.verified], ['corrected', 299000, 289000, true]);
  assert.equal(judgeOffer(offer, page(P(289000, { availability: 'out_of_stock' }))).offer, null);
  const opts = [{ name: '1TB', price: 159000, availability: 'in_stock' }, { name: '2TB', price: 289000, availability: 'in_stock' }, { name: '4TB', price: 559000, availability: 'in_stock' }];
  const u = judgeOffer(offer, page(P(159000, { variants: opts })), { want: '삼성전자 990 PRO' });
  assert.equal(u.outcome, 'unsure'); assert.equal(u.offer.optionUnsure, true); assert.equal(u.offer.price, 289000, 'the price stays');
  assert.deepEqual(u.offer.options, [{ name: '1TB', price: 159000 }, { name: '2TB', price: 289000 }, { name: '4TB', price: 559000 }]);
  const picked = judgeOffer({ ...offer, price: 159000 }, page(P(159000, { variants: opts })), { want: '990 PRO 2TB' });
  assert.deepEqual([picked.outcome, picked.offer.price, picked.offer.option], ['corrected', 289000, '2TB'], 'the 1TB price of a 2TB listing is fixed');
  assert.equal(judgeOffer(offer, page(P(289000, { name: '990 PRO 1TB' })), { want: '990 PRO 2TB' }).outcome, 'dropped', 'the page sells another size');
  assert.equal(judgeOffer(offer, page(P(289, { currency: 'USD' }))).outcome, 'unknown', 'another currency is not read');
  assert.equal(judgeOffer(offer, { status: 'ok', product: null, text: '판매가 289,000원 배송비' }).outcome, 'confirmed');
  assert.equal(judgeOffer(offer, { status: 'ok', product: null, text: '판매가 300,000원' }).outcome, 'unknown');
  assert.equal(judgeOffer(offer, { status: 'challenge' }).outcome, 'unknown');
  assert.ok(judgeOffer(offer, page(P(159000, { variants: Array.from({ length: 9 }, (_, i) => ({ name: 'v' + i, price: 1000 + i })) }))).offer.options.length <= 6);
});

test('fetch: browser-like GET, no login / captcha redirect, Cloudflare challenge given up, byte cap, timeout, no IP or http', async () => {
  const seen = [];
  const ok = await fetchPage('https://shop.example.kr/p/1', { fetchImpl: async (u, init) => { seen.push([u, init]); return html('<p>hi</p>'); } });
  assert.equal(ok.status, 'ok'); assert.match(seen[0][1].headers['user-agent'], /Mozilla\/5\.0/); assert.equal(seen[0][1].redirect, 'manual');
  const login = await fetchPage('https://shop.example.kr/p/1', { fetchImpl: async () => new Response(null, { status: 302, headers: { location: '/member/login?returnUrl=/p/1' } }) });
  assert.equal(login.status, 'login');
  const hop = []; const moved = await fetchPage('https://shop.example.kr/p/1', { fetchImpl: async u => { hop.push(u); return hop.length === 1 ? new Response(null, { status: 301, headers: { location: 'https://m.shop.example.kr/p/1' } }) : html('<p>moved</p>'); } });
  assert.equal(moved.status, 'ok'); assert.equal(moved.url, 'https://m.shop.example.kr/p/1');
  const up = []; const upgraded = await fetchPage('https://m.shop.example.kr/p/1', { fetchImpl: async u => { up.push(u); return up.length === 1 ? new Response(null, { status: 302, headers: { location: 'http://m.shop.example.kr/p/m/1' } }) : html('<p>ok</p>'); } });
  assert.equal(upgraded.url, 'https://m.shop.example.kr/p/m/1', 'an http redirect (m.11st) is followed over https');
  assert.equal((await fetchPage('https://a.example.kr/p', { fetchImpl: async () => new Response('', { status: 403, headers: { 'cf-mitigated': 'challenge' } }) })).status, 'challenge');
  assert.equal((await fetchPage('https://a.example.kr/p', { fetchImpl: async () => html('<html><head><title>Just a moment...</title></head></html>') })).status, 'challenge');
  assert.equal((await fetchPage('https://a.example.kr/p', { fetchImpl: async () => html('<title>Access Denied</title>Reference #18') })).status, 'challenge');
  const big = await fetchPage('https://a.example.kr/p', { max: 1000, fetchImpl: async () => html('a'.repeat(5000)) });
  assert.equal(big.html.length, 1000);
  const keep = setTimeout(() => {}, 5000);   // AbortSignal.timeout does not hold the event loop open by itself (a server does)
  const t0 = Date.now(), slow = await fetchPage('https://a.example.kr/p', { ms: 50, fetchImpl: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) });
  clearTimeout(keep); assert.equal(slow.status, 'timeout'); assert.ok(Date.now() - t0 < 1000);
  for (const u of ['http://shop.example.kr/p', 'https://127.0.0.1/p', 'https://localhost/p', 'https://[::1]/p', 'https://user:pw@shop.example.kr/p', 'https://shop.example.kr:8443/p']) assert.equal((await fetchPage(u, { fetchImpl: async () => { throw Error('must not fetch'); } })).status, 'blocked', u);
  const euc = await fetchPage('https://a.example.kr/p', { fetchImpl: async () => new Response(new Uint8Array([199, 176, 192, 253]), { headers: { 'content-type': 'text/html; charset=EUC-KR' } }) });
  assert.equal(euc.html, '품절', 'EUC-KR pages (Gmarket / Auction) decode');
  assert.equal((await fetchPage('https://a.example.kr/p', { fetchImpl: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }) })).status, 'not_html');
});

test('verifier: runs only on the trigger, opens fetchable pages once (≤ budget), never a search-only shop, and counts', async () => {
  const opened = [];
  const pages = { 'https://www.11st.co.kr/products/1': ld({ '@type': 'Product', name: 'X', offers: { price: 10000, priceCurrency: 'KRW', availability: 'InStock' } }),
    'https://www.kurly.com/goods/2': ld({ '@type': 'Product', name: 'X', offers: { price: 21000, priceCurrency: 'KRW', availability: 'OutOfStock' } }),
    'https://www.yes24.com/Product/goods/3': ld({ '@type': 'Product', name: 'X', offers: { price: 12500, priceCurrency: 'KRW' } }) };
  const fetchImpl = async u => { opened.push(u); return pages[u] ? html(pages[u]) : new Response('', { status: 404 }); };
  const o = (url, price) => ({ url, price, title: 'X', condition: 'new', quote: price + '원' });
  const v = createVerifier({ fetchImpl, market: KR });
  const calm = [o('https://www.11st.co.kr/products/1', 10000), o('https://www.kurly.com/goods/2', 11000)];
  assert.equal(await v.check(calm, { exact: true }), calm, 'no trigger: nothing opened'); assert.equal(opened.length, 0);
  const list = [o('https://www.coupang.com/vp/products/9', 9000), o('https://www.11st.co.kr/products/1', 10000), o('https://www.kurly.com/goods/2', 21000), o('https://www.yes24.com/Product/goods/3', 12000), o('https://www.aladin.co.kr/p/4', 11000)];
  let started = 0; const out = await v.check(list, { exact: true, onStart: () => started++ });
  assert.ok(!opened.some(u => u.includes('coupang')), 'Coupang is never opened'); assert.equal(opened.length, 3, 'at most 3 pages');
  assert.equal(started, 1);
  assert.deepEqual(out.map(x => [x.url.split('/')[2], x.price]), [['www.coupang.com', 9000], ['www.11st.co.kr', 10000], ['www.yes24.com', 12500], ['www.aladin.co.kr', 11000]]);
  assert.equal(v.stats.ran, true); assert.equal(v.stats.reason, 'spread'); assert.equal(v.stats.pages, 3); assert.equal(v.stats.dropped, 1); assert.equal(v.stats.corrected, 1); assert.ok(v.stats.ms >= 0);
  await v.check(list, { exact: true }); assert.equal(opened.length, 3, 'each page once, budget spent');
  const off = createVerifier({ fetchImpl, market: KR, env: { FAST_VERIFY: 'off' } }); await off.check([o('https://www.11st.co.kr/products/5', 1)]); assert.equal(opened.length, 3);
});

test('verifier: a page that never answers costs at most the verify budget', async () => {
  const v = createVerifier({ fetchImpl: () => new Promise(() => {}), market: KR, env: { FAST_VERIFY_MS: '80' } });
  const t0 = Date.now(), one = [{ url: 'https://www.11st.co.kr/products/1', price: 1000, title: 'X', condition: 'new' }];
  assert.deepEqual(await v.check(one), one); assert.ok(Date.now() - t0 < 1000);
});

const answer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });

test('sellers stream: each agent\'s shops are sent as soon as it is done (deduped), the return value is still the whole list', async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const fast = ['https://www.11st.co.kr/products/1', 'https://www.coupang.com/vp/products/2'], slow = ['https://www.11st.co.kr/products/1', 'https://www.kurly.com/goods/3'];
  const fetchImpl = async (u, init) => {
    if (init?.method === 'GET') return u.includes('kurly') ? html(ld({ '@type': 'Product', name: 'X', offers: { price: 7200, priceCurrency: 'KRW', availability: 'SoldOut' } })) : html('<p>no data</p>');
    const domains = JSON.parse(init.body).tools[0].filters.allowed_domains;
    if (domains.includes('coupang.com')) return new Response(JSON.stringify(answer([{ title: '페리오 120g', price: 6450, url: fast[0], quote: '6,450원' }, { title: '페리오 120g', price: 6900, url: fast[1], quote: '6,900원' }], fast)));
    await wait(150);
    return new Response(JSON.stringify(answer([{ title: '페리오 120g', price: 6450, url: slow[0], quote: '6,450원' }, { title: '페리오 120g', price: 7200, url: slow[1], quote: '7,200원' }], slow)));
  };
  const batches = [], t0 = Date.now(), at = [];
  const find = createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k' }, fetchImpl });
  const out = await find({ name: '페리오 토탈7 120g', market: KR }, { onOffers: list => { batches.push(list.map(o => o.price)); at.push(Date.now() - t0); } });
  assert.deepEqual(batches, [[6450, 6900]], 'the slow agent found nothing new: its 11st page was sent already, its Kurly page is sold out');
  assert.ok(at[0] < 140, 'the first shops come before the slow agent is done');
  assert.deepEqual(out.offers.map(o => o.price), [6450, 6900]);
  assert.equal(out.verify.ran, true); assert.equal(out.verify.dropped, 1);
  const plain = await find({ name: '페리오 토탈7 120g', market: KR });
  assert.equal(plain.offers.length, 2, 'without a listener: same answer');
});

test('research: a big spread opens the pages after the price is shown; the page price replaces the search price; counters on the result', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research || !marketFor) return;   // the core is not next to this repository
  const reading = { kind: 'product', level: 'exact', brand: 'Samsung', brandKo: '삼성전자', model: '990 PRO 2TB', printed: '990 PRO 2TB', maker: 'Samsung', koreanName: '삼성전자 990 PRO 2TB', type: 'SSD', category: 'electronics', confidence: .95 };
  const shops = { compare: ['https://prod.danawa.com/info/?pcode=1'], open: ['https://www.11st.co.kr/products/7', 'https://www.ssg.com/item/8'], malls: ['https://www.gmarket.co.kr/item/9', 'https://www.coupang.com/vp/products/10'] };
  const prices = { 'https://prod.danawa.com/info/?pcode=1': 289000, 'https://www.11st.co.kr/products/7': 159000, 'https://www.ssg.com/item/8': 295000, 'https://www.gmarket.co.kr/item/9': 291000, 'https://www.coupang.com/vp/products/10': 288000 };
  const events = [], opened = [];
  const fetchImpl = async (url, init) => {
    if (init?.method === 'GET') { opened.push(url); events.push('open'); return url.includes('11st') ? html(ld({ '@type': 'Product', name: '삼성전자 990 PRO', offers: [{ '@type': 'Offer', name: '990 PRO 1TB', price: 159000, priceCurrency: 'KRW' }, { '@type': 'Offer', name: '990 PRO 2TB', price: 287000, priceCurrency: 'KRW' }] })) : html('<p>nothing structured</p>'); }
    const b = JSON.parse(init.body);
    if (!b.tools) return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify(reading) }] }] }));
    const allowed = b.tools[0].filters?.allowed_domains, focus = !allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare', urls = shops[focus];
    return new Response(JSON.stringify(answer(urls.map(u => ({ title: '삼성전자 990 PRO 2TB M.2 NVMe', price: prices[u], url: u, seller: 'x', quote: prices[u].toLocaleString('en-US') + '원' })), urls)));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '50', FAST_GRACE_MS: '50' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' }, { onPhase: e => { if (e.phase === 'preliminary') events.push('price'); } });
  assert.ok(events.indexOf('price') >= 0 && events.indexOf('price') < events.indexOf('open'), 'the price is on screen before any page is opened: ' + events.join(','));
  assert.ok(!opened.some(u => /danawa|coupang|ssg|gmarket/.test(u)), 'comparison sites and walled shops are never opened');
  assert.ok(opened.length <= 3);
  assert.equal(r.verify.ran, true); assert.equal(r.verify.reason, 'spread'); assert.ok(r.verify.corrected >= 1);
  const eleven = r.offers.find(o => o.url.includes('11st'));
  assert.equal(eleven?.price, 287000, 'the 1TB price of the 2TB listing is fixed from the page (its 2TB option)');
  assert.ok(eleven.evidence.some(e => /shop's own page/.test(e)), 'the core says where the price came from');
  assert.ok(r.offers.every(o => o.price >= 280000), 'no half-price listing left: ' + r.offers.map(o => o.price));
});

test('review: no reaching inside — private / loopback / link-local addresses, "localhost.", and every redirect hop is checked', async () => {
  const { privateIp, safeUrl } = await import('./verify.mjs');
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::2', '::ffff:10.0.0.1', '64:ff9b::a00:5']) assert.ok(privateIp(ip), ip);
  for (const ip of ['8.8.8.8', '211.115.106.200', '2404:6800:4004::200e', '64:ff9b::6812:12da']) assert.ok(!privateIp(ip), ip);
  assert.equal(safeUrl('https://localhost./p'), null); assert.equal(safeUrl('https://svc.internal./p'), null);
  assert.equal(shopRule('www.coupang.com.'), 'search_only', 'a trailing dot does not open a search-only shop');
  const asked = []; const resolve = async h => { asked.push(h); return !h.startsWith('inside'); };
  assert.equal((await fetchPage('https://inside.example.kr/p', { resolve, fetchImpl: async () => { throw Error('must not fetch'); } })).status, 'blocked');
  const hops = await fetchPage('https://shop.example.kr/p', { resolve, fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://inside.example.kr/latest/meta-data' } }) });
  assert.equal(hops.status, 'blocked', 'a redirect into the private network is not followed'); assert.deepEqual(asked.slice(-2), ['shop.example.kr', 'inside.example.kr']);
  assert.equal((await fetchPage('https://shop.example.kr/p', { resolve, fetchImpl: async () => new Response(null, { status: 302 }) })).status, 'blocked', 'a redirect without Location is not fetched again');
});

test('review: options — none of the size (or all sold out) drops the page; one option / same-price options are still checked', () => {
  const offer = { url: 'https://www.11st.co.kr/products/1', title: '990 PRO', price: 289000, quote: '289,000원' };
  const page = (variants, extra = {}) => ({ status: 'ok', text: '', product: { name: '삼성 990 PRO', price: variants[0]?.price || null, currency: 'KRW', availability: 'in_stock', variants, ...extra } });
  const V = (name, price, availability = 'in_stock') => ({ name, price, availability });
  assert.equal(judgeOffer(offer, page([V('500GB', 89000), V('1TB', 159000)]), { want: '990 PRO 2TB' }).outcome, 'dropped', 'no 2TB on the page');
  assert.equal(judgeOffer(offer, page([V('1TB', 159000), V('2TB', 289000, 'out_of_stock')]), { want: '990 PRO 2TB' }).outcome, 'dropped', 'the 2TB is sold out');
  assert.equal(judgeOffer(offer, page([V('990 PRO 1TB', 159000)]), { want: '990 PRO 2TB' }).outcome, 'dropped', 'a single option of another size');
  const same = judgeOffer({ ...offer, price: 159000 }, page([V('1TB 블랙', 159000, 'out_of_stock'), V('1TB 화이트', 159000)]), { want: '990 PRO 1TB' });
  assert.deepEqual([same.outcome, same.offer.option], ['confirmed', '1TB 화이트'], 'the buyable one of two equal options');
  const u = judgeOffer(offer, page([V('1TB', 159000), V('2TB', 289000), V('4TB', 559000, 'out_of_stock')]), { want: '990 PRO' });
  assert.deepEqual(u.offer.options.map(x => x.name), ['1TB', '2TB'], 'only buyable options are offered');
  assert.equal(judgeOffer(offer, { status: 'ok', text: '289,000원', product: { name: 'x', price: 289, currency: 'USD', availability: 'in_stock', variants: [] } }).outcome, 'unknown', 'another currency is not confirmed by the quote text');
  assert.equal(pickVariant([V('1TB 블랙', 10, 'out_of_stock'), V('1TB 화이트', 10)], '1TB').name, '1TB 화이트');
});

test('review: sizes are not read from model names, months or networks; JSON-LD and meta edge cases', () => {
  for (const t of ['Nike Air Max 90', 'Insta360 X4', 'Xbox 360', 'ThinkPad X1 Carbon', 'Sony FX3', '세제 12개월 무이자', '갤럭시 S24 5G', '2구성 세트', '정품 보증']) assert.deepEqual(sizesOf(t), [], t);
  assert.deepEqual(sizesOf('삼다수 500ml x 24').map(x => x.dim + x.value), ['volume500', 'count24']);
  assert.deepEqual(sizesOf('페리오 오리지널 120G × 6개').map(x => x.dim + x.value).sort(), ['count6', 'count6', 'weight120']);
  assert.ok(!sizeConflict(sizesOf('나이키 에어맥스 90 1개'), sizesOf('Nike Air Max 90')));
  assert.equal(readMeta('<meta property="product:price:amount" content="19,99"><meta property="product:price:currency" content="EUR">').price, 19.99);
  assert.equal(readMeta('<meta property="product:price:amount" content="1.299,00">').price, 1299);
  assert.equal(readMeta('<meta property="product:price:amount" content="289,000">').price, 289000);
  assert.equal(readMeta('<meta property="product:sale_price:amount" content=""><meta property="product:sale_price:amount" content="0"><meta property="product:price:amount" content="29000">').price, 29000, 'an empty or zero sale price falls through');
  assert.equal(readMeta('<meta property=product:price:amount content=5000/><meta property=product:price:currency content=KRW/>').currency, 'KRW');
  const agg = readJsonLd(ld({ '@type': 'Product', name: 'x', offers: { '@type': 'AggregateOffer', priceCurrency: 'USD', availability: 'InStock', offers: [{ name: '1TB', price: 150 }, { name: '2TB', price: 250 }] } }));
  assert.equal(agg.currency, 'USD', 'nested offers take the aggregate currency'); assert.equal(agg.availability, 'in_stock');
  assert.equal(readJsonLd(ld({ '@type': 'Product', offers: { '@type': 'AggregateOffer', lowPrice: 9000, priceCurrency: 'KRW', offers: [{ name: 'a' }] } })).price, 9000, 'unpriced nested offers keep the lowPrice');
  const sellers = readJsonLd(ld({ '@type': 'Product', name: 'x', offers: [{ price: 1000 }, { price: 1200 }] }));
  assert.deepEqual([sellers.price, sellers.variants.length], [1000, 0], 'nameless offers are sellers of one product, not options');
  const hv = readJsonLd(ld({ '@type': 'ProductGroup', hasVariant: [{ name: '2TB', offers: [{ price: 289000, availability: 'OutOfStock' }, { price: 289000, availability: 'InStock' }] }] }));
  assert.equal(hv.variants[0].availability, 'in_stock', 'an option with one buyable offer is buyable');
});

test('review: product words in a redirect are fine; a captcha widget on a real product page is no wall', async () => {
  const { challenged } = await import('./verify.mjs');
  const resolve = async () => true, hop = [];
  const r = await fetchPage('https://shop.example.kr/p/1', { resolve, fetchImpl: async u => { hop.push(u); return hop.length === 1 ? new Response(null, { status: 301, headers: { location: '/p/1-roborock-robot-vacuum-challenge' } }) : html('<p>ok</p>'); } });
  assert.equal(r.status, 'ok');
  assert.equal((await fetchPage('https://shop.example.kr/p/1', { resolve, fetchImpl: async () => new Response(null, { status: 302, headers: { location: '/challenge?ref=1' } }) })).status, 'login');
  assert.ok(!challenged({ headers: new Headers() }, ld({ '@type': 'Product', offers: { price: 1 } }) + '<div class="g-recaptcha"></div>' + 'x'.repeat(40000)));
  assert.ok(challenged({ headers: new Headers() }, '<form><div class="g-recaptcha"></div></form>'));
});

test('review: a stale listing the lane already left out neither triggers a look nor uses a page', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href).catch(() => null);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({}));
  if (!research || !marketFor) return;
  const reading = { kind: 'product', level: 'exact', brand: 'Samsung', brandKo: '삼성전자', model: '990 PRO 2TB', printed: '990 PRO 2TB', maker: 'Samsung', koreanName: '삼성전자 990 PRO 2TB', type: 'SSD', category: 'electronics', confidence: .95 };
  const shops = { compare: ['https://prod.danawa.com/info/?pcode=1', 'https://prod.danawa.com/info/?pcode=2', 'https://prod.danawa.com/info/?pcode=3'], open: ['https://www.kurly.com/goods/7', 'https://www.coupang.com/vp/products/8'], malls: ['https://www.11st.co.kr/products/9', 'https://www.coupang.com/vp/products/10'] };
  const prices = { 'https://prod.danawa.com/info/?pcode=1': 289000, 'https://prod.danawa.com/info/?pcode=2': 291000, 'https://prod.danawa.com/info/?pcode=3': 295000, 'https://www.kurly.com/goods/7': 290000, 'https://www.coupang.com/vp/products/8': 292000, 'https://www.11st.co.kr/products/9': 120000, 'https://www.coupang.com/vp/products/10': 293000 };
  const opened = [];
  const fetchImpl = async (url, init) => {
    if (init?.method === 'GET') { opened.push(url); return html('<p>x</p>'); }
    const b = JSON.parse(init.body);
    if (!b.tools) return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify(reading) }] }] }));
    const allowed = b.tools[0].filters?.allowed_domains, focus = !allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare', urls = shops[focus];
    return new Response(JSON.stringify(answer(urls.map(u => ({ title: '삼성전자 990 PRO 2TB', price: prices[u], url: u, quote: prices[u].toLocaleString('en-US') + '원' })), urls)));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '200', FAST_GRACE_MS: '50' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' });
  assert.deepEqual(opened, [], 'the 120,000원 listing was stale: no spread, no page');
  assert.equal(r.verify.ran, false);
});

test('a book: the first seller search is the bookshops, the second the marketplaces; other products search marketplaces', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { const b = JSON.parse(init.body); seen.push({ domains: b.tools[0].filters.allowed_domains, text: b.input[0].content[0].text }); return new Response(JSON.stringify({ output: [] }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const find = createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', FAST_VERIFY: 'off' }, fetchImpl });
  await find({ name: '생각에 관한 생각 김영사', category: 'books' });
  assert.equal(seen.length, 3, 'two searches, and one more try when both came back empty');
  assert.match(seen[2].text, /Search again/);
  const [a, b] = seen.map(x => x.domains);
  assert.ok(a.includes('yes24.com') && a.includes('kyobobook.co.kr') && a.includes('aladin.co.kr'), 'bookshops first: ' + a);
  assert.ok(a.length <= 5 && b.length <= 5 && !b.some(d => a.includes(d)), 'two different groups of at most 5');
  assert.match(seen[0].text, /a book/);
  seen.length = 0; await find({ name: '삼다수 2L', category: 'drinks' });
  assert.equal(seen.length, 3);
  assert.ok(!seen.some(x => x.domains.includes('yes24.com')), 'no bookshops for other products');
  seen.length = 0; await find({ name: 'Thinking, Fast and Slow', subcategory: 'Book' });
  assert.ok(seen[0].domains.includes('yes24.com'), 'a book subcategory counts too');
  for (const [sub, want] of [['Books', true], ["Children's Books", true], ['국내도서', true], ['도서/음반', true], ['書籍', true], ['图书', true], ['Book (Hardcover)', true], ['Book light', false], ['Book stand', false], ['도서관 가구', false]]) assert.equal(isBook({ subcategory: sub }), want, sub);
  seen.length = 0; await find({ name: '생각에 관한 생각', category: 'books', sites: { include: [], exclude: ['yes24.com'] } });
  assert.ok(!seen[0].domains.includes('yes24.com'), 'a shop the shopper turned off stays off');
});

test('criteria (#94): a search with the shopper\'s criteria skips the quick lane and goes to the core agents', async () => {
  let core = 0, lane = 0;
  const research = { agentResearch: async (body, deps) => { if (deps?.strategy) { lane++; return { status: 'complete', candidates: [], offers: [] }; } core++; return { status: 'complete', candidates: [], offers: [], criteria: body.criteria }; } };
  const run = createFastResearch({ core: research, fetchImpl: async () => ({ ok: false }), env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, criteria: [{ key: 'rating' }] }, {});
  assert.equal(lane, 0); assert.equal(core, 1); assert.deepEqual(r.criteria, [{ key: 'rating' }]);
  await run({ cutoutDataUrl: img, imageDataUrl: img }, {});
  assert.equal(lane, 1, 'no criteria: the quick lane as before');
});
