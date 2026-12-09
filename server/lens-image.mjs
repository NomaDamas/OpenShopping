// Google Lens (through SerpApi) and the shopper's photo. The primary path needs no HowMuch host at all: the photo is uploaded to
// SerpApi with a SerpApi key (`POST https://serpapi.com/image`, at most 500 KB -> an image_id valid for 10 minutes) and searched
// with `engine=google_lens&image_id=…` (src/lib/lens.js on the phone, the engine (engine/) on a server). This file holds what the
// web gateway adds:
//   - the per-request SerpApi key the app sends (BYOK, `byok.serpApiKey`): shape-checked and forwarded to the engine for that one
//     request, never logged, stored or echoed;
//   - `lensImageHost`, an OPTIONAL fallback (off by default) for a Lens search by public image URL: the photo is kept in memory
//     under an unguessable 128-bit token and served at GET /api/lens-image/<token>.jpg (no auth, no caching), deleted after
//     120 s, after 3 fetches or when the research is done. Another host (e.g. object storage with signed links) can be plugged
//     in through the same interface: { enabled, publish(dataUrl) -> { url, release() } | null, serve(req, res, path) -> bool }.

export const LENS_MAX_BYTES = 500 * 1024;   // SerpApi's upload limit; the public-URL host keeps the same bound
/** The shopper's own SerpApi key (BYOK): shape and length only. */
export const userSerpKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(v.trim()) ? v.trim() : '';
/** An image the phone already uploaded to SerpApi itself (its image_id). */
export const lensImageIdOf = v => typeof v === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(v) ? v : '';
const IMAGE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;
/** The app's Lens copy of the photo (a JPEG it compressed to 500 KB), or ''. */
export const lensDataUrlOf = v => typeof v === 'string' && v.length <= LENS_MAX_BYTES * 4 / 3 + 64 && IMAGE.test(v) ? v : '';
const TOKEN_PATH = /^(?:\/preview)?\/api\/lens-image\/([0-9a-f]{32})\.jpg$/;
export const isLensImagePath = path => TOKEN_PATH.test(String(path || ''));

/** No host: the default. */
export const noLensImageHost = { enabled: false, publish: () => null, serve: () => false };

/** The in-memory public-URL host. base: the public origin the image is served from (https only, e.g. https://how-much.example). */
export function createLensImageHost({ base, ttlMs = 120000, maxFetches = 3, maxBytes = LENS_MAX_BYTES, maxImages = 64, now = Date.now, random = n => globalThis.crypto.getRandomValues(new Uint8Array(n)), timers = globalThis } = {}) {
  let origin = '';   // the origin, or the origin + /preview (a preview build behind the same tunnel)
  try { const u = new URL(String(base || '')), p = u.pathname.replace(/\/+$/, ''); if (u.protocol === 'https:' && !u.username && !u.password && (p === '' || p === '/preview')) origin = u.origin + p; } catch { /* off */ }
  if (!origin) return noLensImageHost;
  const images = new Map();   // token -> { bytes, type, until, left, timer }
  const drop = token => { const e = images.get(token); if (!e) return; timers.clearTimeout(e.timer); images.delete(token); };
  const sweep = () => { const t = now(); for (const [k, e] of images) if (e.until <= t) drop(k); };
  function publish(dataUrl) {
    const m = typeof dataUrl === 'string' ? IMAGE.exec(dataUrl) : null;
    if (!m || m[2].length > maxBytes * 4 / 3 + 4) return null;
    const bytes = Buffer.from(m[2], 'base64');
    if (!bytes.length || bytes.length > maxBytes) return null;
    sweep();
    while (images.size >= maxImages) drop(images.keys().next().value);   // the oldest goes first
    const token = Array.from(random(16), b => b.toString(16).padStart(2, '0')).join('');   // 128 bits (WebCrypto: Node and the app alike)
    const timer = timers.setTimeout(() => drop(token), ttlMs); timer?.unref?.();
    images.set(token, { bytes, type: m[1].toLowerCase().replace('jpg', 'jpeg'), until: now() + ttlMs, left: maxFetches, timer });
    return { url: `${origin}/api/lens-image/${token}.jpg`, release: () => drop(token) };
  }
  /** Answers GET /api/lens-image/<token>.jpg (also under /preview). Returns false for any other path. Never logs the token. */
  function serve(req, res, path) {
    const m = TOKEN_PATH.exec(String(path || ''));
    if (!m) return false;
    const head = { 'cache-control': 'no-store, no-cache, max-age=0', pragma: 'no-cache', expires: '0', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...head, allow: 'GET, HEAD' }); res.end(); return true; }
    sweep();
    const e = images.get(m[1]);
    if (!e) { res.writeHead(404, { ...head, 'content-type': 'text/plain' }); res.end('not found'); return true; }
    if (req.method === 'GET') { e.left--; if (e.left <= 0) drop(m[1]); }
    res.writeHead(200, { ...head, 'content-type': e.type, 'content-length': e.bytes.length });
    res.end(req.method === 'HEAD' ? undefined : e.bytes);
    return true;
  }
  return { enabled: true, publish, serve, get size() { return images.size; } };
}
/** LENS_PUBLIC_BASE (e.g. https://how-much.example) turns the public-URL fallback on; unset: off. */
// The TTL is never longer than the 2 minutes the privacy policy promises.
export const lensImageHostFromEnv = (env = process.env) => env.LENS_PUBLIC_BASE ? createLensImageHost({ base: env.LENS_PUBLIC_BASE, ttlMs: Math.max(5000, Math.min(120000, Number(env.LENS_IMAGE_TTL_MS) || 120000)) }) : noLensImageHost;
