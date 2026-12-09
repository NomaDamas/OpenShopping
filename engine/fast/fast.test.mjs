import test from 'node:test';
import assert from 'node:assert/strict';
import { perUnit, dropParts, aliases, dropStale, groundedOffers, sameModel, decide, cleanIdentity, createFastResearch, parseJson } from './index.mjs';
const id = (brand, model, o = {}) => cleanIdentity({ kind: 'product', level: 'exact', brand, model, koreanName: `${brand} ${model}`, type: '물건', confidence: .9, ...o });
const answer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });

test('a price on a page the search never returned is dropped (invented product page, bare home page)', () => {
  const o = groundedOffers(answer([{ title: 'A', price: 1000, url: 'https://prod.danawa.com/info/?pcode=12345' }, { title: 'B', price: 2000, url: 'https://www.danawa.com/' }, { title: 'C', price: 3000, url: 'https://m.ssg.com/item/1', quote: '판매가 3,000원' }, { title: 'dollars', price: 22490, url: 'https://m.ssg.com/item/1', quote: '$224.90' }, { title: 'no such number', price: 3500, url: 'https://m.ssg.com/item/1', quote: '3,000원' }, { title: 'D', price: 0, url: 'https://m.ssg.com/item/1' }],
    ['https://prod.danawa.com/info/?pcode=999', 'https://www.danawa.com/', 'https://www.ssg.com/item/1']));
  assert.deepEqual(o.map(x => x.title), ['C']);
});
test('same model: spelling may differ, number or code may not', () => {
  assert.ok(sameModel(id('Samsung', '990 PRO'), id('Samsung', '990 PRO 1TB', { brandKo: '삼성' })));
  assert.ok(!sameModel(id('Apple', 'AirPods Pro (2nd generation)'), id('Apple', 'AirPods Pro')), 'the generation was not confirmed');
  assert.ok(!sameModel(id('Apple', 'Watch Series 10'), id('Apple', 'Watch SE 3')));
  assert.ok(!sameModel(id('Logitech', 'MX Vertical'), id('Sony', 'MX Vertical')));
  assert.ok(!sameModel(id('Apple', 'AirPods Pro 2'), id('Apple', '')));
});
test('decide: agreement is exact, a careful disagreement wins, doubt is only a type', () => {
  assert.equal(decide(id('LEGO', '42096'), id('LEGO', '42096')).level, 'exact');
  const d = decide(id('Logitech', 'MX Vertical'), id('Logitech', 'MX Master 3S')); assert.equal(d.level, 'exact'); assert.equal(d.search.model, 'MX Master 3S');
  const t = decide(id('Apple', 'AirPods 2'), id('', '', { level: 'type', confidence: 0 })); assert.equal(t.level, 'type'); assert.equal(t.id.model, '');
  assert.equal(decide(id('Apple', 'AirPods 2'), null).level, 'type', 'one unchecked reading is never exact');
  assert.equal(decide(null, null), null);
});
test('aliases cover shop spellings of the brand and the shared model words', () => {
  const a = aliases({ id: id('Samsung', '990 PRO 1TB', { brandKo: '삼성' }), also: id('Samsung', '990 PRO') }, [{ title: '삼성전자 990 PRO M.2 NVMe (1TB)' }]);
  assert.ok(a.brandAliases.includes('삼성전자')); assert.ok(a.modelAliases.includes('990 pro'));
});
test('parseJson survives prose and markdown around the object', () => assert.deepEqual(parseJson('**{"a":1}** [[1]](https://x.y/{z})'), { a: 1 }));
test('fallback: no usable fast answer runs the thorough agents; a good one does not', async () => {
  const calls = []; const core = { agentResearch: async (b, d) => { calls.push(d.runAgent ? 'fast' : 'slow'); return d.runAgent ? next : { status: 'complete' }; } }; let next = { status: 'no_result', candidates: [] };
  const run = createFastResearch({ core, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm' }, fetchImpl: async () => new Response('{}') });
  await run({ cutoutDataUrl: 'data:,x' }); assert.deepEqual(calls, ['fast', 'slow']);
  calls.length = 0; next = { status: 'partial', candidates: [] }; await run({ cutoutDataUrl: 'data:,x' }); assert.deepEqual(calls, ['fast']);
});
test('stale mall prices far under the comparison sites are left out', () => {
  const o = p => ({ price: p, condition: 'new' });
  assert.deepEqual(dropStale([o(184520), o(383000)], [o(214900), o(356200), o(389710)]).map(x => x.price), [383000]);
  assert.equal(dropStale([o(184520)], [o(356200), o(389710)]).length, 1, 'two comparison prices are not enough to judge');
});
test('unit prices are computed from the pack size in the title; no size means no price', () => {
  const p = (title, price, unit) => perUnit({ title, price }, unit)?.price;
  assert.equal(p('햇감자 10kg', 29900, 'kg'), 2990); assert.equal(p('감자 500g x 2', 3980, 'kg'), 3980); assert.equal(p('감자', 3000, 'kg'), undefined); assert.equal(p('사과 5개', 10000, '개'), 2000);
});
test('parts are dropped unless the object is one', () => {
  const o = [{ title: '미홀 로봇청소기 걸레 패드' }, { title: '미홀 C9 ALL' }];
  assert.equal(dropParts(o, { type: '창문 로봇청소기' }).length, 1); assert.equal(dropParts(o, { type: '청소 패드' }).length, 2);
});

test('market follows the shopper country: US accepts dollar listings with cents, rejects won / Korean stores; Korea unchanged', async () => {
  const { MARKETS } = await import(new URL('../../server/markets.mjs', import.meta.url).href).catch(() => ({ MARKETS: null }));
  const US = MARKETS?.US || { region: 'US', name: 'the United States', currency: 'USD', lang: 'English', words: { price: 'price', lowest: 'best price' }, commodityUnit: 'lb' };
  const urls = ['https://www.amazon.com/dp/B0001', 'https://www.walmart.com/ip/2', 'https://www.coupang.com/vp/products/3', 'https://www.amazon.co.jp/dp/4'];
  const us = groundedOffers(answer([
    { title: 'Crest Pro-Health 4.1 oz', price: 3.99, url: urls[0], quote: '$3.99' },
    { title: 'Crest Pro-Health 4.1 oz 2 pack', price: 6.47, url: urls[1], quote: '$6.47' },
    { title: '크레스트 치약', price: 4900, url: urls[2], quote: '4,900원' },          // Korean store / won
    { title: 'Crest 120g', price: 498, url: urls[3], quote: '¥498' },                // yen on a Japanese store
  ], urls), US);
  assert.deepEqual(us.map(o => [o.price, o.currency]), [[3.99, 'USD'], [6.47, 'USD']]);
  const kr = groundedOffers(answer([{ title: '크레스트 치약 120g', price: 4900, url: urls[2], quote: '4,900원' }, { title: 'Crest', price: 3.99, url: urls[0], quote: '$3.99' }], urls));
  assert.deepEqual(kr.map(o => [o.price, o.currency]), [[4900, 'KRW']]);
  assert.equal(perUnit({ title: 'Ground beef 2 lb', price: 9.5, currency: 'USD' }, 'lb').price, 4.75);
});

test('search sites follow the shopper: turned-off sites are dropped from filters and results, added sites are searched', async () => {
  const { marketDomains } = await import('./index.mjs');
  const KR = { region: 'KR', name: 'South Korea', currency: 'KRW', lang: 'Korean', words: { price: '가격', lowest: '최저가' }, commodityUnit: 'kg' };
  const D = marketDomains(KR, { include: ['homeplus.co.kr'], exclude: ['coupang.com'] });
  assert.ok(!D.malls.includes('coupang.com') && D.malls.includes('homeplus.co.kr'));
  assert.ok(D.decide.flat().every(d => d !== 'coupang.com') && D.decide.some(l => l.includes('homeplus.co.kr')));
  const urls = ['https://www.coupang.com/vp/products/1', 'https://prod.danawa.com/info/?pcode=2'];
  const o = groundedOffers(answer([{ title: 'A 120g', price: 4900, url: urls[0], quote: '4,900원' }, { title: 'A 120g', price: 5100, url: urls[1], quote: '5,100원' }], urls), KR, { include: [], exclude: ['coupang.com'] });
  assert.deepEqual(o.map(x => x.price), [5100]);
});

test('research identity: the identify prompt shows the registry; identity.category (registry key, a new one allowed) and identity.subcategory come back, resolved once per request', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href);
  const { createCategoryRegistry } = await import('../categories/index.mjs');
  const registry = createCategoryRegistry();
  for (const voter of ['a', 'b']) registry.resolve({ new_category: { key: 'office_supplies', ko: '사무용품', en: 'Office supplies', zh: '办公用品' } }, { voter });
  const prompts = [];
  const identity = { kind: 'product', level: 'type', brand: 'LEGO', model: '', koreanName: '레고 블록', category: 'other', subcategory: '블록 장난감', new_category: { key: 'toys', ko: '완구', en: 'Toys', zh: '玩具' }, type: '블록 장난감', confidence: .5 };
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    if (!b.tools) { prompts.push(b.input[0].content[0].text); return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify(identity) }] }] })); }
    const n = prompts.length + Math.random(), urls = [1, 2, 3].map(i => `https://www.11st.co.kr/products/${i}${String(n).replace('.', '')}`);
    return new Response(JSON.stringify(answer(urls.map((u, i) => ({ title: '레고 블록 장난감 세트 ' + i, price: 30000 + i * 1000, url: u, seller: '11번가', quote: `${30000 + i * 1000}원` })), urls)));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, categories: registry, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '50', FAST_GRACE_MS: '50' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR' });
  assert.match(prompts[0], /"category":"","subcategory":""/); assert.match(prompts[0], /office_supplies \(사무용품\/Office supplies\)/); assert.match(prompts[0], /new_category/);
  assert.equal(r.pricingMode, 'type_estimate');
  assert.deepEqual(r.identity, { category: 'toys', subcategory: '블록 장난감' });
  assert.equal(registry.get('toys').uses, 1, 'three search agents, one answer, one use');
  assert.equal(registry.get('toys').status, 'pending');
  const person = await createFastResearch({ core: { ...research, marketFor }, categories: registry, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm' },
    fetchImpl: async () => new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify({ kind: 'person', confidence: .9 }) }] }] })) })({ cutoutDataUrl: img, imageDataUrl: img });
  assert.equal(person.candidates[0].category, 'person', 'the person sentinel still works'); assert.equal(person.identity?.category, undefined);
});

// A Korean book (owner's test, 2026-12-08): the quick model put the title in "brand", the careful one translated it into English
// and romanized the publisher, so neither name was found in Korean shops ("행동경제학 도서", no price).
const book = (o = {}) => cleanIdentity({ kind: 'product', level: 'exact', type: 'book', category: 'books', subcategory: '행동경제학 도서', confidence: .9, ...o });
const quickBook = book({ brand: 'Thinking, Fast and Slow', brandKo: '생각에 관한 생각', model: '', koreanName: '생각에 관한 생각 300년 전통경제학자의 프레임을 뒤집은 행동경제학자의 바이블', printed: '생각에 관한 생각', maker: '김영사', author: '대니얼 카너먼' });
const carefulBook = book({ brand: 'Kimyoungsa', brandKo: '김영사', model: 'Thinking, Fast and Slow (2018 edition)', modelKo: '생각에 관한 생각 2018 최신판', koreanName: '김영사 생각에 관한 생각 2018 최신판', printed: '생각에 관한 생각', maker: '김영사', author: '대니얼 카너먼' });

test('printed name: two readings of the same printed title are exact; the title as printed (not a translation) is the model and is searched', async () => {
  const { queryOf } = await import('./index.mjs');
  const d = decide(quickBook, carefulBook);
  assert.equal(d.level, 'exact');
  assert.deepEqual([d.id.brand, d.id.model], ['김영사', '생각에 관한 생각']);
  assert.equal(queryOf(d.search), '김영사 생각에 관한 생각', 'the slogan copied into the shop words is not searched');
  assert.equal(queryOf(carefulBook), '김영사 생각에 관한 생각 2018 최신판', 'shop words that contain the printed name and add little are kept');
  assert.equal(queryOf(id('Samsung', '990 PRO 1TB', { brandKo: '삼성전자', printed: '990 PRO 1TB', koreanName: '삼성전자 990 PRO M.2 NVMe SSD 1TB' })), '삼성전자 990 PRO M.2 NVMe SSD 1TB');
  assert.equal(queryOf(id('Kimyoungsa', 'Thinking, Fast and Slow', { printed: '생각에 관한 생각', maker: '김영사', koreanName: 'Thinking Fast and Slow book' })), '김영사 생각에 관한 생각', 'a translation loses to the print');
  const a = aliases(d, [{ title: '생각에 관한 생각, 김영사, 대니얼 카너먼' }]);
  assert.ok(a.brandAliases.includes('대니얼 카너먼') && a.brandAliases.includes('Kimyoungsa'), 'author and the reading\'s own brand stay aliases');
  assert.ok(a.modelAliases.includes('Thinking, Fast and Slow (2018 edition)'));
});
test('printed name: one reading alone is only a type, but the printed name is searched and shown (not the slogan or "book")', async () => {
  const { queryOf } = await import('./index.mjs');
  const d = decide(quickBook, null);
  assert.equal(d.level, 'type'); assert.equal(d.id.model, '');
  assert.equal(queryOf(d.search), '김영사 생각에 관한 생각'); assert.equal(d.id.type, '김영사 생각에 관한 생각');
  assert.equal(decide(id('Apple', 'AirPods 2'), null).level, 'type', 'no print read: unchanged');
});
test('printed names that differ in a number are different products; an English print keeps the reading\'s own model', async () => {
  const { sameText, withPrinted } = await import('./index.mjs');
  assert.ok(!sameText('990 PRO 1TB', '990 PRO 2TB')); assert.ok(sameText('990 PRO 1TB', '990 PRO')); assert.ok(sameText('생각에 관한 생각', '김영사 생각에 관한 생각'));
  assert.ok(!sameText('신라면', '진라면'));
  assert.equal(withPrinted(id('Logitech', 'MX Master 3S', { printed: 'MX Master 3S', maker: 'logi' })).brand, 'Logitech', 'same script: the reading\'s brand stays');
  const q = id('Samsung', '990 PRO', { printed: '990 PRO 1TB' }), c = id('Samsung', '990 PRO 2TB', { printed: '990 PRO 2TB', level: 'type', confidence: .7 });
  assert.equal(decide(q, c).level, 'type', 'the prints disagree about the capacity: the two readings do not confirm each other');
  assert.equal(decide(q, { ...c, level: 'exact', confidence: .9 }).id.model, '990 PRO 2TB', 'a sure careful reading still counts on its own');
});
test('label read sent by the app: confirmed by a reading → exact and its words are searched; not confirmed → only a type, still searched', async () => {
  const { queryOf } = await import('./index.mjs');
  const label = '김영사 생각에 관한 생각';
  const c = decide(null, carefulBook, label);
  assert.equal(c.level, 'exact'); assert.equal(c.id.model, '생각에 관한 생각'); assert.equal(queryOf(c.search), label);
  const n = decide(id('Logitech', 'MX Vertical'), id('Logitech', 'MX Master 3S'), '사피엔스');
  assert.equal(n.level, 'type'); assert.equal(n.id.model, ''); assert.equal(queryOf(n.search), '사피엔스'); assert.equal(n.id.type, '사피엔스');
  assert.equal(decide(null, null, label).level, 'type', 'no reading at all: the label is searched');
});

test('book end to end: printed title + publisher searched in every focus, Korean shop titles pass the exact-model gate; at most 5 domains per search', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href);
  const searches = [], filters = [];
  const shops = { compare: ['https://search.shopping.naver.com/book/catalog/1'], open: ['https://www.yes24.com/Product/goods/59580017', 'https://product.kyobobook.co.kr/detail/S000001'], malls: ['https://www.coupang.com/vp/products/2', 'https://www.11st.co.kr/products/3'] };
  const titles = ['생각에 관한 생각, 김영사, 대니얼 카너먼', '생각에 관한 생각 | 대니얼 카너먼 | 김영사'];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    if (!b.tools) return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify(b.reasoning ? carefulBook : quickBook) }] }] }));
    const text = b.input[0].content[0].text, allowed = b.tools[0].filters?.allowed_domains; searches.push(text); filters.push(allowed);
    const focus = !allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare', urls = shops[focus];
    return new Response(JSON.stringify(answer(urls.map((u, i) => ({ title: titles[i % 2], price: 26820, url: u, seller: 'x', quote: '26,820원' })), urls)));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '50', FAST_GRACE_MS: '50' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'en-US', region: 'KR' });
  assert.ok(searches.length >= 3 && searches.every(t => t.startsWith('Make exactly one web search: 김영사 생각에 관한 생각')), searches.join('\n'));
  assert.ok(filters.every(f => !f || f.length <= 5), 'the search tool refuses more than 5 domains');
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assert.equal(r.candidates[0].model, '생각에 관한 생각');
});

test('sellers: each search gets at most 5 domains; the shopper\'s added site is kept', async () => {
  const { createSellerFinder } = await import('./index.mjs');
  const filters = [];
  const find = createSellerFinder({ env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k' }, fetchImpl: async (u, init) => { filters.push(JSON.parse(init.body).tools[0].filters.allowed_domains); return new Response('{"output":[]}'); } });
  await find({ name: '생각에 관한 생각', market: { region: 'KR', name: 'South Korea', currency: 'KRW' }, sites: { include: ['aladin.co.kr'], exclude: [] } });
  assert.ok(filters.length >= 1 && filters.every(f => f.length <= 5)); assert.ok(filters.flat().includes('aladin.co.kr') && filters.flat().includes('coupang.com'));
});

test('printed name: the brand alone is no product name; readings that spell the maker differently still share the search (head start reused)', async () => {
  const { queryOf, isSearchPage } = await import('./index.mjs');
  assert.equal(cleanIdentity({ brand: 'Stanley', brandKo: '스탠리', maker: 'STANLEY', printed: 'STANLEY', koreanName: '스탠리 퀜처 텀블러' }).printed, '');
  assert.equal(cleanIdentity({ brand: '생각에 관한 생각', printed: '생각에 관한 생각', maker: '김영사' }).printed, '생각에 관한 생각', 'a title put in the brand field stays');
  const quick = book({ brand: 'Yuval Noah Harari', brandKo: '유발 하라리', printed: '사피엔스', maker: '김영사', author: '유발 하라리' });
  const careful = book({ brand: '김영사', brandKo: '김영사', model: '사피엔스', printed: '사피엔스', maker: '', author: '유발 하라리' });
  const d = decide(quick, careful);
  assert.equal(d.level, 'exact'); assert.deepEqual([d.id.brand, d.id.model], ['김영사', '사피엔스']);
  assert.equal(queryOf(d.search), queryOf(quick)); assert.equal(queryOf(quick), '김영사 사피엔스');
  const noBrand = decide(quick, book({ brand: '', printed: '사피엔스', author: '유발 하라리', level: 'type', confidence: .5 }));
  assert.equal(noBrand.level, 'exact'); assert.equal(noBrand.id.brand, '유발 하라리', 'a book without a publisher read is checked by its author');
  assert.ok(isSearchPage('https://www.coupang.com/np/products/brand-shop?brandName=%EA%B9%80'), 'a brand shop lists many products');
});

test('an empty comparison-site answer does not start the grace period that cuts off the shops still searching', async () => {
  const research = await import(new URL('../../server/agent-research.mjs', import.meta.url).href);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const urls = ['https://www.yes24.com/Product/goods/1', 'https://www.coupang.com/vp/products/2', 'https://www.11st.co.kr/products/3'];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    if (!b.tools) return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ text: JSON.stringify(b.reasoning ? carefulBook : quickBook) }] }] }));
    const allowed = b.tools[0].filters?.allowed_domains;
    if (allowed?.includes('danawa.com')) return new Response(JSON.stringify(answer([], [])));   // comparison sites: no books, at once
    await wait(300);
    const mine = allowed ? urls.slice(1) : urls.slice(0, 1);
    return new Response(JSON.stringify(answer(mine.map(u => ({ title: '생각에 관한 생각 | 대니얼 카너먼 | 김영사', price: 26820, url: u, quote: '26,820원' })), mine)));
  };
  const run = createFastResearch({ core: { ...research, marketFor }, fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '50', FAST_GRACE_MS: '50' } });
  const img = 'data:image/png;base64,AAAA';
  const r = await run({ cutoutDataUrl: img, imageDataUrl: img, locale: 'ko-KR', region: 'KR' });
  assert.equal(r.pricingMode, 'exact_model'); assert.ok(r.offers.length >= 2);
});

test('print that names nothing is ignored: a watch face, a logo, an English subtitle line', async () => {
  const { queryOf } = await import('./index.mjs');
  const watch = cleanIdentity({ brand: 'Apple', model: 'Watch SE', printed: '10:09', koreanName: '애플워치 SE 2세대' });
  assert.equal(watch.printed, ''); assert.equal(queryOf(watch), '애플워치 SE 2세대');
  assert.equal(cleanIdentity({ brand: 'Logitech', printed: 'logi', koreanName: '로지텍 MX Vertical' }).printed, '');
  assert.equal(cleanIdentity({ printed: '생각에 관한 생각\nTHINKING, FAST AND SLOW', maker: '김영사' }).printed, '생각에 관한 생각');
  assert.equal(queryOf(cleanIdentity({ brand: 'Yuval Noah Harari', printed: '사피엔스', maker: '김영사', koreanName: '사피엔스' })), '김영사 사피엔스', 'shop words without the maker are too thin');
  assert.equal(queryOf(cleanIdentity({ brand: 'Yuval Noah Harari', printed: '사피엔스', maker: '김영사', author: '유발 하라리', koreanName: '유발 하라리 사피엔스' })), '김영사 사피엔스', 'the publisher, not only the author');
});

test('review: label confirmed only by a name the reading identified; a less specific quick print is neither searched nor an alias; the careful print wins at type level', async () => {
  const { queryOf } = await import('./index.mjs');
  const vague = cleanIdentity({ kind: 'product', level: 'type', brand: '삼성전자', model: '', koreanName: '삼성전자 갤럭시', type: '스마트폰', confidence: .5 });
  assert.equal(decide(null, vague, '삼성전자 갤럭시 S24 울트라 256GB').level, 'type', 'shop words (brand + type) do not confirm a label');
  const translated = cleanIdentity({ kind: 'product', level: 'exact', brand: 'Kimyoungsa', model: 'Thinking, Fast and Slow', modelKo: '생각에 관한 생각', koreanName: '김영사 생각에 관한 생각', confidence: .9 });
  const c = decide(null, translated, '김영사 생각에 관한 생각');
  assert.equal(c.level, 'exact'); assert.ok(aliases(c).modelAliases.includes('김영사 생각에 관한 생각'), 'the label\'s words are an alias for the title check');
  const q = id('Samsung', '990 PRO', { maker: 'Samsung', printed: '990 PRO', koreanName: '삼성전자 990 PRO', level: 'type', confidence: .6 });
  const k = id('Samsung', '990 PRO 2TB', { maker: 'Samsung', printed: '990 PRO 2TB', koreanName: '삼성전자 990 PRO 2TB', confidence: .9 });
  const d = decide(q, k);
  assert.equal(d.level, 'exact'); assert.equal(queryOf(d.search), '삼성전자 990 PRO 2TB'); assert.equal(d.also, undefined);
  const t = decide(id('Logitech', '', { level: 'type', koreanName: '로지텍 마우스', confidence: .6 }), id('Logitech', 'MX Master 3S', { printed: 'MX Master 3S', koreanName: '로지텍 MX Master 3S', confidence: .8 }));
  assert.equal(t.level, 'type'); assert.equal(queryOf(t.search), '로지텍 MX Master 3S');
});

test('v6 review: a decimal size stays whole, a zero is never a size; a maker-only print never confirms a reading; a print without "Pro" never confirms "Pro"', async () => {
  const { printedQuery, decideOne } = await import('./index.mjs');
  assert.equal(printedQuery('제주 삼다수', ['제주 삼다수', '1.5L']), '제주 삼다수 1.5l');
  assert.equal(printedQuery('코카콜라 제로', ['당류 0.2g', '500ml']), '코카콜라 제로 500ml');
  assert.equal(printedQuery('코카콜라 제로 1.25L', ['500ml']), '코카콜라 제로 1.25L');
  const brandOnly = decideOne({ level: 'type', confidence: .45, brand: 'Starbucks', brandKo: '스타벅스', maker: '스타벅스', printed: '스타벅스', model: '아메리카노' }, '스타벅스');
  assert.notEqual(brandOnly?.level, 'exact', 'a brand alone confirms nothing');
  const pro = decideOne({ level: 'type', confidence: .5, brand: 'Samsung', printed: 'Galaxy Buds3', model: 'Galaxy Buds3 Pro' }, 'Galaxy Buds3');
  assert.notEqual(pro?.level, 'exact', 'the print lacks "Pro"');
});
