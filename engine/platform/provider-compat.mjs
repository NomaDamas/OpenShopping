// Request options some model providers refuse. xAI (api.x.ai) answers 400 to OpenAI-only options, so one rejected option kills
// the whole call: `search_context_size` on the web_search tool, and a reasoning effort sent to a "non-reasoning" model.
// compatFetch strips them for that provider only; every other request passes through untouched.
const XAI = /^https:\/\/api\.x\.ai\//i;

/** The body as xAI accepts it (a new object; null when nothing had to change). */
export function xaiBody(body) {
  if (!body || typeof body !== 'object') return null;
  let changed = false;
  const out = { ...body };
  if (Array.isArray(out.tools)) out.tools = out.tools.map(t => {
    if (t && typeof t === 'object' && 'search_context_size' in t) { changed = true; const { search_context_size: _s, ...rest } = t; return rest; }
    return t;
  });
  if (/non-reasoning/i.test(String(out.model || ''))) {
    if ('reasoning' in out) { delete out.reasoning; changed = true; }
    if ('reasoning_effort' in out) { delete out.reasoning_effort; changed = true; }
  }
  return changed ? out : null;
}

/** A fetch that makes requests to xAI acceptable; any other URL, method or body goes to `fetchImpl` as it is. */
export function compatFetch(fetchImpl) {
  return function fetchCompat(input, init) {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    if (!XAI.test(url) || !init || typeof init.body !== 'string') return fetchImpl(input, init);
    let parsed; try { parsed = JSON.parse(init.body); } catch { return fetchImpl(input, init); }
    const fixed = xaiBody(parsed);
    return fetchImpl(input, fixed ? { ...init, body: JSON.stringify(fixed) } : init);
  };
}
