import test from 'node:test';
import assert from 'node:assert/strict';
import { optionsOf, optionSpread, featuresOf, matchOption, parseOptionCommand, optionView, optionComparePrice, optionPrice, SPREAD_MIN } from './options.js';

const phone = [{ name: '128GB', price: 1150000 }, { name: '256GB', price: 1300000 }, { name: '512GB', price: 1600000 }];
const offer = (id, price, extra = {}) => ({ id, url: 'https://shop.example/' + id, merchant: 'shop.example', price, currency: 'KRW', ...extra });
const job = (offers, extra = {}) => ({ id: 1, phase: 'complete', result: { status: 'complete', pricingMode: 'exact_model', offers, lowest: offers[0]?.id, identity: { brand: 'Samsung', model: 'Galaxy S25' } }, ...extra });

test('options: only an unsure offer with two or more priced options counts', () => {
  assert.deepEqual(optionsOf({ optionUnsure: true, options: phone }).map(x => x.name), ['128GB', '256GB', '512GB']);
  assert.deepEqual(optionsOf({ options: phone }), [], 'not unsure: the engine priced one option');
  assert.deepEqual(optionsOf({ optionUnsure: true, options: [{ name: '1개', price: 5000 }] }), [], 'one option is not a choice');
  assert.deepEqual(optionsOf({ optionUnsure: true, options: [{ name: '', price: 5 }, { name: 'a', price: 0 }, { name: 'b', price: 3 }] }), []);
});

test('spread: 10 % or more is worth asking', () => {
  assert.ok(optionSpread([{ name: 'a', price: 19900 }, { name: 'b', price: 29900 }]) >= SPREAD_MIN);
  assert.ok(optionSpread([{ name: 'a', price: 10000 }, { name: 'b', price: 10900 }]) < SPREAD_MIN);
  assert.equal(optionSpread([{ name: 'a', price: 10000 }, { name: 'b', price: 11000 }]), 0.1, 'exactly 10 % asks');
  assert.equal(optionSpread([]), 0);
});

test('features: capacity, volume, weight, count, colour, size letters in ko / en / zh', () => {
  assert.deepEqual(featuresOf('256GB 블랙'), ['cap:256gb', 'color:black']);
  assert.deepEqual(featuresOf('256기가'), ['cap:256gb']);
  assert.deepEqual(featuresOf('1.5L'), ['vol:1500ml']);
  assert.deepEqual(featuresOf('1500 ml'), ['vol:1500ml']);
  assert.deepEqual(featuresOf('500ml x 2'), ['vol:500ml', 'cnt:2']);
  assert.deepEqual(featuresOf('2개입'), ['cnt:2']);
  assert.deepEqual(featuresOf('두 개입'), ['cnt:2']);
  assert.deepEqual(featuresOf('1kg'), ['wt:1000g']);
  assert.deepEqual(featuresOf('黑色 128GB'), ['cap:128gb', 'color:black']);
  assert.deepEqual(featuresOf('Midnight Black / XL'), ['color:black', 'color:midnight', 'size:xl']);
  assert.deepEqual(featuresOf('Galaxy S25 5G'), [], '5G is the network, not 5 grams');
});

test('auto pick: exactly one option fits what the card knows', () => {
  assert.equal(matchOption(phone, ['256GB'])?.name, '256GB', 'label size');
  assert.equal(matchOption(phone, ['Galaxy S25 256 GB']).name, '256GB', 'identified name words');
  assert.equal(matchOption(phone, ['Galaxy S25']), null, 'nothing known: no pick');
  const colours = [{ name: '256GB 블랙', price: 1300000 }, { name: '256GB 화이트', price: 1300000 }, { name: '512GB 블랙', price: 1600000 }];
  assert.equal(matchOption(colours, ['256GB']), null, 'two fit: the shopper chooses');
  assert.equal(matchOption(colours, ['256GB', 'black']).name, '256GB 블랙');
  assert.equal(matchOption(colours, ['512기가']).name, '512GB 블랙');
  assert.equal(matchOption([{ name: '120g', price: 6900 }, { name: '150g', price: 7900 }], ['150g']).name, '150g');
  assert.equal(matchOption([{ name: '500ml x 6', price: 6900 }, { name: '500ml x 12', price: 12900 }], ['500ml']), null, 'both packs are 500ml');
});

test('voice: a short command naming one option picks it; questions do not', () => {
  const packs = [{ name: '1개', price: 9900 }, { name: '2개입', price: 18900 }, { name: '3개입', price: 26900 }];
  assert.equal(parseOptionCommand('256기가', phone).name, '256GB');
  assert.equal(parseOptionCommand('256기가로 해줘', phone).name, '256GB');
  assert.equal(parseOptionCommand('512GB.', phone).name, '512GB');
  assert.equal(parseOptionCommand('2개입', packs).name, '2개입');
  assert.equal(parseOptionCommand('두 개입으로', packs).name, '2개입');
  const colours = [{ name: '블랙', price: 19900 }, { name: '화이트', price: 21900 }, { name: 'Blue', price: 29900 }];
  assert.equal(parseOptionCommand('블랙', colours).name, '블랙');
  assert.equal(parseOptionCommand('black please', colours).name, '블랙');
  assert.equal(parseOptionCommand('파란색', colours).name, 'Blue');
  assert.equal(parseOptionCommand('白色', colours).name, '화이트');
  for (const q of ['256기가 얼마야?', '이거 얼마야', '어떤 게 나아', '128GB 512GB 비교해줘', '', 'which one is cheaper', '진열대 스캔'])
    assert.equal(parseOptionCommand(q, phone), null, q);
  assert.equal(parseOptionCommand('256기가', [{ name: '256GB 블랙', price: 1 }, { name: '256GB 화이트', price: 1 }]), null, 'names two options');
  assert.equal(parseOptionCommand('256기가', []), null, 'no options on the card');
});

test('card view: range, chips at ≥ 10 %, the pick sets the price, auto pick from the label size', () => {
  const unsure = j => optionView(job([offer('a', 19900, { optionUnsure: true, options: [{ name: '1개', price: 19900 }, { name: '2개입', price: 29900 }] }), offer('b', 31000)], j));
  const v = unsure();
  assert.equal(v.min, 19900); assert.equal(v.max, 29900); assert.equal(v.chips, true); assert.equal(v.choice, null);
  assert.deepEqual(optionComparePrice(v), { price: 19900, currency: 'KRW', url: 'https://shop.example/a' }, 'compared by the low end');
  const picked = unsure({ optionPick: { name: '2개입', price: 29900, currency: 'KRW', url: 'https://shop.example/a', source: 'tap' } });
  assert.equal(picked.choice.name, '2개입'); assert.equal(optionComparePrice(picked).price, 29900);
  const auto = unsure({ sizeText: '2개입' });
  assert.equal(auto.choice.name, '2개입'); assert.equal(auto.choice.source, 'auto');
  const close = optionView(job([offer('a', 10000, { optionUnsure: true, options: [{ name: 'S', price: 10000 }, { name: 'M', price: 10500 }] })]));
  assert.equal(close.chips, false, 'under 10 %: the range only');
  // the lowest offer has no options, a listed one does: its options still count
  const listed = optionView(job([offer('a', 9000), offer('b', 12000, { optionUnsure: true, options: [{ name: 'red', price: 12000 }, { name: 'blue', price: 15000 }] })]));
  assert.equal(listed.offer.id, 'b');
  // the engine priced one option itself: nothing to choose, the name is a note
  assert.equal(optionView(job([offer('a', 9000, { option: '256GB' })])).fixed, '256GB');
  assert.equal(optionView(job([offer('a', 9000)])), null);
  assert.equal(optionView({ ...job([offer('a', 9000, { optionUnsure: true, options: phone })]), result: { status: 'partial', pricingMode: 'type_estimate', offers: [] } }), null, 'type estimate: no options');
});

test('converted offers convert their options', () => {
  assert.deepEqual(optionPrice({ price: 10, currency: 'USD', comparePrice: 14000, compareCurrency: 'KRW' }, { price: 20 }), { price: 28000, currency: 'KRW' });
  assert.deepEqual(optionPrice({ price: 10, currency: 'KRW' }, { price: 20 }), { price: 20, currency: 'KRW' });
});

test('review: ordinary product words are not options (Bluetooth, whitening, cream, bread, upgrade, L-Carnitine, sugar free, 한입)', () => {
  for (const q of ['Sony Bluetooth Earbuds', '소니 블루투스 이어폰', 'Whitening toothpaste', '화이트닝 치약', 'Hand Cream', 'BB 크림', '핸드크림', '아이스크림',
    '브레드', '스프레드', '업그레이드', '그레이프 주스', 'L-Carnitine', 'S-Pen', 'Sugar Free', 'BPA Free Bottle', '슈가 프리', '한입 크래커', '신선한 팩', '간편한 개별포장'])
    assert.deepEqual(featuresOf(q), [], q);
  assert.deepEqual(featuresOf('FREE'), ['size:free'], 'a free-size option'); assert.deepEqual(featuresOf('Size: L'), ['size:l']);
  assert.equal(matchOption([{ name: 'Black', price: 120000 }, { name: 'Blue', price: 150000 }], ['Sony Bluetooth Earbuds']), null, 'no blue from Bluetooth');
  assert.equal(matchOption([{ name: 'S (500ml)', price: 9000 }, { name: 'L (1000ml)', price: 15000 }], ['BPA Free Bottle 500ml']).name, 'S (500ml)', '"free" does not block the size');
  assert.equal(matchOption([{ name: '1개', price: 3000 }, { name: '3개입', price: 8000 }], ['한입 크래커']), null);
});

test('review: thousands separators are thousands, decimal commas decimals', () => {
  assert.deepEqual(featuresOf('1,000ml'), ['vol:1000ml']);
  assert.deepEqual(featuresOf('1,500g'), ['wt:1500g']);
  assert.deepEqual(featuresOf('1,5L'), ['vol:1500ml']);
  const opts = [{ name: '500ml', price: 8900 }, { name: '1,000ml', price: 14900 }];
  assert.equal(matchOption(opts, ['1L']).name, '1,000ml');
  assert.equal(parseOptionCommand('1리터', opts).name, '1,000ml');
});

test('review: a command is only the option’s own words — questions and requests go to the agent', () => {
  const grams = [{ name: '100g', price: 3000 }, { name: '200g', price: 5500 }], gb = [{ name: '256GB', price: 1 }, { name: '512GB', price: 2 }];
  const packs = [{ name: '1개', price: 9900 }, { name: '2개입', price: 18900 }], colours = [{ name: 'Black', price: 1 }, { name: 'White', price: 2 }];
  for (const [q, list] of [['100g당 가격', grams], ['100g당으로 보여줘', grams], ['is 256GB worth it', gb], ['256기가 정품이야', gb], ['is 2 pack cheaper', packs], ['2개입 추천해줘', packs], ['2개 추천해줘', packs], ['블랙 재고 있어', colours]])
    assert.equal(parseOptionCommand(q, list), null, q);
  for (const [q, list, want] of [['파란색', [{ name: 'Blue', price: 1 }, { name: 'Red', price: 2 }], 'Blue'], ['블랙 컬러로', colours, 'Black'], ['200g 짜리', grams, '200g'], ['2개입으로 해줘', packs, '2개입']])
    assert.equal(parseOptionCommand(q, list)?.name, want, q);
});

test('review: an automatic / remembered pick gives way to a later label size and follows a cheaper shop; a tap stays', () => {
  const opts = [{ name: '120g', price: 6900 }, { name: '150g', price: 7900 }];
  const base = extra => job([offer('a', 6900, { optionUnsure: true, options: opts })], extra);
  const remembered = { name: '120g', price: 6900, currency: 'KRW', url: 'https://shop.example/a', source: 'auto' };
  assert.equal(optionView(base({ optionPick: remembered })).choice.name, '120g', 'nothing known: the remembered pick');
  assert.equal(optionView(base({ optionPick: remembered, sizeText: '150g' })).choice.name, '150g', 'the label size read later wins');
  assert.equal(optionView(base({ optionPick: { ...remembered, source: 'tap' }, sizeText: '150g' })).choice.name, '120g', 'the shopper’s tap stays');
  // a cheaper shop lists the same options: the pick follows it
  const cheaper = job([offer('a', 6900, { optionUnsure: true, options: opts })], { optionPick: { ...remembered, name: '150g', price: 7900, source: 'tap' },
    sellers: [offer('s', 6500, { optionUnsure: true, options: [{ name: '120g', price: 6500 }, { name: '150g', price: 7400 }] })] });
  cheaper.result.lowest = 's';
  const v = optionView(cheaper);
  assert.deepEqual([v.choice.name, v.choice.price, v.choice.url, v.choice.source], ['150g', 7400, 'https://shop.example/s', 'tap']);
  // an automatic pick whose option is no longer listed is dropped
  assert.equal(optionView(base({ optionPick: { ...remembered, name: '90g' } })).choice, null);
});
