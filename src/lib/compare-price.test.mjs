import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePrice } from './compare-price.js';

const o = (id, price) => ({ id, price, currency: 'USD', url: 'https://shop.example/' + id });
test('type estimate: compared by its minimum, not the first offer', () => {
  const r = { pricingMode: 'type_estimate', estimate: { min: 5.97, max: 19.99, currency: 'USD' }, offers: [o('a', 14.99), o('b', 5.97)] };
  assert.equal(comparePrice(r).price, 5.97);
});
test('exact model: the lowest offer the server marked', () => {
  assert.equal(comparePrice({ lowest: 'b', offers: [o('a', 30), o('b', 11.99)] }).price, 11.99);
});
test('no lowest marked: representative minimum, then the cheapest offer — never offers[0]', () => {
  assert.equal(comparePrice({ representative: { min: 9, currency: 'USD' }, offers: [o('a', 20), o('b', 9)] }).price, 9);
  assert.equal(comparePrice({ offers: [o('a', 20), o('b', 12)] }).price, 12);
  assert.equal(comparePrice({}).price, null);
});
