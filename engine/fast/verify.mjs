// Look deeper only when needed: open a few product pages directly (one plain HTTP GET each, no browser, no model) and read the
// price the shop itself states. Which pages are opened, when, and how a page is read: all here.
//
// The quick price search only reads what the search tool returned (titles, a quoted price); it never sees the page. That is
// enough most of the time. It is not when the offers disagree a lot, when a title names another size than the product, or when
// only one listing was found: then the top 2–3 candidate pages are opened (3 s each, in parallel, 1.5 MB at most) and read in
// this order — JSON-LD Product / Offer / AggregateOffer (price, currency, availability, variants), product / og price meta
// tags, and as a last resort the offer's quoted price text in the page text. A login page, a captcha or a Cloudflare challenge
// is never followed: that page stays as the search showed it.
//
// This file imports nothing of the engine: the shop rules and the wiring live in index.mjs.
import { resolveHost } from '../platform/index.mjs';

/** 4 for an IPv4 literal, 6 for an IPv6 one, else 0 (same answer as node:net isIP, without Node). */
export function isIP(a) {
  const s = String(a || '');
  if (/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(s)) return 4;
  if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return 0;
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/), v4 = tail ? isIP(tail[1]) === 4 : true, body = tail ? s.slice(0, -tail[1].length) + '0:0' : s;
  if (!v4 || (body.match(/::/g) || []).length > 1) return 0;
  const parts = body.split(':'), groups = parts.filter(x => x !== '').length;
  if (parts.some(x => x.length > 4)) return 0;
  return (body.includes('::') ? groups < 8 : groups === 8 && parts.length === 8) ? 6 : 0;
}

export const PAGE_MS = 3000, PAGE_BYTES = 1.5e6, VERIFY_MS = 3500, VERIFY_PAGES = 3, MAX_OPTIONS = 6;
export const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ---- sizes: capacity, volume, weight, count, screen ------------------------------------------------------------------------
const UNIT = [
  [/^tb$/i, 'storage', 1000], [/^gb$/i, 'storage', 1], [/^mb$/i, 'storage', .001],
  [/^(ml|㎖|cc)$/i, 'volume', 1], [/^(l|ℓ|리터)$/i, 'volume', 1000],
  [/^(kg|㎏|킬로)$/i, 'weight', 1000], [/^(g|그램)$/i, 'weight', 1], [/^mg$/i, 'weight', .001], [/^lbs?$/i, 'weight', 453.6], [/^oz$/i, 'weight', 28.35],
  [/^(개입|개|입|매|정|캡슐|포|롤|팩|병|캔|봉|구|ea|pcs?|ct|count|pack)$/i, 'count', 1],
  [/^(inch|인치|")$/i, 'inch', 1],
];
// Korean count units that also start other words are cut off there: 12개월 (months), 2구성 / 구매, 정품, 포인트.
const SIZE_RE = /(\d+(?:\.\d+)?)\s*(tb|gb|mb|ml|㎖|cc|리터|ℓ|kg|㎏|킬로|mg|lbs?|oz|g|그램|l|개입|개(?!월)|입|매|정(?![품도가])|캡슐|포(?![인장])|롤|팩|병|캔|봉|구(?![성매입간])|ea|pcs?|ct|count|pack|inch|인치|")(?![a-z])/gi;
// "× 24" counts only right after a size ("500ml x 24", "100g*3"): never a model name (Air Max 90, Insta360 X4, Xbox 360).
const TIMES_RE = /\d(?:\.\d+)?\s*(?:tb|gb|ml|㎖|cc|l|ℓ|kg|㎏|mg|g|lbs?|oz|개입|개|입|매|정|캡슐|포|롤|팩|병|캔|봉|ea|pcs?)\s*[x×*]\s*(\d{1,3})(?![\d.]|\s*(?:tb|gb|mb|ml|cc|kg|mg|g|l|oz|lb)(?![a-z]))/gi;
const WIRELESS = (n, unit) => unit === 'G' && /^(2\.4|3|4|5|6)$/.test(n);   // 5G, 2.4G: a network, not grams
/** Sizes named in a text, as { dim, value } in a base unit per dimension (GB, ml, g, count, inch). "500ml x 24" is 500 ml and 24. */
export function sizesOf(text) {
  const s = String(text || '').normalize('NFKC').replace(/,(?=\d{3})/g, ''), out = [];
  for (const m of s.matchAll(SIZE_RE)) { const u = !WIRELESS(m[1], m[2]) && UNIT.find(([re]) => re.test(m[2])); if (u) out.push({ dim: u[1], value: Math.round(Number(m[1]) * u[2] * 1000) / 1000 }); }
  for (const m of s.matchAll(TIMES_RE)) out.push({ dim: 'count', value: Number(m[1]) });
  return out.filter(x => x.value > 0);
}
const same = (a, b) => Math.abs(a - b) <= Math.max(a, b) * .03;   // 1 TB = 1000 GB (= 1024 GB within 3 %)
const dims = list => new Set(list.map(x => x.dim));
/** Both name a size of the same kind and no value agrees (1TB vs 2TB, 120g vs 150g). A text naming no size never conflicts. */
export function sizeConflict(a, b) {
  for (const d of dims(a)) { const A = a.filter(x => x.dim === d), B = b.filter(x => x.dim === d); if (B.length && !A.some(x => B.some(y => same(x.value, y.value)))) return true; }
  return false;
}
export const sizeMatch = (a, b) => a.some(x => b.some(y => x.dim === y.dim && same(x.value, y.value)));

// ---- options / variants -------------------------------------------------------------------------------------------------------
const STOP = new Set(['the', 'and', 'of', 'for', 'with', 'new', '정품', '무료배송', '국내정품', '공식', '단품', '옵션', '선택']);
const vwords = t => new Set(String(t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(w => w.length >= 2 && !STOP.has(w) && !/^\d+(\.\d+)?$/.test(w)));
/** The variant that is the identified product (its label text / size / model words), or null when none or several fit equally
 *  (several that cost the same: any of them). Variants of another size never fit. */
export function pickVariant(variants, want) {
  const W = sizesOf(want), ww = vwords(want);
  const scored = (variants || []).map(v => { const s = sizesOf(v.name); if (W.length && sizeConflict(s, W)) return { v, score: -1 };
    return { v, score: (W.length && sizeMatch(s, W) ? 3 : 0) + [...vwords(v.name)].filter(w => ww.has(w)).length }; });
  const best = Math.max(0, ...scored.map(x => x.score));
  if (best <= 0) return null;
  const top = scored.filter(x => x.score === best);
  return top.length === 1 || new Set(top.map(x => x.v.price)).size === 1 ? (top.find(x => x.v.availability !== 'out_of_stock') || top[0]).v : null;   // a buyable one first
}

// ---- reading a page -------------------------------------------------------------------------------------------------------
/** A price as a number: "289,000" / "289000.00" / "19,99" and "1.299,00" (a decimal comma, EU shops). */
const num = v => {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  let s = String(v ?? '').replace(/[^\d.,]/g, '');
  s = /,\d{1,2}$/.test(s) && !/\.\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(s); return s && Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v, n = 120) => typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/[\r\n\t<>"]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '';
/** schema.org availability (a URL or a bare word), og / product meta values, Korean shop words. */
export function availabilityOf(v) {
  const s = String(v || '');
  if (/OutOfStock|SoldOut|Discontinued|out[\s_-]?of[\s_-]?stock|^oos$|unavailable|not[\s_-]available|품절|판매\s*종료|판매중지/i.test(s)) return 'out_of_stock';
  if (/InStock|LimitedAvailability|OnlineOnly|InStoreOnly|PreOrder|PreSale|BackOrder|in[\s_-]?stock|available/i.test(s)) return 'in_stock';
  return 'unknown';
}
/** schema.org itemCondition (or a shop's own word): 'new', 'used' or ''. */
export const conditionOf = v => { const s = String(v || ''); return /Used|Refurbished|Damaged|중고|리퍼|pre-?owned/i.test(s) ? 'used' : /NewCondition|^new$|새상품|신품/i.test(s) ? 'new' : ''; };
const typesOf = n => [].concat(n?.['@type'] || []).map(t => String(t).replace(/^.*[/#]/, ''));
const isA = (n, re) => typesOf(n).some(t => re.test(t));
function collect(x, out = [], depth = 0) {
  if (!x || typeof x !== 'object' || depth > 6 || out.length > 200) return out;
  if (Array.isArray(x)) { for (const y of x) collect(y, out, depth + 1); return out; }
  out.push(x);
  for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item']) if (x[k]) collect(x[k], out, depth + 1);
  return out;
}
function offersOf(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 3) return [];
  if (Array.isArray(o)) return o.flatMap(x => offersOf(x, depth));
  const spec = [].concat(o.priceSpecification || [])[0] || {};
  if (isA(o, /^AggregateOffer$/)) {
    const cond = conditionOf(o.itemCondition);
    const sub = offersOf(o.offers, depth + 1).map(x => ({ ...x, currency: x.currency || String(o.priceCurrency || ''), availability: x.availability !== 'unknown' ? x.availability : availabilityOf(o.availability), ...(!x.condition && cond ? { condition: cond } : {}) }));
    if (sub.some(x => x.price)) return sub;
    return [{ name: '', price: num(o.lowPrice ?? o.price), currency: String(o.priceCurrency || ''), availability: availabilityOf(o.availability), aggregate: true, ...(cond ? { condition: cond } : {}) }];
  }
  return [{ name: clean(o.name || o.itemOffered?.name || ''), price: num(o.price ?? spec.price), currency: String(o.priceCurrency || spec.priceCurrency || ''), availability: availabilityOf(o.availability), ...(conditionOf(o.itemCondition) ? { condition: conditionOf(o.itemCondition) } : {}) }];
}
const variantName = p => clean([p.name, p.size, p.color, typeof p.sku === 'string' && !p.name ? p.sku : ''].filter(Boolean).join(' '));
function parseLd(text) {
  const s = String(text || '').replace(/^\s*(<!--|\/\/\s*<!\[CDATA\[)/, '').replace(/(-->|\/\/\s*\]\]>)\s*$/, '').trim();
  try { return JSON.parse(s); } catch { /* raw control characters inside strings */ }
  try { return JSON.parse(s.replace(/[\u0000-\u001f]+/g, ' ')); } catch { return null; }
}
/** JSON-LD: the page's Product (or ProductGroup / Book) with its offers and variants. */
export function readJsonLd(html) {
  const nodes = [];
  for (const m of String(html || '').matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) collect(parseLd(m[1]), nodes);
  const products = nodes.filter(n => isA(n, /^(Product|ProductGroup|IndividualProduct|ProductModel|Book)$/));
  const main = products.find(p => p.offers || p.hasVariant) || null;
  if (!main) { const bare = nodes.filter(n => isA(n, /^(Offer|AggregateOffer)$/)).flatMap(o => offersOf(o)); return bare.length ? summarize('', bare, []) : null; }
  const offers = offersOf(main.offers);
  const variants = [].concat(main.hasVariant || []).filter(v => v && typeof v === 'object').map(v => { const o = offersOf(v.offers); const live = o.find(x => x.price && x.availability !== 'out_of_stock') || o.find(x => x.price) || o[0] || {};
    return { name: variantName(v), price: live.price || null, currency: live.currency || '', availability: o.length && o.every(x => x.availability === 'out_of_stock') ? 'out_of_stock' : live.availability || 'unknown', ...(o.length && o.every(x => x.condition === 'used') ? { condition: 'used' } : {}) }; });
  return summarize(clean(main.name, 200), offers, variants);
}
function summarize(name, offers, variants) {
  // Several priced offers with names (or different prices) are the page's options when there is no hasVariant list.
  const named = offers.filter(o => o.price && !o.aggregate);
  // Offers without names are several sellers of one product (marketplace pages), not options: they give the price, not a choice.
  if (!variants.length && named.length >= 2 && named.every(o => o.name)) variants = named.map(o => ({ name: o.name, price: o.price, currency: o.currency, availability: o.availability }));
  // A page selling it new and used (a marketplace): the new offers give the price.
  const anyNew = [...offers, ...variants].some(o => o.price && o.condition !== 'used');
  const all = [...offers, ...variants].filter(o => o.price && (!anyNew || o.condition !== 'used')), buyable = all.filter(o => o.availability !== 'out_of_stock');
  const price = (buyable.length ? Math.min(...buyable.map(o => o.price)) : all.length ? Math.min(...all.map(o => o.price)) : null);
  const states = [...offers, ...variants].map(o => o.availability);
  const availability = states.includes('in_stock') ? 'in_stock' : states.length && states.every(s => s === 'out_of_stock') ? 'out_of_stock' : 'unknown';
  const currency = all.find(o => o.currency)?.currency || '';
  if (!price && availability === 'unknown') return null;
  // Used only when every priced offer says so (a marketplace page with new and used sellers sells it new).
  const conds = [...offers, ...variants].filter(o => o.price).map(o => o.condition || ''), condition = conds.length && conds.every(c => c === 'used') ? 'used' : '';
  return { name, price, currency: currency.toUpperCase(), availability, variants: variants.filter(v => v.price).slice(0, 20), source: 'jsonld', ...(condition ? { condition } : {}) };
}
const attrs = tag => { const a = {}; for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/g)) a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''; return a; };
/** og / product meta tags and microdata (itemprop price / priceCurrency / availability). */
export function readMeta(html) {
  const v = {};
  for (const m of String(html || '').matchAll(/<(?:meta|link|span|div|data)\b[^>]*\b(?:property|name|itemprop)\s*=[^>]*>/gi)) {
    const a = attrs(m[0]), k = String(a.property || a.name || a.itemprop || '').toLowerCase(), val = a.content ?? a.href ?? a.value;
    if (k && val != null && String(val).trim() && !(k in v)) v[k] = val;   // an empty tag does not hide a later one
  }
  const price = ['product:sale_price:amount', 'product:price:amount', 'og:price:amount', 'og:price', 'product:price', 'price'].map(k => num(v[k])).find(Boolean) || null;   // og:price: Aladin; a sale price of "0" falls through
  if (!price) return null;
  return { name: clean(v['og:title'] || '', 200), price, currency: String(v['product:sale_price:currency'] || v['product:price:currency'] || v['og:price:currency'] || v['pricecurrency'] || '').toUpperCase(),
    availability: availabilityOf(v['product:availability'] ?? v['og:availability'] ?? v['availability'] ?? ''), variants: [], source: 'meta', ...(conditionOf(v['product:condition'] ?? v['og:condition'] ?? v['itemcondition']) === 'used' ? { condition: 'used' } : {}) };
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#44': ',', '#x2c': ',', '#8361': '₩', '#x20a9': '₩' };
/** The page's visible text (scripts and styles removed), for the last-resort quote match. */
export const pageText = html => String(html || '').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&(#?\w+);/g, (m, e) => ENT[e.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim().slice(0, 400000);
/** A shop's "this product is no longer sold" page (11번가 answers a stopped product with a tiny alert page). Small pages only:
 *  a real product page may carry such words in a template. */
const GONE = /판매가?\s*(중지|종료)된\s*상품|존재하지\s*않는\s*상품|삭제된\s*상품|잘못된\s*상품\s*번호|no longer available|product (is )?not found/i;
/** Structured data first: JSON-LD, then meta tags; a small "no longer sold" page is out of stock. */
export const readProductPage = html => readJsonLd(html) || readMeta(html) || (String(html || '').length < 20000 && GONE.test(html) ? { name: '', price: null, currency: '', availability: 'out_of_stock', variants: [], source: 'gone' } : null);

// ---- one more step: a page without a price that points at the product's page ----------------------------------------------
export const MAX_HOPS = 2, HOP_MIN_MS = 400;
/** The registrable part of a host name ("www.11st.co.kr" and "m.11st.co.kr" → "11st.co.kr"; "shop.example.com" → "example.com"). */
export const siteOf = host => { const p = String(host || '').toLowerCase().replace(/\.+$/, '').split('.'); const n = p.length > 2 && p[p.length - 1].length === 2 && /^(co|or|ne|go|ac|re|pe|com|net|org|gov|edu)$/.test(p[p.length - 2]) ? 3 : 2; return p.slice(-n).join('.'); };
// Product / option pages by their path or query (11st /products/1, Kurly /goods/1, Kyobo /detail/S1, Amazon /dp/B0…, ?goodsNo=1…).
const PRODUCT_PATH = /\/(products?|goods|items?|detail|dp|gp\/product|prd|vp\/products)\/[^/?#]+|[?&](product_?id|prd_?no|goods_?no|item_?id|item_?no|pid|sku)=\w/i;
const LISTING = /\/(search|category|categories|list|brand|event|cart|login|member)(\/|\?|$|\.)|[?&](q|query|keyword|k)=/i;
const DETAIL_TEXT = /상세\s*(보기|정보)|자세히|구매하기|옵션\s*선택|view (product|details)|see (options|details)|choose options/i;
/** Where a price-less page points to the product itself: its canonical / og:url when that is another page of the same site, or
 *  else the same-site link with a product-like path whose text names the product best (at least 2 of its words, or a "상세보기"
 *  link with one). Never a search, category or login page; never another site. null: nowhere worth a step. */
export function nextHop(html, pageUrl, want = '') {
  let here; try { here = new URL(pageUrl); } catch { return null; }
  const site = siteOf(here.hostname), key = u => u.hostname.replace(/^(www|m)\./, '') + u.pathname.replace(/\/$/, '') + u.search;
  const target = href => { const u = safeUrl(String(href || '').replace(/&amp;/g, '&').trim(), here); return u && siteOf(u.hostname) === site && key(u) !== key(here) && u.pathname.length > 1 && !LISTING.test(u.pathname + u.search) ? u : null; };
  const s = String(html || '');
  for (const m of s.matchAll(/<(?:link|meta)\b[^>]*>/gi)) {
    const a = attrs(m[0]), href = String(a.rel || '').toLowerCase() === 'canonical' ? a.href : String(a.property || a.name || '').toLowerCase() === 'og:url' ? a.content : null;
    const u = href && target(href); if (u) return u.href;
  }
  const W = vwords(want); let best = null;
  for (const m of s.matchAll(/<a\b([^>]*)>([\s\S]{0,600}?)<\/a>/gi)) {
    const a = attrs(m[1]), u = a.href && !/^(javascript:|#|mailto:|tel:)/i.test(a.href) ? target(a.href) : null;
    if (!u || !PRODUCT_PATH.test(u.pathname + u.search)) continue;
    const label = clean(m[2], 300) + ' ' + clean(a.title || a['aria-label'] || '', 200), shared = [...vwords(label)].filter(w => W.has(w)).length;
    const score = shared + (DETAIL_TEXT.test(label) ? 1.5 : 0);
    if ((shared >= 2 || (shared >= 1 && DETAIL_TEXT.test(label))) && (!best || score > best.score)) best = { score, href: u.href };
  }
  return best?.href || null;
}
/** A product read on a page reached by a step must be about the offer (a canonical may lead to a list of other products): two
 *  shared words, or the one word of a one-word name. A brand alone ("삼성전자 세탁기" for a 삼성전자 SSD) is not enough; a page
 *  that names no product is read only when the offer has words to compare (its price is then checked against the offer's). */
export const aboutOffer = (product, title) => { if (!product) return false; const n = vwords(product.name), t = vwords(title); if (!t.size) return false; if (!n.size) return true; const shared = [...n].filter(w => t.has(w)).length; return shared >= 2 || (n.size === 1 && shared === 1); };

// ---- fetching a page ------------------------------------------------------------------------------------------------------
// A redirect to a login / captcha page. Words that also name products (robot vacuum, challenge cup) count only as a whole path segment.
const AWAY = /(^|[./_-])(login|logon|signin|sign-in|sign_in|sso|member\/login|nidlogin|captcha|bot-check|access[-_]?denied)([./_?=-]|$)|\/(auth|challenge|blocked|robot|verify|verification)(\/|\?|$)/i;
/** Loopback, private, link-local, CGNAT, multicast, unspecified (IPv4, IPv6, IPv4-mapped IPv6). */
export function privateIp(ip) {
  let a = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a); if (mapped) a = mapped[1];
  const nat64 = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);   // NAT64 (an IPv6-only network): the IPv4 address inside decides
  if (nat64) { const n = parseInt(nat64[1], 16) * 65536 + parseInt(nat64[2], 16); a = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }
  if (isIP(a) === 4) { const [p, q] = a.split('.').map(Number); return p === 0 || p === 10 || p === 127 || p >= 224 || (p === 100 && q >= 64 && q <= 127) || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 192 && q === 0) || (p === 198 && (q === 18 || q === 19)); }
  if (isIP(a) === 6) return a === '::' || a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || /^::ffff:/.test(a);
  return false;
}
/** Does a host name resolve only to public addresses? (A search result or a redirect must not reach this server's network.) A name
 *  that does not resolve passes: the fetch fails on it the same way. */
export async function publicHost(host) {
  try { const all = await resolveHost(String(host).replace(/\.+$/, '')); return !all.some(x => privateIp(x.address)); } catch { return true; }
}
const AWAY_HOST = /^(login|logins|signin|accounts?|auth|sso|nid|member|captcha)$/i;
/** https, a public host name (no IP literal, no localhost, default port), no credentials. */
export function safeUrl(u, baseUrl) {
  let x; try { x = new URL(u, baseUrl); } catch { return null; }
  const h = x.hostname.toLowerCase().replace(/\.+$/, '');   // "localhost." is localhost
  if (x.protocol !== 'https:' || x.username || x.password || (x.port && x.port !== '443') || !h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[') || /(^|\.)(localhost|local|internal|lan)$/.test(h)) return null;
  return x;
}
/** A bot wall instead of the page: Cloudflare's challenge, Akamai's Access Denied, a captcha. */
export function challenged(res, html = '') {
  if (res?.headers?.get?.('cf-mitigated') === 'challenge') return true;
  const head = String(html).slice(0, 30000);
  if (/<title>\s*(Just a moment|Attention Required|Access Denied|잠시만 기다리십시오|Security Check|Pardon Our Interruption)/i.test(head) || /_cf_chl_opt|cf-browser-verification|cf_chl_|captcha-delivery\.com/i.test(head)) return true;
  // A captcha widget alone is a wall only on a small page without product data (a product page may load one for its Q&A form).
  return String(html).length < 30000 && /g-recaptcha|hcaptcha\.com\/1\/api/i.test(head) && !/application\/ld\+json/i.test(head);
}
function charsetOf(type, bytes) {
  const c = /charset=["']?([\w-]+)/i.exec(type || '')?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 4096)))?.[1] || 'utf-8';
  try { return new TextDecoder(c.toLowerCase()); } catch { return new TextDecoder('utf-8'); }
}
export async function readCapped(res, max) {
  const rd = res.body?.getReader?.();
  if (!rd) { const b = new Uint8Array(await res.arrayBuffer()); return b.subarray(0, max); }
  const parts = []; let n = 0;
  try { for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (n >= max) break; } }
  finally { rd.cancel().catch(() => {}); }
  const out = new Uint8Array(Math.min(n, max)); let at = 0;
  for (const p of parts) { const take = p.subarray(0, out.length - at); out.set(take, at); at += take.length; if (at >= out.length) break; }
  return out;
}
/** One product page: { status: 'ok', html, url } or why not (blocked, login, challenge, http_<n>, not_html, error). Follows at
 *  most 3 redirects itself and never one to a login / captcha page. */
export async function fetchPage(url, { fetchImpl = fetch, signal, ms = PAGE_MS, max = PAGE_BYTES, lang = 'ko-KR,ko;q=0.9,en;q=0.8', resolve = publicHost } = {}) {
  let u = safeUrl(url); if (!u) return { status: 'blocked' };
  const limit = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ms)]);
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (resolve) { const pub = await Promise.race([resolve(u.hostname), new Promise((_, rej) => { if (limit.aborted) rej(limit.reason); limit.addEventListener('abort', () => rej(limit.reason), { once: true }); })]); if (!pub) return { status: 'blocked' }; }   // every hop: a redirect may point inside
      const res = await fetchImpl(u.href, { method: 'GET', redirect: 'manual', signal: limit, headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': lang, 'cache-control': 'no-cache', 'upgrade-insecure-requests': '1' } });
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel?.().catch(() => {});
        const raw = res.headers.get('location'); if (!raw) return { status: 'blocked' };   // 304 / a redirect to nowhere
        let loc; try { loc = new URL(raw, u); if (loc.protocol === 'http:') loc.protocol = 'https:'; } catch { return { status: 'blocked' }; }   // m.11st redirects to http://
        const next = safeUrl(loc.href);
        if (!next) return { status: 'blocked' };
        if (AWAY.test(next.pathname + next.search) || AWAY_HOST.test(next.hostname.split('.')[0])) return { status: 'login' };
        u = next; continue;
      }
      if (challenged(res)) { res.body?.cancel?.().catch(() => {}); return { status: 'challenge' }; }
      if (!res.ok) { res.body?.cancel?.().catch(() => {}); return { status: 'http_' + res.status }; }
      const type = res.headers.get('content-type') || '';
      if (type && !/html|xml/i.test(type)) { res.body?.cancel?.().catch(() => {}); return { status: 'not_html' }; }
      const bytes = await readCapped(res, max), html = charsetOf(type, bytes).decode(bytes);
      if (challenged(res, html)) return { status: 'challenge' };
      return { status: 'ok', html, url: u.href };
    }
    return { status: 'login' };   // a redirect loop is how some shops send a bot to a wall
  } catch (e) { return { status: limit.aborted && !signal?.aborted ? 'timeout' : 'error' }; }
}

// ---- judging an offer by its page -----------------------------------------------------------------------------------------
const close = (a, b) => Math.abs(a - b) <= Math.max(1, b * .005);
/** What the page says about one offer. page: { status, product, text } (readProductPage + pageText of a fetched page).
 *  outcome: confirmed (same price) · corrected (the page's price) · dropped (out of stock, or a page of another size) ·
 *  unsure (several options, none or several match: kept with optionUnsure + options for the shopper to choose) · unknown. */
export function judgeOffer(offer, page, { want = '', currency = 'KRW', minPrice = 0, round = n => n } = {}) {
  if (!page || page.status !== 'ok') return { offer, outcome: 'unknown' };
  const p = page.product, ok = n => n && n >= minPrice;
  if (p && p.currency && p.currency !== currency) return { offer, outcome: 'unknown' };   // another currency: neither its price nor the quote text
  if (p) {
    const W = sizesOf(want), variants = p.variants.filter(v => ok(v.price) && (!v.currency || v.currency.toUpperCase() === currency));
    const priced = (price, extra = {}) => { const n = round(price); return close(n, offer.price) ? { offer: { ...offer, verified: true, ...extra }, outcome: 'confirmed' } : { offer: { ...offer, price: n, priceWas: offer.price, verified: true, ...extra }, outcome: 'corrected' }; };
    if (variants.length) {
      // Options: only buyable ones of the product's size count. None left → this page does not sell it (sold out / another size).
      const differ = list => new Set(list.map(v => v.price)).size > 1, named = v => v.name ? { option: v.name.slice(0, 60) } : {};
      const fit = variants.filter(x => x.availability !== 'out_of_stock' && !(W.length && sizeConflict(sizesOf(x.name), W)));
      if (!fit.length) return { offer: null, outcome: 'dropped' };
      const v = pickVariant(fit, want);
      if (v && (differ(variants) || W.length)) return priced(v.price, named(v));
      if (fit.length === 1 && (differ(variants) || W.length || fit.length < variants.length)) return priced(fit[0].price, named(fit[0]));
      if (differ(fit)) return { offer: { ...offer, optionUnsure: true, options: fit.slice(0, MAX_OPTIONS).map(x => ({ name: x.name.slice(0, 60), price: round(x.price) })) }, outcome: 'unsure' };
      return priced(fit[0].price);   // every option that fits costs the same
    }
    if (p.availability === 'out_of_stock') return { offer: null, outcome: 'dropped' };
    if (W.length && p.name && sizeConflict(sizesOf(p.name), W)) return { offer: null, outcome: 'dropped' };   // the page sells another size
    if (ok(p.price)) return priced(p.price);
  }
  // Last resort: the quoted price text is on the page.
  const q = String(offer.quote || '').replace(/\s+/g, '');
  if (q && /\d/.test(q) && page.text && page.text.replace(/\s+/g, '').includes(q)) return { offer: { ...offer, verified: true }, outcome: 'confirmed' };
  return { offer, outcome: 'unknown' };
}

/** Is a closer look needed? '' (no), 'few' (fewer than 2 listings), 'size' (a title names another size than the product),
 *  'spread' (an exact product whose prices differ by more than 1.8×). */
export function verifyReason(offers, { exact = false, want = '' } = {}) {
  const list = (offers || []).filter(o => o && o.condition !== 'used' && o.price > 0);
  if (!list.length) return '';
  if (list.length < 2) return 'few';
  const W = sizesOf(want);
  if (W.length && list.some(o => sizeConflict(sizesOf(o.title), W))) return 'size';
  if (exact) { const p = list.map(o => o.price); if (Math.max(...p) / Math.min(...p) > 1.8) return 'spread'; }
  return '';
}
/** Pages worth opening first: a title of another size, then the prices farthest from the median (the extremes), then the cheapest. */
export function rankForVerify(offers, want = '') {
  const W = sizesOf(want), p = offers.map(o => o.price).sort((a, b) => a - b), med = p[p.length >> 1] || 1;
  return offers.map(o => ({ o, s: (W.length && sizeConflict(sizesOf(o.title), W) ? 100 : 0) + Math.abs(Math.log(o.price / med)) * 10 })).sort((a, b) => b.s - a.s || a.o.price - b.o.price).map(x => x.o);
}
