// Shelf price tags (price-tag.js): reading tags out of the phone's lines, the untrusted model answer, the text match (tokens,
// conflicts, tie-break by position), the sanity band, the Lens crop's size and text query.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pricesIn, tagsFromLines, parseTagReads, cleanTag, tokensOf, matchTag, textScore, storePriceOk, lensCropPlan, pickLensEncoding, LENS_CROP, LENS_STEPS, unionCrop, lensQueryFor, tagNameText, hasPrice } from './price-tag.js';

const box = (x, y, w, h) => ({ x, y, width: w, height: h });
const PRODUCT = box(.35, .25, .3, .4);   // the product in the middle of the frame
const tag = (text, price, b) => ({ text, price, box: b });

test('prices: won, ₩, thousands separators, 판매가; a labelled sale price; a unit price is not the price; sizes are not prices', () => {
  assert.deepEqual(pricesIn('3,980원').prices.map(p => p.value), [3980]);
  assert.deepEqual(pricesIn('₩12,900').prices.map(p => p.value), [12900]);
  assert.deepEqual(pricesIn('판매가 4500').prices.map(p => p.value), [4500]);
  assert.deepEqual(pricesIn('1,290').prices.map(p => p.value), [1290]);
  const sale = pricesIn('정상가 4,500원 할인가 3,980원').prices; assert.equal(sale.find(p => p.sale).value, 3980); assert.equal(sale.find(p => p.normal).value, 4500);
  const unit = pricesIn('100g당 663원'); assert.deepEqual(unit.prices, []); assert.deepEqual(unit.unit, { value: 663, per: '100g' });
  assert.deepEqual(pricesIn('1,000ml').prices, [], 'a size with separators is no price');
  assert.deepEqual(pricesIn('120g 5입').prices, [], 'a bare number is no price');
  assert.equal(hasPrice('오뚜기 진라면'), false); assert.equal(hasPrice('(100g당 663원)'), true);
});

test('tags from the phone\'s lines: clusters with a price, outside the product; the sale price; the unit price kept apart', () => {
  const lines = [
    { t: '진라면', x: .4, y: .3, w: .2, h: .05 },                     // on the package: not a tag
    { t: '오뚜기 진라면 매운맛 5입', x: .37, y: .7, w: .25, h: .025 },  // the tag under it
    { t: '정상가 4,500원', x: .37, y: .73, w: .12, h: .02 },
    { t: '3,980원', x: .37, y: .755, w: .18, h: .05 },
    { t: '100g당 663원', x: .37, y: .81, w: .12, h: .02 },
    { t: '농심 신라면 5입', x: .05, y: .7, w: .22, h: .025 },           // the neighbour's tag, side by side but apart
    { t: '4,150원', x: .05, y: .73, w: .14, h: .05 },
    { t: '신선한 맛', x: .7, y: .1, w: .2, h: .03 },                    // a sign without a price
  ];
  const tags = tagsFromLines(lines, { productBox: PRODUCT });
  assert.equal(tags.length, 2);
  const mine = tags.find(t => /진라면/.test(t.text));
  assert.equal(mine.price, 3980, 'the sale price, not the crossed-out one'); assert.equal(mine.unitPrice, 663); assert.equal(mine.unitPer, '100g');
  assert.ok(Math.abs(mine.box.y - .7) < 1e-9 && mine.box.y + mine.box.height > .82, 'the tag box spans its lines');
  assert.equal(tags.find(t => /신라면/.test(t.text)).price, 4150);
  assert.deepEqual(tagsFromLines([{ t: '진라면 3,980원', x: .4, y: .4, w: .2, h: .04 }], { productBox: PRODUCT }), [], 'text on the product itself is never a tag');
});

test('the model\'s tag answer is untrusted: shape, numbers and boxes checked, at most 12', () => {
  const text = 'Sure! ```json\n{"tags":[{"text":"오뚜기 진라면 매운맛 5입","price":"3,980원","unitPrice":663,"box":{"x":0.37,"y":0.7,"w":0.25,"h":0.12}},' +
    '{"text":"<script>x</script> 신라면","price":4150,"box":{"x":0.05,"y":0.7,"w":0.2,"h":0.1}},{"text":"no price","price":null,"box":{"x":0,"y":0,"w":0.1,"h":0.1}},' +
    '{"text":"outside","price":100,"box":{"x":1.4,"y":0,"w":0.1,"h":0.1}},{"text":"negative","price":-5,"box":{"x":0,"y":0,"w":0.1,"h":0.1}},{"text":"huge","price":1e12,"box":{"x":0,"y":0,"w":0.1,"h":0.1}},' +
    '{"text":"clamped","price":500,"box":{"x":0.9,"y":0.9,"width":0.5,"height":0.5}},"junk",null]}\n```';
  const tags = parseTagReads(text);
  assert.deepEqual(tags.map(t => t.text), ['오뚜기 진라면 매운맛 5입', 'script x /script 신라면', 'clamped']);
  assert.equal(tags[0].price, 3980); assert.equal(tags[0].unitPrice, 663); assert.deepEqual(tags[0].box, box(.37, .7, .25, .12));
  assert.ok(Math.abs(tags[2].box.width - .1) < 1e-9 && Math.abs(tags[2].box.height - .1) < 1e-9, 'a box past the edge is clamped to the frame');
  assert.deepEqual(parseTagReads('[{"text":"a b","price":1000,"box":{"x":0,"y":0,"w":0.1,"h":0.1}}]').length, 1, 'a bare array too');
  assert.deepEqual(parseTagReads('not json'), []); assert.deepEqual(parseTagReads('{"tags":"x"}'), []);
  assert.equal(parseTagReads(JSON.stringify({ tags: Array.from({ length: 30 }, (_, i) => ({ text: 't' + i, price: 100 + i, box: { x: 0, y: 0, w: .1, h: .1 } })) })).length, 12);
  assert.equal(cleanTag({ text: 'x'.repeat(500), price: 10, box: { x: 0, y: 0, w: .1, h: .1 } }).text.length, 160);
});

test('tokens: words, sizes, counts, flavours, codes — Korean and English, normalized; money left out', () => {
  const t = tokensOf('오뚜기 진라면 매운맛 120g 5입 판매가 3,980원 (100g당 663원)');
  assert.deepEqual([...t.words].sort(), ['오뚜기', '진라면']); assert.deepEqual(t.sizes, [{ dim: 'mass', value: 120 }]); assert.deepEqual(t.counts, [5]); assert.deepEqual([...t.flavours], ['매운']);
  assert.deepEqual([...tokensOf('진라면매운맛').flavours], ['매운'], 'a flavour glued to the name');
  assert.deepEqual(tokensOf('Coca-Cola Zero 1.5L x 6').sizes, [{ dim: 'vol', value: 1500 }]); assert.deepEqual(tokensOf('Coca-Cola Zero 1.5L x 6').counts, [6]);
  assert.deepEqual([...tokensOf('Galaxy Buds3 Pro SM-R630N').codes], ['buds3', 'smr630n']);
  assert.deepEqual(tokensOf('ＡＰＰＬＥ ４０ｍｍ').sizes, [{ dim: 'len', value: 40 }], 'full-width print is normalized');
});

test('match by text: 진라면 매운맛 vs 순한맛 vs 신라면', () => {
  const tags = [tag('오뚜기 진라면 순한맛 120g 5입 3,980원', 3980, box(.05, .72, .25, .1)), tag('오뚜기 진라면 매운맛 120g 5입 3,980원', 3980, box(.7, .72, .25, .1)), tag('농심 신라면 120g 5입 4,150원', 4150, box(.38, .72, .25, .1))];
  const m = matchTag(tags, { name: '오뚜기 진라면 매운맛 120g 5개', productBox: PRODUCT });
  assert.equal(m.confident, true); assert.equal(m.index, 1, 'the flavour decides, not the tag right under it (신라면)'); assert.equal(m.by, 'text');
  assert.equal(matchTag(tags, { name: '농심 신라면 120g', productBox: PRODUCT }).index, 2);
  // the packaging's own print before Lens answers
  assert.equal(matchTag(tags, { printed: ['진라면', '매운맛', 'OTTOGI'], productBox: PRODUCT }).index, 1);
  assert.equal(textScore('농심 신라면', '오뚜기 진라면').score, 0, '신라면 is not 진라면');
});

test('match by text: 40mm vs 44mm; 5입 vs 1입; the packaging filters, the name decides', () => {
  const watch = [tag('Apple Watch Series 9 GPS 44mm 649,000원', 649000, box(.36, .7, .28, .1)), tag('Apple Watch Series 9 GPS 40mm 599,000원', 599000, box(.05, .7, .28, .1))];
  assert.equal(matchTag(watch, { name: 'Apple Watch Series 9 GPS 40mm', productBox: PRODUCT }).index, 1);
  assert.equal(matchTag(watch, { name: 'Apple Watch Series 9 GPS 44mm', productBox: PRODUCT }).index, 0);
  // Lens says 44 mm, the box itself prints 40 mm: the 44 mm tag is another product's
  assert.equal(matchTag(watch, { name: 'Apple Watch Series 9 GPS 40mm', printed: ['40mm', 'GPS'], productBox: PRODUCT }).index, 1);
  assert.equal(matchTag([watch[0]], { name: 'Apple Watch Series 9 GPS', printed: ['40mm'], productBox: PRODUCT }).confident, false, 'the only tag contradicts the package');
  const packs = [tag('햇반 210g 1입 1,600원', 1600, box(.36, .7, .28, .1)), tag('햇반 210g 12입 15,900원', 15900, box(.05, .7, .28, .1))];
  assert.equal(matchTag(packs, { name: 'CJ 햇반 210g 12개입', productBox: PRODUCT }).index, 1);
  assert.equal(matchTag(packs, { name: 'CJ 햇반 210g 1개', productBox: PRODUCT }).index, 0);
});

test('a tie in text goes by position: the same column, the nearest above or below; otherwise no tag', () => {
  const same = 'Pepero Original 54g 1,700원';
  // below in the column vs far to the side
  let tags = [tag(same, 1700, box(.7, .68, .25, .08)), tag(same, 1700, box(.38, .68, .25, .08))];
  let m = matchTag(tags, { name: 'Lotte Pepero Original 54g', productBox: PRODUCT }); assert.equal(m.index, 1); assert.equal(m.by, 'position');
  // above (nearer) vs further below, both in the column
  tags = [tag(same, 1700, box(.36, .9, .25, .06)), tag(same, 1700, box(.36, .17, .25, .06))];
  m = matchTag(tags, { name: 'Lotte Pepero Original 54g', productBox: PRODUCT }); assert.equal(m.index, 1, 'the tag right above wins over one far below');
  // equally near above and below: not confident
  tags = [tag(same, 1700, box(.36, .7, .25, .06)), tag(same, 1700, box(.36, .14, .25, .06))];
  assert.equal(matchTag(tags, { name: 'Lotte Pepero Original 54g', productBox: PRODUCT }).confident, false);
  // none in the column
  tags = [tag(same, 1700, box(0, .7, .2, .06)), tag(same, 1700, box(.8, .7, .2, .06))];
  assert.equal(matchTag(tags, { name: 'Lotte Pepero Original 54g', productBox: PRODUCT }).reason, 'ambiguous');
});

test('not confident -> no tag at all: no shared words, a one-word coincidence, no reference, no tags', () => {
  assert.equal(matchTag([tag('삼다수 2L 1,200원', 1200, box(.36, .7, .25, .08))], { name: '오뚜기 진라면 매운맛', productBox: PRODUCT }).confident, false);
  assert.equal(matchTag([tag('라면 990원', 990, box(.36, .7, .25, .08))], { name: '오뚜기 진라면 매운맛', productBox: PRODUCT }).confident, false, 'a short word in common is not a name');
  assert.equal(matchTag([tag('진라면 3,980원', 3980, box(.36, .7, .25, .08))], { productBox: PRODUCT }).reason, 'no_reference');
  assert.equal(matchTag([], { name: 'x' }).reason, 'no_tags');
  assert.equal(matchTag([tag('3,980원', 3980, box(.36, .7, .25, .08))], { name: '오뚜기 진라면', productBox: PRODUCT }).confident, false, 'a price alone names nothing');
});

test('sanity band: a tag price outside 0.3×–3× of the verified online price is not used', () => {
  assert.equal(storePriceOk(3980, 3450), true); assert.equal(storePriceOk(1000, 3450), false); assert.equal(storePriceOk(11000, 3450), false);
  assert.equal(storePriceOk(1035, 3450), true); assert.equal(storePriceOk(10350, 3450), true);
  assert.equal(storePriceOk(3980, null), true, 'no online price yet: it stands'); assert.equal(storePriceOk(0, 3450), false);
});

test('the Lens crop: ~1024 px long side, never enlarged; the first encoding under 160 KB, else the smallest under 500 KB; union crop', () => {
  assert.deepEqual(lensCropPlan(3000, 2000), { width: 1024, height: 683, scale: 1024 / 3000 });
  assert.deepEqual(lensCropPlan(400, 300), { width: 400, height: 300, scale: 1 });
  assert.equal(LENS_CROP.quality, .72); assert.equal(LENS_CROP.targetBytes, 160 * 1024); assert.equal(LENS_CROP.capBytes, 500 * 1024); assert.deepEqual(LENS_STEPS[0], [1, .72]);
  assert.equal(pickLensEncoding([{ bytes: 300000 }, { bytes: 150000 }, { bytes: 90000 }]).bytes, 150000, 'the first under the target');
  assert.equal(pickLensEncoding([{ bytes: 600000 }, { bytes: 450000 }, { bytes: 300000 }]).bytes, 300000, 'none under the target: the smallest under the cap');
  assert.equal(pickLensEncoding([{ bytes: 600000 }, { bytes: 520000 }]), null, 'never over 500 KB');
  const u = unionCrop(box(.35, .25, .3, .4), box(.37, .7, .25, .1));
  assert.ok(u.x < .35 && u.y < .25 && u.y + u.height > .8 && u.x + u.width <= 1);
});

test('Lens\'s text query only with a confident match; the tag\'s words without money', () => {
  const t = tag('오뚜기 진라면 매운맛 120g 5입 판매가 3,980원 (100g당 663원)', 3980, box(.36, .7, .25, .1));
  assert.equal(tagNameText(t), '오뚜기 진라면 매운맛 120g 5입');
  assert.equal(lensQueryFor({ confident: true, tag: t }), '오뚜기 진라면 매운맛 120g 5입');
  assert.equal(lensQueryFor({ confident: false, tag: t }), '');
  assert.equal(lensQueryFor({ confident: true, tag: tag('3,980원', 3980, t.box) }), '', 'no words, no query');
});

test('review: a nutrition claim or 5G is no size; two tags side by side stay two; the nearest tags are kept', () => {
  assert.deepEqual(tokensOf('단백질 20g 당류 0g 프로틴바 60g').sizes, [{ dim: 'mass', value: 60 }]);
  assert.deepEqual(tokensOf('Galaxy S24 5G 256GB').sizes, [{ dim: 'gb', value: 256 }]);
  const tags = [tag('Lotte 프로틴바 60g 2,500원', 2500, box(.36, .7, .25, .08))];
  assert.equal(matchTag(tags, { printed: ['프로틴바', '단백질 20g', '당류 0g'], productBox: PRODUCT }).confident, true, 'the claim never filters the real tag out');
  const rail = [{ t: '진라면 매운맛', x: .3, y: .7, w: .14, h: .025 }, { t: '3,980원', x: .3, y: .73, w: .14, h: .05 }, { t: '신라면', x: .46, y: .7, w: .14, h: .025 }, { t: '4,150원', x: .46, y: .73, w: .14, h: .05 }];
  assert.deepEqual(tagsFromLines(rail, { productBox: PRODUCT }).map(t => t.price).sort(), [3980, 4150], 'edge-to-edge tags are not merged');
  const many = Array.from({ length: 16 }, (_, i) => ({ t: `상품${i} ${1000 + i}원`, x: (i % 8) / 8, y: i < 8 ? .02 : .9, w: .1, h: .03 }));
  many.push({ t: '진라면 3,980원', x: .4, y: .7, w: .15, h: .03 });
  assert.ok(tagsFromLines(many, { productBox: PRODUCT }).some(t => t.price === 3980), 'the tag next to the product is kept among many');
});
