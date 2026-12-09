import test from 'node:test';
import assert from 'node:assert/strict';
import { sellerFor, sellersFor, buildLine, lineView, cartView, togetherHint, addLine, setQty, switchSeller, switchAllTo, markBought, clearBought, removeLine, needsRecheck, recheck, parseCartCommand, createCart, readCart, CART_KEY, FRESH_MS, cartAddEvent, checkoutStartEvent, shopEvent } from './cart.js';
import { parseCartCommand as fromVoice } from './voice-commands.js';

const offer = (shop, price, extra = {}) => ({ url: `https://${shop}.example.com/p/1`, merchant: `${shop}.example.com`, title: 'Gum ' + shop, price, currency: 'KRW', availability: 'in_stock', condition: 'new', ...extra });
const memStorage = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const T0 = 1_700_000_000_000;

test('trusted sellers: https product pages in the shopping currency, in stock, new, not a comparison site', () => {
  assert.ok(sellerFor(offer('a', 1000), '', 'KRW'));
  assert.equal(sellerFor(offer('a', 1000, { url: 'http://a.example.com/p' }), '', 'KRW'), null, 'not https');
  assert.equal(sellerFor(offer('a', 1000, { currency: 'USD' }), '', 'KRW'), null, 'another currency');
  assert.equal(sellerFor(offer('a', 1000, { availability: 'sold_out' }), '', 'KRW'), null, 'sold out');
  assert.equal(sellerFor(offer('a', 1000, { condition: 'used' }), '', 'KRW'), null, 'used');
  assert.equal(sellerFor({ ...offer('a', 1000), url: 'https://search.danawa.com/x', merchant: 'search.danawa.com' }, '', 'KRW'), null, 'comparison site');
  assert.equal(sellerFor(offer('a', 0), '', 'KRW'), null, 'no price');
  assert.equal(sellerFor(offer('a', 1000, { shipping: 3000 }), '', 'KRW').shipping, 3000);
  assert.equal(sellerFor(offer('a', 1000), '', 'KRW').shipping, null, 'shipping not shown stays unknown');
});

test('sellers of the chosen option: listed option price, a stated option, never a page priced for another option', () => {
  const packs = [{ name: '1개', price: 19900 }, { name: '2개입', price: 29900 }];
  const offers = [offer('a', 19900, { optionUnsure: true, options: packs }), offer('b', 31000, { option: '2개입' }), offer('c', 18000, { option: '1개' }), offer('d', 17000)];
  const two = sellersFor(offers, '2개입', 'KRW');
  assert.deepEqual(two.map(s => [s.merchant, s.price, s.option]), [['a.example.com', 29900, '2개입'], ['b.example.com', 31000, '2개입']]);
  assert.deepEqual(sellersFor(offers, '1개', 'KRW').map(s => s.price), [18000, 19900]);
  assert.deepEqual(sellersFor(offers, '', 'KRW').map(s => s.merchant), ['d.example.com', 'c.example.com', 'b.example.com'], 'no option chosen: a page listing options is not one price (a page naming its option is)');
});

test('a line: the cheapest delivered seller by default, quantity, unit price, shipping, real total', () => {
  const line = buildLine({ key: 'gum', name: 'Gum', offers: [offer('a', 10000, { shipping: 3000 }), offer('b', 11000, { shipping: 0 }), offer('c', 9000)], currency: 'KRW', now: T0 });
  assert.equal(line.sellers[0].merchant, 'c.example.com', 'unknown shipping counts as nothing for the order, but is shown as not known');
  assert.equal(line.pick, line.sellers[0].url);
  const l2 = setQty({ lines: [line] }, line.id, 3).lines[0];
  const sw = switchSeller({ lines: [l2] }, line.id, 'https://a.example.com/p/1').lines[0], v = lineView(sw);
  assert.deepEqual([v.unit, v.shipping, v.items, v.total], [10000, 3000, 30000, 33000]);
  assert.equal(switchSeller({ lines: [l2] }, line.id, 'https://other.example.com/').lines[0].pick, line.pick, 'only a seller of this line');
  assert.deepEqual(buildLine({ name: 'x', offers: [], currency: 'KRW' }), { error: 'seller' });
  assert.equal(setQty({ lines: [line] }, line.id, 0).lines[0].qty, 1); assert.equal(setQty({ lines: [line] }, line.id, 500).lines[0].qty, 99);
});

test('grouping by shop, one shipping fee per shop, totals and the "together" hint', () => {
  const gum = buildLine({ key: 'gum', name: 'Gum', offers: [offer('a', 5000, { shipping: 3000 }), offer('b', 5500, { shipping: 3000 })], currency: 'KRW', now: T0 });
  const tea = buildLine({ key: 'tea', name: 'Tea', offers: [offer('b', 8000, { shipping: 3000 }), offer('a', 8000, { shipping: 3000 })], currency: 'KRW', now: T0 });
  let s = addLine(addLine({ lines: [] }, gum), tea);
  // gum: a ₩5,000 (cheapest), tea: a or b at ₩8,000 — make tea go to b
  s = switchSeller(s, tea.id, 'https://b.example.com/p/1');
  let v = cartView(s);
  assert.deepEqual(v.shops.map(g => [g.shop, g.items, g.shipping, g.subtotal]), [['a.example.com', 5000, 3000, 8000], ['b.example.com', 8000, 3000, 11000]]);
  assert.deepEqual(v.totals, { KRW: 19000 }); assert.equal(v.count, 2); assert.equal(v.shippingUnknown, false);
  const hint = togetherHint(s);
  assert.equal(hint.shop, 'a.example.com', 'everything at a: ₩5,000 + ₩8,000 + one ₩3,000');
  assert.equal(hint.saving, 3000); assert.equal(hint.shippingSaving, 3000); assert.equal(hint.priceSame, true);
  s = switchAllTo(s, hint.shop); v = cartView(s);
  assert.equal(v.shops.length, 1); assert.deepEqual(v.totals, { KRW: 16000 }); assert.equal(togetherHint(s), null, 'one shop already');
  // two pieces of gum at the same shop: one shipping fee still
  s = setQty(s, gum.id, 2); v = cartView(s);
  assert.deepEqual([v.shops[0].items, v.shops[0].shipping, v.shops[0].subtotal, v.count], [18000, 3000, 21000, 3]);
  // shipping not shown somewhere: no hint (not computable), the total says so
  const pen = buildLine({ key: 'pen', name: 'Pen', offers: [offer('c', 1000)], currency: 'KRW', now: T0 });
  s = addLine(s, pen); v = cartView(s);
  assert.equal(v.shippingUnknown, true); assert.equal(v.shops.find(g => g.shop === 'c.example.com').shipping, null); assert.equal(togetherHint(s), null);
});

test('the same product and option again: one more piece; bought lines leave the open cart', () => {
  const offers = [offer('a', 5000)];
  const a = buildLine({ key: 'gum', name: 'Gum', option: '', offers, currency: 'KRW', now: T0 });
  let s = addLine({ lines: [] }, a);
  s = addLine(s, buildLine({ key: 'gum', name: 'Gum', offers, currency: 'KRW', now: T0 + 1 }));
  assert.equal(s.lines.length, 1); assert.equal(s.lines[0].qty, 2); assert.equal(s.lines[0].id, a.id);
  const packs = [{ name: '1개', price: 5000 }, { name: '2개입', price: 9000 }];
  s = addLine(s, buildLine({ key: 'gum', name: 'Gum', option: '2개입', offers: [offer('a', 5000, { optionUnsure: true, options: packs })], currency: 'KRW', now: T0 + 2 }));
  assert.equal(s.lines.length, 2, 'another option is another line');
  s = markBought(s, [a.id], T0 + 3);
  assert.equal(cartView(s).lines, 1); assert.equal(cartView(s).bought.length, 1);
  s = addLine(s, buildLine({ key: 'gum', name: 'Gum', offers, currency: 'KRW', now: T0 + 4 }));
  assert.equal(s.lines.length, 3, 'a bought line is not added to again');
  assert.equal(clearBought(s).lines.length, 2); assert.equal(removeLine(s, a.id).lines.length, 2);
});

test('re-check: only lines older than 30 minutes; what changed (price, shipping, stock, option) is said', () => {
  const line = buildLine({ key: 'gum', name: 'Gum', offers: [offer('a', 5000, { shipping: 0 }), offer('b', 6000, { shipping: 0 })], currency: 'KRW', now: T0 });
  assert.equal(needsRecheck(line, T0 + FRESH_MS - 1), false); assert.equal(needsRecheck(line, T0 + FRESH_MS), true);
  let r = recheck(line, [offer('a', 5500, { shipping: 2500 })], T0 + FRESH_MS);
  assert.deepEqual(r.changes.map(c => [c.kind, c.before, c.after]), [['price', 5000, 5500], ['shipping', 0, 2500]]);
  assert.equal(lineView(r.line).total, 8000); assert.equal(r.line.checkedAt, T0 + FRESH_MS); assert.equal(needsRecheck(r.line, T0 + FRESH_MS + 1), false);
  r = recheck(line, [offer('a', 5000, { availability: 'sold_out' }), offer('b', 6100, { shipping: 0 })], T0 + FRESH_MS);
  assert.equal(r.changes[0].kind, 'stock'); assert.equal(r.changes[0].next, 'b.example.com');
  assert.equal(lineView(r.line).seller.merchant, 'b.example.com', 'sold out: the next cheapest seller');
  r = recheck(line, [offer('b', 6000)], T0 + FRESH_MS);
  assert.deepEqual(r.changes.map(c => c.kind), ['unchecked'], 'the shop was not in the answer: said, not guessed');
  assert.equal(r.line.pick, line.pick);
  assert.equal(r.line.checkedAt, T0, 'not checked: stays old, checked again next time');
  assert.equal(recheck(line, [], T0 + FRESH_MS).line.checkedAt, T0, 'a failed search checks nothing');
  r = recheck(line, [offer('a', 5000, { shipping: 0 })], T0 + FRESH_MS);
  assert.deepEqual(r.changes, [], 'nothing changed');
  // the option: still listed / gone
  const packs = [{ name: '1개', price: 5000 }, { name: '2개입', price: 9000 }];
  const opt = buildLine({ key: 'gum', name: 'Gum', option: '2개입', offers: [offer('a', 5000, { optionUnsure: true, options: packs })], currency: 'KRW', now: T0 });
  r = recheck(opt, [offer('a', 5000, { optionUnsure: true, options: [{ name: '1개', price: 5000 }, { name: '3개입', price: 12000 }] })], T0 + FRESH_MS);
  assert.equal(r.changes[0].kind, 'option'); assert.equal(r.line.unavailable, true, 'no other seller: kept, marked');
  r = recheck(opt, [offer('a', 5000, { optionUnsure: true, options: [{ name: '1개', price: 5000 }, { name: '2개입', price: 9900 }] })], T0 + FRESH_MS);
  assert.deepEqual(r.changes.map(c => [c.kind, c.after]), [['price', 9900]]);
});

test('re-check: sold-out sellers leave the list, the replacement is in stock, a valid shop ranked low is still found', () => {
  const line = buildLine({ key: 'gum', name: 'Gum', offers: [offer('a', 5000, { shipping: 0 }), offer('b', 5500, { shipping: 0 })], currency: 'KRW', now: T0 });
  let r = recheck(line, [offer('a', 5000, { availability: 'sold_out' }), offer('b', 5500, { availability: 'sold_out' }), offer('c', 6000, { shipping: 0 })], T0 + FRESH_MS);
  assert.equal(r.changes[0].kind, 'stock'); assert.equal(r.changes[0].next, 'c.example.com');
  assert.deepEqual(r.line.sellers.map(s => s.merchant), ['c.example.com'], 'no sold-out seller to switch to');
  // the picked shop is the 8th cheapest in the answer: still found, still picked
  const many = 'defghij'.split('').map((k, i) => offer(k, 1000 + i, { shipping: 0 }));
  const sw = switchSeller({ lines: [line] }, line.id, 'https://b.example.com/p/1').lines[0];
  r = recheck(sw, [...many, offer('b', 5500, { shipping: 0 })], T0 + FRESH_MS);
  assert.deepEqual(r.changes, []); assert.equal(r.line.pick, 'https://b.example.com/p/1'); assert.ok(r.line.sellers.length <= 6 && r.line.sellers.some(s => s.url === r.line.pick));
  // no option, the shop's page is now used: not available there (never an empty "option" message)
  r = recheck(line, [offer('a', 5000, { condition: 'used' })], T0 + FRESH_MS);
  assert.equal(r.changes[0].kind, 'stock');
  // a failed check later does not clear "unavailable"
  const gone = recheck(line, [offer('a', 5000, { availability: 'sold_out' })], T0 + FRESH_MS).line;
  assert.equal(gone.unavailable, false, 'b was still in the list: switched'); 
  const only = buildLine({ key: 'tea', name: 'Tea', offers: [offer('a', 5000)], currency: 'KRW', now: T0 });
  const off = recheck(only, [offer('a', 5000, { availability: 'sold_out' })], T0 + FRESH_MS).line;
  assert.equal(off.unavailable, true); assert.equal(recheck(off, [], T0 + 2 * FRESH_MS).line.unavailable, true);
});

test('persistence: the cart survives a reload; broken data is dropped', () => {
  const storage = memStorage();
  let now = T0;
  const c = createCart({ storage, now: () => now });
  const line = buildLine({ key: 'gum', name: 'Gum', offers: [offer('a', 5000), offer('b', 4000)], currency: 'KRW', now });
  c.add(line); c.setQty(line.id, 2); c.switchSeller(line.id, 'https://a.example.com/p/1');
  const again = createCart({ storage });
  assert.equal(again.state().lines.length, 1); assert.equal(again.state().lines[0].qty, 2); assert.equal(again.state().lines[0].pick, 'https://a.example.com/p/1');
  now = T0 + FRESH_MS + 5;
  const changes = again.recheck(line.id, [offer('a', 5200)]);
  assert.equal(changes[0].kind, 'price'); assert.equal(createCart({ storage }).state().lines[0].sellers.find(s => s.merchant === 'a.example.com').price, 5200);
  again.markBought([line.id]);
  assert.equal(readCart(storage).lines[0].bought, true);
  let calls = 0; const off = again.subscribe(() => calls++); again.clearBought(); off();
  assert.equal(calls, 1); assert.deepEqual(readCart(storage).lines, []);
  const ok = { id: 'y', name: 'Y', sellers: [{ url: 'https://a.example.com/', price: 1, currency: 'KRW' }], currency: 'KRW', qty: 1 };
  storage.setItem(CART_KEY, JSON.stringify({ lines: [{ id: 'x' }, null, ok, { ...ok, id: 'js', sellers: [{ ...ok.sellers[0], url: 'javascript:alert(1)' }] }, { ...ok, id: 'str', qty: '2' }, { ...ok, id: 'p', sellers: [{ ...ok.sellers[0], price: '5000' }] }] }));
  assert.deepEqual(readCart(storage).lines.map(l => l.id), ['y'], 'only well-formed lines with https pages and numbers');
  storage.setItem(CART_KEY, 'not json');
  assert.deepEqual(readCart(storage).lines, []);
});

test('cart commands: add this / both / all, show; questions about the cart are not commands', () => {
  const add = w => ({ action: 'add', which: w }), show = { action: 'show' };
  for (const [q, want] of [
    ['이거 장바구니에 담아줘', add('this')], ['장바구니에 넣어줘', add('this')], ['이거 담아줘', add('this')], ['담아줘.', add('this')], ['장바구니에 추가해 줘', add('this')],
    ['둘 다 담아줘', add('both')], ['둘 다 장바구니에 담아줘', add('both')], ['두 개 다 담아줘', add('both')], ['다 담아줘', add('all')], ['전부 장바구니에 넣어줘', add('all')],
    ['add this to my cart', add('this')], ['Add both to cart', add('both')], ['add all to the basket', add('all')], ['加入购物车', add('this')], ['两个都加入购物车', add('both')],
    ['장바구니에 이거 담아줘', add('this')], ['장바구니에 둘 다 담아줘', add('both')], ['장바구니에 다 담아줘', add('all')], ['장바구니에다 담아줘', add('this')], ['장바구니 보여줘', show], ['장바구니', show], ['장바구니 열어줘', show], ['카트 보여 줘', show], ['show my cart', show], ['open cart', show], ['cart', show], ['购物车', show], ['查看购物车', show],
  ]) { assert.deepEqual(parseCartCommand(q), want, q); assert.deepEqual(fromVoice(q), want, q); }
  for (const q of ['장바구니에 담으면 얼마야?', '장바구니 얼마야', '이거 담아야 돼?', 'how much is my cart', 'should I add this to cart', '이거 얼마야', '쿠팡 장바구니 가격이랑 비교해줘', '담배', "don't add this to cart", '이거 장바구니에 담지 마', '장바구니에서 빼줘', '不要加入购物车', '']) assert.equal(parseCartCommand(q), null, q);
});
test('funnel event properties: shop and money only (no product page, no name)', () => {
  const a = buildLine({ key: 'k1', name: 'Gum', offers: [offer('a', 1000, { shipping: 2500 }), offer('b', 1500, { shipping: 0 })], currency: 'KRW', now: T0 });
  const b = buildLine({ key: 'k2', name: 'Mint', option: '', offers: [offer('a', 2000, { shipping: 3000 })], currency: 'KRW', now: T0 });
  assert.deepEqual(cartAddEvent(a, 'card'), { source: 'card', shop: 'b.example.com', price: 1500, currency: 'KRW', has_option: false });
  let s = addLine(addLine({ lines: [] }, a), b); s = setQty(s, s.lines[1].id, 2);
  const view = cartView(s), start = checkoutStartEvent(view);
  assert.deepEqual(start, { items: 3, lines: 2, shops: 2, shop_list: ['b.example.com', 'a.example.com'], total: 1500 + 4000 + 3000, currency: 'KRW', shipping_unknown: false });
  assert.deepEqual(shopEvent(view.shops[1]), { shop: 'a.example.com', total: 7000, currency: 'KRW', lines: 1, items: 2, shipping_known: true });
  const usd = buildLine({ key: 'k3', name: 'X', offers: [{ ...offer('c', 5), currency: 'USD' }], currency: 'USD', now: T0 });
  assert.deepEqual(checkoutStartEvent(cartView(addLine(s, usd))).totals, { KRW: 8500, USD: 5 }, 'two currencies: totals per currency');
  for (const v of [cartAddEvent(a, 'card'), start, shopEvent(view.shops[0])]) assert.ok(!/Gum|Mint|\/p\/1/.test(JSON.stringify(v)), 'no product name or page');
});
