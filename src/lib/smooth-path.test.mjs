import test from 'node:test';
import assert from 'node:assert/strict';
import { smoothRingPath, smoothContoursPath } from './smooth-path.js';

test('smoothRingPath outputs a closed quadratic Bezier curve starting with M and ending with Z', () => {
  const square = [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.6, y: 0.6 }, { x: 0.2, y: 0.6 }];
  const d = smoothRingPath(square);
  assert.match(d, /^M0\.2 0\.4 /);
  assert.ok(d.includes('Q0.2 0.2 0.4 0.2'));
  assert.ok(d.endsWith('Z'));
});

test('smoothContoursPath preserves ring count (Z count) for masks with holes', () => {
  const outer = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
  const hole = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 }];
  const d = smoothContoursPath([outer, hole]);
  assert.equal(d.split('Z').length, 3);
});
