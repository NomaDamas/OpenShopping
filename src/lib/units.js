// Shared unit-price engine (browser + Node). One source of truth for:
//  - parsing pack sizes ("120g", "140gx3", "100g 2+1", "16 oz", "2 lb", "12 fl oz", "1.8L", "30매")
//  - cross-unit comparison (everything is compared on price per base unit: per gram / per ml / per piece)
//  - choosing the display unit for the shopper's country (metric g·ml vs US oz·lb·fl oz) and currency
//  - parsing "show it per oz / 100g당으로 / 파운드로 바꿔줘" requests from voice or text
// Numbers are never left to an LLM: every unit price on screen comes from this file.

const G_PER_OZ = 28.3495, G_PER_LB = 453.592, ML_PER_FLOZ = 29.5735, ML_PER_GAL = 3785.41;

// ---------------------------------------------------------------- country / currency / unit system
export const IMPERIAL_REGIONS = new Set(['US', 'LR', 'MM']);   // countries whose shelves price by oz / lb / fl oz
const EURO = new Set(['EU', 'DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'IE', 'PT', 'FI', 'GR', 'SK', 'SI', 'LU', 'LV', 'LT', 'EE', 'MT', 'CY', 'HR']);
const REGION_CURRENCY = { KR: 'KRW', US: 'USD', JP: 'JPY', GB: 'GBP', CN: 'CNY', TW: 'TWD', HK: 'HKD', SG: 'SGD', CA: 'CAD', AU: 'AUD', VN: 'VND',
  TH: 'THB', MY: 'MYR', ID: 'IDR', PH: 'PHP', IN: 'INR', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', NZ: 'NZD', MX: 'MXN', BR: 'BRL', AE: 'AED', TR: 'TRY', CZ: 'CZK', MO: 'MOP' };
/** Countries offered in Settings (others still work through "Auto"). */
export const REGION_CHOICES = ['KR', 'US', 'JP', 'CN', 'GB', 'EU', 'CA', 'AU'];

/** Region from a BCP-47 tag: "ko-KR" → KR, "en-KR" → KR, "ko" → KR (likely-subtags), "en" → US. */
export function regionOf(tag) {
  if (!tag || typeof tag !== 'string') return '';
  try {
    const L = typeof Intl !== 'undefined' && Intl.Locale ? new Intl.Locale(tag) : null;
    if (L?.region) return L.region.toUpperCase();
    const m = L?.maximize?.();
    if (m?.region) return m.region.toUpperCase();
  } catch { /* malformed tag */ }
  const m = /[-_]([A-Za-z]{2})\b/.exec(tag);
  return m ? m[1].toUpperCase() : '';
}
export const currencyForRegion = r => EURO.has(r) ? 'EUR' : (REGION_CURRENCY[r] || (r ? 'USD' : 'KRW'));
export const systemForRegion = r => IMPERIAL_REGIONS.has(r) ? 'imperial' : 'metric';

/** Normalize request options sent by the client (region / unitSystem / currency / locale). */
export function unitOptsFrom(body = {}) {
  const loc = String(body.locale || 'ko').toLowerCase(), lang = loc.startsWith('ko') ? 'ko' : loc.startsWith('zh') ? 'zh' : 'en';
  const region = /^[A-Z]{2}$/.test(String(body.region || '')) ? body.region : regionOf(String(body.locale || 'ko-KR')) || 'KR';
  const system = body.unitSystem === 'imperial' || body.unitSystem === 'metric' ? body.unitSystem : systemForRegion(region);
  const currency = /^[A-Z]{3}$/.test(String(body.currency || '')) ? body.currency : currencyForRegion(region);
  // Compare price basis (Store | Online), for the whole table and per item.
  const basis = v => v === 'online' || v === 'store' ? v : undefined;
  const basisById = body.basisById && typeof body.basisById === 'object' ? Object.fromEntries(Object.entries(body.basisById).slice(0, 5).map(([k, v]) => [String(k).slice(0, 40), basis(v)]).filter(([, v]) => v)) : {};
  // The shopper's criteria (#94) for a comparison / shelf pick: passed on raw (an explicit list, also an empty one, wins over
  // the question's words); cleaned where they are used (src/lib/criteria.js).
  return { lang, region, system, currency, priceBasis: basis(body.priceBasis), basisById, ...(Array.isArray(body.criteria) ? { criteria: body.criteria.slice(0, 6) } : {}), ...(body.criteriaEdited === true ? { criteriaEdited: true } : {}) };
}

// ---------------------------------------------------------------- money
const ZERO_DECIMAL = new Set(['KRW', 'JPY', 'TWD', 'VND', 'IDR']);
const SYMBOL = { KRW: '₩', USD: '$', JPY: '¥', EUR: '€', GBP: '£', CNY: '¥', CAD: 'C$', AUD: 'A$', TWD: 'NT$', HKD: 'HK$', SGD: 'S$', VND: '₫', THB: '฿', PHP: '₱', INR: '₹', MYR: 'RM', IDR: 'Rp', TRY: '₺', NZD: 'NZ$' };
export const currencySymbol = c => SYMBOL[c] || '';
const decimals = (v, c) => ZERO_DECIMAL.has(c) ? 0 : (Math.abs(v) > 0 && Math.abs(v) < 0.1 ? 3 : 2);
export function roundMoney(v, currency = 'KRW') { const d = decimals(v, currency); return Math.round(v * 10 ** d) / 10 ** d; }
/** Shelf-tag style price: "₩2,900", "$4.99", "€1.25". */
export function formatPrice(v, currency = 'KRW') {
  const n = Number(v); if (!Number.isFinite(n) || n <= 0) return '';
  const d = decimals(n, currency), r = roundMoney(n, currency);
  const body = r.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return SYMBOL[currency] ? SYMBOL[currency] + body : `${body} ${currency}`;
}
/** Money inside a sentence: Korean KRW reads "2,900원", everything else uses the symbol form. */
export function formatMoney(v, currency = 'KRW', lang = 'ko') {
  const n = Number(v); if (!Number.isFinite(n)) return '';
  if (currency === 'KRW' && lang === 'ko') return `${Math.round(n).toLocaleString('ko-KR')}원`;
  return formatPrice(n, currency) || (SYMBOL[currency] || '') + '0';
}

// ---------------------------------------------------------------- pack size parsing
/** Total physical quantity in a pack-size string, bundles included. Mass wins over volume, volume over count. */
export function measureSize(sizeText) {
  if (typeof sizeText !== 'string' || !sizeText.trim()) return null;
  const s = sizeText.replace(/,/g, '').replace(/[×＊]/g, 'x').trim();

  // Promotional bundles: "2+1" = 3 packs, "1+1" = 2 (but "2L + 1.8L" is an additive volume, not a bundle).
  let bundle = 1;
  const plus = /\b(\d{1,2})\s*\+\s*(\d{1,2})\b(?!\s*(?:g|kg|ml|mL|l|L|개|매|입|팩))/.exec(s);
  if (plus && !/\d+\s*(?:g|kg|ml|l)\s*\+\s*\d+\s*(?:g|kg|ml|l)/i.test(s)) {
    const a = Number(plus[1]), b = Number(plus[2]);
    if (a >= 1 && a <= 10 && b >= 1 && b <= 10) bundle = a + b;
  }
  const weightRe = /(\d+(?:\.\d+)?)\s*(kg|㎏|g|lbs?|pounds?|파운드|oz|온스)(?=$|[^a-z]|x\d)(?:\s*(?:x|\*)\s*(\d{1,2})(?!\d))?/gi;
  const volRe = /(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|l|ℓ|ml|㎖)(?=$|[^a-z]|x\d)(?:\s*(?:x|\*)\s*(\d{1,2})(?!\d))?/gi;
  const countRe = /(\d{1,4})\s*(매|개입|개|입|정|캡슐|포|롤|팩)(?=$|[^a-z])/gi;
  const packCount = explicit => !explicit && bundle === 1 ? Number(/(?:^|\s)(\d{1,2})\s*(?:개|입|팩|ea)(?!\w)/i.exec(s)?.[1] || 1) : 1;

  let ml = 0, mlX = false;   // fluid ounces first so "12 fl oz" is volume, not weight
  for (const m of s.matchAll(volRe)) {
    const u = m[2].toLowerCase().replace(/\s+/g, '');
    ml += Number(m[1]) * (u.includes('fl') ? ML_PER_FLOZ : /^m/.test(u) ? 1 : 1000) * (m[3] ? Number(m[3]) : 1);
    if (m[3]) mlX = true;
  }
  let g = 0, gX = false;
  for (const m of s.replace(/\d+(?:\.\d+)?\s*fl\.?\s*oz/gi, '').matchAll(weightRe)) {
    const u = m[2].toLowerCase();
    g += Number(m[1]) * ((u.startsWith('k') || u === '㎏') ? 1000 : (u.startsWith('lb') || u.startsWith('pound') || u === '파운드') ? G_PER_LB : (u === 'oz' || u === '온스') ? G_PER_OZ : 1) * (m[3] ? Number(m[3]) : 1);
    if (m[3]) gX = true;
  }
  if (g > 0) { const total = g * (gX ? 1 : bundle) * packCount(gX); if (total >= 5 && total <= 100_000) return { kind: 'mass', total, baseUnit: 'g' }; }
  if (ml > 0) { const total = ml * (mlX ? 1 : bundle) * packCount(mlX); if (total >= 5 && total <= 100_000) return { kind: 'vol', total, baseUnit: 'ml' }; }
  let cnt = 0, cu = '';
  for (const m of s.matchAll(countRe)) { cnt += Number(m[1]); if (!cu) cu = m[2].replace('개입', '개').replace('입', '개'); }
  if (cnt > 1 && cnt <= 5000) return { kind: 'count', total: cnt * bundle, baseUnit: cu || '개' };
  return null;
}

// ---------------------------------------------------------------- display unit choice
/** Fresh / weight-sold goods follow the market's fresh-counter standard (100g in KR, per lb in the US) instead of pack scale. */
const FRESH_RE = /(고기|정육|육류|한우|한돈|돼지|소고기|닭|삼겹|목살|등심|안심|갈비|생선|수산|과일|채소|야채|\bmeat\b|beef|pork|chicken|steak|fish|seafood|salmon|produce|fruit|vegetable|deli)/i;
export const isFreshItem = (...texts) => FRESH_RE.test(texts.filter(Boolean).join(' '));

function defaultDisplay(m, system, fresh) {
  if (m.kind === 'mass') {
    if (system === 'imperial') return fresh || m.total >= 3 * G_PER_LB ? { per: 1, unit: 'lb', span: G_PER_LB } : { per: 1, unit: 'oz', span: G_PER_OZ };
    if (fresh) return { per: 100, unit: 'g', span: 100 };
    return m.total < 400 ? { per: 10, unit: 'g', span: 10 } : { per: 100, unit: 'g', span: 100 };
  }
  if (m.kind === 'vol') {
    if (system === 'imperial') return m.total >= ML_PER_GAL ? { per: 1, unit: 'gal', span: ML_PER_GAL } : { per: 1, unit: 'fl oz', span: ML_PER_FLOZ };
    return m.total <= 80 ? { per: 10, unit: 'ml', span: 10 } : { per: 100, unit: 'ml', span: 100 };
  }
  return { per: 1, unit: m.baseUnit, span: 1 };
}
const IMPERIAL_UNITS = new Set(['oz', 'lb', 'fl oz', 'gal']);
/** Display unit for a measured pack, honoring an explicit request ("1oz당", "파운드로", "metric") when it fits the item's kind. */
export function displayFor(m, { system = 'metric', fresh = false, preferred = null } = {}) {
  if (!m) return null;
  if (preferred?.kind) {
    if (preferred.kind === m.kind) {
      if (preferred.per == null) return defaultDisplay(m, 'metric', fresh);   // bare "g당" / "ml당": grams, auto 10g·100g scale
      return { per: preferred.per, unit: m.kind === 'count' ? m.baseUnit : preferred.unit, span: preferred.per * preferred.base };
    }
    // "oz로" on a drink means fl oz; "ml로" on a solid means 100g — keep the requested unit *system*.
    return defaultDisplay(m, IMPERIAL_UNITS.has(preferred.unit) ? 'imperial' : 'metric', fresh);
  }
  return defaultDisplay(m, preferred?.system || system, fresh);
}

// ---------------------------------------------------------------- labels
const UNIT_EN = { 개: 'ct', 매: 'sheet', 롤: 'roll', 정: 'tab', 포: 'pack', 캡슐: 'capsule', 팩: 'pack' };
/** "10g당 242원" (ko) or "₩242/10g", "$0.31/oz" (en). */
export function formatUnitLabel(amount, per, unit, currency = 'KRW', lang = 'ko') {
  const money = formatMoney(amount, currency, lang);
  if (lang === 'ko') return `${per}${unit}당 ${money}`;
  return `${money}/${per === 1 ? '' : per}${UNIT_EN[unit] || unit}`;
}

/** Unit price for one item. opts: { system, currency, lang, preferred, fresh, display } — display forces a shared unit across a comparison. */
export function unitPrice(price, sizeText, opts = {}) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return null;
  const m = measureSize(sizeText);
  if (!m) return null;
  const { currency = 'KRW', lang = 'ko' } = opts;
  // Chinese fresh counters price by the jin (斤 = 500 g).
  const d = opts.display && opts.display.kind === m.kind ? opts.display : (opts.region === 'CN' && opts.fresh && m.kind === 'mass' && !opts.preferred ? { per: 500, unit: 'g', span: 500 } : displayFor(m, opts));
  const rate = p / m.total;
  const amount = roundMoney(rate * d.span, currency);
  return { amount, per: d.per, unit: d.unit, span: d.span, kind: m.kind, totalBase: Math.round(m.total), baseUnit: m.baseUnit, ratePerBase: rate, label: formatUnitLabel(amount, d.per, d.unit, currency, lang) };
}

const LABEL_UNIT = { kg: ['g', 1000], g: ['g', 1], oz: ['g', G_PER_OZ], lb: ['g', G_PER_LB], 'fl oz': ['ml', ML_PER_FLOZ], gal: ['ml', ML_PER_GAL], L: ['ml', 1000], ml: ['ml', 1],
  ct: ['개', 1], sheet: ['매', 1], roll: ['롤', 1], tab: ['정', 1], pack: ['팩', 1], capsule: ['캡슐', 1] };
/** Read back a label made by formatUnitLabel (either language) into price per base unit, so 10g vs 100g vs oz compare cleanly. */
export function rateFromLabel(amount, label) {
  const a = Number(amount);
  if (!Number.isFinite(a) || a <= 0 || typeof label !== 'string') return null;
  const ko = /(\d+(?:\.\d+)?)\s*(fl oz|kg|g|oz|lb|gal|L|ml|개|매|포|정|롤|캡슐|팩)당/.exec(label);
  const en = ko ? null : /\/\s*(\d+(?:\.\d+)?)?\s*(fl oz|kg|g|oz|lb|gal|L|ml|ct|sheet|roll|tab|pack|capsule)\b/.exec(label);
  const hit = ko || en;
  if (!hit) return null;
  const per = Number(hit[1] || 1), u = hit[2];
  if (!(per > 0)) return null;
  const [unit, factor] = LABEL_UNIT[u] || [u, 1];
  return { rate: a / (per * factor), per: per * factor, unit, displayPer: per, displayUnit: u };
}

// ---------------------------------------------------------------- "show it per oz" requests
const UNIT_TOKENS = [
  [/(?<![a-z])fl\.?\s*oz(?![a-z])|fluid\s*ounces?|액량\s*온스/i, { kind: 'vol', unit: 'fl oz', base: ML_PER_FLOZ, per: 1 }],
  [/(?<![a-z])(?:kg|kilograms?|kilos?)(?![a-z])|킬로그램|킬로/i, { kind: 'mass', unit: 'kg', base: 1000, per: 1 }],
  [/(?<![a-z])(?:lbs?|pounds?)(?![a-z])|파운드/i, { kind: 'mass', unit: 'lb', base: G_PER_LB, per: 1 }],
  [/(?<![a-z])(?:oz|ounces?)(?![a-z])|온스/i, { kind: 'mass', unit: 'oz', base: G_PER_OZ, per: 1 }],
  [/(?<![a-z])(?:ml|milliliters?|millilitres?)(?![a-z])|밀리리터|미리리터|㎖/i, { kind: 'vol', unit: 'ml', base: 1, per: null }],
  [/(?<![a-z])(?:gal|gallons?)(?![a-z])|갤런/i, { kind: 'vol', unit: 'gal', base: ML_PER_GAL, per: 1 }],
  [/(?<![a-z])(?:l|liters?|litres?)(?![a-z])|리터|ℓ/i, { kind: 'vol', unit: 'L', base: 1000, per: 1 }],
  [/(?<![a-z])(?:g|grams?)(?![a-z])|그램/i, { kind: 'mass', unit: 'g', base: 1, per: null }],
  [/개당|낱개|(?<![a-z])(?:each|per\s+(?:item|piece|unit))(?![a-z])/i, { kind: 'count', unit: '개', base: 1, per: 1 }],
];
const UNIT_INTENT = /(당|기준|단위|으로|로\s*(?:비교|보여|바꿔|계산|환산|표시|봐)|로\s*$|(?<![a-z])(?:per|in|show|switch|convert|display)(?![a-z]))/i;
/**
 * Parse an explicit unit request: "1oz당으로 비교해줘", "100g당", "파운드로 보여줘", "show per oz", "미국 단위로", "metric".
 * Returns { kind, unit, per, base } for a specific unit (per=null for a bare "g당"/"ml당" = auto scale), { system } for a whole-system switch, or null.
 * Plain size mentions ("500ml짜리랑 비교") are ignored.
 */
export function parsePreferredUnit(question = '') {
  const q = String(question || '');
  if (!q.trim()) return null;
  if (/미국\s*단위|야드\s*파운드|imperial|us\s*units?|american\s*units?/i.test(q)) return { system: 'imperial' };
  if (/미터법|metric|한국\s*단위|그램\s*단위/i.test(q)) return { system: 'metric' };
  if (!UNIT_INTENT.test(q)) return null;
  for (const [re, spec] of UNIT_TOKENS) {
    const m = re.exec(q);
    if (!m) continue;
    const n = /(\d+(?:\.\d+)?)\s*$/.exec(q.slice(0, m.index));
    return { ...spec, per: n ? Number(n[1]) : spec.per };
  }
  return null;
}
/** Which unit system a request implies ("oz로" → imperial, "그램으로" → metric). */
export const systemOfPreferred = p => !p ? null : p.system || (IMPERIAL_UNITS.has(p.unit) ? 'imperial' : 'metric');

// ---------------------------------------------------------------- "what you actually buy" helpers
const trim1 = n => String(Math.round(n * 10) / 10), trim2 = n => String(Math.round(n * 100) / 100);
/** Human pack size in the shopper's units: 360g, 1.2kg, 12.7 oz, 2.5 lb, 500ml, 1.5L, 16.9 fl oz, 30매. */
export function formatQuantity(total, kind, system = 'metric', countUnit = '개') {
  if (!(total > 0)) return '';
  if (kind === 'mass') {
    if (system === 'imperial') { const oz = total / G_PER_OZ; return oz >= 16 ? `${trim2(oz / 16)} lb` : `${trim1(oz)} oz`; }
    return total >= 1000 ? `${trim2(total / 1000)}kg` : `${Math.round(total)}g`;
  }
  if (kind === 'vol') {
    if (system === 'imperial') { const fl = total / ML_PER_FLOZ; return fl >= 128 ? `${trim2(fl / 128)} gal` : `${trim1(fl)} fl oz`; }
    return total >= 1000 ? `${trim2(total / 1000)}L` : `${Math.round(total)}ml`;
  }
  return `${Math.round(total)}${countUnit}`;
}
const BEVERAGE_RE = /(음료|주스|우유|커피|생수|탄산|사이다|콜라|두유|milk|juice|soda|coffee|water|cola|tea\b)/i;
/** When a pack size is unknown, compare one typical portion: 1인분 of fresh food, one cup of a drink. Other goods: none (per-unit wording). */
export function servingFor(kind, { fresh = false, beverage = false, system = 'metric' } = {}) {
  if (kind === 'mass' && fresh) return system === 'imperial' ? { total: 8 * G_PER_OZ, ko: '1인분(8 oz)', en: 'one serving (8 oz)' } : { total: 200, ko: '1인분(200g)', en: 'one serving (200g)' };
  if (kind === 'vol' && beverage) return system === 'imperial' ? { total: 8 * ML_PER_FLOZ, ko: '1잔(8 fl oz)', en: 'one cup (8 fl oz)' } : { total: 250, ko: '1잔(250ml)', en: 'one cup (250ml)' };
  return null;
}
export const isBeverage = (...texts) => BEVERAGE_RE.test(texts.filter(Boolean).join(' '));

/** Korean particle after a word: 이/가, 은/는, 을/를, 으로/로. Units are read aloud (g=그램, oz=온스, lb=파운드, L=리터); other Latin words use "이(가)". */
const UNIT_SOUND = { g: 'ㅁ', kg: 'ㅁ', ml: '', l: '', oz: '', lb: '', 'fl oz': '', gal: 'ㄴ', ct: '' };
export function josa(word, pair = '이가') {
  const [withB, withoutB] = pair === '은는' ? ['은', '는'] : pair === '을를' ? ['을', '를'] : pair === '으로' ? ['으로', '로'] : ['이', '가'];
  const w = String(word || '').trim();
  if (!w) return withB;
  const unit = /(fl oz|kg|ml|oz|lb|gal|ct|g|l)$/i.exec(w)?.[1]?.toLowerCase();
  let batchim = null;   // '' = none, 'ㄹ', or another final consonant
  if (unit && /\d\s*(fl oz|kg|ml|oz|lb|gal|ct|g|l)$/i.test(w)) batchim = UNIT_SOUND[unit] ?? null;
  else {
    const ch = w.slice(-1), code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) { const f = (code - 0xac00) % 28; batchim = f === 0 ? '' : f === 8 ? 'ㄹ' : 'x'; }
    else if (/[0-9]/.test(ch)) batchim = { 0: 'ㅇ', 1: 'ㄹ', 3: 'ㅁ', 6: 'ㄱ', 7: 'ㄹ', 8: 'ㄹ' }[ch] || '';
  }
  if (batchim === null) return `${withB}(${withoutB})`;
  if (pair === '으로') return batchim === '' || batchim === 'ㄹ' ? '로' : '으로';
  return batchim === '' ? withoutB : withB;
}

/** Price and pack size written anywhere in free text ("페리오 150g 5,900원, 잇몸용" → { price: 5900, sizeText: "150g" }). */
export function parseProductInfo(text = '') {
  const s = String(text || '');
  const pm = /([₩$¥€£])\s?(\d[\d,]*(?:\.\d+)?)/.exec(s) || /(\d[\d,]*(?:\.\d+)?)\s?(원|won|달러|dollars?|円|元|yen|yuan)(?![a-z])/i.exec(s);
  const raw = pm ? (/^[₩$¥€£]$/.test(pm[1]) ? pm[2] : pm[1]) : '';
  const price = Number(String(raw).replace(/,/g, '')) || null;
  const sm = /(\d+(?:\.\d+)?)\s?(kg|g|ml|mL|l|L|fl\.?\s?oz|oz|lb|개|매|입|롤|정|캡슐)(\s*[x×*]\s*\d+)?(\s*\d\s*\+\s*\d)?/i.exec(s);
  const sizeText = sm && measureSize(sm[0]) ? sm[0].trim() : '';
  return { price, sizeText };
}
