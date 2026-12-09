import test from 'node:test';
import assert from 'node:assert/strict';
import { calcUnitPrice, parsePreferredUnit, normalizeBox, isValidDecideInput, sanitizeDecision, sanitizeLabelCheck, buildBasicCompare, buildMultiCompare } from './decide.mjs';
import { createObserveMonitor } from './monitor.mjs';

test('calcUnitPrice computes 10g, 100g, 100ml, multi-pack, and 2+1 bundles accurately', () => {
  const tp = calcUnitPrice(2900, '120g');
  assert.equal(tp.per, 10);
  assert.equal(tp.amount, 242);
  assert.equal(tp.label, '10g당 242원');

  const pack = calcUnitPrice(8700, '120g x 3');
  assert.equal(pack.per, 10);
  assert.equal(pack.amount, 242);

  const tight = calcUnitPrice(8400, '140gx3');
  assert.equal(tight.totalBase, 420);
  assert.equal(tight.amount, 2000);
  assert.equal(tight.label, '100g당 2,000원');

  const bundle = calcUnitPrice(6000, '100g 2+1');
  assert.equal(bundle.totalBase, 300);
  assert.equal(bundle.amount, 200);

  const det = calcUnitPrice(15900, '2L + 1.8L');
  assert.equal(det.totalBase, 3800);
  assert.equal(det.per, 100);
  assert.equal(det.amount, 418);
  assert.equal(det.label, '100ml당 418원');

  const cnt = calcUnitPrice(3000, '30매');
  assert.equal(cnt.amount, 100);
  assert.equal(cnt.label, '1매당 100원');

  // Overseas / grocery units: 1kg 30,000원 pork vs 500g 60,000원 hanwoo -> unified 100g당; lb & oz -> g
  const pork = calcUnitPrice(30000, '1kg');
  assert.equal(pork.label, '100g당 3,000원');
  const hanwoo = calcUnitPrice(60000, '500g');
  assert.equal(hanwoo.label, '100g당 12,000원');
  const beefLb = calcUnitPrice(18000, '2 lb');
  assert.equal(beefLb.per, 100);
  assert.equal(beefLb.amount, 1984);
  const ozJuice = calcUnitPrice(4000, '12 fl oz');
  assert.equal(ozJuice.unit, 'ml');

  const lbl = sanitizeLabelCheck({ hasLabel: true, modelHint: 'Logitech MX Master 3S', storePrice: 129000, sizeText: '', origin: '' });
  assert.equal(lbl.hasLabel, true);
  assert.equal(lbl.modelHint, 'Logitech MX Master 3S');

  assert.equal(calcUnitPrice(4900, ''), null);
  assert.equal(calcUnitPrice(null, '120g'), null);
});

test('normalizeBox handles both normalized object and 0..1000 [ymin,xmin,ymax,xmax]', () => {
  const a = normalizeBox([250, 100, 500, 400]);
  assert.deepEqual(a, { x: 0.1, y: 0.25, width: 0.3, height: 0.25 });
  const b = normalizeBox({ x: 0.2, y: 0.3, width: 0.25, height: 0.15 });
  assert.deepEqual(b, { x: 0.2, y: 0.3, width: 0.25, height: 0.15 });
  assert.equal(normalizeBox({ x: 0, y: 0, width: 0.001, height: 0.001 }), null);
});

test('isValidDecideInput accepts frame or 2-item compare without frame', () => {
  const img = 'data:image/jpeg;base64,/9j/4AAQ';
  assert.equal(isValidDecideInput({ frameDataUrl: img, question: '가성비?' }), true);
  assert.equal(isValidDecideInput({ compareIds: ['1', '2'], history: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }] }), true);
  assert.equal(isValidDecideInput({ question: 'no image' }), false);
});

test('sanitizeDecision computes unit price and drops invalid URLs', () => {
  const d = sanitizeDecision({
    mode: 'pick',
    scannedCount: 8,
    headline: 'A가 제일 싸요',
    pick: { name: '치약 A', storePrice: 3600, sizeText: '120g', onlineUrl: 'javascript:alert(1)', box: [100, 200, 300, 500] },
  }, '잇몸 치약?');
  assert.equal(d.mode, 'pick');
  assert.equal(d.pick.unitLabel, '10g당 300원');
  assert.equal(d.pick.onlineUrl, '');
  assert.deepEqual(d.pick.box, { x: 0.2, y: 0.1, width: 0.3, height: 0.2 });
});

test('buildBasicCompare picks lower unit price when both sizes are known', () => {
  const c = buildBasicCompare(
    { id: '1', name: '치약 A', storePrice: 4800, sizeText: '120g' },
    { id: '2', name: '치약 B', storePrice: 3600, sizeText: '120g' },
    '비교',
    true
  );
  assert.equal(c.mode, 'compare');
  assert.equal(c.compare.winner, 'right');
  assert.match(c.compare.verdict, /^치약 B.*치약 A보다 1,200원 싸요 \(같은 120g\)\.$/);   // same pack size: plain price gap
  assert.equal(c.compare.detail, '10g당 100원 차이');
});

test('buildMultiCompare compares 3 to 5 items across 10g and 100g scales and picks #1 winner', () => {
  const c = buildMultiCompare([
    { id: '1', name: '치약 A', storePrice: 4800, sizeText: '120g' },
    { id: '2', name: '치약 B', storePrice: 3600, sizeText: '120g' },
    { id: '3', name: '치약 C 묶음', storePrice: 6000, sizeText: '150g x 3' },
  ], '비교', true);
  assert.equal(c.mode, 'compare');
  assert.equal(c.compare.items.length, 3);
  assert.equal(c.compare.winnerIndex, 2);
  assert.match(c.compare.verdict, /치약 C 묶음/);
});

test('2+1 bundle advantage and custom voice/text unit override (oz, 100g, 100ml)', () => {
  // 2+1 (120g x 3 = 360g at 6,000원 -> 10g당 167원) vs single discounted (120g at 1,800원 -> 10g당 150원 -> single actually wins!)
  const cmpTrap = buildMultiCompare([
    { id: 'a', name: '행사 2+1', storePrice: 6000, sizeText: '120g 2+1' },
    { id: 'b', name: '단품 할인', storePrice: 1800, sizeText: '120g' },
  ], '2+1이 진짜 이득이야?', true);
  assert.equal(cmpTrap.compare.winnerIndex, 1);
  assert.match(cmpTrap.compare.verdict, /단품 할인/);

  // Voice/text custom unit override: "1oz당으로 비교해줘"
  const prefOz = parsePreferredUnit('1oz당으로 비교해줘');
  assert.equal(prefOz?.unit, 'oz');
  const cmpOz = buildMultiCompare([
    { id: 'a', name: '미국 치약', storePrice: 5000, sizeText: '6 oz' },
    { id: 'b', name: '국산 치약', storePrice: 4000, sizeText: '120g' },
  ], '1oz당으로 비교해줘', true);
  assert.match(cmpOz.compare.items[0].unitLabel, /^1oz당 /);
  assert.match(cmpOz.compare.items[1].unitLabel, /^1oz당 /);
  assert.match(cmpOz.compare.detail, /^1oz당 \d+원 차이$/);
  assert.match(cmpTrap.compare.verdict, /^단품 할인 120g이 같은 양의 행사 2\+1보다 200원 싸요\.$/);   // in the pack you actually buy
  assert.match(cmpTrap.compare.tradeoff, /행사 2\+1은 360g으로 양이 더 많지만/);

  // Localhost background observation monitor deduplication
  const mon = createObserveMonitor();
  mon.record('background', { aisle: '치약·구강', items: [{ name: '2080 치약', storePrice: 2900, sizeText: '120g', unitLabel: '10g당 242원' }] }, 320);
  mon.record('background', { aisle: '치약·구강', items: [{ name: '2080치약', storePrice: 2900, sizeText: '120g', unitLabel: '10g당 242원' }] }, 280);
  const snap = mon.snapshot();
  assert.equal(snap.count, 1);
  assert.equal(snap.dedupCount, 1);
  assert.equal(snap.items[0].seenCount, 2);
});


test('country-aware units: US shelves read per oz / lb / fl oz, Korea per 10g / 100g / 100ml, cross-unit compare on one scale', async () => {
  const { unitPrice, unitOptsFrom, parsePreferredUnit: pu, rateFromLabel } = await import('../src/lib/units.js');
  const us = unitOptsFrom({ locale: 'en-US' }), kr = unitOptsFrom({ locale: 'ko-KR' }), enKR = unitOptsFrom({ locale: 'en-KR' });
  assert.deepEqual([us.system, us.currency], ['imperial', 'USD']);
  assert.deepEqual([kr.system, kr.currency], ['metric', 'KRW']);
  assert.deepEqual([enKR.system, enKR.currency, enKR.lang], ['metric', 'KRW', 'en']);   // English UI in Korea keeps won + grams
  assert.equal(unitPrice(4.99, '16 oz', us).label, '$0.31/oz');
  assert.equal(unitPrice(9.5, '2 lb', { ...us, fresh: true }).label, '$4.75/lb');
  assert.equal(unitPrice(3.49, '64 fl oz', us).label, '$0.055/fl oz');
  assert.equal(unitPrice(2900, '120g', kr).label, '10g당 242원');
  assert.equal(unitPrice(2900, '120g', { ...kr, lang: 'en' }).label, '₩242/10g');
  assert.equal(unitPrice(9900, '300g 삼겹살', { ...kr, fresh: true }).label, '100g당 3,300원');   // fresh meat: 100g counter standard
  // labels in either language read back to the same per-gram rate
  assert.equal(Math.round(rateFromLabel(242, '10g당 242원').rate * 10), 242);
  assert.equal(Math.round(rateFromLabel(0.31, '$0.31/oz').rate * 28.3495 * 100), 31);
  // requests
  assert.equal(pu('파운드로 보여줘').unit, 'lb');
  assert.equal(pu('show per fl oz').unit, 'fl oz');
  assert.deepEqual(pu('미국 단위로 바꿔줘'), { system: 'imperial' });
  assert.equal(pu('500ml짜리랑 비교해줘'), null);   // a size mention is not a unit request
  assert.equal(pu('g당 가격 비교해줘').per, null);    // bare g당 keeps the automatic 10g/100g scale
  // US shopper compares a 4.1 oz and a 170 g tube: one shared per-oz scale, dollars, names in the verdict
  const c = buildMultiCompare([{ id: 'a', name: 'Crest', storePrice: 3.99, sizeText: '4.1 oz' }, { id: 'b', name: 'Colgate', storePrice: 5.49, sizeText: '170g' }], '', false, us);
  assert.deepEqual(c.compare.items.map(i => i.unitLabel), ['$0.97/oz', '$0.92/oz']);
  assert.equal(c.compare.verdict, 'Colgate (6 oz) costs $0.35 less than the same amount of Crest.');
  assert.equal(c.compare.detail, '$0.058 per oz');
  assert.deepEqual(c.compare.rows[0].values, ['$3.99', '$5.49']);
  // weight vs volume is never unit-compared
  const mixed = buildMultiCompare([{ id: 'a', name: 'Juice', storePrice: 3000, sizeText: '500ml' }, { id: 'b', name: 'Jelly', storePrice: 2500, sizeText: '500g' }], '', true);
  assert.equal(mixed.compare.note, '무게·부피가 달라 단가 비교는 생략');   // one small line, no density guess
  // unknown pack size on fresh food: one serving (1인분 200g)
  const meat = buildMultiCompare([{ id: 'a', name: '한우 등심', unitPrice: 12000, unitLabel: '100g당 12,000원' }, { id: 'b', name: '호주 등심', unitPrice: 5800, unitLabel: '100g당 5,800원' }], '', true);
  assert.equal(meat.compare.verdict, '1인분(200g) 기준 호주 등심이 12,400원 더 싸요.');
  // origin / grade read from stickers appear as rows right away
  const st = buildMultiCompare([{ id: 'a', name: '한돈', storePrice: 15900, sizeText: '600g', origin: '국내산', grade: '1+' }, { id: 'b', name: '수입', storePrice: 11900, sizeText: '500g', origin: '스페인' }], '', true);
  assert.deepEqual(st.compare.rows.slice(3).map(r => r.label + ':' + r.values.join('/')), ['원산지:국내산/스페인', '등급·품질:1+/—']);
});

test('search-site commands by voice/text, and the visual compare table data', async () => {
  const { parseSiteCommand, applySiteCommand } = await import('../src/lib/site-commands.js');
  const { MARKET_SITES, sitesFrom, applySites } = await import('./markets.mjs');
  const kr = MARKET_SITES.KR;
  assert.deepEqual(parseSiteCommand('쿠팡 빼고 검색해줘', kr), { action: 'exclude', sites: ['coupang.com'] });
  assert.deepEqual(parseSiteCommand('홈플러스도 검색해줘', kr), { action: 'include', sites: ['homeplus.co.kr'] });
  assert.equal(parseSiteCommand('아마존만 검색해', MARKET_SITES.JP).sites[0], 'amazon.co.jp');
  assert.equal(parseSiteCommand('쿠팡 가격 알려줘', kr), null);            // a product question, not a command
  assert.deepEqual(parseSiteCommand('검색 사이트 보여줘', kr), { action: 'show' });
  const only = applySiteCommand({ action: 'only', sites: ['danawa.com'] }, { include: [], exclude: [] }, kr);
  assert.ok(!only.exclude.includes('danawa.com') && only.exclude.includes('coupang.com'));
  const s = sitesFrom({ sites: { include: ['https://www.homeplus.co.kr/x'], exclude: ['coupang.com', 'not a domain'] } });
  assert.deepEqual(s, { include: ['homeplus.co.kr'], exclude: ['coupang.com'] });
  assert.deepEqual(applySites(['coupang.com', 'danawa.com'], s), ['danawa.com', 'homeplus.co.kr']);
  // compare table: banner, per-item pack / bar / same-amount, typed trade-offs
  const c = buildMultiCompare([{ id: 'a', name: '행사 2+1', storePrice: 6000, sizeText: '120g 2+1' }, { id: 'b', name: '단품 할인', storePrice: 1800, sizeText: '120g' }], '', true).compare;
  assert.deepEqual(c.savings, { winnerIndex: 1, amountText: '200원', refText: '120g', detail: '10g당 17원 차이' });
  assert.deepEqual(c.items.map(i => [i.packText, i.sameAmountText]), [['360g', '2,000원'], ['120g', '1,800원']]);
  assert.ok(c.items[1].barPct < c.items[0].barPct);
  assert.deepEqual(c.tradeoffs.map(x => x.kind), ['quantity']);
  const miss = buildMultiCompare([{ id: 'a', name: 'A', storePrice: 3000 }, { id: 'b', name: 'B', storePrice: 2500, sizeText: '100g' }], '', true).compare;
  assert.deepEqual(miss.items.map(i => [i.needsPrice, i.needsSize]), [[false, true], [false, false]]);
});

test('compare price basis: store when every item has one, online on request, per item override', async () => {
  const { buildMultiCompare } = await import('./decide.mjs');
  const items = [{ id: 'a', name: 'A치약', storePrice: 5000, sizeText: '100g', onlinePrice: 4000, onlinePriceText: '₩4,000' }, { id: 'b', name: 'B치약', storePrice: 4500, sizeText: '100g', onlinePrice: 4800, onlinePriceText: '₩4,800' }];
  const store = buildMultiCompare(items, '', true, { currency: 'KRW', lang: 'ko' });
  assert.equal(store.compare.priceBasis, 'store'); assert.equal(store.compare.winnerIndex, 1);
  const online = buildMultiCompare(items, '', true, { currency: 'KRW', lang: 'ko', priceBasis: 'online' });
  assert.equal(online.compare.priceBasis, 'online'); assert.equal(online.compare.winnerIndex, 0); assert.equal(online.compare.items[0].basis, 'online');
  const mixed = buildMultiCompare(items, '', true, { currency: 'KRW', lang: 'ko', priceBasis: 'store', basisById: { a: 'online' } });
  assert.equal(mixed.compare.items[0].basis, 'online'); assert.equal(mixed.compare.items[1].basis, 'store'); assert.equal(mixed.compare.winnerIndex, 0);
  const zh = buildMultiCompare(items, '', false, { currency: 'CNY', lang: 'zh' });
  assert.match(zh.compare.verdict, /便宜/);
});

test('label reading keeps ingredients / nutrition and says when an ingredients scan is worth it', async () => {
  const { sanitizeLabelCheck } = await import('./decide.mjs');
  const r = sanitizeLabelCheck({ hasIngredients: true, ingredients: '불화나트륨(1450ppm), 글리세린', nutrition: { 열량: '0kcal' } });
  assert.equal(r.hasLabel, true); assert.match(r.ingredients, /1450ppm/); assert.equal(r.nutrition.열량, '0kcal');
  const l = sanitizeLabelCheck({ hasLabel: true, modelHint: '페리오 토탈7', ingredientsNeeded: true });
  assert.equal(l.ingredientsNeeded, true); assert.equal(l.hasIngredients, false);
});

test('sanitizers keep category (a key), subcategory (short free text) and store_type (enum); an old free-text category becomes the subcategory', async () => {
  const { sanitizeObservations, sanitizeShelf, sanitizeLabelCheck } = await import('./decide.mjs');
  const o = sanitizeObservations({ aisle: '음료', store_type: 'convenience', items: [
    { name: '코카콜라 500ml', category: 'drinks', subcategory: '탄산음료\u0007', storePrice: 2000, sizeText: '500ml' },
    { name: '한우 등심', category: 'Food', subcategory: 'x'.repeat(80) },
    { name: '이상한 것', category: 'Not A Key!', subcategory: 7 },
    { name: '옛 응답', category: '세탁세제' }] });
  assert.equal(o.store_type, 'convenience');
  assert.deepEqual(o.items.map(i => [i.category, i.subcategory.length > 20 ? i.subcategory.length : i.subcategory]), [['drinks', '탄산음료'], ['food', 60], ['', 'Not A Key!'], ['', '세탁세제']]);
  assert.equal(sanitizeObservations({ store_type: 'casino', items: [] }).store_type, undefined, 'not one of the store types: omitted');
  const s = sanitizeShelf({ aisle: '정육', store_type: 'mart', items: [{ name: '한우 등심 1++', category: 'food', subcategory: '정육', storePrice: 12900, sizeText: '300g' }] }, { currency: 'KRW' });
  assert.equal(s.store_type, 'mart'); assert.equal(s.items[0].category, 'food'); assert.equal(s.items[0].subcategory, '정육');
  assert.match(s.items[0].unitLabel, /100g/, 'fresh-food heuristic still sees the subcategory / aisle');
  const l = sanitizeLabelCheck({ hasLabel: true, modelHint: '페리오 토탈7', category: 'beauty', subcategory: '치약' });
  assert.equal(l.category, 'beauty'); assert.equal(l.subcategory, '치약');
  assert.equal(sanitizeLabelCheck({ category: 'office_supplies_extra' }).category, '', 'three words are not a key');
  assert.equal(sanitizeLabelCheck({ category: 'office_supplies' }).category, 'office_supplies');
});
test('monitor uses the subcategory, not the category key, as the aisle fallback', () => {
  const mon = createObserveMonitor();
  mon.record('background', { aisle: '', items: [{ name: '코카콜라', category: 'drinks', subcategory: '탄산음료' }] }, 10);
  assert.equal(mon.snapshot().items[0].aisle, '탄산음료');
});

test('criteria (#94) in a comparison: a row per condition, the winner by the criteria in code (ko / en / zh), price verdict otherwise', async () => {
  const { criteriaShelfPick, defaultDecide } = await import('./decide.mjs');
  const a = { id: 'a', name: '콜라 500ml', storePrice: 1500, storePriceText: '₩1,500', sizeText: '500ml' }, b = { id: 'b', name: '콜라 제로 무설탕 500ml', storePrice: 1800, storePriceText: '₩1,800', sizeText: '500ml' };
  const ko = buildMultiCompare([a, b], '무설탕인 거', true, { currency: 'KRW', region: 'KR' });
  assert.equal(ko.compare.winnerIndex, 1); assert.equal(ko.compare.criteriaDecided, true);
  assert.equal(ko.compare.verdict, '콜라 제로 무설탕 500ml가 조건에 가장 잘 맞아요 (“무설탕”, 300원 더 비쌈).');
  const row = ko.compare.rows.find(r => r.crit); assert.equal(row.label, '무설탕'); assert.deepEqual(row.values, ['—', '✓ “무설탕”']); assert.equal(row.bestIndex, 1);
  const en = buildMultiCompare([a, b], 'which is sugar-free?', false, { currency: 'KRW', region: 'KR', lang: 'en' });
  assert.match(en.compare.verdict, /fits your conditions best \(“무설탕”, ₩300 more\)/);
  const zh = buildMultiCompare([a, b], '无糖的', false, { currency: 'KRW', region: 'KR', lang: 'zh' });
  assert.match(zh.compare.verdict, /最符合你的条件（“무설탕”，?.*贵 ₩300/);
  // no criteria / chips removed (criteria: []): the unit-price verdict as before
  assert.equal(buildMultiCompare([a, b], '어느 게 싸?', true, { currency: 'KRW' }).compare.criteriaDecided, undefined);
  assert.equal(buildMultiCompare([a, b], '무설탕인 거', true, { currency: 'KRW', criteria: [] }).compare.winnerIndex, 0);
  // nothing on the cards speaks to it: price verdict kept, the missing info said plainly
  const none = buildMultiCompare([a, b], '리뷰 좋은 거', true, { currency: 'KRW' });
  assert.equal(none.compare.winnerIndex, 0); assert.match(none.compare.note, /리뷰 좋은 정보 없음/);
  // sanitizeDecision keeps the flag and the rows' marker
  assert.equal(sanitizeDecision(ko).compare.criteriaDecided, true); assert.ok(sanitizeDecision(ko).compare.rows.some(r => r.crit));
  // shelf: ranked in code, no model; the model is asked only when no fact on the tags speaks to the criteria
  const c = { id: 'c', name: '사이다 무설탕 1.5L', storePrice: 2500, storePriceText: '₩2,500', sizeText: '1.5L' };
  const shelf = criteriaShelfPick([a, b, c], '무설탕 중에 가성비', true, { currency: 'KRW', region: 'KR' });
  assert.equal(shelf.mode, 'pick'); assert.equal(shelf.pick.id, 'c'); assert.deepEqual(shelf.ranking, ['c', 'b', 'a']);
  assert.match(shelf.headline, /^3개 중 사이다 무설탕 1\.5L: “무설탕” · 100ml당 167원/);
  assert.equal(criteriaShelfPick([a, b], '리뷰 좋은 거', true, { currency: 'KRW' }), null);
  assert.equal(criteriaShelfPick([a, b], '골라줘', true, { currency: 'KRW' }), null);
  const over = criteriaShelfPick([a, b], '1000원 이하', true, { currency: 'KRW' });
  assert.equal(over.mode, 'none'); assert.match(over.headline, /조건에 맞는 상품이 없어요/);
  const d = await defaultDecide({ shelf: true, history: [a, b], question: 'sugar-free one', locale: 'en-US', region: 'KR' }, { env: {} });
  assert.equal(d.pick.id, 'b', 'the public fallback ranks a criteria shelf pick without any model');
  assert.equal(isValidDecideInput({ frameDataUrl: 'data:image/png;base64,AA', criteria: 'x' }), false);
});

test('criteria shelf pick (review): a filter the criteria do not model goes to the model; promo chips are filters in code', async () => {
  const { criteriaShelfPick } = await import('./decide.mjs');
  const h = [{ id: 'a', name: '라면 A', storePrice: 1000, sizeText: '120g', promo: '1+1' }, { id: 'b', name: '라면 B', storePrice: 800, sizeText: '120g' }];
  assert.equal(criteriaShelfPick(h, '유명 브랜드 중에 가성비 좋은 거 골라줘', true, { currency: 'KRW' }), null);
  assert.equal(criteriaShelfPick(h, '매운 라면 중에 가성비', true, { currency: 'KRW' }), null);
  assert.equal(criteriaShelfPick(h, '행사(1+1·할인) 상품 중에 가성비 좋은 거 골라줘', true, { currency: 'KRW' }).pick.id, 'a');
  assert.equal(criteriaShelfPick(h, 'Best deal among the promotions (1+1, discounts)', false, { currency: 'KRW' }).pick.id, 'a');
  assert.equal(criteriaShelfPick(h, '같은 양 기준 제일 싼 거 골라줘', true, { currency: 'KRW' }).pick.id, 'b');
  assert.equal(criteriaShelfPick(h, '유명 브랜드 중에 가성비', true, { currency: 'KRW', criteria: [{ key: 'value' }], criteriaEdited: true }).pick.id, 'b', 'an edited list (chips) is ranked in code');
  assert.equal(criteriaShelfPick(h, '유명 브랜드 중에 가성비', true, { currency: 'KRW', criteria: [{ key: 'value' }] }), null, 'the app always sends the question\'s criteria: unedited, the brand filter still goes to the model');
});

test('label read: a long ingredients list is kept to 600 characters and marked cut (my rules never call an absence from it)', () => {
  const short = sanitizeLabelCheck({ hasIngredients: true, ingredients: '쌀, 정제수, 소금' });
  assert.equal(short.ingredients, '쌀, 정제수, 소금'); assert.equal(short.ingredientsCut, undefined);
  const long = sanitizeLabelCheck({ hasIngredients: true, ingredients: '쌀, '.repeat(300) + '땅콩' });
  assert.equal(long.ingredients.length, 600); assert.equal(long.ingredientsCut, true);
});
