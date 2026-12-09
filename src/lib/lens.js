// Google Lens through SerpApi, callable from the phone with the shopper's own SerpApi key (BYOK) — no HowMuch host needed:
//   1. POST https://serpapi.com/image (multipart: `image` JPEG/PNG/WebP at most 500 KB, `api_key`) -> { image_id }, valid 10 min
//   2. GET  https://serpapi.com/search.json?engine=google_lens&image_id=…&hl=…&country=…&api_key=…
// A browser page may be refused by CORS, so every call goes through `lensFetch()`: the iPhone / Android shell can provide a native
// fetch (no CORS) as `globalThis.howmuchNativeFetch(url, init)` returning a Response-like object ({ ok, status, json() }; for the
// upload, `init.body` is a FormData); without it the page's own fetch is used. The key is never logged or stored here.
// The engine (engine/) does the same with the key the app forwards (`byok.serpApiKey` in the research body); when the cut-out is over
// 500 KB the app also sends `lensDataUrl`, a JPEG copy small enough for the upload (shrinkForLens).

import { lensCropPlan, LENS_STEPS, LENS_CROP, pickLensEncoding } from './price-tag.js';

export const LENS_MAX_BYTES = 500 * 1024;
export const LENS_UPLOAD = 'https://serpapi.com/image', LENS_SEARCH = 'https://serpapi.com/search.json';

/** The fetch SerpApi is reached with: the native shell's (no CORS) when it provides one, else the page's. */
export const lensFetch = () => typeof globalThis.howmuchNativeFetch === 'function' ? globalThis.howmuchNativeFetch : (...a) => globalThis.fetch(...a);
/** A SerpApi key as the shopper typed it: shape and length only. */
export const validSerpKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(v.trim()) ? v.trim() : '';
/** Bytes of a base64 data URL (without decoding it). */
export const dataUrlBytes = u => { const m = /^data:[^;,]+;base64,([A-Za-z0-9+/=]*)$/.exec(typeof u === 'string' ? u : ''); if (!m) return 0; const b = m[1], pad = b.endsWith('==') ? 2 : b.endsWith('=') ? 1 : 0; return Math.max(0, Math.floor(b.length * 3 / 4) - pad); };
const IMAGE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;
/** Google's interface language and country for the shopper's region. */
const LOCALE = { KR: ['ko', 'kr'], JP: ['ja', 'jp'], CN: ['zh-cn', 'cn'], TW: ['zh-tw', 'tw'], HK: ['zh-tw', 'hk'], US: ['en', 'us'], GB: ['en', 'uk'], CA: ['en', 'ca'], AU: ['en', 'au'], EU: ['de', 'de'] };
export const lensLocale = region => { const r = String(region || 'KR').toUpperCase(), l = LOCALE[r]; return l ? { hl: l[0], country: l[1] } : { hl: 'en', country: /^[A-Z]{2}$/.test(r) ? r.toLowerCase() : 'us' }; };

const toBlob = dataUrl => { const m = IMAGE.exec(dataUrl || ''); if (!m) return null; let bin; try { bin = atob(m[2]); } catch { return null; } const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new Blob([bytes], { type: m[1].toLowerCase() }); };
/** Upload the photo (a data URL of at most 500 KB) -> its image_id. Throws 'lens_image_too_large' / 'lens_upload_failed' (never the key). */
export async function uploadLensImage(dataUrl, { key, fetchImpl = lensFetch(), signal } = {}) {
  if (!validSerpKey(key)) throw Error('lens_key_required');
  if (dataUrlBytes(dataUrl) > LENS_MAX_BYTES) throw Error('lens_image_too_large');
  const blob = toBlob(dataUrl); if (!blob?.size || blob.size > LENS_MAX_BYTES) throw Error('lens_image_invalid');
  const form = new FormData(); form.append('image', blob, 'product.' + blob.type.split('/')[1]); form.append('api_key', validSerpKey(key));
  let r, d = null;
  try { r = await fetchImpl(LENS_UPLOAD, { method: 'POST', body: form, headers: { accept: 'application/json' }, signal }); d = await r.json().catch(() => null); } catch { throw Error('lens_upload_failed'); }
  if (!r?.ok || typeof d?.image_id !== 'string' || !d.image_id) throw Error('lens_upload_failed');
  return d.image_id;
}
/** Google Lens for an uploaded image (imageId) or a public image URL -> SerpApi's answer (visual_matches, knowledge_graph…).
 *  "No results" is an empty answer. Throws 'lens_search_failed' (never the key). */
export async function searchLens({ imageId = '', url = '', key, region = 'KR', fetchImpl = lensFetch(), signal } = {}) {
  if (!validSerpKey(key)) throw Error('lens_key_required');
  if (imageId ? !/^[A-Za-z0-9_-]{6,128}$/.test(imageId) : !/^https:\/\//i.test(String(url))) throw Error('lens_image_invalid');   // nothing to search: the key is not sent
  const { hl, country } = lensLocale(region);
  const q = new URLSearchParams({ engine: 'google_lens', ...(imageId ? { image_id: imageId } : { url }), hl, country, api_key: validSerpKey(key) });
  let r, d = null;
  try { r = await fetchImpl(LENS_SEARCH + '?' + q, { headers: { accept: 'application/json' }, signal }); d = await r.json().catch(() => null); } catch { throw Error('lens_search_failed'); }
  if (d && typeof d.error === 'string' && /any results/i.test(d.error)) return { visual_matches: [] };
  if (!r?.ok || !d || typeof d !== 'object' || d.error) throw Error('lens_search_failed');
  return d;
}
/** Both steps: the photo -> { imageId, data }. */
export async function lensLook(dataUrl, opts = {}) { const imageId = await uploadLensImage(dataUrl, opts); return { imageId, data: await searchLens({ ...opts, imageId }) }; }

/** A JPEG copy of the photo small enough for SerpApi's upload (browser only: canvas): white behind a transparent cut-out, lower
 *  quality, then smaller, until it fits. Resolves '' when it cannot. */
export function shrinkForLens(dataUrl, { maxBytes = LENS_MAX_BYTES, doc = globalThis.document } = {}) {
  const size = dataUrlBytes(dataUrl);
  if (!size) return Promise.resolve('');
  if (size <= maxBytes && /^data:image\/jpeg/i.test(dataUrl)) return Promise.resolve(dataUrl);
  if (!doc?.createElement || typeof Image === 'undefined') return Promise.resolve('');
  return new Promise(res => {
    const img = new Image(), c = doc.createElement('canvas');
    const done = v => { c.width = 0; c.height = 0; res(v); };   // the canvas memory goes back at once (WebKit's limit)
    img.onload = () => {
      try {
        if (!img.naturalWidth || !img.naturalHeight) return done('');
        for (let scale = 1; scale >= .3; scale *= .75) {
          c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const g = c.getContext('2d'); if (!g) return done('');
          g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
          for (const q of [.85, .7, .55]) { const out = c.toDataURL('image/jpeg', q), n = dataUrlBytes(out); if (n > 0 && n <= maxBytes) return done(out); }   // 'data:,' (a failed canvas) is no image
        }
      } catch { /* a tainted or broken image */ }
      done('');
    };
    img.onerror = () => done('');
    img.src = dataUrl;
  });
}

/** The picture Lens gets, cut from the captured frame (browser only: canvas): the product alone, or the product with its shelf tag
 *  (`rect`, 0..1 of the frame). Small on purpose (src/lib/price-tag.js LENS_CROP): ~1024 px on the long side, JPEG ~0.72,
 *  ≤ 160 KB if it can, never over 500 KB. -> { dataUrl, bytes, width, height } or null. */
export function encodeLensCrop(source, rect, { doc = globalThis.document } = {}) {
  try {
    if (!source?.width || !source?.height || !doc?.createElement) return null;
    const sx = Math.max(0, Math.floor(rect.x * source.width)), sy = Math.max(0, Math.floor(rect.y * source.height));
    const sw = Math.max(8, Math.min(source.width - sx, Math.ceil(rect.width * source.width))), sh = Math.max(8, Math.min(source.height - sy, Math.ceil(rect.height * source.height)));
    const plan = lensCropPlan(sw, sh), c = doc.createElement('canvas'), tries = [];
    for (const [k, q] of LENS_STEPS) {
      c.width = Math.max(1, Math.round(plan.width * k)); c.height = Math.max(1, Math.round(plan.height * k));
      const g = c.getContext('2d'); if (!g) break;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/jpeg', q), bytes = dataUrlBytes(dataUrl);
      tries.push({ dataUrl, bytes, width: c.width, height: c.height });
      if (bytes > 0 && bytes <= LENS_CROP.targetBytes) break;
    }
    c.width = 0; c.height = 0;
    return pickLensEncoding(tries);
  } catch { return null; }
}
