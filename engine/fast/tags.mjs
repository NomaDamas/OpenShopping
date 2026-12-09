// The shelf price tags of one scan, on the engine's side (design: src/lib/price-tag.js). Two sources:
//   device — the phone's own text reader read them (iPhone Vision over the whole frame) and the app sent them with the request;
//   server — no text reader on this device (a web browser; Android without ML Kit): ONE cheap model call reads every tag in the
//            downscaled full frame (`tagFrameDataUrl`, ≤ 1024 px), started at t=0 in parallel with Lens. Nothing waits for it:
//            the name and the first price never do. Its tags go to the app as a `tags` phase the moment they are read.
// The match (which tag is this product's) is the shared rule: the packaging's print filters, the name (Lens's once it answered)
// decides, a tie goes by position. The same code runs in the server engine and in the phone's in-app engine.
import { TAG_PROMPT, parseTagReads, cleanTags, matchTag } from '../../src/lib/price-tag.js';

export const TAG_MS = 8000;
const IMAGE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
/** The downscaled full frame for the tag reader (≤ 1024 px JPEG, so well under 700 KB), or ''. */
export const tagFrameOf = body => typeof body?.tagFrameDataUrl === 'string' && body.tagFrameDataUrl.length <= 700000 && IMAGE.test(body.tagFrameDataUrl) ? body.tagFrameDataUrl : '';
const textOf = d => (d?.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []).map(c => c.text || '').join('');

/** One model call: every price tag in the frame -> { tags, ms, error? }. Any failure is "no tags" (never an error for the scan). */
export async function readTags(frame, { fetchImpl, env = {}, signal, ms = Number(env.TAG_MS || TAG_MS), now = () => Date.now() } = {}) {
  const t0 = now(), base = String(env.VLM_BASE_URL || '').replace(/\/$/, ''), model = env.TAG_MODEL || env.FAST_MODEL || env.VLM_MODEL;
  if (!frame || !base || !env.VLM_API_KEY || !model || typeof fetchImpl !== 'function') return { tags: [], ms: 0, error: 'off' };
  try {
    const r = await fetchImpl(base + '/responses', { method: 'POST', headers: { authorization: 'Bearer ' + env.VLM_API_KEY, 'content-type': 'application/json' },
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ms)]),
      body: JSON.stringify({ model, ...(String(model).includes('terra') ? { reasoning: { effort: 'none' } } : {}), max_output_tokens: 900,
        input: [{ role: 'user', content: [{ type: 'input_text', text: TAG_PROMPT }, { type: 'input_image', image_url: frame, detail: 'high' }] }] }) });
    if (!r.ok) return { tags: [], ms: now() - t0, error: 'http' };
    return { tags: parseTagReads(textOf(await r.json())), ms: now() - t0 };
  } catch { return { tags: [], ms: now() - t0, error: 'error' }; }
}

/** The tags of one research. body: the research body (tags / tagMs from the phone, or tagFrameDataUrl); printed: the packaging's own
 *  lines; productBox: the product in the frame (0..1). read: () => Promise<{tags, ms}> for the server source. onTags(event): the
 *  `tags` phase. -> { source, now(), ready, match(name), summary(name) } */
export function createTagRun({ body = {}, printed = [], productBox = null, read = null, onTags = null } = {}) {
  const device = cleanTags(body.tags);
  const deviceMs = Number.isFinite(body.tagMs) && body.tagMs >= 0 ? Math.round(Math.min(body.tagMs, 60000)) : 0;
  const source = Array.isArray(body.tags) ? 'device' : read ? 'server' : 'none';
  let tags = source === 'device' ? device : null, ms = source === 'device' ? deviceMs : 0, name = '';
  const match = n => tags?.length ? matchTag(tags, { name: n, printed, productBox }) : null;
  const ready = source !== 'server' ? Promise.resolve(tags) : read().then(r => {
    tags = r.tags; ms = Math.round(r.ms || 0);
    try { onTags?.({ phase: 'tags', source, tags, ms, matched: match(name)?.index ?? -1 }); } catch { /* a listener never breaks the scan */ }
    return tags;
  }, () => { tags = []; return tags; });
  return {
    source,
    /** The tags read so far (null while the server is still reading). */
    now: () => tags,
    ready,
    /** The best name known (Lens's): a `tags` phase sent later is matched against it. */
    setName: n => { if (typeof n === 'string' && n.trim()) name = n.trim(); },
    match,
    /** research result's `tags`: what was read, which one is this product's (by the final name), how long the reading took. */
    summary: (finalName = name, extra = {}) => {
      const m = match(finalName || name);
      return { source, count: tags?.length || 0, ms, list: (tags || []).slice(0, 12), matched: m?.confident ? m.index : -1, by: m?.confident ? m.by : '', pending: tags === null, ...extra };
    },
  };
}
