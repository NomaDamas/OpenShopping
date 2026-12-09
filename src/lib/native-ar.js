// AR mode in the iOS app: Apple's AR engine owns the camera and shares it with this page.
// The native view shows the live camera behind the (transparent) page and sends frames here; they are drawn into a canvas
// whose stream feeds the page's <video>, so scanning, tracking and research work exactly as with a normal camera.
// Priced products are pinned natively as 3D labels at their real place (they stay put while walking); when tracking is
// lost the app clears every pin and they are placed again when the products are seen again.
const handler = () => globalThis.webkit?.messageHandlers?.ar;
export const nativeArAvailable = () => typeof handler()?.postMessage === 'function';

let canvas = null, ctx = null, stream = null, active = false;
const pinned = new Map();   // id -> label already sent
let onReset = null;

/** Start the shared AR camera; returns a MediaStream for the page's <video>, or null when unavailable. */
export function startNativeAr({ reset } = {}) {
  if (!nativeArAvailable() || typeof HTMLCanvasElement === 'undefined') return null;
  const w = 540, h = Math.round(w * (innerHeight / Math.max(1, innerWidth)));
  canvas = canvas || document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  stream = canvas.captureStream?.(12) || null;
  if (!stream) return null;
  onReset = reset || null;
  globalThis.__howmuchAr = {
    frame: b64 => {
      if (!active) return;
      globalThis.__howmuchArFrames = (globalThis.__howmuchArFrames || 0) + 1;   // for the app's self-test
      const img = new Image();
      img.onload = () => { if (active) ctx.drawImage(img, 0, 0, w, h); };
      img.src = 'data:image/jpeg;base64,' + b64;
    },
    reset: () => { pinned.clear(); onReset?.(); },
    unsupported: () => { active = false; onReset?.('unsupported'); },
  };
  active = true;
  pinned.clear();
  handler().postMessage({ op: 'start', width: w, height: h });
  document.documentElement.classList.add('native-ar');
  return stream;
}

export function stopNativeAr() {
  if (!active) return;
  active = false;
  pinned.clear();
  try { handler().postMessage({ op: 'stop' }); } catch { /* bridge gone */ }
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  document.documentElement.classList.remove('native-ar');
}
export const nativeArActive = () => active;

/** Pin (or relabel) a product at a point of the screen (0..1). */
export function pinNative(id, x, y, label) {
  if (!active || !(x >= 0 && x <= 1 && y >= 0 && y <= 1) || !label) return;
  const key = String(id);
  if (pinned.get(key) === label) return;
  pinned.set(key, label);
  try { handler().postMessage({ op: 'pin', id: key, x, y, label }); } catch { /* bridge gone */ }
}
export function unpinNative(id) {
  const key = String(id);
  if (!pinned.has(key)) return;
  pinned.delete(key);
  try { handler().postMessage({ op: 'unpin', id: key }); } catch { /* bridge gone */ }
}
export const isPinnedNative = id => pinned.has(String(id));
export const pinnedIds = () => [...pinned.keys()];
