// BYOK ("bring your own keys"): the shopper's own model-provider key and SerpApi key (Google Lens). Pure JavaScript with no
// browser or server dependency, so the same rules run in the app, the web gateway, the engine — and later in an engine that
// runs on the phone and calls the providers directly.
//
// Wire shape (one JSON field on the requests that need a model: research / jobs, sellers, observe, decide):
//   byok: { provider, baseUrl, apiKey, model, serpApiKey }
// The keys live only on the phone (encrypted). They travel with each request over HTTPS, are used for that request only and
// are never stored, logged, cached or echoed by the server.

/** What HowMuch calls: the Responses API (`/responses`) with images and the provider-hosted `web_search` tool for every price
 *  search, seller search, label / shelf read and pick; `/chat/completions` only for the early name.
 *  search: true = verified to have both; 'beta' = the provider's Responses API is in beta (the key check tells whether the
 *  chosen model can do it); false = not supported (no Responses API), kept in the list only to say so. */
export const PROVIDERS = {
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.1-terra', search: true, keysUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…' },
  xai: { name: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', model: 'grok-4.20-0309-non-reasoning', search: true, keysUrl: 'https://console.x.ai', keyHint: 'xai-…' },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-6.1-terra', search: 'beta', keysUrl: 'https://openrouter.ai/settings/keys', keyHint: 'sk-or-…' },
  gemini: { name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-4-neon', search: false, keysUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…' },
};
export const SERPAPI_KEYS_URL = 'https://serpapi.com/manage-api-key';
export const PROVIDER_IDS = Object.keys(PROVIDERS);

const KEY_RE = /^[\x21-\x7e]{16,400}$/;          // printable ASCII, no spaces: a key can never break a header or a log line
const MODEL_RE = /^[A-Za-z0-9][\w.:/@+-]{0,99}$/;
const SERP_RE = /^[A-Za-z0-9_-]{20,128}$/;
const privateHost = h => h !== h.replace(/\.+$/, '') || !h.includes('.') || /^\d+(\.\d+){3}$/.test(h) || h.includes(':') || h.startsWith('[') || /\.(local|localhost|internal|lan|home|test|example|invalid|corp|intranet|arpa)$/.test(h);

/** The provider's base URL: a preset's own (fixed: the server never calls an address the shopper typed), or — only where the
 *  server allows it (self-hosting, HOWMUCH_BYOK_CUSTOM_BASE=1) — a custom https address on a public host. */
export function cleanBaseUrl(raw, provider, { allowCustom = false } = {}) {
  if (PROVIDERS[provider]) return PROVIDERS[provider].baseUrl;
  if (provider !== 'custom' || !allowCustom || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || u.search || u.hash || privateHost(u.hostname.toLowerCase())) return '';
    return (u.origin + u.pathname).replace(/\/+$/, '');
  } catch { return ''; }
}

/** Shape check of a request's `byok`. -> { ok: true, byok: {…} | null } or { ok: false } (malformed: the request is refused).
 *  The model part counts only when complete (provider, key, model; the base URL comes from the preset); the SerpApi key alone
 *  is fine (the server's model key does the rest). Nothing here is ever logged. */
export function parseByok(raw, { allowCustom = false } = {}) {
  if (raw === undefined || raw === null) return { ok: true, byok: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const out = {};
  const has = v => typeof v === 'string' && v.trim() !== '';
  if (has(raw.apiKey) || has(raw.provider) || has(raw.model) || has(raw.baseUrl)) {
    const provider = String(raw.provider || '').trim(), apiKey = String(raw.apiKey || '').trim();
    const model = has(raw.model) ? String(raw.model).trim() : PROVIDERS[provider]?.model || '';
    const baseUrl = cleanBaseUrl(raw.baseUrl, provider, { allowCustom });
    if (!baseUrl || !KEY_RE.test(apiKey) || !MODEL_RE.test(model)) return { ok: false };
    Object.assign(out, { provider, baseUrl, apiKey, model });
  }
  if (has(raw.serpApiKey)) { const s = String(raw.serpApiKey).trim(); if (!SERP_RE.test(s)) return { ok: false }; out.serpApiKey = s; }
  return { ok: true, byok: Object.keys(out).length ? out : null };
}
/** The parts of a stored record that pass the shape check, each on its own (a bad SerpApi key never drops a good model key). */
export function validParts(raw, opts = {}) {
  const { serpApiKey, ...model } = raw || {}, out = {};
  if (model.apiKey) { const p = parseByok(model, opts); if (p.ok && p.byok) Object.assign(out, p.byok); }
  if (serpApiKey) { const p = parseByok({ serpApiKey }, opts); if (p.ok && p.byok) out.serpApiKey = p.byok.serpApiKey; }
  return out;
}
export const hasModelKey = byok => Boolean(byok && byok.apiKey && byok.baseUrl && byok.model);
/** The server's own model key (self-hosting / the owner's instance). */
export const serverHasModelKey = (env = {}) => Boolean((env.VLM_API_KEY || env.OPENAI_API_KEY) && (env.VLM_BASE_URL || env.OPENAI_BASE_URL) && (env.VLM_MODEL || env.OPENAI_VLM_MODEL));

/** The environment one request runs with: the shopper's provider, key and model replace the server's for every model call of
 *  that request (the server's other model names and reasoning settings are for its own models, so they are cleared). */
export function byokEnv(env = {}, byok = null) {
  if (!byok) return env;
  const out = { ...env, ...(byok.serpApiKey ? { SERPAPI_KEY: byok.serpApiKey } : {}) };
  if (!hasModelKey(byok)) return out;
  return { ...out, VLM_API_KEY: byok.apiKey, VLM_BASE_URL: byok.baseUrl, VLM_MODEL: byok.model, OPENAI_API_KEY: '', OPENAI_BASE_URL: '', OPENAI_VLM_MODEL: '',
    HOWMUCH_LIGHT_MODEL: byok.model, HOWMUCH_AGENT_EFFORT: '', HOWMUCH_QUICK_EFFORT: 'off', HOWMUCH_BYOK_PROVIDER: byok.provider, HOWMUCH_BYOK_ACTIVE: '1' };
}

/** The error the app turns into "connect your keys". */
export const byokError = (code = 'byok_required') => Object.assign(Error(code), { code, status: 401 });
export const BYOK_CODES = new Set(['byok_required', 'byok_invalid', 'byok_quota']);   // (a malformed byok is a 400 invalid_byok)
export const byokCodeOf = e => BYOK_CODES.has(e?.code) ? e.code : BYOK_CODES.has(e?.message) ? e.message : '';

/** A fetch for one BYOK request: calls to the shopper's provider never follow a redirect, and it notes when the provider
 *  refused the key (401/403) or has no credit (402, or 429 insufficient_quota), so a failed answer can say so (byok_invalid /
 *  byok_quota) instead of a generic failure. */
export function byokFetch(fetchImpl, byok, flags) {
  const base = byok?.baseUrl || '';
  return async (input, init) => {
    const u = typeof input === 'string' ? input : input?.url || String(input || '');
    const mine = base && u.startsWith(base + '/');
    const res = await (fetchImpl || globalThis.fetch)(input, mine ? { ...init, redirect: 'error' } : init);
    if (mine) try {
      if (res.status === 401 || res.status === 403) flags.invalid = true;
      else if (res.status === 402) flags.quota = true;
      else if (res.status === 429) { if (/insufficient_quota|credit|billing/i.test(await res.clone().text().then(t => t.slice(0, 2000), () => ''))) flags.quota = true; }
      else if (res.ok) flags.ok = true;
    } catch { /* best effort */ }
    return res;
  };
}
export const byokFailure = flags => flags?.ok ? '' : flags?.invalid ? 'byok_invalid' : flags?.quota ? 'byok_quota' : '';

// ---- Redaction: no key ever reaches a log line, an analytics event or an error report ----
const known = new Set();
/** The app registers the keys it holds; scrubSecrets() then removes them from any text. */
export function registerSecrets(...values) { known.clear(); for (const v of values) if (typeof v === 'string' && v.length >= 12) known.add(v); }
const SECRET_SHAPES = /\b(?:sk-[A-Za-z0-9_-]{12,}|sk-or-[A-Za-z0-9_-]{12,}|xai-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{30,45}|[a-f0-9]{64})\b/g;
export function scrubSecrets(text, extra = []) {
  if (typeof text !== 'string' || !text) return text;
  let s = text;
  for (const v of [...known, ...extra]) if (typeof v === 'string' && v.length >= 12) s = s.split(v).join('[key]');
  return s.replace(SECRET_SHAPES, '[key]');
}
/** A copy of a request body without `byok` (or the older googleKey): for anything that keeps, logs or forwards diagnostics. */
export function withoutKeys(body) {
  if (!body || typeof body !== 'object') return body;
  const { byok, googleKey, ...rest } = body;   // eslint-disable-line no-unused-vars
  return rest;
}

// ---- The key check behind "확인": cheap calls, nothing stored ----
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const timed = (signal, ms) => signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
/** model: GET /models (free: is the key valid?), then one tiny Responses call with a 1-pixel picture and the web_search tool
 *  (a few hundred tokens, no search is run: can this model read pictures and search?). serp: SerpApi's account page (free).
 *  -> { model?: { status, search }, serp?: { status, searchesLeft } }; status: ok | invalid | quota | no_responses |
 *  unsupported_model | unreachable. Provider answers are never passed on (they could quote the key). */
export async function checkKeys(byok, { fetchImpl = (...a) => globalThis.fetch(...a), signal } = {}) {
  const out = {};
  const jobs = [];
  if (hasModelKey(byok)) jobs.push((async () => {
    const auth = { authorization: 'Bearer ' + byok.apiKey };
    try {
      const m = await fetchImpl(byok.baseUrl + '/models', { headers: auth, redirect: 'error', signal: timed(signal, 8000) });
      if (m.status === 401 || m.status === 403) return out.model = { status: 'invalid', search: false };
      if (m.status === 402) return out.model = { status: 'quota', search: false };
      const r = await fetchImpl(byok.baseUrl + '/responses', { method: 'POST', redirect: 'error', headers: { ...auth, 'content-type': 'application/json' }, signal: timed(signal, 20000),
        body: JSON.stringify({ model: byok.model, max_output_tokens: 64, tools: [{ type: 'web_search' }], tool_choice: 'auto',
          input: [{ role: 'user', content: [{ type: 'input_text', text: 'Reply with the single word OK. Do not search.' }, { type: 'input_image', image_url: TINY_PNG }] }] }) });
      if (r.ok) return out.model = { status: 'ok', search: true };
      // a 404 is "no Responses API" only where the provider has none; elsewhere it is a model name the account cannot use
      const body = r.status === 404 ? await r.text().then(t => t.slice(0, 2000), () => '') : '';
      const notFound = PROVIDERS[byok.provider]?.search === false || !/model|endpoint/i.test(body) ? 'no_responses' : 'unsupported_model';
      out.model = { status: r.status === 401 || r.status === 403 ? 'invalid' : r.status === 402 || r.status === 429 ? 'quota' : r.status === 404 ? notFound : r.status === 405 ? 'no_responses' : r.status === 400 || r.status === 422 ? 'unsupported_model' : 'unreachable', search: false };
    } catch { out.model = { status: 'unreachable', search: false }; }
  })());
  if (byok?.serpApiKey) jobs.push((async () => {
    try {
      const r = await fetchImpl('https://serpapi.com/account.json?api_key=' + encodeURIComponent(byok.serpApiKey), { redirect: 'error', signal: timed(signal, 8000) });
      if (r.status === 401 || r.status === 403) return out.serp = { status: 'invalid' };
      if (!r.ok) return out.serp = { status: 'unreachable' };
      const d = await r.json().catch(() => ({}));
      const left = Number(d?.total_searches_left ?? d?.plan_searches_left);
      out.serp = { status: d?.error ? 'invalid' : 'ok', ...(Number.isFinite(left) ? { searchesLeft: Math.max(0, Math.round(left)) } : {}) };
    } catch { out.serp = { status: 'unreachable' }; }
  })());
  await Promise.all(jobs);
  return out;
}
