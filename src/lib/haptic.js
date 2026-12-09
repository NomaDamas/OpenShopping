// Haptic feedback that works in the iOS app shell (navigator.vibrate does not exist on iOS):
// the native `haptic` bridge plays UIKit feedback; Android / web fall back to navigator.vibrate patterns.
// Auto-scan pause: one short, strong buzz (owner request). Android app: full-strength one-shot through the native bridge.
const PATTERNS = { pause: [55], resume: [20], tick: [12], warn: [20, 40, 20], success: [15, 30, 15] };
export function haptic(kind = 'tick') {
  try {
    const h = typeof window !== 'undefined' && window.webkit?.messageHandlers?.haptic;
    if (h) { h.postMessage(kind); return true; }
    const a = typeof window !== 'undefined' && window.HowMuchAndroidHaptic;
    if (a?.play) { a.play(kind); return true; }
    if (typeof navigator !== 'undefined' && navigator.vibrate) return navigator.vibrate(PATTERNS[kind] || PATTERNS.tick);
  } catch { /* feedback is best effort */ }
  return false;
}
