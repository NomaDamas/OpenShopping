// The app's side of the shelf price tags for one + scan (design: src/lib/price-tag.js). Browser only (canvas).
//   startTagRead(): at the capture, at once — the small product crop for Lens, the downscaled frame (≤ 1024 px) for the engine's
//     tag reader when this device has no text reader, and on the iPhone app the phone's own read of the WHOLE frame (Vision), which
//     gives both the packaging's lines (inside the product) and every tag around it. Nothing here is waited for by the request.
//   decideTag(): which tag is this product's and whether its price may show (the shared match + the 0.3×–3× band).
//   tagThumb(): the card's thumbnail with the tag in it and where the amber outline goes (the web: the tag is known only after
//     the server read it, so it shows there instead of on the camera view).
import { tagsFromLines, matchTag, unionCrop, lensQueryFor, storePriceOk } from './price-tag.js';
import { encodeLensCrop, dataUrlBytes } from './lens.js';

const shrink = (c, max) => { const k = Math.min(1, max / Math.max(c.width, c.height)); if (k >= 1) return c; const o = document.createElement('canvas'); o.width = Math.max(1, Math.round(c.width * k)); o.height = Math.max(1, Math.round(c.height * k)); o.getContext('2d').drawImage(c, 0, 0, o.width, o.height); return o; };
const inBox = (l, b) => { const cx = (Number(l.x) || 0) + (Number(l.w) || 0) / 2, cy = (Number(l.y) || 0) + (Number(l.h) || 0) / 2; return cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height; };

/** source: the captured frame (canvas); box: the product in it (0..1). ocr: the phone reads text itself; readFrame(canvas) ->
 *  { lines, ms } | null. onDevice(read): called when the phone's read is done. */
export function startTagRead({ source, box, ocr = false, readFrame = null, onDevice = null, now = () => performance.now() } = {}) {
  const t0 = now(); let frame = shrink(source, 1024);
  let frameUrl = '', lens = null;
  const ctx = {
    box, hasOcr: Boolean(ocr && readFrame), device: null, startedAt: t0, active: false,
    /** The downscaled frame as a JPEG (the engine's tag reader). */
    // (the request takes at most 700 000 characters for it: a busy frame goes smaller, never over)
    frameUrl: () => frameUrl || (frameUrl = (() => { try { for (const [side, q] of [[1024, .72], [1024, .58], [800, .55]]) { const u = shrink(frame, side).toDataURL('image/jpeg', q); if (/^data:image\/jpeg;base64,[A-Za-z0-9+/]/.test(u) && u.length <= 680000) return u; } } catch { /* no frame */ } return ''; })()),
    /** The product alone, small, for Lens. */
    lensCrop: () => lens || (source ? (lens = encodeLensCrop(source, box)) : null),
    /** The product with its tag, for Lens (when the packaging already names the tag). */
    unionCrop: tagBox => source ? encodeLensCrop(source, unionCrop(box, tagBox)) : null,
    get frame() { return frame; },
    /** The full-size frame is let go once the request is sent; the small one when the answer is in (WebKit's canvas memory). */
    dropSource: () => { source = null; },
    release: () => { source = null; frame = null; },
  };
  if (ctx.hasOcr) {
    const big = shrink(source, 1600);
    ctx.devicePromise = Promise.resolve().then(() => readFrame(big)).catch(() => null).then(r => {
      const lines = Array.isArray(r?.lines) ? r.lines.filter(l => l && typeof l.t === 'string') : [];
      ctx.device = r ? { tags: tagsFromLines(lines, { productBox: box }), packaging: lines.filter(l => inBox(l, box)).map(l => String(l.t).trim().slice(0, 80)).filter(Boolean).slice(0, 24), ms: Math.round(now() - t0) } : { tags: [], packaging: [], ms: Math.round(now() - t0), failed: true };
      try { onDevice?.(ctx.device); } catch { /* the card is updated elsewhere */ }
      return ctx.device;
    });
  } else ctx.devicePromise = Promise.resolve(null);
  return ctx;
}

/** The request's tag fields for the first search: the phone's tags (when read by now) or the frame for the engine; the Lens
 *  picture (the product, or the product with its tag when the packaging already matches one) and Lens's text query.
 *  -> { fields, lensUnion, lensQ, lensBytes, early } */
export function requestFields(ctx, { printed = [] } = {}) {
  const fields = {}; let lensUnion = false, lensQ = '', early = null;
  if (!ctx) return { fields, lensUnion, lensQ, lensBytes: 0, early };
  let lens = ctx.lensCrop();
  if (ctx.hasOcr) {
    if (ctx.device) {
      fields.tags = ctx.device.tags; fields.tagMs = ctx.device.ms;
      early = matchTag(ctx.device.tags, { printed: [...printed, ...ctx.device.packaging], productBox: ctx.box });
      if (early.confident) { const u = ctx.unionCrop(early.tag.box); if (u) { lens = u; lensUnion = true; } lensQ = lensQueryFor(early); if (lensQ) fields.lensQ = lensQ; }
    }
  } else { const f = ctx.frameUrl(); if (f) fields.tagFrameDataUrl = f; }
  if (lens?.dataUrl) fields.lensDataUrl = lens.dataUrl;
  ctx.active = Boolean(fields.tags || fields.tagFrameDataUrl || ctx.hasOcr);   // the phone's read still running counts too
  ctx.dropSource();
  return { fields, lensUnion, lensQ, lensBytes: lens?.dataUrl ? dataUrlBytes(lens.dataUrl) : 0, early };
}

/** Which tag is this product's now, and may its price show? tags: the tags read; name: the product's name (Lens's / the result's:
 *  it decides); printed: the packaging's lines; online: the verified online price (the 0.3×–3× band), when known.
 *  -> { match, tag, show, reason } */
export function decideTag({ tags, name = '', printed = [], box = null, online = null } = {}) {
  const match = matchTag(tags || [], { name, printed, productBox: box });
  if (!match.confident) return { match, tag: null, show: false, reason: match.reason || 'not_confident' };
  if (!storePriceOk(match.tag.price, online)) return { match, tag: match.tag, show: false, reason: 'out_of_band' };
  return { match, tag: match.tag, show: true, reason: '' };
}

/** The size printed on the tag, with its count ("120g 5입", "500ml"), for the unit price, or ''. */
export function tagSize(tag) {
  const t = String(tag?.text || '').normalize('NFKC').replace(/\(?\s*\d+(?:\.\d+)?\s*(?:g|ml|kg|l|개|매|입)\s*당[^\d]*[\d,]+\s*원?\s*\)?/giu, ' ');
  const size = /(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?)\s*(kg|g|ml|l)(?![\p{L}\p{N}])/iu.exec(t), count = /(?<![\p{L}\p{N}.])(\d{1,3})\s*(개입|입|개|팩|매)(?![\p{L}\p{N}])/u.exec(t);
  return [size ? size[1] + size[2] : '', count ? count[1] + count[2] : ''].filter(Boolean).join(' ');
}

/** The card's thumbnail with the tag in it: the union of the product and the tag cut from the frame, and the tag's place in it
 *  (percent) for the amber outline. -> { src, aspect, ring } or null. */
export function tagThumb(ctx, tagBox) {
  try {
    const u = unionCrop(ctx.box, tagBox, .015); if (!u || !ctx.frame?.width) return null;   // the frame was let go: no thumbnail
    const W = ctx.frame.width, H = ctx.frame.height, sw = Math.max(4, Math.round(u.width * W)), sh = Math.max(4, Math.round(u.height * H));
    const k = Math.min(1, 160 / Math.max(sw, sh)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    c.getContext('2d').drawImage(ctx.frame, Math.round(u.x * W), Math.round(u.y * H), sw, sh, 0, 0, c.width, c.height);
    const src = c.toDataURL('image/jpeg', .8); c.width = 0; c.height = 0;
    const pct = v => Math.round(v * 1000) / 10;
    return { src, aspect: sw / sh, ring: { left: pct((tagBox.x - u.x) / u.width), top: pct((tagBox.y - u.y) / u.height), width: pct(tagBox.width / u.width), height: pct(tagBox.height / u.height) } };
  } catch { return null; }
}
