// Adaptive handheld micro-shake calibrator for the 2-second '+' auto-lock.
// Ignores natural hand tremor, fluorescent auto-exposure flicker, and peripheral passersby,
// while resetting immediately when the user deliberately moves '+' onto a different object.

/** Sample a coarse center-focused (middle 64%) mean-normalized luminance signature so micro-tremor & exposure flicker cancel out. */
export function sampleSteadySignature(video, buffer) {
  const ctx = buffer.getContext('2d', { willReadFrequently: true });
  const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
  const sx = Math.round(vw * 0.18), sy = Math.round(vh * 0.14);
  const sw = Math.max(1, Math.round(vw * 0.64)), sh = Math.max(1, Math.round(vh * 0.64));
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, buffer.width, buffer.height);
  const data = ctx.getImageData(0, 0, buffer.width, buffer.height).data;
  const n = data.length >> 2;
  const lum = new Float32Array(n);
  let mean = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    lum[i] = y;
    mean += y;
  }
  mean /= Math.max(1, n);
  for (let i = 0; i < n; i++) lum[i] -= mean;
  return lum;
}

/**
 * The same 16×12 signature, but each cell is the mean of a 4×4 block of a 64×48 sample (buffer: a 64×48 canvas). Drawing a
 * 1920×1440 frame straight into 16×12 picks a few source pixels per cell (no area averaging on some paths: canvas sources in
 * Chromium, measured 16.7 for a 1-px shift of a shelf-like picture, 26 for 2 px), so hand tremor alone reads as "moving";
 * averaged, 1 px ≈ 1, 4 px ≈ 3, a real pan (30+ px) ≈ 18.
 */
export function sampleMotionSignature(video, buffer) {
  const ctx = buffer.getContext('2d', { willReadFrequently: true });
  const vw = video.videoWidth || video.width || 1, vh = video.videoHeight || video.height || 1, W = buffer.width, H = buffer.height, bx = W / 16, by = H / 12;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, Math.round(vw * 0.18), Math.round(vh * 0.14), Math.max(1, Math.round(vw * 0.64)), Math.max(1, Math.round(vh * 0.64)), 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data, out = new Float32Array(192), k = 1 / (bx * by);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; out[Math.floor(y / by) * 16 + Math.floor(x / bx)] += (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) * k; }
  let mean = 0; for (let i = 0; i < 192; i++) mean += out[i]; mean /= 192;
  for (let i = 0; i < 192; i++) out[i] -= mean;
  return out;
}

export function sigDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * Stateful handheld stability tracker with automatic hand-shake noise-floor calibration.
 * - Micro-shake (within calibrated floor) keeps the lock advancing smoothly.
 * - A single transient bump pauses 1 tick instead of resetting progress to 0%.
 * - Deliberate movement (2 consecutive moved ticks or a big pan) resets cleanly for the next object.
 */
export function createSteadyHold({ holdMs = 2000, showAfterMs = 240 } = {}) {
  let base = null;
  let last = null;
  let since = 0;
  let noiseFloor = 8; // initial calibrated handheld micro-shake floor (luminance units 0..255)
  let bumpStreak = 0;
  let lockedForBase = false;

  function reset(now = 0, sig = null) {
    base = sig ? new Float32Array(sig) : null;
    last = sig ? new Float32Array(sig) : null;
    since = now;
    bumpStreak = 0;
    lockedForBase = false;
  }

  function update(sig, now) {
    if (!base) {
      reset(now, sig);
      return { heldMs: 0, pct: 0, moved: false, locked: false, noiseFloor };
    }
    const step = sigDistance(sig, last);
    const drift = sigDistance(sig, base);

    const stepLimit = Math.max(13, noiseFloor * 1.9);
    const driftLimit = Math.max(22, noiseFloor * 2.9);
    const bigPan = drift > driftLimit * 1.55 || (step > stepLimit * 1.8 && drift > driftLimit);

    if (bigPan) {
      reset(now, sig);
      return { heldMs: 0, pct: 0, moved: true, locked: false, noiseFloor };
    }

    // If this frame is back near base (hand tremor returned to center), treat as steady even after a 1-tick bump.
    const withinBase = drift <= driftLimit;
    if ((!withinBase && step > stepLimit) || !withinBase || (bumpStreak === 0 && step > stepLimit)) {
      bumpStreak++;
      if (bumpStreak >= 2) {
        reset(now, sig);
        return { heldMs: 0, pct: 0, moved: true, locked: false, noiseFloor };
      }
      // Single brief micro-bump: keep `last` at the steady frame and hold progress for 1 tick without wiping to 0%.
      const held = Math.max(0, now - since);
      const pct = lockedForBase || held < showAfterMs ? 0 : Math.min(99, Math.round((held / holdMs) * 100));
      return { heldMs: held, pct, moved: false, locked: false, noiseFloor };
    }

    // Steady (within calibrated handheld micro-shake): adapt noiseFloor and gently blend base to absorb slow sway.
    last = new Float32Array(sig);
    bumpStreak = 0;
    noiseFloor = Math.max(5, Math.min(20, noiseFloor * 0.88 + Math.min(step, 20) * 0.12));
    for (let i = 0; i < base.length; i++) base[i] = base[i] * 0.90 + sig[i] * 0.10;

    const held = Math.max(0, now - since);
    if (lockedForBase) {
      return { heldMs: held, pct: 0, moved: false, locked: false, noiseFloor };
    }
    if (held >= holdMs) {
      lockedForBase = true;
      return { heldMs: held, pct: 100, moved: false, locked: true, noiseFloor };
    }
    const pct = held >= showAfterMs ? Math.min(99, Math.round((held / holdMs) * 100)) : 0;
    return { heldMs: held, pct, moved: false, locked: false, noiseFloor };
  }

  return {
    update,
    reset,
    delay(ms, now) { since = Math.max(since, now + ms); lockedForBase = false; },
    markConsumed() { lockedForBase = true; },
  };
}

