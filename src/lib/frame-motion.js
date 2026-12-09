// Sensor-free camera motion: how far did the scene slide between two frames? A 64x48 grayscale copy of the video is
// block-matched against the previous one (whole-frame translation, +-8 px). The summed shift lets a lost object's outline
// travel with the scene, so it leaves the screen when the camera pans away instead of staying glued to the glass.
const W = 64, H = 48, R = 8;
export const CUT_RESIDUAL = 30, BLIND_MEAN = 22, BLIND_SPREAD = 3;
/** Is this frame unusable (covered lens or darkness)? Mean brightness very low, or almost no contrast at all. */
export function health(a) { let m = 0; for (let i = 0; i < a.length; i++) m += a[i]; m /= a.length; let v = 0; for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2; const sd = Math.sqrt(v / a.length); return { mean: m, sd, blind: m < BLIND_MEAN || sd < BLIND_SPREAD }; }
export function createFrameMotion() {
  const canvas = typeof document === 'undefined' ? null : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = canvas?.getContext('2d', { willReadFrequently: true });
  let prev = null, x = 0, y = 0, dark = 0, lastCut = 0, wasBlind = false;
  const gray = video => { g.drawImage(video, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, a = new Float32Array(W * H); for (let i = 0; i < a.length; i++) a[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11; return a; };
  return {
    /** Call a few times per second with the live <video>; returns the accumulated scene shift in frame-normalized units. */
    update(video) {
      if (!g || !video?.videoWidth) return { x, y };
      let cur; try { cur = gray(video); } catch { return { x, y }; }
      // Blind frame (lens covered, dark room): nothing to match against. Three frames in a row, so a blink does not count.
      const h = health(cur); dark = h.blind ? dark + 1 : 0;
      let event = null;
      if (wasBlind && !h.blind) { wasBlind = false; prev = cur; return { x, y, event: 'recovered', blind: false }; }   // first usable frame after the cover is gone
      if (dark === 3) { event = 'blind'; wasBlind = true; }
      else if (dark > 3) { prev = cur; return { x, y, event: null, blind: true }; }   // keep waiting; no shift is estimated from a blank image
      else if (prev && !h.blind) {
        const s = bestShift(prev, cur); x += s.dx / W; y += s.dy / H;
        // A different scene (camera switched, turned around, uncovered): even the best alignment still differs a lot.
        const now = Date.now(); if (s.residual > CUT_RESIDUAL && now - lastCut > 600) { lastCut = now; event = 'cut'; }
      }
      prev = cur; return { x, y, event, blind: dark >= 3 };
    },
    reset() { prev = null; dark = 0; wasBlind = false; },
    get: () => ({ x, y }),
  };
}
/** Shift (dx,dy) such that cur(p) ~ prev(p - shift): the scene moved by +shift between the frames. */
export function bestShift(prev, cur) {
  let best = Infinity, bx = 0, by = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let sum = 0, n = 0;
    for (let j = Math.max(0, dy); j < Math.min(H, H + dy); j += 2) for (let i = Math.max(0, dx); i < Math.min(W, W + dx); i += 2) { sum += Math.abs(cur[j * W + i] - prev[(j - dy) * W + (i - dx)]); n++; }
    sum /= Math.max(n, 1); if (sum < best - 1e-6 || (Math.abs(sum - best) <= 1e-6 && Math.hypot(dx, dy) < Math.hypot(bx, by))) { best = sum; bx = dx; by = dy; }
  }
  return { dx: bx, dy: by, residual: best };
}
