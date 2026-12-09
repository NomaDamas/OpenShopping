// iPhone app: on-device "is a label legible?" check (native/ios/Shell/Lift.swift, TextSpot). Elsewhere it is unavailable and the
// page asks the server directly, as before.
const handler = () => globalThis.webkit?.messageHandlers?.ocr;
export const ocrAvailable = () => typeof handler()?.postMessage === 'function';
/** frame: a canvas → number of readable characters (−1 when the check could not run). */
export async function readableChars(frame) {
  try { const r = await handler().postMessage({ image: frame.toDataURL('image/jpeg', .75).split(',')[1] }); return r?.ok ? Number(r.chars) || 0 : -1; } catch { return -1; }
}
/** Shelf mode: text lines and barcodes with positions (0..1), or null when unavailable. */
export async function readLines(frame) {
  try { const r = await handler().postMessage({ mode: 'lines', image: frame.toDataURL('image/jpeg', .85).split(',')[1] }); return r?.ok ? { lines: r.lines || [], barcodes: r.barcodes || [], ms: r.ms } : null; } catch { return null; }
}
