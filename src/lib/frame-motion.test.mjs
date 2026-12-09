import test from 'node:test';
import assert from 'node:assert/strict';
import { bestShift, health } from './frame-motion.js';
const W = 64, H = 48;
const scene = (ox, oy) => { const a = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = i - ox, y = j - oy; a[j * W + i] = 120 + 60 * Math.sin(x / 5) * Math.cos(y / 4) + (x > 20 && x < 30 && y > 10 && y < 25 ? 70 : 0); } return a; };
test('scene sliding right/down is measured as a positive shift', () => {
  const r = bestShift(scene(0, 0), scene(3, 2)); assert.deepEqual([r.dx, r.dy], [3, 2]); assert.ok(r.residual < 5);
  const q = bestShift(scene(5, 0), scene(1, -1)); assert.deepEqual([q.dx, q.dy], [-4, -1]);
});
test('a still camera measures no shift', () => { const r = bestShift(scene(2, 2), scene(2, 2)); assert.deepEqual([r.dx, r.dy], [0, 0]); });

test('a different scene still leaves a large residual after the best alignment; the same scene does not', () => {
  const other = new Float32Array(W * H).map((_, i) => ((i * 2654435761) >>> 0) % 256);
  assert.ok(bestShift(scene(0, 0), other).residual > 30);
  assert.ok(bestShift(scene(0, 0), scene(4, 3)).residual < 30);
});
test('covered lens and darkness are blind; a normal scene is not', () => {
  assert.equal(health(new Float32Array(W * H).fill(3)).blind, true);
  assert.equal(health(new Float32Array(W * H).fill(140)).blind, true);        // perfectly flat: a covered lens
  assert.equal(health(new Float32Array(W * H).map((_, i) => 8 + (i % 7))).blind, true);   // dark with sensor noise
  assert.equal(health(scene(0, 0)).blind, false);
});
