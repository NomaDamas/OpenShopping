// The iPhone app offers the system's own cut-out (native/ios/Shell/Lift.swift): about 25 ms per frame on an iPhone 13 mini, so an
// object can be cut out again in every frame instead of being followed by a server. It has no memory and lumps touching things
// together, so this file decides when an answer can be trusted; when it cannot, the caller goes back to SAM on the server.
const handler = () => globalThis.webkit?.messageHandlers?.lift;
export const liftAvailable = () => typeof handler()?.postMessage === 'function';
const box = s => ({ x: s.x, y: s.y, width: s.width, height: s.height });
const ring = r => Array.isArray(r) && r.length >= 3 && r.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y));

/** frame: a canvas. -> { selection } or { reason }. `point` picks what is under the finger, `prev` continues the last outline.
 *  `anySize`: the label scan box — a close-up may fill the view, so the tap's size limit does not apply. */
export async function lift(frame, { point, prev, anySize = false } = {}) {
  let r; try { r = await handler().postMessage({ image: frame.toDataURL('image/jpeg', .7).split(',')[1], ...(point ? { point } : {}), ...(prev ? { prev: box(prev) } : {}) }); } catch { return { reason: 'failed' }; }
  if (!r?.ok || !ring(r.polygon)) return { reason: r?.reason || 'failed' };
  const selection = { ...box(r), polygon: r.polygon, contours: (r.contours || []).filter(ring) };
  if (!selection.contours.length) selection.contours = [r.polygon];
  return anySize || plausible(selection, prev) ? { selection } : { reason: point ? 'merged' : 'jumped' };
}
/** A tap: a very large lump is probably several things. Following: the outline may not suddenly double or halve. */
export function plausible(s, prev) {
  const a = s.width * s.height; if (!prev) return a > .002 && a < .45;
  const k = a / Math.max(1e-6, prev.width * prev.height); return k > .5 && k < 2 && a < .9;
}
