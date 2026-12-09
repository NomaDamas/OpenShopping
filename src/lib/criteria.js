// The shopper's stated conditions ("가성비", "리뷰 좋은 걸로", "무설탕", "배송 빠른 곳", "국산", "3만원 이하") — issue #94.
// Agreed rule (docs/STRATEGY.md §3): the model extracts intent and reads facts; filters, unit prices and the ranking are this
// code. The research agents only report what a listing shows (rating, review count, delivery, pack size, printed words); which
// listing fits best, and why, is decided here — the same way for one product (which seller), for alternatives (other products
// that fit better) and for a comparison / shelf ("which of these fits"). Without criteria the lowest real total stays the order.
// Neutral: nothing here knows about commissions or affiliate links.
import { measureSize, unitPrice } from './units.js';

export const MAX_CRITERIA = 6;
export const CRITERIA_KEYS = ['value', 'rating', 'reviews', 'delivery', 'free_shipping', 'ingredient', 'origin', 'brand', 'size', 'condition', 'gift', 'budget', 'promo'];
const KEYS = new Set(CRITERIA_KEYS);
/** Conditions a listing must meet: a listing whose own evidence contradicts one is left out (never silently kept). */
export const MUST = new Set(['ingredient', 'origin', 'brand', 'condition', 'budget', 'promo']);   // promo: "행사 상품 중에" (never contradicted, only confirmed)
/** Conditions code can check from what any result already has (price, shipping, pack size, condition): no research needed. */
const CODE_ONLY = new Set(['value', 'size', 'budget', 'free_shipping', 'promo']);

// ---- ingredient / spec constraints: how a question asks for them, how a listing confirms them, what contradicts them
// (contradictions are only read from an ingredient list, never from a title: "설탕 대신 스테비아" is not sugar).
export const INGREDIENTS = {
  no_sugar: { re: /무설탕|무가당|설탕\s*(?:없|안\s*들|0\s*g)|슈[가거]\s*프리|제로\s*(?:슈[가거]|칼로리|콜라|사이다)|(?:^|\s)제로(?=\s|$)|당류?\s*0\s*g|sugar[\s-]?free|no[\s-]+(?:added[\s-]+)?sugars?|zero[\s-]+sugar|unsweetened|无糖|零糖|0\s*糖|不加糖|无蔗糖/i,
    neg: /설탕|백설탕|액상과당|물엿|sugar|砂糖|白糖|蔗糖|果葡糖浆/i },
  vegan: { re: /비건|완전\s*채식|vegan|plant[\s-]?based|纯素|全素/i, neg: /우유|계란|달걀|젤라틴|벌꿀|유청|milk|eggs?\b|gelatin|honey|whey|牛奶|鸡蛋|明胶|蜂蜜/i },
  organic: { re: /유기농|오가닉|organic|有机/i },
  no_additives: { re: /무첨가|첨가물\s*(?:없|무)|방부제\s*(?:없|무)|no[\s-]+additives?|additive[\s-]?free|preservative[\s-]?free|no[\s-]+preservatives?|无添加|零添加|不含防腐剂/i },
  gluten_free: { re: /글루텐\s*(?:프리|free|없|무)|gluten[\s-]?free|无麸质/i, neg: /밀가루|소맥|보리|wheat|barley|rye|小麦|大麦/i },
  lactose_free: { re: /락토\s*프리|유당\s*(?:없|제거|프리|free|0)|lactose[\s-]?free|dairy[\s-]?free|无乳糖/i },
  low_sodium: { re: /저염|저나트륨|나트륨\s*(?:줄|낮)|low[\s-]?(?:sodium|salt)|reduced[\s-]?sodium|低钠|低盐|减盐/i },
  caffeine_free: { re: /디카페인|카페인\s*(?:없|프리|free|0)|decaf|caffeine[\s-]?free|无咖啡因|低因/i },
};
// ---- origin: "국산" means made in the country the shopper is shopping in; "made in Japan" names one.
const ORIGIN_COUNTRY = { korea: 'KR', 'south korea': 'KR', usa: 'US', 'the usa': 'US', us: 'US', 'the us': 'US', america: 'US', japan: 'JP', china: 'CN', uk: 'GB', 'the uk': 'GB', britain: 'GB', england: 'GB', germany: 'DE', france: 'FR', italy: 'IT', canada: 'CA', australia: 'AU' };
const MADE_IN = {
  KR: /(?<![가-힣])국산|국내산|국내\s*(?:제조|생산)|한국산|made\s+in\s+(?:the\s+republic\s+of\s+|south\s+)?korea|원산지\s*[:：]?\s*(?:국내|한국|대한민국)/i,
  US: /made\s+in\s+(?:the\s+)?(?:usa|u\.s\.a\.|us|america)|usa[\s-]made|american[\s-]made|미국산/i,
  JP: /国産|日本製|日本産|made\s+in\s+japan|일본산/i,
  CN: /国产|中国制造|中国产|made\s+in\s+(?:the\s+p\.?r\.?\s+)?china|중국산/i,
  GB: /made\s+in\s+(?:the\s+)?(?:uk|britain|england|scotland)|british[\s-]made|영국산/i,
  DE: /made\s+in\s+germany|hergestellt\s+in\s+deutschland|독일산/i,
  FR: /made\s+in\s+france|fabriqu[ée]\s+en\s+france|프랑스산/i,
  IT: /made\s+in\s+italy|이탈리아산/i,
  CA: /made\s+in\s+canada|캐나다산/i,
  AU: /made\s+in\s+australia|australian[\s-]made|호주산/i,
};
const IMPORTED = /수입산?|외국산|imported|进口|輸入/i;
const ABSENCE = /없|무[가-힣]|대신|0\s*g|제로|free|without|\bno\b|zero|substitut|不含|无|零|代替/i;

// ---- extraction patterns (ko / en / zh). Each match records where it starts: the first condition named leads the ranking.
const P = {
  value: /가성비|같은\s*양\s*(?:기준|대비)|양\s*대비|단위\s*가격|단가\s*(?:싼|낮은|좋은)|[0-9]*\s*(?:g|ml|개)\s*당\s*(?:제일|가장)?\s*싼|best\s+value|good\s+value|value\s+for\s+money|bang\s+for|unit\s+price|price\s+per\s+(?:gram|ml|unit|oz)|性价比|划算|单价/i,
  rating: /(?:리뷰|후기|평가|평)\s*(?:가|이)?\s*(?:좋|괜찮|높)|평점|별점|well[\s-]+reviewed|top[\s-]+rated|highly[\s-]+rated|best[\s-]+rated|good\s+reviews?|great\s+reviews?|high(?:est)?\s+ratings?|好评|评分高|口碑好/i,
  reviews: /(?:리뷰|후기)\s*(?:가|이)?\s*많|많이\s*(?:팔리|팔린|산|사는)|인기\s*(?:많|있|상품|제품)|베스트\s*셀러|most[\s-]+reviewed|many\s+reviews|lots\s+of\s+reviews|best[\s-]?sell(?:er|ing)|popular|评论多|销量高|热销|人气/i,
  delivery: /배송\s*(?:이|가)?\s*빠른|빠른\s*배송|빨리\s*(?:오는|받|도착|와)|로켓\s*배송|당일\s*배송|새벽\s*배송|(?:내일|오늘)\s*(?:까지\s*)?(?:도착|받)|fast(?:est)?\s+(?:shipping|delivery)|quick\s+delivery|next[\s-]day|same[\s-]day|arrives?\s+(?:tomorrow|today)|(?:within|in)\s+[1-3]\s+days?|[1-3]\s*일\s*(?:안|내|이내)에?\s*(?:도착|받|배송)|发货快|次日达|当日达|送货快|配送快|快递快/i,
  free_shipping: /무료\s*배송|무배|배송비\s*(?:없|무료|공짜)|free\s+(?:shipping|delivery)|包邮|免运费/i,
  large: /대용량|큰\s*(?:거|걸|것|용량|사이즈|통|팩)|용량\s*(?:이|가)?\s*(?:큰|많은)|많이\s*든|large\s+(?:size|pack|bottle)|big(?:ger)?\s+(?:pack|size|bottle|one)|bulk|family[\s-]size|大容量|大包装|大瓶|大号/i,
  small: /소용량|작은\s*(?:거|걸|것|용량|사이즈|통|팩)|미니\s*(?:사이즈|용량|팩)|휴대용|small\s+(?:size|pack|bottle|one)|travel[\s-]size|\bmini\b|小包装|小瓶|小号|迷你/i,
  used: /중고|리퍼|\bpre-?owned\b|second[\s-]?hand|refurbished|\bbuy(?:ing)?\s+used\b|\bused\s+(?:one|price|prices|market|value|item|version|model|copy)\b|\ba\s+used\b|二手|翻新/i,
  new: /새\s*(?:제품|거|것|상품)|새거|미개봉|brand[\s-]new|\bnew\s+(?:one|item|in\s+box)\b|unopened|全新|未拆封/i,
  gift: /선물|기프트|gift|present\s+for|礼物|送礼|礼盒|礼品/i,
  domestic: /(?<![가-힣])국산|국내산|국내\s*(?:제조|생산)|우리\s*농산물|domestic(?:ally)?(?:\s+made)?|locally[\s-]+(?:made|produced|grown)|local\s+(?:produce|made)|国产|国内生产|国産/i,
  madeIn: /made\s+in\s+(the\s+usa|the\s+us|usa|us|america|south\s+korea|korea|japan|china|the\s+uk|uk|britain|england|germany|france|italy|canada|australia)\b/i,
  imported: /수입산|imported|进口/i,
  promo: /행사\s*(?:\(.{0,12}\)\s*)?(?:상품|제품|하는|중)|할인\s*(?:상품|제품|중인|하는)|세일\s*(?:상품|중)|on\s+sale|\bpromo(?:tion)?s\b|discounted|促销|打折的|特价/i,   // a filter ("행사 상품 중에"), not "2+1이 이득이야?"
};
const BRAND_STOP = /^(?:좋은|유명한?|유명|다른|아무|국내|해외|명품|싼|큰|작은|어떤|any|good|famous|other|known|big|a|the|some|same|this|that|new|please|only|name|names|my|your|cheap|best|名牌|好|大)$/i;
const BRAND = [/([\p{L}\p{N}&.'+-]{2,20})\s*브랜드/u, /\b([A-Z][\w&.'+-]{1,19})\s+brand\b/u, /\bbrand\s*[:：]?\s*([\p{L}\p{N}&.'+-]{2,20})/iu, /([\p{L}\p{N}&.'+-]{2,20})\s*品牌/u, /品牌\s*[:：]?\s*([\p{L}\p{N}&.'+-]{2,20})/u];
const NOT_LENGTH = '(?!\\d)(?![,.]\\d)\\s*(k\\b)?(?!\\s*(?:(?:ml|g|kg|l|oz|lb|cm|mm|inch|in|days?|hours?|weeks?|months?|years?|min|gb|tb)\\b|%|개|매|입|팩|일|시간|분|"))';   // "under $20 good reviews": a word after the amount is not a unit
const BUDGET = [
  [/(\d+)\s*만\s*(\d)\s*천\s*원?\s*(?:이하|미만|까지|안쪽|아래|이내|내로|선에서|안으로)/, m => Number(m[1]) * 10000 + Number(m[2]) * 1000],
  [new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(만|천)\\s*원?\\s*(?:이하|미만|까지|안쪽|아래|이내|내로|선에서|안으로)`), m => Number(m[1]) * (m[2] === '만' ? 10000 : 1000)],
  [/(\d[\d,]*)\s*원\s*(?:이하|미만|까지|안쪽|아래|이내|내로|선에서|안으로)/, m => Number(m[1].replace(/,/g, ''))],
  [new RegExp(`(?:under|below|less\\s+than|no\\s+more\\s+than|at\\s+most|max(?:imum)?|up\\s+to|within|budget(?:\\s+of)?)\\s*[$€£¥₩]?\\s*(\\d[\\d,]*(?:\\.\\d+)?)${NOT_LENGTH}`, 'i'), m => Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1)],
  [/(\d+(?:\.\d+)?)\s*(万|千)?\s*(?:元|块)\s*(?:以下|以内|之内)/, m => Number(m[1]) * (m[2] === '万' ? 10000 : m[2] === '千' ? 1000 : 1)],
  [/(?:不超过|低于|少于|预算)\s*(\d+(?:\.\d+)?)\s*(万|千)?/, m => Number(m[1]) * (m[2] === '万' ? 10000 : m[2] === '千' ? 1000 : 1)],
];

/** The conditions named in a question, in the order they are named: [{ key, value? }]. Deterministic; ko / en / zh. */
export function extractCriteria(text) {
  const q = String(text || '').normalize('NFKC').slice(0, 500);
  if (!q.trim()) return [];
  const found = [];
  const add = (re, c) => { const m = re.exec(q); if (m) found.push({ at: m.index, c }); return m; };
  add(P.value, { key: 'value' });
  add(P.rating, { key: 'rating' });
  add(P.reviews, { key: 'reviews' });
  add(P.delivery, { key: 'delivery' });
  add(P.free_shipping, { key: 'free_shipping' });
  for (const [value, ing] of Object.entries(INGREDIENTS)) add(ing.re, { key: 'ingredient', value });
  const mi = P.madeIn.exec(q);
  if (mi) found.push({ at: mi.index, c: { key: 'origin', value: ORIGIN_COUNTRY[mi[1].toLowerCase().replace(/\s+/g, ' ')] || 'domestic' } });
  else {
    // a named country ("한국산", "일본산으로") is that country, also abroad; "미국산 말고" names what is not wanted (left out)
    const cw = /(한국|일본|미국|중국|독일|프랑스|이탈리아|캐나다|호주|영국)산(?!\s*(?:말고|빼고|제외|아닌|말구|은\s*싫|싫))/.exec(q);
    if (cw) found.push({ at: cw.index, c: { key: 'origin', value: { 한국: 'KR', 일본: 'JP', 미국: 'US', 중국: 'CN', 독일: 'DE', 프랑스: 'FR', 이탈리아: 'IT', 캐나다: 'CA', 호주: 'AU', 영국: 'GB' }[cw[1]] } });
    else add(P.domestic, { key: 'origin', value: 'domestic' });
  }
  for (const re of BRAND) { const m = re.exec(q); if (m && !BRAND_STOP.test(m[1])) { found.push({ at: m.index, c: { key: 'brand', value: m[1].slice(0, 30) } }); break; } }
  if (!add(P.large, { key: 'size', value: 'large' })) add(P.small, { key: 'size', value: 'small' });
  if (!add(P.used, { key: 'condition', value: 'used' })) add(P.new, { key: 'condition', value: 'new' });
  add(P.gift, { key: 'gift' });
  add(P.promo, { key: 'promo' });
  for (const [re, val] of BUDGET) { const m = re.exec(q); if (m) { const v = val(m); if (Number.isFinite(v) && v > 0 && v < 1e9) { found.push({ at: m.index, c: { key: 'budget', value: v } }); break; } } }
  // "리뷰 좋은" and "리뷰 많은" may both be read from "리뷰 많고 좋은": keep both; a rating already implies reviews otherwise.
  return cleanCriteria(found.sort((a, b) => a.at - b.at).map(x => x.c));
}

/** A criteria list from a request or storage: known keys, sane values, no duplicates (same key+value), at most 6. */
export function cleanCriteria(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [], seen = new Set();
  for (const c of raw) {
    if (!c || typeof c !== 'object' || !KEYS.has(c.key)) continue;
    let value;
    if (c.key === 'ingredient') { if (!Object.hasOwn(INGREDIENTS, c.value)) continue; value = c.value; }
    else if (c.key === 'origin') { const v = String(c.value || 'domestic'); if (v !== 'domestic' && !/^[A-Z]{2}$/.test(v)) continue; value = v; }
    else if (c.key === 'brand') { value = typeof c.value === 'string' ? c.value.replace(/[\u0000-\u001f\u007f"<>]+/g, ' ').trim().slice(0, 30) : ''; if (!value) continue; }
    else if (c.key === 'size') { if (!['large', 'small'].includes(c.value)) continue; value = c.value; }
    else if (c.key === 'condition') { if (!['used', 'new'].includes(c.value)) continue; value = c.value; }
    else if (c.key === 'budget') { const n = Number(c.value); if (!Number.isFinite(n) || n <= 0 || n >= 1e9) continue; value = Math.round(n * 100) / 100; }
    const id = criterionId({ key: c.key, value });
    // one value per key for the either-or keys (a newer "작은 거" replaces "큰 거")
    if (['size', 'condition', 'budget', 'origin', 'brand'].includes(c.key)) { const i = out.findIndex(x => x.key === c.key); if (i >= 0) { seen.delete(criterionId(out[i])); out.splice(i, 1); } }
    if (seen.has(id)) continue;
    seen.add(id); out.push(value === undefined ? { key: c.key } : { key: c.key, value });
    if (out.length >= MAX_CRITERIA) break;
  }
  return out;
}
export const criterionId = c => c.key + (c.value !== undefined && c.value !== null && c.value !== '' ? ':' + c.value : '');
/** Analytics form: ['rating', 'ingredient:no_sugar', 'budget'] (a budget's amount is not sent). */
export const criteriaKeys = list => cleanCriteria(list).map(c => c.key === 'budget' || c.key === 'brand' ? c.key : criterionId(c));
/** New criteria added to the ones a result already has: a key named again takes its new value. */
export const mergeCriteria = (prev, next) => cleanCriteria([...(prev || []), ...(next || [])]);
export const withoutCriterion = (list, c) => cleanCriteria(list).filter(x => criterionId(x) !== criterionId(c));
/** True when some condition needs facts only research can bring (rating, delivery, ingredients, origin, used listings…). */
export const needsResearch = list => cleanCriteria(list).some(c => !CODE_ONLY.has(c.key) && !(c.key === 'condition' && c.value === 'new'));
/** The dormant specialists (server/markets.mjs) a criteria list wakes up, in priority order (the cap of 2 keeps the first). */
export function criteriaSpecialists(list) {
  const c = cleanCriteria(list), out = [];
  if (c.some(x => x.key === 'ingredient' || x.key === 'origin')) out.push('ingredients');
  if (c.some(x => x.key === 'condition' && x.value === 'used')) out.push('used');
  if (c.some(x => ['rating', 'reviews', 'gift', 'brand', 'ingredient', 'origin'].includes(x.key))) out.push('recommend');   // code-only criteria (가성비, size, budget) wake none
  return out;
}
const COUNTRY_EN = { KR: 'Korea', US: 'the USA', JP: 'Japan', CN: 'China', GB: 'the UK', DE: 'Germany', FR: 'France', IT: 'Italy', CA: 'Canada', AU: 'Australia' };
const ING_EN = { no_sugar: 'no sugar / sugar-free', vegan: 'vegan', organic: 'organic', no_additives: 'no additives or preservatives', gluten_free: 'gluten-free', lactose_free: 'lactose-free', low_sodium: 'low sodium', caffeine_free: 'caffeine-free' };
/** One condition in plain English for an agent's prompt (data for the agent; the shopper's words are never passed on). */
export function criterionPrompt(c, market = { name: "the shopper's country", currency: 'KRW', region: '' }) {
  switch (c.key) {
    case 'value': return 'best value (lowest price per amount)';
    case 'rating': return 'well reviewed (high star rating from many reviews)';
    case 'reviews': return 'many reviews / popular';
    case 'delivery': return 'fast delivery';
    case 'free_shipping': return 'free shipping';
    case 'ingredient': return ING_EN[c.value] || c.value;
    case 'origin': return c.value === 'domestic' ? `made in ${market.name}` : `made in ${COUNTRY_EN[c.value] || c.value}`;
    case 'brand': return `brand ${JSON.stringify(c.value)}`;
    case 'size': return c.value === 'large' ? 'large pack / size' : 'small pack / size';
    case 'condition': return c.value === 'used' ? 'used / second-hand (condition "used")' : 'new, not used';
    case 'gift': return 'good as a gift (gift set, gift packaging)';
    case 'promo': return 'on promotion (1+1, 2+1, discount)';
    case 'budget': return `total price at most ${c.value} ${market.currency}`;
    default: return '';
  }
}

// ---- facts a listing / item carries --------------------------------------------------------------------------------------
const texts = it => [it?.title, it?.name, ...(Array.isArray(it?.facts) ? it.facts : []), it?.option, it?.promo, it?.summary, it?.grade].filter(x => typeof x === 'string' && x.trim());
/** The most telling words that match (the longest: "무설탕" over "제로"), from the first text that has any. */
const firstMatch = (re, list) => { const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  for (const s of list) { const all = [...String(s).matchAll(g)].map(m => m[0].trim()).filter(Boolean); if (all.length) return all.sort((a, b) => b.length - a.length)[0]; } return ''; };
const squash = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
/** The real total of one listing in its compare currency: the delivered price when shipping is known. */
export function totalOf(it) {
  if (Number.isFinite(it?.comparePrice) && it.comparePrice > 0) return { amount: it.comparePrice, currency: it.compareCurrency || it.currency };
  const p = Number(it?.price);
  if (!Number.isFinite(p) || p <= 0) return { amount: null, currency: it?.currency || '' };
  return { amount: p + (Number.isFinite(it?.shipping) && it.shipping > 0 ? it.shipping : 0), currency: it.currency || '' };
}
/** Days until delivery from a stated number or the delivery text ("내일(목) 도착", "arrives in 3 days", "次日达"). */
export function deliveryDays(it) {
  if (Number.isFinite(it?.deliveryDays) && it.deliveryDays >= 0) return Math.round(it.deliveryDays);
  const s = String(it?.delivery || '');
  if (!s) return null;
  if (/오늘|당일|today|same[\s-]?day|当日|今天/i.test(s)) return 0;
  if (/새벽|내일|익일|로켓|tomorrow|next[\s-]?day|overnight|次日|明天|隔日/i.test(s)) return 1;
  if (/모레|后天/.test(s)) return 2;
  if (/\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\s*\/\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号]/.test(s)) return null;   // a calendar date ("5월 15일 도착"): not a number of days
  const m = /(\d{1,2})\s*(?:~\s*\d{1,2}\s*)?(?:(?:영업)?\s*일\s*(?:내|이내|안|소요|걸|후|정도)|(?:business\s+)?days?\b|天)/i.exec(s);
  return m ? Number(m[1]) : null;
}
const sizeOf = it => measureSize(it?.sizeText || '') || measureSize(it?.option || '') || measureSize(it?.title || it?.name || '');
const numOf = v => v === null || v === undefined || v === '' || typeof v === 'boolean' ? NaN : Number(v);
const bayes = (r, n) => (r * n + 4.0 * 30) / (n + 30);   // a 4.9 from 12 reviews is not better than a 4.8 from 1,200

/** One condition checked on one listing: status yes / no / unknown, a sort bucket for soft conditions (lower is better) and
 *  the evidence to show. ctx: { region (shopping country), currency, lang }. */
export function checkCriterion(it, c, ctx = {}) {
  const all = texts(it), unknown = { status: 'unknown', bucket: null, note: null };
  switch (c.key) {
    case 'value': {
      // a unit price already read from a shelf tag ("100g당 1,200원") counts as is
      if (Number.isFinite(it?.unitRate) && it.unitRate > 0 && it.unitBase) return { status: 'yes', bucket: Math.round(Math.log(it.unitRate) / Math.log(1.02)), rate: it.unitRate, base: it.unitBase, note: { k: 'unit', label: it.unitLabel || '' } };
      const t = totalOf(it), u = t.amount ? unitPrice(t.amount, it?.sizeText || it?.option || it?.title || it?.name || '', { currency: t.currency || ctx.currency || 'KRW', lang: ctx.lang === 'ko' ? 'ko' : 'en', region: ctx.region }) : null;
      if (!u) return unknown;
      return { status: 'yes', bucket: Math.round(Math.log(u.ratePerBase) / Math.log(1.02)), rate: u.ratePerBase, base: u.baseUnit, currency: t.currency || ctx.currency, note: { k: 'unit', label: u.label } };
    }
    case 'rating': {
      const r = numOf(it?.rating), n = numOf(it?.reviewCount);
      if (!Number.isFinite(r) || r <= 0 || r > 5) return unknown;
      const known = Number.isFinite(n) && n >= 0, count = known ? Math.round(n) : 3;   // an unknown count weighs as a few reviews (its stars still count), and is not shown as "0 reviews"
      return { status: 'yes', bucket: -Math.floor(bayes(r, count) * 10 + 1e-9), note: { k: 'rating', r: Math.round(r * 10) / 10, n: known ? count : null } };
    }
    case 'reviews': {
      const n = numOf(it?.reviewCount);
      if (!Number.isFinite(n) || n < 0) return unknown;
      return { status: 'yes', bucket: -Math.floor(Math.log10(n + 1) * 2), note: { k: 'reviews', n: Math.round(n) } };
    }
    case 'delivery': {
      const d = deliveryDays(it);
      if (d === null) return unknown;
      return { status: 'yes', bucket: d, note: { k: 'delivery', days: d, text: String(it?.delivery || '').slice(0, 30) } };
    }
    case 'free_shipping': {
      if (it?.shipping === 0 || firstMatch(/무료\s*배송|free\s+(?:shipping|delivery)|包邮|免运费/i, [it?.delivery, ...all].filter(Boolean))) return { status: 'yes', bucket: 0, note: { k: 'freeShip' } };
      if (Number.isFinite(it?.shipping) && it.shipping > 0) return { status: 'no', bucket: 2, note: null };
      return { status: 'unknown', bucket: 1, note: null };
    }
    case 'ingredient': {
      const ing = INGREDIENTS[c.value]; if (!ing) return unknown;
      const hit = firstMatch(ing.re, [...all, it?.ingredients].filter(Boolean));
      if (hit) return { status: 'yes', bucket: 0, note: { k: 'fact', text: hit } };
      if (ing.neg && typeof it?.ingredients === 'string' && ing.neg.test(it.ingredients)) return { status: 'no', bucket: 2, note: null };
      // a page's own words that contradict it ("설탕 함유"), not ones that state an absence ("설탕 대신", "no sugar")
      if (ing.neg && (Array.isArray(it?.facts) ? it.facts : []).some(f => typeof f === 'string' && ing.neg.test(f) && !ABSENCE.test(f))) return { status: 'no', bucket: 2, note: null };
      return { status: 'unknown', bucket: 1, note: null };
    }
    case 'origin': {
      const code = c.value === 'domestic' ? (ctx.region === 'EU' ? '' : ctx.region || 'KR') : c.value, re = MADE_IN[code];
      const origin = typeof it?.origin === 'string' ? it.origin : typeof it?.originCountry === 'string' ? it.originCountry : '';
      if (!re) return unknown;   // a country whose wording is not known here: nothing is decided
      const hit = firstMatch(re, [origin, ...all].filter(Boolean));
      if (hit) return { status: 'yes', bucket: 0, note: { k: 'fact', text: origin && re.test(origin) ? origin : hit } };
      if (origin.trim() || (c.value === 'domestic' && firstMatch(IMPORTED, all))) return { status: 'no', bucket: 2, note: null };   // another origin is stated
      return { status: 'unknown', bucket: 1, note: null };
    }
    case 'brand': {
      const b = squash(c.value); if (!b) return unknown;
      const hay = [it?.brand, it?.seller, ...all].map(squash);
      if (hay.some(h => h.includes(b))) return { status: 'yes', bucket: 0, note: { k: 'brand', text: c.value } };
      // a title without the name is not another brand ("삼성" vs "Samsung"): only a stated other brand contradicts
      return typeof it?.brand === 'string' && squash(it.brand) ? { status: 'no', bucket: 2, note: null } : { status: 'unknown', bucket: 1, note: null };
    }
    case 'size': {
      const m = sizeOf(it); if (!m) return unknown;
      return { status: 'yes', bucket: (c.value === 'large' ? -1 : 1) * Math.round(Math.log(m.total) / Math.log(1.05)), kind: m.kind, note: { k: 'size', text: it?.sizeText || it?.option || '' } };
    }
    case 'condition': {
      const cond = it?.condition;
      if (cond === c.value) return { status: 'yes', bucket: 0, note: c.value === 'used' ? { k: 'used' } : null };
      if (cond === 'new' || cond === 'used') return { status: 'no', bucket: 2, note: null };
      return { status: 'unknown', bucket: 1, note: null };
    }
    case 'gift': {
      const hit = firstMatch(/선물\s*(?:세트|포장|용)?|기프트|gift\s*(?:set|box|wrap\w*)?|선물포장|礼盒|礼品|礼物/i, all);
      return hit ? { status: 'yes', bucket: 0, note: { k: 'fact', text: hit } } : { status: 'unknown', bucket: 1, note: null };
    }
    case 'promo': {
      const hit = firstMatch(/행사|1\s*\+\s*1|2\s*\+\s*1|할인|세일|sale|promo|discount|促销|打折|买一送一|特价/i, all);
      return hit ? { status: 'yes', bucket: 0, note: { k: 'fact', text: hit } } : { status: 'unknown', bucket: 1, note: null };
    }
    case 'budget': {
      const t = totalOf(it); if (!t.amount || (t.currency && ctx.currency && t.currency !== ctx.currency)) return unknown;   // another currency: not compared
      return t.amount <= c.value ? { status: 'yes', bucket: 0, note: null } : { status: 'no', bucket: 2, note: null };
    }
    default: return unknown;
  }
}

/**
 * Rank listings / items by the criteria, deterministically.
 *  1. A listing whose own evidence contradicts a must-condition (ingredient, origin, brand, condition, budget) is left out.
 *  2. Confirmed must-conditions first (a printed "무설탕" beats a listing that does not say).
 *  3. Soft conditions in the order the shopper named them, compared in coarse steps (rating 0.1 after a review-count
 *     correction, review count by half orders of magnitude, delivery by days, unit price within 2 %, pack size within 5 %);
 *     a listing that does not show the fact goes after the ones that do.
 *  4. Then the lowest real total (delivered when shipping is known), then the original order.
 * Without criteria: the lowest real total (the default). Listings in another currency than ctx.currency without a compare
 * price go last. Returns { ranked: [{ item, index, total, checks }], excluded: [...same], unknown: [criterion ids nobody showed] }.
 */
export function rankByCriteria(items, criteria, ctx = {}) {
  const crit = cleanCriteria(criteria), list = (Array.isArray(items) ? items : []).filter(Boolean);
  const cur = ctx.currency || list.map(x => totalOf(x).currency).find(Boolean) || '';
  const entries = list.map((item, index) => { const t = totalOf(item); return { item, index, total: t.amount, currency: t.currency, checks: crit.map(c => ({ c, ...checkCriterion(item, c, ctx) })) }; });
  const excluded = entries.filter(e => e.checks.some(k => MUST.has(k.c.key) && k.status === 'no'));
  const kept = entries.filter(e => !excluded.includes(e));
  // unit price / pack size only compare within one kind (mass with mass): the kind most items have
  const kindOf = key => { const n = new Map(); for (const e of kept) { const k = e.checks.find(x => x.c.key === key); const kd = k?.base || k?.kind; if (k?.status === 'yes' && kd) n.set(kd, (n.get(kd) || 0) + 1); } return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const majority = { value: kindOf('value'), size: kindOf('size') };
  const bucketOf = (e, i) => { const k = e.checks[i]; if (!k || k.bucket === null || k.bucket === undefined) return Infinity; if (k.c.key in majority && (k.base || k.kind) !== majority[k.c.key]) return Infinity; if (k.currency && cur && k.currency !== cur) return Infinity; return k.bucket; };   // a unit price in another currency is not compared
  const mustYes = e => e.checks.filter(k => MUST.has(k.c.key) && k.status === 'yes').length;
  const priceKey = e => e.total === null ? Infinity : (e.currency && cur && e.currency !== cur ? 1e15 + e.total : e.total);
  const ranked = [...kept].sort((a, b) => {
    const m = mustYes(b) - mustYes(a); if (m) return m;
    for (let i = 0; i < crit.length; i++) { if (MUST.has(crit[i].key)) continue; const x = bucketOf(a, i), y = bucketOf(b, i); if (x !== y) return x < y ? -1 : 1; }
    const p = priceKey(a) - priceKey(b); if (p) return p;
    return a.index - b.index;
  });
  const unknown = crit.filter((c, i) => !entries.some(e => e.checks[i].status === 'yes' || e.checks[i].status === 'no')).map(criterionId);
  return { ranked, excluded, unknown };
}

/** Why the first listing was chosen, as parts the caller words (app: i18n; server: its own strings): up to two pieces of
 *  evidence in the order the conditions were named, then the price against the cheapest kept listing ("₩500 more" /
 *  "lowest"), then a must-condition the listing does not confirm ("무설탕 not confirmed"). */
export function whyParts(entry, ranking) {
  if (!entry) return [];
  const parts = [];
  for (const k of entry.checks) { if (k.status === 'yes' && k.note && parts.length < 2) parts.push(k.note); }
  const same = (ranking?.ranked || []).filter(e => e.total !== null && e.currency === entry.currency);
  const cheapest = same.length ? Math.min(...same.map(e => e.total)) : null;
  if (entry.total !== null && cheapest !== null && same.length > 1) {
    const diff = Math.round((entry.total - cheapest) * 100) / 100;
    parts.push(diff > 0 ? { k: 'more', amount: diff, currency: entry.currency } : { k: 'lowest' });
  }
  for (const k of entry.checks) if (MUST.has(k.c.key) && k.status === 'unknown' && k.c.key !== 'budget') parts.push({ k: 'unconfirmed', c: k.c });
  return parts;
}
/** Word the parts with `tr(key, vars)` ('crit.why.<k>') and `money(amount, currency)`: "리뷰 4.8 · 1,200개, ₩500 더 비쌈". */
export function formatWhy(parts, tr, money, label = c => criterionId(c)) {
  const ev = [], tail = [];
  for (const p of parts || []) {
    if (p.k === 'rating') ev.push(p.n === null || p.n === undefined ? tr('crit.why.ratingOnly', { r: p.r.toFixed(1) }) : tr('crit.why.rating', { r: p.r.toFixed(1), n: p.n.toLocaleString?.('en-US') ?? p.n }));
    else if (p.k === 'reviews') ev.push(tr('crit.why.reviews', { n: p.n.toLocaleString?.('en-US') ?? p.n }));
    else if (p.k === 'delivery') ev.push(p.text ? p.text : tr(p.days === 0 ? 'crit.why.today' : p.days === 1 ? 'crit.why.tomorrow' : 'crit.why.days', { n: p.days }));
    else if (p.k === 'unit' || p.k === 'size') { if (p.label || p.text) ev.push(p.label || p.text); }
    else if (p.k === 'fact') ev.push(tr('crit.why.fact', { t: p.text }));
    else if (p.k === 'brand') ev.push(p.text);
    else if (p.k === 'freeShip') ev.push(tr('crit.why.freeShip'));
    else if (p.k === 'used') ev.push(tr('crit.why.used'));
    else if (p.k === 'more') tail.push(tr('crit.why.more', { p: money(p.amount, p.currency) }));
    else if (p.k === 'lowest') tail.push(tr('crit.why.lowest'));
    else if (p.k === 'unconfirmed') tail.push(tr('crit.why.unconfirmed', { c: label(p.c) }));
  }
  return [ev.join(' · '), ...tail].filter(Boolean).join(', ');
}
/** The criteria a request carries: an explicit list (also an empty one: chips removed) wins over the question's words. */
export const criteriaOf = body => Array.isArray(body?.criteria) ? cleanCriteria(body.criteria) : extractCriteria(body?.question);
