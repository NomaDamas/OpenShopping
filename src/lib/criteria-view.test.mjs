import test from 'node:test';
import assert from 'node:assert/strict';
import { criteriaView, criterionText } from './criteria-view.js';
import { setLang } from './i18n.js';
import { createAnalytics } from './analytics.js';

const L = (id, price, extra = {}) => ({ id, url: `https://shop${id}.com/p`, merchant: `shop${id}.com`, title: 'Cola 500ml', price, currency: 'KRW', condition: 'new', availability: 'in_stock', ...extra });
test('a card\'s criteria view (#94): none without criteria; the best fit with one line why; misfits last; alternatives; a used price not found is said', () => {
  setLang('ko');
  const result = { offers: [L('a', 12500), L('b', 13000, { rating: 4.8, reviewCount: 1200 }), L('c', 9000, { availability: 'sold_out', rating: 5, reviewCount: 9999 })], representative: { currency: 'KRW' },
    alternatives: [L('x', 11000, { name: 'Other', rating: 4.9, reviewCount: 900 })] };
  assert.equal(criteriaView({ result }), null);
  const v = criteriaView({ result, criteria: [{ key: 'rating' }] });
  assert.equal(v.top.item.id, 'b', 'sold-out listings never win');
  assert.equal(v.why, '리뷰 4.8 · 1,200개, ₩500 더 비쌈');
  assert.deepEqual(v.rows.map(e => [e.item.id, e.fits]), [['b', true], ['a', true]]);
  assert.equal(v.alternatives[0].why, '리뷰 4.9 · 900개');
  const used = criteriaView({ result: { ...result, usedNotFound: true }, criteria: [{ key: 'condition', value: 'used' }] });
  assert.equal(used.top, null); assert.equal(used.usedNotFound, true);
  assert.equal(criterionText({ key: 'ingredient', value: 'no_sugar' }), '무설탕');
  assert.equal(criterionText({ key: 'budget', value: 30000 }, 'KRW'), '₩30,000 이하');
  setLang('en');
  assert.equal(criterionText({ key: 'origin', value: 'domestic' }), 'Made here');
});
test('question_asked carries the criteria read from the question', () => {
  const sent = [];
  const a = createAnalytics({ key: 'k', host: 'https://ph.example', appVersion: 't', platform: 'web', storage: null, fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; } });
  const seen = []; a.onTrack((event, props) => seen.push({ event, props }));
  a.question('리뷰 좋은 무설탕', { criteria: ['rating', 'ingredient:no_sugar'] });
  a.question('이거 얼마야');
  const qs = seen.filter(e => e.event === 'question_asked').map(e => e.props);
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0].criteria, ['rating', 'ingredient:no_sugar']); assert.deepEqual(qs[1].criteria, []);
});
