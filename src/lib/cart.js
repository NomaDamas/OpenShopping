// The cart (issue #101, phase 1): the exact product, the option, the seller, the quantity and the real total — then the
// shopper buys on each shop's own page. No payment, no login, no card data anywhere; kept on this device only (localStorage).
//
//  - A line keeps the product (name, identity key), the option chosen on the card (tap / voice / automatic), the trusted sellers
//    of THAT option (cheapest first, at most 6) and which one is picked (the cheapest by default; the shopper can switch).
//    Trusted: an https product page in the shopping country's money, not sold out, not used, not a comparison site.
//  - Totals: item price × quantity, plus the seller's shipping when the page states it (shown "not shown" otherwise, never
//    guessed). One shipping fee per shop order (the largest of its lines). Grand total per currency.
//  - "Cheaper together": when one shop sells every line, what buying everything there would save (only when every shipping
//    fee involved is known).
//  - Before checkout a line older than 30 minutes is checked again (the caller fetches offers; recheck() says what changed:
//    price, shipping, stock, option).
// Pure helpers + a small store (tested in cart.test.mjs); the sheet is src/Cart.jsx, the wiring src/main.jsx.
import { optionsOf, sameOption } from './options.js';
import { isComparisonSite } from './shops.js';

export const CART_KEY = 'howmuch-cart', FRESH_MS = 30 * 60 * 1000, MAX_LINES = 30, MAX_QTY = 99, MAX_SELLERS = 6;

const hostOf = u => { try { return new URL(String(u)).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const money = n => Math.round(Number(n) * 100) / 100;
const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const text = (v, n) => typeof v === 'string' ? v.replace(/[\r\n<>]+/g, ' ').trim().slice(0, n) : '';
/** The shop a seller row belongs to (the page's host): lines are grouped and checked out per shop. */
export const shopOf = s => hostOf(s?.url) || String(s?.merchant || '').toLowerCase().replace(/^www\./, '');

/** A raw offer as a cart seller for option `optName` (''/null: no option), or null when it is not a trusted offer of it.
 *  An offer listing options gives that option's price; an offer naming another option, or listing options without a pick,
 *  is not this exact item. */
export function sellerFor(offer, optName, currency) {
  if (!offer || typeof offer !== 'object') return null;
  let u; try { u = new URL(String(offer.url || '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const price = Number(offer.price);
  if (!(price > 0) || !Number.isFinite(price) || offer.currency !== currency) return null;
  if (offer.availability === 'sold_out' || offer.condition === 'used' || isComparisonSite(offer.merchant || u.hostname) || isComparisonSite(u.hostname)) return null;
  const opts = optionsOf(offer), named = text(offer.option, 60);
  let p = price, option = named;
  if (optName) {
    if (opts.length) { const hit = opts.find(x => sameOption(x.name, optName)); if (!hit) return null; p = hit.price; option = hit.name; }
    else if (named) { if (!sameOption(named, optName)) return null; }
    else return null;   // which option this page priced is unknown
  } else if (opts.length) return null;   // price depends on an option nobody chose
  return { url: u.href, merchant: u.hostname, ...(text(offer.seller, 40) ? { seller: text(offer.seller, 40) } : {}), title: text(offer.title, 160), price: money(p), shipping: num(offer.shipping), currency, option };
}
const delivered = s => s.price + (s.shipping ?? 0);
/** Trusted sellers of the option, one per page, cheapest (with known shipping) first. */
export function sellersFor(offers, optName, currency) {
  const out = [];
  for (const o of Array.isArray(offers) ? offers : []) { const s = sellerFor(o, optName, currency); if (s && !out.some(x => x.url === s.url)) out.push(s); }
  return out.sort((a, b) => delivered(a) - delivered(b)).slice(0, MAX_SELLERS);
}

let seq = 0;
const newId = now => 'l' + now.toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);
/** A cart line for a product, or { error: 'option' | 'seller' }. option: the chosen option's name ('' when the product has none). */
export function buildLine({ key = '', name = '', option = '', offers = [], currency = '', now = Date.now(), source = 'card' } = {}) {
  const sellers = sellersFor(offers, option, currency);
  if (!sellers.length) return { error: 'seller' };
  return { id: newId(now), key: text(key, 120), name: text(name, 120) || sellers[0].title, option: text(option, 60), sellers, pick: sellers[0].url, qty: 1, currency, addedAt: now, checkedAt: now, source, bought: false };
}

// ── Views ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const pickedSeller = line => line.sellers.find(s => s.url === line.pick) || line.sellers[0];
/** One line: its seller, unit price, shipping (null: not shown), items total and total with that seller's shipping. */
export function lineView(line) {
  const seller = pickedSeller(line), items = money(seller.price * line.qty);
  return { line, seller, shop: shopOf(seller), unit: seller.price, shipping: seller.shipping, items, total: money(items + (seller.shipping ?? 0)), currency: line.currency };
}
const openLines = state => (state?.lines || []).filter(l => !l.bought);
/** Open lines grouped by shop (first-added order): per shop items, one shipping fee (the largest; null when none is shown),
 *  whether every line's shipping is known, subtotal. Totals per currency. count: pieces in the cart. */
export function cartView(state) {
  const shops = [];
  for (const l of openLines(state)) {
    const v = lineView(l), k = v.shop + '|' + v.currency;
    let g = shops.find(x => x.key === k);
    if (!g) shops.push(g = { key: k, shop: v.shop, merchant: v.seller.merchant, currency: v.currency, lines: [] });
    g.lines.push(v);
  }
  const totals = {};
  let unknown = false;
  for (const g of shops) {
    const known = g.lines.map(v => v.shipping).filter(x => x != null);
    g.items = money(g.lines.reduce((s, v) => s + v.items, 0));
    g.shipping = known.length ? Math.max(...known) : null;
    g.shippingKnown = known.length === g.lines.length;
    g.subtotal = money(g.items + (g.shipping ?? 0));
    if (!g.shippingKnown) unknown = true;
    totals[g.currency] = money((totals[g.currency] || 0) + g.subtotal);
  }
  const lines = openLines(state);
  return { shops, totals, shippingUnknown: unknown, count: lines.reduce((s, l) => s + l.qty, 0), lines: lines.length, bought: (state?.lines || []).filter(l => l.bought) };
}
/** "Buy everything at ○○": a shop (not the only one used now) that sells every open line, and what that saves with shipping
 *  (one fee there instead of one per shop). Only when every shipping fee involved is known and it saves something.
 *  { shop, merchant, saving, shippingSaving, currency } | null */
export function togetherHint(state) {
  const view = cartView(state), lines = openLines(state);
  if (lines.length < 2 || view.shops.length < 2 || Object.keys(view.totals).length !== 1 || view.shippingUnknown) return null;
  const currency = lines[0].currency, now = view.totals[currency], nowShip = view.shops.reduce((s, g) => s + (g.shipping ?? 0), 0);
  let best = null;
  const candidates = [...new Set(lines.flatMap(l => l.sellers.map(shopOf)))];
  for (const shop of candidates) {
    const picks = lines.map(l => l.sellers.find(s => shopOf(s) === shop));
    if (picks.some(s => !s || s.shipping == null)) continue;
    const ship = Math.max(...picks.map(s => s.shipping)), total = money(picks.reduce((s, p, i) => s + p.price * lines[i].qty, 0) + ship);
    const saving = money(now - total);
    if (saving > 0 && (!best || saving > best.saving)) best = { shop, merchant: picks[0].merchant, saving, shippingSaving: money(nowShip - ship), priceSame: money(total - ship) === money(now - nowShip), currency };
  }
  return best;
}

// ── Funnel events (PostHog, docs/ANALYTICS.md): shops and money only — never the product's page, the shopper or a key ────
const totalProps = totals => { const cur = Object.keys(totals || {}); return cur.length === 1 ? { total: totals[cur[0]], currency: cur[0] } : { totals: { ...totals } }; };
/** cart_add: the shop the line will be bought from (the picked seller's host) and its unit price. */
export const cartAddEvent = (line, source) => { const s = pickedSeller(line); return { source, shop: shopOf(s), price: s.price, currency: line.currency, has_option: Boolean(line.option) }; };
/** checkout_start ("구매하러 가기"): pieces, lines, how many shops and which, the grand total. */
export const checkoutStartEvent = view => ({ items: view.count, lines: view.lines, shops: view.shops.length, shop_list: [...new Set(view.shops.map(g => g.shop))], ...totalProps(view.totals), shipping_unknown: view.shippingUnknown });
/** checkout_shop_open / purchase_marked: one shop group of the checkout and that shop's total (items + its shipping). */
export const shopEvent = g => ({ shop: g.shop, total: g.subtotal, currency: g.currency, lines: g.lines.length, items: g.lines.reduce((s, v) => s + v.line.qty, 0), shipping_known: g.shippingKnown });

// ── Changes ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const clampQty = n => Math.max(1, Math.min(MAX_QTY, Math.round(Number(n)) || 1));
const sameLine = (a, b) => !a.bought && !b.bought && a.currency === b.currency && (a.key && b.key ? a.key === b.key : a.name === b.name) && (a.option ? sameOption(a.option, b.option) : !b.option);
/** Adds a line; the same product and option already in the cart gets one more piece (and the newer sellers). */
export function addLine(state, line) {
  const lines = state?.lines || [], i = lines.findIndex(l => sameLine(l, line));
  if (i >= 0) {
    const old = lines[i], keep = line.sellers.some(s => s.url === old.pick) ? old.pick : line.pick;
    return { lines: lines.map((l, j) => j === i ? { ...line, id: old.id, pick: keep, qty: clampQty(old.qty + line.qty), addedAt: old.addedAt, source: old.source } : l) };
  }
  return { lines: [...lines, line].slice(-MAX_LINES) };
}
const edit = (state, id, fn) => ({ lines: (state?.lines || []).map(l => l.id === id ? fn(l) : l) });
export const removeLine = (state, id) => ({ lines: (state?.lines || []).filter(l => l.id !== id) });
export const setQty = (state, id, qty) => edit(state, id, l => ({ ...l, qty: clampQty(qty) }));
export const switchSeller = (state, id, url) => edit(state, id, l => l.sellers.some(s => s.url === url) ? { ...l, pick: url } : l);
/** Every open line to its seller at `shop` (the "buy everything there" hint). */
export const switchAllTo = (state, shop) => ({ lines: (state?.lines || []).map(l => { const s = !l.bought && l.sellers.find(x => shopOf(x) === shop); return s ? { ...l, pick: s.url } : l; }) });
export const markBought = (state, ids, now = Date.now()) => ({ lines: (state?.lines || []).map(l => ids.includes(l.id) ? { ...l, bought: true, boughtAt: now } : l) });
export const clearBought = state => ({ lines: (state?.lines || []).filter(l => !l.bought) });
export const needsRecheck = (line, now = Date.now()) => !line.bought && !(now - (line.checkedAt || 0) < FRESH_MS);

/** A line checked again against fresh offers for the same product. The picked seller is found by its page (else the same shop);
 *  -> { line, changes: [{kind:'price'|'shipping'|'stock'|'option'|'unchecked', ...}] }. Sold out / option gone: the line moves
 *  to the cheapest other seller still selling that option in this answer (said in the change), or stays, marked unavailable.
 *  Sellers the answer shows sold out / without the option leave the line's list. Not in the answer (or a failed search):
 *  nothing changes and the line stays old, so it is checked again next time. */
export function recheck(line, offers, now = Date.now()) {
  const old = pickedSeller(line), shop = shopOf(old), list = (Array.isArray(offers) ? offers : []).filter(o => o && typeof o === 'object');
  const sameRaw = list.find(o => o.url === old.url) || list.find(o => shopOf(o) === shop && (!old.seller || o.seller === old.seller));
  if (!sameRaw || sameRaw.currency !== line.currency) return { line, changes: [{ kind: 'unchecked', name: line.name, merchant: old.merchant }] };   // not in the answer, or priced in another money
  const fresh = [];   // every trusted seller of the option in the answer (not cut to MAX_SELLERS before the picked one is found)
  for (const o of list) { const x = sellerFor(o, line.option, line.currency); if (x && !fresh.some(f => f.url === x.url)) fresh.push(x); }
  const mentioned = new Set(list.map(o => { try { return new URL(String(o.url)).href; } catch { return String(o.url || ''); } }));
  const kept = line.sellers.filter(s => !mentioned.has(s.url) && !fresh.some(f => f.url === s.url));   // not in this answer: kept as they were
  const changes = [], here = sellerFor(sameRaw, line.option, line.currency);
  let pick = old.url, gone = false;
  if (sameRaw.availability === 'sold_out' || (!here && !line.option)) { changes.push({ kind: 'stock', name: line.name, merchant: old.merchant }); gone = true; }
  else if (!here) { changes.push({ kind: 'option', name: line.name, merchant: old.merchant, option: line.option }); gone = true; }
  else {
    pick = here.url;
    if (here.price !== old.price) changes.push({ kind: 'price', name: line.name, merchant: old.merchant, before: old.price, after: here.price, currency: line.currency });
    if (here.shipping != null && here.shipping !== old.shipping) changes.push({ kind: 'shipping', name: line.name, merchant: old.merchant, before: old.shipping, after: here.shipping, currency: line.currency });
  }
  let pool = [...fresh, ...kept].filter(s => !gone || (s.url !== old.url && s.url !== sameRaw.url)).sort((a, b) => delivered(a) - delivered(b));
  let unavailable = false;
  if (gone) {
    // the cheapest other seller this answer confirms, else one from before that the answer did not mention (never one it shows sold out)
    const other = list => list.filter(s => s.url !== old.url && s.url !== sameRaw.url).sort((a, b) => delivered(a) - delivered(b))[0];
    const next = other(fresh) || other(kept);
    if (next) { pick = next.url; Object.assign(changes.at(-1), { next: next.merchant, after: next.price, currency: line.currency }); }
    else { pool = [old, ...pool]; pick = old.url; unavailable = true; }   // nowhere else: kept, marked
  }
  const picked = pool.find(s => s.url === pick);
  const sellers = [picked, ...pool.filter(s => s !== picked)].filter(Boolean).slice(0, MAX_SELLERS);
  return { line: { ...line, sellers, pick, checkedAt: now, unavailable }, changes };
}

// ── Spoken / typed commands ────────────────────────────────────────────────────────────────────────────────────────────
const CART = '(?:장바구니|카트|cart|basket|购物车)';
const SHOW = new RegExp(`^(?:(?:내\\s*)?${CART}\\s*(?:좀\\s*)?(?:보여\\s*(?:줘|주세요)?|열어\\s*(?:줘|주세요)?|확인|보기|열기)?|(?:show|open|view|see)\\s+(?:me\\s+)?(?:my\\s+|the\\s+)?(?:cart|basket)|(?:查看|打开|显示|看看?)\\s*购物车)\\s*$`, 'i');
const ADD_KO = /(?:장바구니|카트)\s*(?:에|에다|에다가|로)?\s*(?:(?:이거|이것|요거|그거|이\s*상품|둘\s*다|두\s*개\s*다|다|전부|모두)\s*)?(?:담아|넣어|추가)|^(?:이거|이것|요거|그거|이\s*상품|둘\s*다|두\s*개\s*다|다|전부|모두)?\s*(?:다\s*)?담아\s*(?:줘|주세요|줄래)?$/;
const ADD_EN = /\b(?:add|put)\b.*\b(?:cart|basket)\b/i;
const ADD_ZH = /(?:加入|加到|放进|放入|加进)\s*购物车/;
const BOTH = /둘\s*다|두\s*개\s*(?:다|모두)?\s*(?:담|넣|장바구니)|\bboth\b|两个都|两个|这两/i;
const ALL = /(?:^|\s)(?:전부|모두|다)\s*(?:담|넣|장바구니)|\ball\b|\beverything\b|全部|都加/i;
const NOT = /\b(?:don'?t|do\s+not|never|not)\b|지\s*마|말고|안\s*(?:담|넣)|빼|不要|别|不/i;
const ASK = /[?？]|얼마|어때|할까|해야|돼\??$|how\s+much|should|why|多少|吗/i;
/** { action: 'show' } | { action: 'add', which: 'this' | 'both' | 'all' } | null. A question about the cart goes to the agent. */
export function parseCartCommand(input) {
  const q = String(input || '').normalize('NFKC').trim().replace(/[.!。！,，~]+$/, '');
  if (!q || q.length > 40 || ASK.test(q) || NOT.test(q)) return null;
  if (SHOW.test(q)) return { action: 'show' };
  if (ADD_KO.test(q) || ADD_EN.test(q) || ADD_ZH.test(q)) return { action: 'add', which: BOTH.test(q) ? 'both' : ALL.test(q) ? 'all' : 'this' };
  return null;
}

// ── Store (this device) ────────────────────────────────────────────────────────────────────────────────────────────────
const httpsUrl = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password && x.href === u; } catch { return false; } };
const fin = v => typeof v === 'number' && Number.isFinite(v);
const validSeller = s => s && typeof s === 'object' && httpsUrl(s.url) && fin(s.price) && s.price > 0 && (s.shipping == null || (fin(s.shipping) && s.shipping >= 0)) && typeof s.currency === 'string';
const validLine = l => l && typeof l.id === 'string' && Array.isArray(l.sellers) && l.sellers.length > 0 && l.sellers.every(validSeller) && typeof l.currency === 'string' && Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= MAX_QTY && typeof l.name === 'string';
export function readCart(storage) {
  try { const v = JSON.parse(storage?.getItem(CART_KEY) || 'null'); return { lines: Array.isArray(v?.lines) ? v.lines.filter(validLine).slice(-MAX_LINES) : [] }; } catch { return { lines: [] }; }
}
const safeStorage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
export function createCart({ storage = safeStorage(), now = Date.now } = {}) {
  let state = readCart(storage);
  const listeners = new Set();
  const set = next => { state = next; try { storage?.setItem(CART_KEY, JSON.stringify(state)); } catch { /* storage may be full or unavailable */ } listeners.forEach(fn => fn()); return state; };
  return {
    state: () => state,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    add: line => set(addLine(state, line)),
    remove: id => set(removeLine(state, id)),
    setQty: (id, qty) => set(setQty(state, id, qty)),
    switchSeller: (id, url) => set(switchSeller(state, id, url)),
    switchAllTo: shop => set(switchAllTo(state, shop)),
    markBought: ids => set(markBought(state, ids, now())),
    clearBought: () => set(clearBought(state)),
    /** Applies fresh offers to a line; returns what changed. */
    recheck: (id, offers) => { const l = state.lines.find(x => x.id === id); if (!l) return []; const r = recheck(l, offers, now()); set(edit(state, id, () => r.line)); return r.changes; },
    /** Another tab / the shell restoring the page: read the stored cart again. */
    reload: () => { state = readCart(storage); listeners.forEach(fn => fn()); },
  };
}
export const cart = createCart();
