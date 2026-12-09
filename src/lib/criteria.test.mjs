import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCriteria, cleanCriteria, criteriaKeys, mergeCriteria, withoutCriterion, needsResearch, criteriaSpecialists, checkCriterion, rankByCriteria, whyParts, formatWhy, deliveryDays, criteriaOf } from './criteria.js';

const keys = q => extractCriteria(q).map(c => c.value !== undefined ? `${c.key}:${c.value}` : c.key);

test('extraction (ko): the owner\'s examples, in the order they are named', () => {
  assert.deepEqual(keys('가성비 좋은 거'), ['value']);
  assert.deepEqual(keys('리뷰 좋은 걸로'), ['rating']);
  assert.deepEqual(keys('무설탕'), ['ingredient:no_sugar']);
  assert.deepEqual(keys('배송 빠른 곳'), ['delivery']);
  assert.deepEqual(keys('용량 큰 거'), ['size:large']);
  assert.deepEqual(keys('아이 선물용'), ['gift']);
  assert.deepEqual(keys('국산으로'), ['origin:domestic']);
  assert.deepEqual(keys('미국산 말고'), [], '미국산 is not 국산');
  assert.deepEqual(keys('리뷰 좋고 배송 빠른 무설탕'), ['rating', 'delivery', 'ingredient:no_sugar']);
  assert.deepEqual(keys('3만원 이하 리뷰 많은 거'), ['budget:30000', 'reviews']);
  assert.deepEqual(keys('2만5천원 이하'), ['budget:25000']);
  assert.deepEqual(keys('중고로 사면 얼마야'), ['condition:used']);
  assert.deepEqual(keys('무료배송 되는 데'), ['free_shipping']);
  assert.deepEqual(keys('농심 브랜드로'), ['brand:농심']);
  assert.deepEqual(keys('유명 브랜드 중에 가성비 좋은 거'), ['value'], 'a vague brand is not a brand');
  assert.deepEqual(keys('같은 양 기준 제일 싼 거 골라줘'), ['value']);
});
test('extraction (en / zh) and what is not a criterion', () => {
  assert.deepEqual(keys('well reviewed sugar-free one under $20.'), ['rating', 'ingredient:no_sugar', 'budget:20']);
  assert.deepEqual(keys('fastest delivery, made in japan'), ['delivery', 'origin:JP']);
  assert.deepEqual(keys('Samsung brand please'), ['brand:Samsung']);
  assert.deepEqual(keys('a used one'), ['condition:used']);
  assert.deepEqual(keys('vegan, gluten-free'), ['ingredient:vegan', 'ingredient:gluten_free']);
  assert.deepEqual(keys('无糖 好评 包邮'), ['ingredient:no_sugar', 'rating', 'free_shipping']);
  assert.deepEqual(keys('性价比高的'), ['value']);
  assert.deepEqual(keys('100元以下 国产'), ['budget:100', 'origin:domestic']);
  assert.deepEqual(keys('二手的多少钱'), ['condition:used']);
  for (const q of ['cheapest', 'is this a good deal?', '2개입 추천해줘', 'under 500ml', 'what is this', '이거 얼마야', '']) assert.deepEqual(keys(q), [], q);
});
test('clean / merge / remove: known keys, one value for either-or keys, at most 6; analytics form; explicit list beats the words', () => {
  assert.deepEqual(cleanCriteria([{ key: 'rating' }, { key: 'rating' }, { key: 'nope' }, { key: 'ingredient', value: 'arsenic' }, { key: 'budget', value: -1 }, null]), [{ key: 'rating' }]);
  assert.deepEqual(mergeCriteria([{ key: 'size', value: 'large' }, { key: 'rating' }], [{ key: 'size', value: 'small' }]), [{ key: 'rating' }, { key: 'size', value: 'small' }]);
  assert.deepEqual(withoutCriterion([{ key: 'rating' }, { key: 'ingredient', value: 'no_sugar' }], { key: 'ingredient', value: 'no_sugar' }), [{ key: 'rating' }]);
  assert.equal(cleanCriteria(Array.from({ length: 9 }, (_, i) => ({ key: 'ingredient', value: ['no_sugar', 'vegan', 'organic', 'no_additives', 'gluten_free', 'lactose_free', 'low_sodium', 'caffeine_free'][i] }))).length, 6);
  assert.deepEqual(criteriaKeys([{ key: 'budget', value: 30000 }, { key: 'ingredient', value: 'no_sugar' }, { key: 'brand', value: 'X' }]), ['budget', 'ingredient:no_sugar', 'brand']);
  assert.deepEqual(criteriaOf({ question: '리뷰 좋은 걸로', criteria: [] }), [], 'chips removed: the question\'s words do not bring them back');
  assert.deepEqual(criteriaOf({ question: '리뷰 좋은 걸로' }), [{ key: 'rating' }]);
});
test('cost: code-only criteria need no research and wake no specialist; others wake the dormant specialists in order', () => {
  assert.equal(needsResearch([]), false);
  assert.equal(needsResearch([{ key: 'value' }, { key: 'size', value: 'large' }, { key: 'budget', value: 1000 }, { key: 'free_shipping' }, { key: 'condition', value: 'new' }]), false);
  assert.equal(needsResearch([{ key: 'rating' }]), true);
  assert.deepEqual(criteriaSpecialists([]), []);
  assert.deepEqual(criteriaSpecialists([{ key: 'delivery' }]), [], 'delivery is read by the core agents');
  assert.deepEqual(criteriaSpecialists([{ key: 'rating' }]), ['recommend']);
  assert.deepEqual(criteriaSpecialists([{ key: 'condition', value: 'used' }]), ['used']);
  assert.deepEqual(criteriaSpecialists([{ key: 'ingredient', value: 'no_sugar' }, { key: 'condition', value: 'used' }]), ['ingredients', 'used', 'recommend']);
});

const L = (id, price, extra = {}) => ({ id, url: `https://shop-${id}.example.org/p`, title: 'Cola 500ml', price, currency: 'KRW', condition: 'new', ...extra });
test('evidence per criterion: rating with review count, printed ingredient words, contradictions only from an ingredient list, origin, delivery', () => {
  assert.equal(checkCriterion(L('a', 1, { rating: 4.8, reviewCount: 1200 }), { key: 'rating' }).note.r, 4.8);
  assert.equal(checkCriterion(L('a', 1), { key: 'rating' }).status, 'unknown');
  assert.equal(checkCriterion(L('a', 1, { facts: ['무설탕'] }), { key: 'ingredient', value: 'no_sugar' }).note.text, '무설탕');
  assert.equal(checkCriterion(L('a', 1, { title: '스테비아 사이다 (설탕 대신 스테비아)' }), { key: 'ingredient', value: 'no_sugar' }).status, 'unknown', 'a title never contradicts');
  assert.equal(checkCriterion(L('a', 1, { ingredients: '정제수, 설탕, 구연산' }), { key: 'ingredient', value: 'no_sugar' }).status, 'no');
  assert.equal(checkCriterion(L('a', 1, { origin: '국내산' }), { key: 'origin', value: 'domestic' }, { region: 'KR' }).status, 'yes');
  assert.equal(checkCriterion(L('a', 1, { origin: '미국산' }), { key: 'origin', value: 'domestic' }, { region: 'KR' }).status, 'no');
  assert.equal(checkCriterion(L('a', 1, { facts: ['Made in USA'] }), { key: 'origin', value: 'domestic' }, { region: 'US' }).status, 'yes', '"domestic" follows the shopping country');
  assert.equal(checkCriterion(L('a', 1, { shipping: 0 }), { key: 'free_shipping' }).status, 'yes');
  assert.equal(checkCriterion(L('a', 30000, { shipping: 3000 }), { key: 'budget', value: 30000 }).status, 'no', 'the budget counts the delivered total');
  assert.equal(checkCriterion(L('a', 1, { title: '갤럭시 버즈3' }), { key: 'brand', value: 'Samsung' }).status, 'unknown', 'a title without the name is not another brand');
  assert.equal(checkCriterion(L('a', 1, { brand: 'Apple' }), { key: 'brand', value: 'Samsung' }).status, 'no');
  assert.equal(checkCriterion(L('a', 1, { title: 'Samsung Galaxy Buds3' }), { key: 'brand', value: 'samsung' }).status, 'yes');
  assert.equal(deliveryDays({ delivery: '내일(목) 도착 보장' }), 1);
  assert.equal(deliveryDays({ delivery: 'arrives in 3 days' }), 3);
  assert.equal(deliveryDays({ delivery: '次日达' }), 1);
  assert.equal(deliveryDays({ deliveryDays: 0 }), 0);
  assert.equal(deliveryDays({}), null);
});
test('ranking is deterministic: default lowest real total; criteria first (named order), price breaks ties; contradicted must-criteria are left out', () => {
  const cheap = L('cheap', 12500, { shipping: 0 }), rated = L('rated', 13000, { shipping: 0, rating: 4.8, reviewCount: 1200 }), few = L('few', 12800, { rating: 5, reviewCount: 3 });
  assert.deepEqual(rankByCriteria([rated, cheap, few], []).ranked.map(e => e.item.id), ['cheap', 'few', 'rated'], 'no criteria: lowest real total');
  const rk = rankByCriteria([cheap, rated, few], [{ key: 'rating' }], { currency: 'KRW' });
  assert.deepEqual(rk.ranked.map(e => e.item.id), ['rated', 'few', 'cheap'], 'a 4.8 from 1,200 reviews beats a 5.0 from 3; no rating goes last');
  assert.equal(formatWhy(whyParts(rk.ranked[0], rk), (k, v = {}) => ({ 'crit.why.rating': '리뷰 {r} · {n}개', 'crit.why.more': '{p} 더 비쌈' })[k].replace(/\{(\w+)\}/g, (_, x) => v[x]), a => '₩' + a.toLocaleString('en-US')), '리뷰 4.8 · 1,200개, ₩500 더 비쌈');
  // same order twice, whatever the input order
  assert.deepEqual(rankByCriteria([few, cheap, rated], [{ key: 'rating' }]).ranked.map(e => e.item.id), rk.ranked.map(e => e.item.id));
  // must-criteria: confirmed first, unknown after, contradicted left out
  const sugar = L('sugar', 900, { ingredients: '설탕, 정제수' }), zero = L('zero', 1500, { facts: ['무설탕'] }), plain = L('plain', 1000);
  const ing = rankByCriteria([sugar, plain, zero], [{ key: 'ingredient', value: 'no_sugar' }]);
  assert.deepEqual(ing.ranked.map(e => e.item.id), ['zero', 'plain']); assert.deepEqual(ing.excluded.map(e => e.item.id), ['sugar']);
  assert.deepEqual(whyParts(ing.ranked[1], ing).map(p => p.k), ['lowest', 'unconfirmed'], 'a listing that does not say is said to be unconfirmed');
  assert.deepEqual(whyParts(ing.ranked[0], ing).map(p => p.k), ['fact', 'more']);
  // a used price asked for: new listings are left out (never shown as the used price)
  const used = rankByCriteria([L('n', 100000), L('u', 60000, { condition: 'used' })], [{ key: 'condition', value: 'used' }]);
  assert.deepEqual(used.ranked.map(e => e.item.id), ['u']);
  assert.deepEqual(rankByCriteria([L('n', 100000)], [{ key: 'condition', value: 'used' }]).ranked, []);
  // delivery by days, then price; unit price compares per amount, and the shelf's own unit price counts
  assert.deepEqual(rankByCriteria([L('slow', 100, { delivery: '3일 내 도착' }), L('fast', 120, { delivery: '내일 도착' }), L('fast2', 110, { deliveryDays: 1 })], [{ key: 'delivery' }]).ranked.map(e => e.item.id), ['fast2', 'fast', 'slow']);
  assert.deepEqual(rankByCriteria([L('small', 1000, { sizeText: '500ml' }), L('big', 2500, { sizeText: '1.5L' })], [{ key: 'value' }]).ranked.map(e => e.item.id), ['big', 'small']);
  assert.deepEqual(rankByCriteria([L('small', 1000, { sizeText: '500ml' }), L('big', 2500, { sizeText: '1.5L' })], [{ key: 'size', value: 'small' }]).ranked.map(e => e.item.id), ['small', 'big']);
  // nobody showed it: said plainly
  assert.deepEqual(rankByCriteria([cheap], [{ key: 'reviews' }]).unknown, ['reviews']);
});

test('review fixes: named countries, promo as a filter only, calendar dates, unknown counts, contradicting facts, origin / currency edges', () => {
  assert.deepEqual(keys('한국산으로'), ['origin:KR'], 'a named country stays that country abroad');
  assert.deepEqual(keys('2+1이 진짜 이득이야?'), [], 'a promo question is not a promo filter');
  assert.deepEqual(keys('행사 상품 중에 가성비'), ['promo', 'value']);
  assert.equal(deliveryDays({ delivery: '5월 15일(목) 도착' }), null, 'a calendar date is not a number of days');
  assert.equal(deliveryDays({ delivery: '2일 내 도착' }), 2);
  const r = checkCriterion(L('a', 1, { rating: 4.8 }), { key: 'rating' });
  assert.equal(r.note.n, null);
  assert.equal(formatWhy([r.note], (k, v) => ({ 'crit.why.ratingOnly': 'rated {r}', 'crit.why.rating': 'rated {r} · {n} reviews' })[k].replace(/\{(\w+)\}/g, (_, x) => v[x]), String), 'rated 4.8', 'never "0 reviews" for an unknown count');
  assert.equal(checkCriterion(L('a', 1, { reviewCount: null }), { key: 'reviews' }).status, 'unknown');
  assert.equal(checkCriterion(L('a', 1, { facts: ['설탕 함유'] }), { key: 'ingredient', value: 'no_sugar' }).status, 'no', 'a page that says it contains sugar');
  assert.equal(checkCriterion(L('a', 1, { facts: ['설탕 대신 스테비아'] }), { key: 'ingredient', value: 'no_sugar' }).status, 'unknown');
  assert.equal(checkCriterion(L('a', 1, { facts: ['수입산'] }), { key: 'origin', value: 'JP' }, { region: 'KR' }).status, 'unknown', '"imported" does not contradict "made in Japan"');
  assert.equal(checkCriterion(L('a', 1, { origin: 'Singapore' }), { key: 'origin', value: 'domestic' }, { region: 'SG' }).status, 'unknown', 'a country whose wording is unknown decides nothing');
  assert.equal(checkCriterion({ ...L('a', 50), currency: 'USD' }, { key: 'budget', value: 30000 }, { currency: 'KRW' }).status, 'unknown', 'another currency is not compared with the budget');
  const mixed = rankByCriteria([{ ...L('usd', 1, { sizeText: '500ml' }), currency: 'USD' }, L('krw', 1000, { sizeText: '500ml' })], [{ key: 'value' }], { currency: 'KRW' });
  assert.equal(mixed.ranked[0].item.id, 'krw', 'a unit price in another currency is not compared');
});

test('v6 review: a word after an amount is not a unit ("under $20 good reviews" keeps the budget)', () => {
  for (const q of ['under $20 good reviews', 'under $20 gluten-free', 'under $20 large']) assert.ok(extractCriteria(q).some(c => c.key === 'budget'), q);
  assert.ok(!extractCriteria('under 20g').some(c => c.key === 'budget'), 'a weight is not a budget');
});
