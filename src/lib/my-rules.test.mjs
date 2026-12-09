import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, jobFacts, rowFacts, priceCheck, cleanRules, mergeRules, ruleKinds, resolveTerm, findTerm, segmentsOf, parseRulesCommand, applyRulesCommand, OVERPRICED } from './my-rules.js';
import { reasonText, verdictView, ruleLines } from './rules-text.js';
import { setLang } from './i18n.js';
import { createAnalytics } from './analytics.js';

const has = (term, text) => findTerm(term, segmentsOf(text))?.status || null;
const food = (rules, ingredients, extra = {}) => evaluate(rules, { category: 'food', ingredients, ...extra });

test('ingredient matching in Korean and English, synonyms included', () => {
  assert.equal(has('soy', '정제수, 대두, 설탕'), 'fail', '대두 = soy');
  assert.equal(has('soy', 'water, soybean oil, salt'), 'fail');
  assert.equal(has('soy', '간장(탈지대두, 소맥)'), 'fail');
  assert.equal(has('soy', '두유 98%'), 'fail');
  for (const t of ['우유', '유청분말', '탈지분유', '버터', 'whey protein', 'Milk', 'casein', 'skim milk powder']) assert.equal(has('milk', t), 'fail', t + ' is dairy');
  assert.equal(has('peanut', '땅콩(국산)'), 'fail'); assert.equal(has('peanut', 'roasted peanuts'), 'fail'); assert.equal(has('peanut', '花生'), 'fail');
  assert.equal(has('crustacean', '새우분말'), 'fail'); assert.equal(has('crustacean', '꽃게 추출물'), 'fail'); assert.equal(has('crustacean', 'shrimp'), 'fail');
  assert.equal(has('wheat', '밀가루(밀:미국산)'), 'fail'); assert.equal(has('gluten', '보리, 호밀'), 'fail'); assert.equal(has('gluten', 'barley malt extract'), 'fail');
  assert.equal(has('egg', '전란액, 난황'), 'fail'); assert.equal(has('egg', 'whole eggs'), 'fail');
  assert.equal(has('sesame', '참기름, 볶음참깨'), 'fail');
  // a custom word matches as written
  assert.equal(findTerm('고수', segmentsOf('양파, 고수, 마늘'))?.status, 'fail');
  assert.equal(findTerm('kiwi', segmentsOf('apple, kiwi fruit'))?.status, 'fail');
  assert.equal(findTerm('kiwi', segmentsOf('kiwifruit')), null, 'a Latin word matches whole words');
});

test('look-alikes, "free" labels and trace warnings', () => {
  assert.equal(has('milk', '땅콩버터(땅콩 100%)'), null, 'peanut butter is not dairy');
  assert.equal(has('milk', 'coconut milk, cocoa butter, shea butter'), null);
  assert.equal(has('milk', '식물성크림'), null);
  assert.equal(has('wheat', '메밀가루'), null, 'buckwheat is not wheat');
  assert.equal(has('wheat', '밀봉하여 보관, 카밀레 추출물'), null);
  assert.equal(has('shellfish', '얼굴에 바르세요, 둥굴레'), null);
  assert.equal(has('soy', '강낭콩, 완두콩, 땅콩'), null);
  assert.equal(has('milk', '자연유래 성분'), null, '자연유래 is not 연유 (condensed milk)');
  assert.equal(has('gluten', '글루텐 프리'), null); assert.equal(has('gluten', 'gluten-free oats'), null);
  assert.equal(has('milk', '우유 무첨가'), null); assert.equal(has('milk', 'no milk'), null);
  assert.equal(has('egg', 'eggplant'), null);
  // cosmetics: fatty alcohols and phenoxyethanol are not "alcohol"; 무향료 / paraben-free are not fragrance / paraben
  assert.equal(has('alcohol', '세틸알코올, 세테아릴알코올, 페녹시에탄올'), null);
  assert.equal(has('alcohol', 'Cetearyl Alcohol, Phenoxyethanol'), null);
  assert.equal(has('alcohol', '정제수, 에탄올'), 'fail'); assert.equal(has('alcohol', 'Water, Alcohol Denat.'), 'fail');
  assert.equal(has('fragrance', '무향료'), null); assert.equal(has('fragrance', '향료'), 'fail'); assert.equal(has('fragrance', 'Parfum'), 'fail');
  assert.equal(has('paraben', '파라벤 프리'), null); assert.equal(has('paraben', '메틸파라벤'), 'fail'); assert.equal(has('paraben', 'Propylparaben'), 'fail');
  // the same facility: a trace warning, not an ingredient
  assert.equal(has('peanut', '쌀, 소금. 이 제품은 땅콩, 대두를 사용한 제품과 같은 제조시설에서 제조하고 있습니다.'), 'may');
  assert.equal(has('peanut', 'Rice, salt. May contain traces of peanuts.'), 'may');
  assert.equal(has('peanut', '땅콩 10%. 같은 제조시설에서 땅콩을 사용'), 'fail', 'listed as an ingredient wins over the warning');
});

test('words the shopper says resolve to the catalog (ko / en / zh)', () => {
  const pairs = { 대두: 'soy', 콩: 'soy', soy: 'soy', soybeans: 'soy', 우유: 'milk', 유청: 'milk', whey: 'milk', milk: 'milk', 牛奶: 'milk', 땅콩: 'peanut', peanuts: 'peanut', 花生: 'peanut',
    견과류: 'tree_nut', 호두: 'walnut', 밀: 'wheat', 글루텐: 'gluten', 갑각류: 'crustacean', 새우: 'crustacean', 향료: 'fragrance', fragrance: 'fragrance', 파라벤: 'paraben', 알코올: 'alcohol' };
  for (const [w, k] of Object.entries(pairs)) assert.equal(resolveTerm(w), k, w);
  assert.equal(resolveTerm('고수'), '', 'not in the catalog: kept as a custom word');
});

test('verdicts: caution with the reason, pass only when everything that applies is known', () => {
  const r = cleanRules({ avoid: ['peanut', 'milk'], avoidText: ['고수'] });
  const bad = food(r, '밀가루, 설탕, 땅콩(국산), 유청분말');
  assert.equal(bad.verdict, 'caution'); assert.deepEqual(bad.reason.terms, ['peanut']); assert.equal(bad.reason.word, '땅콩');
  assert.deepEqual(bad.lines.map(l => [l.status, l.terms.join()]), [['fail', 'peanut'], ['fail', 'milk'], ['pass', '고수']]);
  assert.equal(food(r, '쌀, 정제수, 소금').verdict, 'pass');
  assert.equal(food(r, '쌀. 같은 제조시설에서 땅콩을 사용한 제품을 제조').verdict, 'caution', 'a trace warning is a caution for an allergy');
  // unknown: nothing read → no verdict, offer the ingredients scan
  const unread = food(r, '');
  assert.equal(unread.verdict, null); assert.equal(unread.scanIngredients, true); assert.ok(unread.lines.every(l => l.status === 'unknown'));
  // the list was cut: what is there still counts, an absence does not
  assert.equal(food(r, '쌀, 정제수', { ingredientsCut: true }).verdict, null);
  assert.equal(food(r, '쌀, 땅콩', { ingredientsCut: true }).verdict, 'caution');
  // the product name is a printed fact too (but its absence says nothing)
  assert.equal(evaluate(r, { name: '새우깡', category: '' }), null, 'an unrelated name, nothing read');
  assert.equal(evaluate(r, { name: '허니 땅콩 스낵', category: '' }).verdict, 'caution');
  // electronics have no ingredients: no ingredient rule, no scan offer
  assert.equal(evaluate(r, { name: '우유 거품기', category: 'appliances' }), null);
  assert.equal(evaluate(cleanRules({ diet: 'vegan' }), { name: '우유 거품기', category: 'appliances' }), null);
});

test('diet: vegan / vegetarian from the ingredients; cosmetics rules only for beauty', () => {
  const vegan = cleanRules({ diet: 'vegan' }), veg = cleanRules({ diet: 'vegetarian' });
  const milk = food(vegan, '설탕, 탈지분유, 코코아');
  assert.equal(milk.verdict, 'caution'); assert.equal(milk.reason.kind, 'diet'); assert.equal(milk.reason.group, 'milk');
  assert.equal(food(veg, '설탕, 탈지분유, 코코아').verdict, 'pass', 'dairy is vegetarian');
  assert.equal(food(veg, '돼지고기, 양파').verdict, 'caution');
  assert.equal(food(vegan, 'water, sugar, honey').verdict, 'caution');
  assert.equal(food(vegan, '콩고기, 간장, 양파').verdict, 'pass', 'soy meat is vegan');
  assert.equal(food(vegan, '쌀. 우유를 사용한 제품과 같은 제조시설에서 제조').verdict, 'pass', 'a trace warning does not break a diet');
  const skin = cleanRules({ skinAvoid: ['fragrance', 'alcohol'] });
  assert.equal(evaluate(skin, { category: 'beauty', ingredients: '정제수, 글리세린, 향료' }).verdict, 'caution');
  assert.equal(evaluate(skin, { category: 'beauty', ingredients: '정제수, 글리세린, 세틸알코올' }).verdict, 'pass');
  assert.equal(evaluate(skin, { category: 'drinks', ingredients: '정제수, 주정, 향료' }), null, 'a drink is not a cosmetic');
});

test('overpriced: store ≥ 15 % above the verified online lowest for the same option and currency', () => {
  assert.equal(OVERPRICED, 0.15);
  const krw = p => ({ price: p, currency: 'KRW' });
  assert.equal(priceCheck(krw(11500), krw(10000)).kind, 'over', 'exactly 15 %');
  assert.equal(priceCheck(krw(11499), krw(10000)).kind, 'fair');
  assert.equal(priceCheck(krw(9000), krw(10000)).kind, 'cheaper');
  assert.equal(priceCheck(krw(12300), krw(10000)).gap, 2300);
  assert.equal(priceCheck({ price: 11.5, currency: 'USD' }, { price: 10, currency: 'USD' }).kind, 'over', 'cents: no float slip');
  assert.equal(priceCheck(krw(20000), { price: 10, currency: 'USD' }), null, 'different money: no verdict');
  assert.equal(priceCheck(krw(20000), { min: 10000, max: 18000, currency: 'KRW' }), null, 'options unpicked: 20000 is not 15 % above every option');
  assert.equal(priceCheck(krw(21000), { min: 10000, max: 18000, currency: 'KRW' }).kind, 'over');
  assert.equal(priceCheck(krw(9000), { min: 10000, max: 18000, currency: 'KRW' }).kind, 'cheaper');
  // from a research card: the picked option is the price compared
  const offer = { id: 'a', url: 'https://s.example/a', price: 10000, currency: 'KRW', optionUnsure: true, options: [{ name: '1개', price: 10000 }, { name: '2개입', price: 18000 }] };
  const job = { id: 1, phase: 'complete', storePrice: 20000, storeCurrency: 'KRW', result: { status: 'complete', pricingMode: 'exact_model', offers: [offer], lowest: 'a', identity: { brand: 'T', model: 'Gum', category: 'food' } } };
  assert.equal(evaluate({}, jobFacts(job)), null, 'options unpicked, 20000 vs 10000~18000: nothing certain');
  const picked = { ...job, optionPick: { name: '1개', price: 10000, currency: 'KRW', source: 'tap' } };
  const ev = evaluate({}, jobFacts(picked));
  assert.equal(ev.verdict, 'overpriced'); assert.equal(ev.reason.gap, 10000);
  assert.equal(evaluate({}, jobFacts({ ...job, optionPick: { name: '2개입', price: 18000, currency: 'KRW', source: 'tap' } })).price.kind, 'fair');
  // no exact model, a market unit price, or a search still running: no price verdict
  assert.equal(jobFacts({ ...job, result: { ...job.result, pricingMode: 'type_estimate', estimate: { min: 1000, max: 2000, currency: 'KRW' } } }).online, null);
  assert.equal(jobFacts({ ...picked, phase: 'loading' }).online, null);
  // a tag in another currency (shopping abroad) against a KRW search: nothing
  assert.equal(evaluate({}, jobFacts({ ...picked, storeCurrency: 'JPY' })), null);
  // caution outranks the price
  const both = evaluate(cleanRules({ avoid: ['peanut'] }), { ...jobFacts(picked), ingredients: '땅콩' });
  assert.equal(both.verdict, 'caution'); assert.equal(both.price.kind, 'over');
  assert.equal(evaluate({}, rowFacts({ name: 'x', storePrice: 900, onlinePrice: 1000, onlineCurrency: 'KRW' }, { currency: 'KRW' })).verdict, 'cheaper');
});

test('budget per item, in its own currency', () => {
  const r = cleanRules({ budget: { amount: 30000, currency: 'KRW' } });
  assert.equal(evaluate(r, { store: { price: 32000, currency: 'KRW' } }).reason.gap, 2000);
  assert.equal(evaluate(r, { store: { price: 29000, currency: 'KRW' } }).verdict, 'pass');
  assert.equal(evaluate(r, { online: { min: 31000, max: 40000, currency: 'KRW' } }).verdict, 'caution', 'every option is over');
  assert.equal(evaluate(r, { online: { min: 20000, max: 40000, currency: 'KRW' } }).lines[0].status, 'unknown');
  assert.equal(evaluate(r, { store: { price: 32, currency: 'USD' } }).lines[0].status, 'unknown', 'other money: not compared');
});

test('stored rules are cleaned; merging keeps both lists; kinds never carry the terms', () => {
  const c = cleanRules({ avoid: ['peanut', 'peanut', 'nope', 3], avoidText: ['  고수  ', '<b>x</b>', '대두'], diet: 'keto', skin: 'sensitive', skinAvoid: ['fragrance', 'milk'], budget: { amount: -1, currency: 'KRW' } });
  assert.deepEqual(c.avoid, ['peanut']); assert.deepEqual(c.avoidText, ['고수', 'b x /b', '대두']); assert.equal(c.diet, ''); assert.equal(c.skin, 'sensitive');
  assert.deepEqual(c.skinAvoid, ['fragrance']); assert.equal(c.budget, null);
  assert.deepEqual(cleanRules({ avoid: ['soy'], avoidText: ['대두'] }).avoidText, [], 'a typed word already on as a key is dropped');
  const m = mergeRules({ avoid: ['peanut'], diet: 'vegan' }, { avoid: ['milk'], diet: 'vegetarian', budget: { amount: 5, currency: 'USD' } });
  assert.deepEqual(m.avoid, ['peanut', 'milk']); assert.equal(m.diet, 'vegan'); assert.deepEqual(m.budget, { amount: 5, currency: 'USD' });
  assert.deepEqual(ruleKinds(m), ['allergy', 'diet', 'budget']);
});

test('said or typed: rules commands in Korean, English and Chinese; questions are not commands', () => {
  const p = s => parseRulesCommand(s, { currency: 'KRW' });
  assert.deepEqual(p('나 땅콩 알레르기 있어'), { action: 'add', terms: [{ key: 'peanut' }] });
  assert.deepEqual(p('땅콩이랑 우유 알레르기 있어요'), { action: 'add', terms: [{ key: 'peanut' }, { key: 'milk' }] });
  assert.deepEqual(p('나 대두 알러지 있어'), { action: 'add', terms: [{ key: 'soy' }] });
  assert.deepEqual(p('나 고수 못 먹어'), { action: 'add', terms: [{ text: '고수' }] });
  assert.deepEqual(p('땅콩 알레르기 없어'), { action: 'remove', terms: [{ key: 'peanut' }] });
  assert.deepEqual(p('비건이야'), { action: 'diet', diet: 'vegan' });
  assert.deepEqual(p('채식주의자야'), { action: 'diet', diet: 'vegetarian' });
  assert.deepEqual(p('비건 아니야'), { action: 'diet', diet: '' });
  assert.deepEqual(p('나 민감성 피부야'), { action: 'skin', skin: 'sensitive' });
  assert.deepEqual(p('향료랑 알코올 피해줘'), { action: 'add', terms: [{ key: 'fragrance' }, { key: 'alcohol' }] });
  assert.deepEqual(p('예산 3만원'), { action: 'budget', budget: { amount: 30000, currency: 'KRW' } });
  assert.deepEqual(p('한 개당 예산 5천원'), { action: 'budget', budget: { amount: 5000, currency: 'KRW' } });
  assert.deepEqual(p('예산 없애줘'), { action: 'budget', budget: null });
  assert.deepEqual(p('내 규칙 보여줘'), { action: 'show' });
  assert.deepEqual(p('규칙 다 지워'), { action: 'clear' });
  assert.deepEqual(p("I'm allergic to peanuts and shellfish"), { action: 'add', terms: [{ key: 'peanut' }, { key: 'crustacean' }, { key: 'shellfish' }] });
  assert.deepEqual(p('I have a soy allergy'), { action: 'add', terms: [{ key: 'soy' }] });
  assert.deepEqual(p("I'm vegan"), { action: 'diet', diet: 'vegan' });
  assert.deepEqual(p('avoid fragrance'), { action: 'add', terms: [{ key: 'fragrance' }] });
  assert.deepEqual(p('my budget is $30'), { action: 'budget', budget: { amount: 30, currency: 'USD' } });
  assert.deepEqual(p('我对花生过敏'), { action: 'add', terms: [{ key: 'peanut' }] });
  assert.deepEqual(p('我吃素'), { action: 'diet', diet: 'vegetarian' });
  assert.deepEqual(p('我是纯素食者'), { action: 'diet', diet: 'vegan' });
  assert.deepEqual(parseRulesCommand('预算100元', { currency: 'CNY' }), { action: 'budget', budget: { amount: 100, currency: 'CNY' } });
  for (const q of ['이거 땅콩 알레르기 있어?', '땅콩 들어있어?', '쿠팡 빼고 검색해줘', '비건 제품 추천해줘', '나 이거 못 먹어', '장바구니에서 빼줘', '고수 빼줘', 'is this vegan', '둘 중에 뭐가 더 싸?']) assert.equal(p(q), null, q);
  // applied
  let r = applyRulesCommand({}, p('나 땅콩 알레르기 있어'));
  r = applyRulesCommand(r, p('향료 빼줘')); r = applyRulesCommand(r, p('나 고수 못 먹어')); r = applyRulesCommand(r, p('비건이야'));
  assert.deepEqual([r.avoid, r.skinAvoid, r.avoidText, r.diet], [['peanut'], ['fragrance'], ['고수'], 'vegan']);
  r = applyRulesCommand(r, p('땅콩 알레르기 없어'));
  assert.deepEqual(r.avoid, []);
  assert.deepEqual(applyRulesCommand(r, p('규칙 다 지워')), cleanRules({}));
});

test('what the verdict says (ko / en): reasons with the money gap, one line per rule', () => {
  setLang('ko');
  const job = { id: 1, phase: 'complete', storePrice: 12300, storeCurrency: 'KRW', result: { status: 'complete', pricingMode: 'exact_model', offers: [{ id: 'a', price: 10000, currency: 'KRW', url: 'u' }], lowest: 'a', identity: { model: 'X' } } };
  const over = evaluate({}, jobFacts(job));
  assert.deepEqual(verdictView(over), { cls: 'overpriced', label: '비쌈', reason: '온라인보다 2,300원 비쌈' });
  const ev = evaluate(cleanRules({ avoid: ['peanut', 'milk'], diet: 'vegan' }), { category: 'food', ingredients: '땅콩, 설탕' });
  assert.equal(reasonText(ev.reason), '땅콩 포함');
  assert.deepEqual(ruleLines(ev).map(l => l.status + ' ' + l.text), ['fail 땅콩 — 들어 있어요', 'pass 우유 — 성분표에 없어요', 'pass 비건 — 맞지 않는 성분이 안 보여요']);
  assert.equal(reasonText(evaluate(cleanRules({ diet: 'vegan' }), { category: 'food', ingredients: '유청' }).reason), '비건 아님 — 우유');
  setLang('en');
  assert.equal(verdictView(over).reason, '₩2,300 more than online');
  assert.equal(verdictView(evaluate({}, jobFacts({ ...job, storePrice: 9000 }))).label, 'Good price');
});

test('question_asked: a rules command is classified "rules" and its words are not sent', () => {
  const sent = [];
  const a = createAnalytics({ key: 'k', host: 'https://ph.example', storage: { getItem: () => null, setItem() {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, fetchImpl: async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; } });
  a.question('나 땅콩 알레르기 있어', { rules: true }); a.flush();
  const q = sent.flatMap(b => b.batch).find(e => e.event === 'question_asked').properties;
  assert.equal(q.classification, 'rules'); assert.equal(q.text, '');
});

test('review fixes: odd custom words, trace warnings without a full stop, seafood, cosmetic creams, budget questions', () => {
  // a custom word that is an Object property name, or an internal group name, is matched as written
  const odd = cleanRules({ avoidText: ['toString', 'constructor', 'meat'] });
  assert.doesNotThrow(() => food(odd, 'sugar, meat extract'));
  assert.equal(food(odd, 'sugar, meat extract').reason.terms[0], 'meat');
  assert.equal(food(odd, 'beef, sugar').verdict, 'pass', '"meat" typed by the shopper is the word, not the whole meat group');
  // the warning in brackets / after a comma: only it is a warning, the ingredients before it stay ingredients
  const vegan = cleanRules({ diet: 'vegan' }), nuts = cleanRules({ avoid: ['milk', 'peanut'] });
  assert.equal(food(vegan, '설탕, 탈지분유, 코코아매스 (땅콩, 대두와 같은 제조시설에서 제조)').verdict, 'caution');
  assert.equal(food(vegan, 'Sugar, milk, whey (May contain peanuts)').verdict, 'caution');
  assert.equal(food(vegan, 'Sugar, cocoa, may contain milk').verdict, 'pass');
  const ev = food(nuts, 'Sugar, milk powder, cocoa butter (may contain peanuts)');
  assert.deepEqual(ev.lines.map(l => l.terms[0] + ':' + l.status), ['milk:fail', 'peanut:may']);
  // no telling where the warning starts: an allergy is still cautioned, a diet does not pass
  assert.equal(food(vegan, '설탕 탈지분유 땅콩과 같은 제조시설에서 제조').lines[0].status, 'unknown', 'no marker: 탈지분유 may be an ingredient, so no pass');
  assert.equal(food(nuts, '설탕 탈지분유 땅콩과 같은 제조시설에서 제조').verdict, 'caution');
  assert.equal(food(vegan, '설탕 코코아 우유를 사용한 제품과 같은 제조시설에서 제조').lines[0].status, 'unknown');
  // seafood is crustaceans, molluscs and fish
  assert.deepEqual(parseRulesCommand('나 해산물 알레르기 있어').terms.map(x => x.key), ['crustacean', 'shellfish', 'fish']);
  assert.deepEqual(parseRulesCommand("I'm allergic to seafood").terms.map(x => x.key), ['crustacean', 'shellfish', 'fish']);
  // a cosmetic cream is not dairy; whipped cream is
  const milk = cleanRules({ avoid: ['milk'] });
  assert.equal(evaluate(milk, { category: 'beauty', name: 'Nivea Hand Cream', ingredients: 'Aqua, Glycerin' }).verdict, 'pass');
  assert.equal(evaluate(milk, { category: '', name: 'Coconut Cream' }), null);
  assert.equal(has('milk', 'sugar, whipped cream'), 'fail');
  // a budget followed by a question is a question; £ and ¥
  assert.equal(parseRulesCommand('my budget is $30 which one should I buy', { currency: 'USD' }), null);
  assert.deepEqual(parseRulesCommand('my budget is £30', { currency: 'KRW' }).budget, { amount: 30, currency: 'GBP' });
  assert.deepEqual(parseRulesCommand('예산 3만원이야', { currency: 'KRW' }).budget, { amount: 30000, currency: 'KRW' });
  // a memory / shelf row read with a cut list never passes on what is missing
  assert.equal(evaluate(nuts, rowFacts({ name: 'x', category: 'food', ingredients: 'sugar, salt', ingredientsCut: true })).verdict, null);
});

test('v6: a criteria search\'s page facts can show an avoided ingredient (never prove it absent)', () => {
  const o = { phase: 'complete', result: { status: 'complete', pricingMode: 'exact_model', identity: { brand: 'X', model: 'Choco Bar', category: 'food' }, lowest: 'offer-0',
    offers: [{ id: 'offer-0', price: 3000, currency: 'KRW', facts: ['땅콩 함유', '무설탕'] }] } };
  const f = jobFacts(o, { currency: 'KRW' });
  assert.match(f.evidence, /땅콩 함유/);
  const ev = evaluate({ avoid: ['peanut'] }, f);
  assert.equal(ev.verdict, 'caution', 'peanut found in the page facts');
  const none = evaluate({ avoid: ['milk'] }, f);
  assert.notEqual(none.lines.find(l => l.kind === 'allergy')?.status, 'pass', 'no "pass" without the ingredient list');
});

test('v6 review: a closed bracket before a trace warning is not the warning; a used online price is not set against a new tag', () => {
  const f = { name: '과자', category: 'food', ingredients: '밀가루(미국산), 탈지분유, 대두와 같은 제조시설에서 제조', store: null, online: null };
  assert.equal(evaluate(cleanRules({ diet: 'vegan' }), f).verdict, 'caution', 'milk powder is an ingredient, not a trace');
  assert.equal(evaluate(cleanRules({ avoid: ['milk'] }), f).lines.find(l => l.kind === 'allergy').status, 'fail');
  const o = { phase: 'complete', storePrice: 450000, result: { status: 'complete', pricingMode: 'exact_model', identity: { brand: 'N', model: 'S' }, lowest: 'offer-0', representative: { condition: 'used' },
    offers: [{ id: 'offer-0', price: 300000, currency: 'KRW', condition: 'used' }] } };
  assert.equal(jobFacts(o, { currency: 'KRW' }).online, null);
});
