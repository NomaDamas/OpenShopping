import test from 'node:test';
import assert from 'node:assert/strict';
import { sameName, lookVector, lookSim } from './same-product.js';

test('same identity key from two angles is one product', () => {
  assert.ok(sameName('jinro chamisul fresh 360ml', 'jinro chamisul fresh 360 ml'));
  assert.ok(sameName('Nongshim Shin Ramyun 120g', 'nongshim shin ramyun 120g'));
});
test('a different flavour, variant or size is another product', () => {
  assert.ok(!sameName('jinro chamisul fresh 360ml', 'jinro chamisul original 360ml'));
  assert.ok(!sameName('coca cola 500ml', 'coca cola 1.5l'));
  assert.ok(!sameName('nongshim shin ramyun 120g', 'nongshim shin ramyun black 134g'));
});
test('one read that missed the size still matches', () => {
  assert.ok(sameName('jinro chamisul fresh', 'jinro chamisul fresh 360ml'));
});
test('a shorter name matches only when the photos match too', () => {
  assert.ok(!sameName('jinro chamisul', 'jinro chamisul fresh'));
  assert.ok(sameName('jinro chamisul', 'jinro chamisul fresh', true));
  assert.ok(!sameName('cass', 'terra'), 'no shared word');
  assert.ok(!sameName('', 'cass'));
});
test('photo signature: same picture ≈1, different picture low', () => {
  const a = Array.from({ length: 192 }, (_, i) => (i * 37) % 255), b = a.map(v => v * 0.8 + 20), c = Array.from({ length: 192 }, (_, i) => (i * 91 + 13) % 255);
  assert.ok(lookSim(lookVector(a), lookVector(b)) > 0.99, 'brightness change ignored');
  assert.ok(lookSim(lookVector(a), lookVector(c)) < 0.5);
});

test('category words and pack counts added by one read do not split a product', () => {
  assert.ok(sameName('cass fresh', 'cass fresh beer'));
  assert.ok(sameName('terra', 'terra beer 453ml 8 pack'));
  assert.ok(!sameName('cass fresh beer', 'cass light beer'));
});

test('model generations are different products; category + size added on both sides is one product', () => {
  assert.ok(!sameName('airpods pro', 'airpods pro 2'));
  assert.ok(!sameName('nintendo switch', 'nintendo switch 2'));
  assert.ok(sameName('cass fresh beer', 'cass fresh 500ml'));
  assert.ok(!sameName('cass fresh 355ml', 'cass fresh 500ml'));
});
