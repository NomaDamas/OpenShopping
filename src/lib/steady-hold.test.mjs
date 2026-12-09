import test from 'node:test';
import assert from 'node:assert/strict';
import { createSteadyHold, sampleMotionSignature } from './steady-hold.js';

const makeSig = (baseVal, jitter = 0) => {
  const a = new Float32Array(192);
  for (let i = 0; i < a.length; i++) a[i] = ((i % 7) - 3) * 18 + baseVal + ((i % 2 ? 1 : -1) * jitter);
  return a;
};

test('createSteadyHold completes 2s lock smoothly despite handheld micro-shake and a single micro-bump', () => {
  const hold = createSteadyHold({ holdMs: 2000, showAfterMs: 240 });
  let locked = false;
  for (let t = 0; t <= 2200; t += 120) {
    // Natural +/- 6..9 unit handheld micro-shake every frame, plus one 1-tick bump at t=960
    const jitter = t === 960 ? 16 : (t % 240 === 0 ? 7 : -6);
    const r = hold.update(makeSig(0, jitter), t);
    if (t >= 360 && t < 2000) assert.ok(r.pct > 0, `progress should not wipe at t=${t}`);
    if (r.locked) locked = true;
  }
  assert.equal(locked, true, 'must reach 2s lock with gentle hand tremor');
});

test('createSteadyHold resets immediately when moving to a genuinely different object', () => {
  const hold = createSteadyHold({ holdMs: 2000, showAfterMs: 240 });
  const objA = makeSig(0, 0);
  const objB = new Float32Array(192).map((_, i) => ((i % 5) - 2) * 35); // different scene pattern
  hold.update(objA, 0);
  const mid = hold.update(objA, 1200);
  assert.ok(mid.pct >= 50);
  const panned = hold.update(objB, 1320);
  assert.equal(panned.moved, true);
  assert.equal(panned.pct, 0);
  // Holding steady on the new object locks again after 2s
  const relocked = hold.update(objB, 3400);
  assert.equal(relocked.locked, true);
});


test('motion signature: 16×12 cells are the mean of 4×4 blocks of the 64×48 sample of the middle of the view', () => {
  const W = 64, H = 48, data = new Uint8ClampedArray(W * H * 4), calls = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = (x + y) % 2 ? 200 : 0, p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = (x >> 2) === 0 ? 255 : v; data[p + 3] = 255; }
  const ctx = { drawImage: (...a) => calls.push(a), getImageData: () => ({ data }) };
  const buffer = { width: W, height: H, getContext: () => ctx };
  const sig = sampleMotionSignature({ videoWidth: 1920, videoHeight: 1440 }, buffer);
  assert.deepEqual(calls[0].slice(1), [346, 202, 1229, 922, 0, 0, 64, 48], 'the same middle 64% as the + hold');
  assert.equal(sig.length, 192);
  const cell = i => sig[i] + (255 + 15 * 100) / 16;   // undo the mean: first column 255, the rest a 0/200 checkerboard → 100
  assert.ok(Math.abs(cell(0) - 255) < 1e-3 && Math.abs(cell(1) - 100) < 1e-3, 'a fine checkerboard averages out instead of aliasing');
  assert.ok(Math.abs(sig.reduce((s, v) => s + v, 0)) < 1e-2, 'mean removed');
});
