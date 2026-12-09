import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePolygon, overlayPlacement, coverTransform, screenToMediaSelection } from './geometry.js';

test('normalizes a freeform selection to a bounded polygon', () => {
  const selection = normalizePolygon([{ x: .8, y: .7 }, { x: .2, y: .1 }, { x: 1.2, y: -.2 }]);
  assert.deepEqual(selection.x, .2);
  assert.deepEqual(selection.y, 0);
  assert.equal(selection.width, .8);
  assert.equal(selection.height, .7);
  assert.equal(selection.polygon.length, 3);
});

test('flips overlay side when anchor is near the right edge', () => {
  assert.equal(overlayPlacement({ x: .8, y: .4 }).side, 'left');
  assert.equal(overlayPlacement({ x: .3, y: .4 }).side, 'right');
});

test('maps screen selection through object-fit cover', () => {
  const transform = coverTransform({ width: 390, height: 844 }, { width: 1920, height: 1080 });
  assert.ok(transform.offsetX > 0);
  const selection = screenToMediaSelection({ x: .25, y: .25, width: .5, height: .5 }, { width: 390, height: 844 }, { width: 1920, height: 1080 });
  assert.ok(selection.x >= 0 && selection.x <= 1);
  assert.ok(selection.width > 0 && selection.width <= 1);
});

test('a loop around an object and a rub over it are told apart', async () => {
  const { readStroke } = await import('./geometry.js');
  const ring = Array.from({ length: 30 }, (_, i) => ({ x: .5 + .2 * Math.cos(i / 29 * 6.1), y: .5 + .15 * Math.sin(i / 29 * 6.1) }));
  assert.equal(readStroke(ring).loop, true);
  const zigzag = Array.from({ length: 40 }, (_, i) => ({ x: i % 2 ? .6 : .4, y: .3 + i * .01 })), r = readStroke(zigzag);
  assert.equal(r.loop, false); assert.equal(r.points.length, 12); assert.ok(r.points.every(p => p.x >= .4 && p.x <= .6));
  const line = readStroke([{ x: .2, y: .2 }, { x: .5, y: .5 }]); assert.equal(line.loop, false); assert.deepEqual(line.points, [{ x: .2, y: .2 }, { x: .5, y: .5 }]);
});
