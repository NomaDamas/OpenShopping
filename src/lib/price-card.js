import { unitPrice, isFreshItem, formatPrice } from './units.js';
import { t, numberFormat, getLang } from './i18n.js';
import { SUPPORTED_CURRENCIES, ZERO_DECIMAL } from '../../server/markets.mjs';
export const amount = (value, currency) => Number.isFinite(value) && SUPPORTED_CURRENCIES.has(currency)
  ? new Intl.NumberFormat(numberFormat(), {style:'currency', currency, currencyDisplay:'narrowSymbol', maximumFractionDigits: ZERO_DECIMAL.has(currency)?0:2}).format(value) : '';   // "$12.99", never "US$12.99"
export function priceRange(min, max, currency) {
  if (!(min > 0) || !(max >= min)) return '';
  if (currency !== 'KRW') return min === max ? amount(min, currency) : amount(min, currency) + ' ~ ' + amount(max, currency);
  const step = max >= 100000 ? 10000 : max >= 10000 ? 1000 : 100, lo = Math.max(step, Math.floor(min / step) * step), hi = Math.ceil(max / step) * step;
  return lo === hi ? amount(lo, currency) : amount(lo, currency) + ' ~ ' + amount(hi, currency);
}
// Returns short display strings only: a price, one line of basis, and a type label.
export function summarizeCard(result) {
  const e=result?.estimate;
  // Tier 3: unit market price (food etc.): no model, price per kg / piece
  if(result?.pricingMode==='market_unit'&&e?.unit){
    const price=amount(e.median,e.currency), region=e.region&&e.region!=='전국'?e.region:t('price.region.all');
    return {price:price+' / '+e.unit,basis:region+' · '+t('price.sources',{n:e.sampleCount}),type:t('price.market'),label:t('price.unitLabel',{p:price,u:e.unit,r:region})};
  }
  // Tier 2: model unknown: the price range of comparable listings
  if(result?.pricingMode==='type_estimate'&&e){
    const price=t('price.approx',{p:priceRange(e.min??e.mean,e.max??e.mean,e.currency)});
    return {price,basis:'',type:t('price.estimate'),label:t('price.estLabel',{p:price})};   // no "range of N similar listings" wording
  }
  if(result?.status==='followup_required') return {price:t('price.askModel'),basis:t('price.askModelBasis'),type:t('price.hold')};
  const lo = typeof result?.lowest==='string'?result.offers?.find(o=>o.id===result.lowest||o.url===result.lowest):result?.lowest;
  const price=amount(lo?.comparePrice??lo?.price,lo?.compareCurrency??lo?.currency);
  if(price) {
    const n=result.representative?.sampleCount??result.offers.length;
    // a used price (asked for: "중고", #94) says so — it is never shown as if it were the new price
    const basis=(result.representative?.condition==='used'?t('detail.used')+' · ':'')+(n===1?t('price.single'):t('price.compare',{n}))+' · '+(result.representative?.basis==='delivered'?t('price.delivered'):t('price.item'));
    return {price,basis,type:t('price.verified'),label:price+' · '+basis};
  }
  return {price:t('price.none'), basis:t('price.none'),type:t('price.none')};
}
// Short country names for one-line messages ("한국이 더 싸요", not "대한민국이…"); others come from Intl.
const SHORT = { ko: { KR: '한국', HK: '홍콩', MO: '마카오', TW: '대만', US: '미국', GB: '영국' }, zh: { KR: '韩国', HK: '香港', MO: '澳门', TW: '台湾' }, en: { KR: 'Korea', US: 'the US', GB: 'the UK' } };
export function countryName(code, lang = getLang()) {
  if (!code) return '';
  if (code === 'EU') return t('region.EU');
  if (SHORT[lang]?.[code]) return SHORT[lang][code];
  try { return new Intl.DisplayNames([lang === 'ko' ? 'ko' : lang === 'zh' ? 'zh' : 'en'], { type: 'region' }).of(code) || code; } catch { return code; }
}
// Currency names for "원화로도 볼까요?" / "Also show prices in won?" / "也显示韩元价格吗？".
const MONEY = { ko: { KRW: '원화', USD: '달러', JPY: '엔화', CNY: '위안화', EUR: '유로', GBP: '파운드', CAD: '캐나다 달러', AUD: '호주 달러', TWD: '대만 달러', HKD: '홍콩 달러', SGD: '싱가포르 달러', THB: '바트', VND: '동' },
  en: { KRW: 'won', USD: 'dollars', JPY: 'yen', CNY: 'yuan', EUR: 'euros', GBP: 'pounds', CAD: 'Canadian dollars', AUD: 'Australian dollars' },
  zh: { KRW: '韩元', USD: '美元', JPY: '日元', CNY: '人民币', EUR: '欧元', GBP: '英镑', CAD: '加元', AUD: '澳元', TWD: '新台币', HKD: '港币', SGD: '新加坡元', THB: '泰铢' } };
export function currencyName(code, lang = getLang()) {
  if (MONEY[lang]?.[code]) return MONEY[lang][code];
  try { return new Intl.DisplayNames([lang === 'ko' ? 'ko' : lang === 'zh' ? 'zh' : 'en'], { type: 'currency' }).of(code) || code; } catch { return code; }
}
const lastHangul = w => { const c = String(w || '').trim().slice(-1).charCodeAt(0); return c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 : -1; };
/** Korean particles by the last syllable: 한국이 / 캐나다가, 원화로 / 달러로 (ㄹ) / 엔으로. */
export const subjectParticle = w => lastHangul(w) === 0 ? '가' : '이';
export const toParticle = w => { const b = lastHangul(w); return b <= 0 || b === 8 ? '로' : '으로'; };

// ── home-currency conversion (src/lib/country.js decides when; the numbers come from the ECB table, never from a model) ──
let converter = () => null;
/** The app injects country.toHome: (value, currency) → { value, currency } | null. Tests and the server have none. */
export function setConverter(fn) { converter = typeof fn === 'function' ? fn : () => null; }
/** "≈ ₩13,500" for a price in another currency when conversion is on, else ''. */
/** A converted amount that cannot be mistaken for the original: ¥ (JPY) vs CN¥, $ (USD) vs CA$. */
export const amountBeside = (value, currency, from) => { const sym = c => amount(1, c).replace(/[\d.,\s]/g, ''); if (sym(currency) !== sym(from)) return amount(value, currency);
  const fmt = display => new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: display, maximumFractionDigits: ZERO_DECIMAL.has(currency) ? 0 : 2 }).format(value);
  try { const s = fmt('symbol'); return s.replace(/[\d.,\s]/g, '') !== sym(from) ? s : fmt('code'); } catch { return amount(value, currency) + ' ' + currency; } };   // $ vs $ → USD 10.00
export function homeOf(value, currency) { const r = converter(value, currency); return r ? '≈ ' + amountBeside(r.value, r.currency, currency) : ''; }
const escapeRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SUFFIX = { JPY: ['円', '엔'], CNY: ['元', '위안'], KRW: ['원'], THB: ['บาท', '바트'], TWD: ['元'], VND: ['₫', 'đ'] };
/** The amounts printed in a price text ("¥1,480", "1,480円", "¥1,000 ~ ¥2,000"), read in code. */
export function amountsIn(text, currency) {
  if (!text || !currency) return [];
  const syms = [...new Set([formatPrice(1, currency).replace(/[\d.,\s]/g, ''), amount(1, currency).replace(/[\d.,\s]/g, ''), currency].filter(Boolean))].sort((a, b) => b.length - a.length).map(escapeRe);
  const suf = (SUFFIX[currency] || []).concat(currency).map(escapeRe), num = '(\\d[\\d,]*(?:\\.\\d+)?)';
  const re = new RegExp(`(?:${syms.join('|')})\\s?${num}|${num}\\s?(?:${suf.join('|')})`, 'g');
  const out = [];
  for (const m of String(text).matchAll(re)) {
    out.push(Number((m[1] || m[2]).replace(/,/g, '')));
    const tail = /^\s*[~–-]\s*(\d[\d,]*(?:\.\d+)?)(?![\d,.]*\s*[^\s\d~–-])/.exec(String(text).slice(m.index + m[0].length));   // "¥1,000~2,000": the upper end without a symbol
    if (tail) out.push(Number(tail[1].replace(/,/g, '')));
  }
  return out.filter(n => n > 0);
}
/** A price text with its home-currency value appended in code: "¥1,480" → "¥1,480 ≈ ₩13,500" (ranges convert both ends). */
export function dualText(text, currency) {
  if (!text || String(text).includes('≈')) return text || '';
  const conv = amountsIn(text, currency).slice(0, 2).map(n => converter(n, currency)).filter(Boolean);
  return conv.length ? text + ' ≈ ' + conv.map(r => amountBeside(r.value, r.currency, currency)).join(' ~ ') : text;
}

// ── "한국이랑 비교해줘": the residence country's price for the same product ──
const DIRECT = /해외\s*직구|직구|구매\s*대행|해외\s*배송|overseas|international\s*shipping|import(?:ed)?\b|global\s*(?:edition|version|shipping)|海外|直邮|代购/i;
const DIRECT_SHOPS = /(^|\.)(aliexpress|temu|shein|wish)\./i, US_SHOPS = /(^|\.)(amazon\.com|ebay\.com|iherb\.com)$/i;
/** A listing shipped from abroad (direct import / overseas shipping), shown with its own label. */
export const isDirectImport = (o, homeCurrency, residence = '') => { const m = String(o?.merchant || '').replace(/^www\./, ''); return Boolean(o && ((o.currency && homeCurrency && o.currency !== homeCurrency) || DIRECT.test(o.title || '') || DIRECT_SHOPS.test(m) || (residence !== 'US' && US_SHOPS.test(m)))); };
// delivered: finalizeMarket put the shipping into comparePrice for every offer (basis 'delivered'); otherwise add an offer's own
// known shipping (in the compared currency), so a price labelled "shipping included" always includes it.
const priceIn = (o, delivered = false) => { const cp = o.comparePrice ?? o.price; return delivered || !Number.isFinite(o.shipping) || !(o.price > 0) ? cp : cp + o.shipping * cp / o.price; };
const curIn = o => o.compareCurrency ?? o.currency;
/**
 * The home-country comparison for one card. local: the card's research (current country); home: the research in the residence
 * country for the same product. Only an exact-model answer naming the same product gives a price; otherwise status 'none'.
 * convert(value, from, to) is the code conversion (country.js convertWith + ECB table). A verdict only for a gap of 10 % or more.
 */
export function homeCompare(local, home, { residence, residenceCurrency, convert, sameProduct = () => true } = {}) {
  if (!home) return null;
  const name = r => r?.identity?.model ? [r.identity.brand, r.identity.model].filter(Boolean).join(' ') : r?.candidates?.[0]?.name || '';
  if (home.pricingMode !== 'exact_model' || !sameProduct(name(local), name(home))) return { status: 'none' };
  const delivered = home.representative?.basis === 'delivered', pin = o => priceIn(o, delivered);
  const offers = (home.offers || []).filter(o => o.availability !== 'sold_out' && o.condition !== 'used' && pin(o) > 0 && curIn(o) === residenceCurrency);
  const cheapest = list => list.sort((a, b) => pin(a) - pin(b))[0] || null;
  const domestic = cheapest(offers.filter(o => !isDirectImport(o, residenceCurrency, residence))), direct = cheapest(offers.filter(o => isDirectImport(o, residenceCurrency, residence)));
  const best = domestic || direct;
  if (!best) return { status: 'none' };
  const lo = typeof local?.lowest === 'string' ? local.offers?.find(o => o.id === local.lowest || o.url === local.lowest) : null;
  const here = lo ? convert?.(lo.comparePrice ?? lo.price, curIn(lo), residenceCurrency) : null, there = pin(best);   // here: the price the card shows
  let verdict = null;
  if (here > 0) { const pct = Math.round(Math.abs(there - here) / Math.max(there, here) * 100); if (pct >= 10) verdict = { kind: here < there ? 'here' : 'home', pct }; }
  const pack = o => o && { price: pin(o), currency: residenceCurrency, merchant: String(o.merchant || '').replace(/^www\./, ''), url: o.url, shippingKnown: Number.isFinite(o.shipping) };
  return { status: 'found', residence, best: pack(best), bestIsDirect: !domestic, direct: domestic && direct && pin(direct) < pin(domestic) ? pack(direct) : null, here, verdict };
}
export function spatialHandoff(title,label,template) {
  if(!title||!label) return null;
  const q = new URLSearchParams({name:Array.from(title).slice(0,120).join(''),label:Array.from(label).slice(0,120).join('')});
  if(template){
    const pts=template.pts.map(([dx,dy,r,g,b])=>[+dx.toFixed(3),+dy.toFixed(3),r,g,b]);
    const token=btoa(JSON.stringify({v:1,aspect:+template.aspect.toFixed(4),height:+template.height.toFixed(4),pts})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    q.set('sig',token);
  }
  return 'howmuch-ar://place?'+q.toString().replaceAll('+','%20');
}

/** Lightweight client-side unit-price label (g, kg, lb, oz, ml, L) for instant offline sticker cards. */
let unitDefaults = () => ({});
/** The app injects the shopper's country/units (unit-prefs.js); tests and the server keep the Korean metric default. */
export function setUnitDefaults(fn) { unitDefaults = typeof fn === 'function' ? fn : () => ({}); }
/** "10g당 242원" / "$0.31/oz" — from the shared unit engine, so cards and compare verdicts never disagree. */
export function unitLabelOf(price, sizeText, opts) {
  const o = opts || unitDefaults();
  return unitPrice(price, sizeText, { ...o, fresh: o.fresh ?? isFreshItem(sizeText) })?.label || '';
}
