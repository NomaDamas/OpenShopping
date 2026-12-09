// Native apps (iPhone SwiftUI, Android Compose) share the server and these generated assets. Run after changing strings,
// units or the server contract:  node scripts/export-native.mjs
// Writes native/shared/strings/{en,ko,zh}.json, native/contract/fixtures/*.json and native/contract/golden/units.json.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dictionaries } from '../src/lib/i18n.js';
import { unitPrice, formatPrice, formatMoney, measureSize, rateFromLabel, parseProductInfo, currencyForRegion, systemForRegion, regionOf } from '../src/lib/units.js';
import { buildMultiCompare, sanitizeDecision, sanitizeLabelCheck, sanitizeObservations } from '../server/decide.mjs';
import { isValidResearchResult } from '../server/research-contract.mjs';
import { sanitizeSellerOffers } from '../server/analyze.mjs';

const root = new URL('../native/', import.meta.url).pathname, out = (p, v) => { mkdirSync(root + p.split('/').slice(0, -1).join('/'), { recursive: true }); writeFileSync(root + p, JSON.stringify(v, null, 2) + '\n'); };

// 1. Strings: English is complete; Korean and Chinese fall back to English per key at runtime ({name} placeholders kept).
for (const [lang, dict] of Object.entries(dictionaries)) out(`shared/strings/${lang}.json`, Object.fromEntries(Object.entries(dict).filter(([k]) => !k.startsWith('star.')).sort()));

// 2. Golden cases for the unit engine (Swift and Kotlin ports must give the same answers).
const cases = [];
const sizes = ['120g', '1.5kg', '500ml', '1.8L', '140gx3', '100g 2+1', '16 oz', '2 lb', '12 fl oz', '1 gal', '30매', '6개입', '600g'];
for (const size of sizes) for (const [region, lang] of [['KR', 'ko'], ['US', 'en'], ['JP', 'en'], ['CN', 'en']]) {
  const currency = currencyForRegion(region), system = systemForRegion(region), price = currency === 'KRW' ? 4900 : currency === 'JPY' ? 498 : 4.99;
  for (const fresh of [false, true]) { const u = unitPrice(price, size, { currency, lang, system, region, fresh }); cases.push({ fn: 'unitPrice', price, size, currency, lang, system, region, fresh, out: u && { amount: u.amount, per: u.per, unit: u.unit, label: u.label, totalBase: u.totalBase, baseUnit: u.baseUnit, kind: u.kind } }); }
}
for (const size of sizes) cases.push({ fn: 'measureSize', size, out: measureSize(size) });
for (const [v, c] of [[4900, 'KRW'], [4.99, 'USD'], [498, 'JPY'], [12.5, 'CNY'], [0.031, 'USD'], [129000, 'KRW']]) { cases.push({ fn: 'formatPrice', v, currency: c, out: formatPrice(v, c) }); cases.push({ fn: 'formatMoney', v, currency: c, lang: 'ko', out: formatMoney(v, c, 'ko') }); }
for (const [a, l] of [[242, '10g당 242원'], [0.31, '$0.31/oz'], [1250, '100ml당 1,250원'], [3.99, '$3.99/lb']]) cases.push({ fn: 'rateFromLabel', amount: a, label: l, out: rateFromLabel(a, l) });
for (const t of ['페리오 토탈7 150g 5,900원, 잇몸용', 'Crest 4.1 oz $3.99', '삼겹살 600g 15900원', '그냥 메모']) cases.push({ fn: 'parseProductInfo', text: t, out: parseProductInfo(t) });
for (const tag of ['ko-KR', 'en-US', 'en-KR', 'zh-CN', 'ja-JP', 'de-DE']) cases.push({ fn: 'regionOf', tag, out: regionOf(tag) });
out('contract/golden/units.json', cases);

// 3. Response fixtures, produced by the server's own sanitizers (what the apps will really receive).
const now = new Date().toISOString(), offer = (i, price, host, title) => ({ id: 'offer-' + i, title, url: `https://${host}/p/${i}`, merchant: host, price, currency: 'KRW', condition: 'new', availability: 'in_stock', checkedAt: now, evidence: ['Found by a web-search agent'], confidence: .6 });
const exact = { status: 'complete', pricingMode: 'exact_model', candidates: [{ name: 'Nintendo Switch OLED', brand: 'Nintendo', model: 'Switch OLED', confidence: .9 }], identity: { brand: 'Nintendo', model: 'Switch OLED', brandEvidence: ['visual-search inferred: Nintendo'], modelEvidence: ['visual-search inferred: Switch OLED'], inferred: true },
  offers: [offer(0, 446310, 'www.ssg.com', 'Nintendo Switch OLED'), offer(1, 449210, 'www.lotteon.com', 'Nintendo Switch OLED 화이트'), offer(2, 452110, 'prod.danawa.com', 'Nintendo Switch OLED 네온')], lowest: 'offer-0', highest: 'offer-2',
  representative: { min: 446310, median: 449210, max: 452110, currency: 'KRW', condition: 'new', basis: 'item_only', sampleCount: 3 }, tools: ['agent_web_search'], startedAt: now, completedAt: now };
const estimate = { status: 'partial', pricingMode: 'type_estimate', candidates: [{ name: 'Logitech wireless mouse', confidence: .6 }], estimate: { mean: 139000, median: 138000, min: 118680, max: 149000, currency: 'KRW', sampleCount: 3 },
  followup: { reason: 'exact_model_not_visible', prompt: 'For an exact price, scan the label.' }, offers: [offer(0, 118680, 'www.coupang.com', 'Logitech mouse'), offer(1, 138000, 'www.11st.co.kr', 'Logitech M650'), offer(2, 149000, 'www.gmarket.co.kr', 'Logitech MX')], tools: ['agent_web_search'], startedAt: now, completedAt: now };
for (const [n, r] of [['research-exact', exact], ['research-estimate', estimate]]) { if (!isValidResearchResult(r)) throw Error('fixture does not pass the server contract: ' + n); out(`contract/fixtures/${n}.json`, r); }
out('contract/fixtures/job-start.json', { jobId: 'j1', status: '/api/jobs/j1', events: '/api/jobs/j1/events' });
out('contract/fixtures/job-running.json', { jobId: 'j1', sequence: 2, status: 'running', candidate: { name: 'Nintendo Switch OLED' }, preliminary: { price: 446310, count: 3, currency: 'KRW' }, activity: [{ kind: 'identified', text: 'Nintendo Switch OLED' }, { kind: 'search', text: 'Switch OLED 최저가' }] });
out('contract/fixtures/job-completed.json', { jobId: 'j1', sequence: 3, status: 'completed', result: exact });
const items = [{ id: 'a', name: '2080 진지발리스 치약', storePrice: 4900, storePriceText: '₩4,900', sizeText: '120g', onlinePrice: 4500, onlinePriceText: '₩4,500' }, { id: 'b', name: '페리오 토탈7 치약', storePrice: 5900, storePriceText: '₩5,900', sizeText: '150g', onlinePrice: 5200, onlinePriceText: '₩5,200' }, { id: 'c', name: '메디안 잇몸 치약', storePrice: 3500, storePriceText: '₩3,500', sizeText: '100g' }];
out('contract/fixtures/decide-compare.json', buildMultiCompare(items, '', true, { currency: 'KRW', lang: 'ko', region: 'KR' }));
out('contract/fixtures/decide-compare-online.json', buildMultiCompare(items.slice(0, 2), '', true, { currency: 'KRW', lang: 'ko', region: 'KR', priceBasis: 'online' }));
out('contract/fixtures/decide-pick.json', sanitizeDecision({ mode: 'pick', question: '가성비?', headline: '메디안이 10g당 350원으로 가장 싸요.', scannedCount: 3, pick: { name: '메디안 잇몸 치약', storePrice: 3500, storePriceText: '₩3,500', sizeText: '100g', reason: '10g당 350원', box: { x: .4, y: .3, width: .15, height: .3 } }, alternatives: [{ name: '2080 진지발리스 치약', storePrice: 4900, sizeText: '120g', box: { x: .1, y: .3, width: .15, height: .3 } }] }, '가성비?'));
out('contract/fixtures/observe-label.json', sanitizeLabelCheck({ hasLabel: true, modelHint: '페리오 토탈7', storePrice: 5900, sizeText: '150g', ingredientsNeeded: true }));
out('contract/fixtures/observe-ingredients.json', sanitizeLabelCheck({ hasIngredients: true, ingredients: '불화나트륨(1,450ppm), 글리세린, 실리카', nutrition: {} }));
out('contract/fixtures/observe-background.json', sanitizeObservations({ aisle: '치약·구강', items: [{ name: '2080 진지발리스 치약', storePrice: 4900, sizeText: '120g', box: { x: .1, y: .2, width: .2, height: .3 } }, { name: '페리오 토탈7 치약', storePrice: 5900, sizeText: '150g', box: { x: .4, y: .2, width: .2, height: .3 } }] }, { currency: 'KRW', lang: 'ko', region: 'KR' }));
out('contract/fixtures/sellers.json', { offers: sanitizeSellerOffers([{ url: 'https://www.kurly.com/goods/5042466', title: '페리오 토탈7 치약 120g x3', price: 6450, seller: '마켓컬리', quote: '6,450원' }, { url: 'https://www.ssg.com/item/itemView.ssg?itemId=0000009077390', title: '페리오 토탈7 120g', price: 6950, seller: 'SSG.COM', quote: '6,950원' }], 'KRW') });
console.log('native assets exported:', cases.length, 'golden unit cases;', Object.keys(dictionaries).join('/'), 'strings');
