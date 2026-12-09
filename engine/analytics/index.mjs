// Server-side product analytics (PostHog), schema in the core's docs/ANALYTICS.md:
//   llm_call  — every model call: feature, model, input/output tokens (from the response `usage`), cost_usd, latency_ms, ok;
//               a call that did not answer also has `error` (timeout | http_<status> | network | cancelled) and, when the engine
//               itself stopped it because it was no longer needed (a hedged duplicate that lost, a straggler search after the
//               answer was settled), `cancelled: true` — that is not a failure: failed = ok false and not cancelled
//   api_error — a request to the engine that failed: route, status, reason
// Events go to PostHog's HTTP batch API ({POSTHOG_HOST}/batch/) with POSTHOG_PROJECT_KEY; without them this is a no-op.
// distinct_id is the app's anonymous id from the request header x-howmuch-device (forwarded by the web gateway, server/analyze.mjs),
// so the cost of a session joins that person; requests without it count under 'engine' with no person profile.
// cost_usd uses MODEL_PRICES_JSON = {"<model>":{"in":<$ per M input tokens>,"out":<$ per M output tokens>}}; when a model is not
// priced there, the provider's own usage.cost (OpenRouter) is used if present.
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { context, setFeature, currentRequest, markByok, observeFeature } from './context.mjs';
export { setFeature, currentRequest, markByok, observeFeature };
const MODEL_PATH = /\/(responses|chat\/completions|messages)\/?$/;
const DEVICE = /^[\w-]{8,64}$/;

export function parsePrices(raw) {
  try { const p = JSON.parse(raw || '{}'); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; } catch { return {}; }
}
export function costOf(prices, model, input, output, providerCost) {
  const m = String(model || ''), p = prices[m] || prices[m.split('/').pop()] || Object.entries(prices).find(([k]) => k.split('/').pop() === m.split('/').pop())?.[1];
  if (p && Number.isFinite(+p.in) && Number.isFinite(+p.out) && (input != null || output != null)) return Math.round(((+input || 0) * +p.in + (+output || 0) * +p.out) / 1e6 * 1e6) / 1e6;
  return Number.isFinite(providerCost) ? providerCost : null;
}
/** Hosted web searches a model call ran: web_search_call items of a Responses answer, or a provider's own counter. */
export function searchesOf(d, usage) {
  const out = Array.isArray(d?.output) ? d.output.filter(o => o?.type === 'web_search_call').length : 0;
  const counted = Number(usage?.server_tool_use?.web_search_requests ?? usage?.num_web_searches ?? usage?.web_search_requests);
  return Math.max(out, Number.isFinite(counted) && counted > 0 ? counted : 0);
}
/** The spend ledger the web gateway reads for the experiment's daily dollar cap (server/spend-meter.mjs): one JSON line per
 *  model call that cost something — {t, cost (tokens × MODEL_PRICES_JSON, else the provider's cost), searches, keys, feature, model}.
 *  keys 'byok': the shopper's own key paid (left out of our spend). File 0600; a failed write never fails the call. */
export function spendSink(file) {
  if (!file) return null;
  let ready = false;
  return line => { try { if (!ready) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); ready = true; } appendFileSync(file, JSON.stringify(line) + '\n', { mode: 0o600 }); chmodSync(file, 0o600); } catch { /* best effort */ } };
}
export function usageOf(u) {
  if (!u || typeof u !== 'object') return { input: null, output: null, cost: null };
  const input = u.input_tokens ?? u.prompt_tokens ?? null, output = u.output_tokens ?? u.completion_tokens ?? null;
  return { input: Number.isFinite(input) ? input : null, output: Number.isFinite(output) ? output : null, cost: Number.isFinite(u.cost) ? u.cost : null };
}
const ROUTE_FEATURE = { '/agent/research': 'research', '/v1/research': 'research', '/agent/decide': 'decide', '/agent/observe': 'observe_memory', '/agent/sellers': 'sellers' };

export function createServerAnalytics({ env = process.env, key = env.POSTHOG_PROJECT_KEY || '', host = env.POSTHOG_HOST || '', prices = parsePrices(env.MODEL_PRICES_JSON),
  fetchImpl = globalThis.fetch, now = Date.now, timers = globalThis, flushMs = 5000, spend = spendSink(env.HOWMUCH_SPEND_FILE || '') } = {}) {
  const url = String(host).replace(/\/+$/, '') + '/batch/', enabled = Boolean(key && host);
  let queue = [], timer = null;
  function capture(event, properties = {}, store = context.getStore()) {
    if (!enabled) return null;
    const device = store?.device || '';
    const e = { event, distinct_id: device || 'engine', timestamp: new Date(now()).toISOString(),
      properties: { $lib: 'howmuch-engine', $geoip_disable: true, ...(device ? {} : { $process_person_profile: false }), ...(store?.route ? { route: store.route } : {}), ...properties } };
    queue.push(e); if (queue.length > 1000) queue = queue.slice(-1000);
    if (queue.length >= 50) flush();
    else if (!timer) { timer = timers.setTimeout(() => { timer = null; flush(); }, flushMs); timer?.unref?.(); }
    return e;
  }
  function flush() {
    if (timer) { timers.clearTimeout(timer); timer = null; }
    if (!queue.length) return Promise.resolve(false);
    const batch = queue.splice(0, queue.length);
    return Promise.resolve().then(() => fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: key, batch }), signal: AbortSignal.timeout(10000) }))
      .then(r => r?.ok !== false, () => false);
  }
  function llmCall({ feature, model, usage, latencyMs, ok, error = '', searches = 0, store = context.getStore() }) {
    const u = usageOf(usage), cost = costOf(prices, model, u.input, u.output, u.cost), f = feature || store?.feature || ROUTE_FEATURE[store?.route] || 'other';
    const byok = Boolean(store?.byok || store?.keys === 'byok'), n = Number.isFinite(searches) && searches > 0 ? searches : 0;
    if (spend && ((cost || 0) > 0 || n > 0)) spend({ t: now(), cost: cost || 0, searches: n, keys: byok ? 'byok' : 'server', feature: f, model: model || '' });
    return capture('llm_call', { feature: f, model: model || '', input_tokens: u.input, output_tokens: u.output,
      cost_usd: cost, web_searches: n, latency_ms: Math.round(latencyMs), ok: Boolean(ok),
      ...(byok ? { byok: true, keys: 'byok' } : { keys: 'server' }), ...(!ok ? { error: error || 'unknown', ...(error === 'cancelled' ? { cancelled: true } : {}) } : {}) }, store);
  }
  const apiError = ({ route, status, reason, store = context.getStore() }) => capture('api_error', { route: route || store?.route || '', status, reason: String(reason || '').slice(0, 160) }, store);
  // metering: model calls are measured when PostHog is on or the spend ledger is (HOWMUCH_SPEND_FILE)
  return { enabled, metering: enabled || Boolean(spend), capture, flush, llmCall, apiError, get queued() { return queue.length; } };
}

/** Why a model call did not answer. An abort whose reason is a timeout is a failure (the model was too slow); any other abort
 *  was the engine's own choice (hedge loser 'hedge_lost', research settled → straggler aborted) and is `cancelled`. */
export function failureOf(err, signal) {
  const reason = signal?.aborted ? signal.reason : null, name = reason?.name || err?.name || '';
  if (name === 'TimeoutError') return 'timeout';
  if (signal?.aborted || name === 'AbortError') return 'cancelled';
  return 'network';
}
/** A fetch that records llm_call for model API calls (…/responses, …/chat/completions, …/messages); every other request passes through. */
export function meterFetch(fetchImpl, analytics, { now = () => performance.now() } = {}) {
  if (fetchImpl.__howmuchMetered) return fetchImpl;
  const metered = async (input, init) => {
    const u = typeof input === 'string' ? input : input?.url || String(input);
    let path = ''; try { path = new URL(u).pathname; } catch { /* relative or invalid: not a model call */ }
    if (!(analytics.metering ?? analytics.enabled) || !MODEL_PATH.test(path)) return fetchImpl(input, init);
    const store = context.getStore(), t0 = now();
    let model = ''; try { model = JSON.parse(typeof init?.body === 'string' ? init.body : '{}').model || ''; } catch { /* not JSON */ }
    const done = (ok, usage, m, error, searches = 0) => analytics.llmCall({ model: model || m || '', usage, latencyMs: now() - t0, ok, error, searches, store });
    let res;
    try { res = await fetchImpl(input, init); } catch (e) { done(false, null, '', failureOf(e, init?.signal)); throw e; }
    if (!res?.ok) { done(false, null, '', 'http_' + (res?.status ?? 0)); return res; }
    const type = res.headers?.get?.('content-type') || '';
    if (type.includes('text/event-stream') && res.body?.tee) {
      const [mine, theirs] = res.body.tee();
      void readStreamUsage(theirs).then(({ usage, model: m, searches }) => done(true, usage, m, '', searches), e => done(false, null, '', failureOf(e, init?.signal)));
      return new Response(mine, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    if (typeof res.clone === 'function') void res.clone().json().then(d => done(true, d?.usage, d?.model, '', searchesOf(d, d?.usage)), () => done(true, null));
    else done(true, null);
    return res;
  };
  metered.__howmuchMetered = true;
  return metered;
}
async function readStreamUsage(stream) {
  const dec = new TextDecoder(); let buf = '', usage = null, model = '', done = 0, final = -1;
  const line = l => { if (!l.startsWith('data:')) return; const s = l.slice(5).trim(); if (!s || s === '[DONE]') return;
    if (s.includes('web_search_call') && s.includes('output_item.done')) { try { if (JSON.parse(s).item?.type === 'web_search_call') done++; } catch { /* partial event */ } return; }
    if (!s.includes('usage')) return;
    try { const d = JSON.parse(s), r = d.response || d; if (r.usage) { usage = r.usage; final = searchesOf(r, r.usage); } if (r.model) model = r.model; } catch { /* partial event */ } };
  for await (const chunk of stream) { buf += dec.decode(chunk, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i).trim()); buf = buf.slice(i + 1); } }
  line(buf.trim());
  return { usage, model, searches: Math.max(done, final) };   // the final answer's output lists every search; the done events are the fallback
}

/** Runs each request in its own analytics context (device id, route) and records api_error for failed answers — an HTTP
 *  error status, or an {"error": …} line in a streamed (ndjson) answer. */
export function withRequest(handler, analytics) {
  return (req, res) => {
    const device = String(req.headers['x-howmuch-device'] || ''), route = String(req.url || '').split('?')[0];
    const keys = req.headers['x-howmuch-keys'] === 'byok' ? 'byok' : req.headers['x-howmuch-keys'] === 'server' ? 'server' : '';   // set by the web gateway: whose keys pay
    const store = { device: DEVICE.test(device) ? device : '', route, feature: '', keys };
    let reason = '';
    const sniff = chunk => { if (reason || chunk == null) return; const s = typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? new TextDecoder().decode(chunk.subarray(0, 600)) : '';
      const m = s.match(/"error"\s*:\s*"([^"]{1,160})"/); if (m) reason = m[1]; };
    const write = res.write.bind(res), end = res.end.bind(res);
    res.write = (chunk, ...a) => { sniff(chunk); return write(chunk, ...a); };
    res.end = (chunk, ...a) => { sniff(typeof chunk === 'function' ? null : chunk); return end(chunk, ...a); };
    res.once('finish', () => { if (res.statusCode >= 400 || reason) analytics.apiError({ route, status: res.statusCode, reason: reason || 'http_' + res.statusCode, store }); });
    return context.run(store, () => handler(req, res));
  };
}
/** Puts every request of an http.Server (made elsewhere, e.g. the core's createAgentServer) under withRequest. */
export function instrumentServer(server, analytics) {
  const handlers = server.listeners('request');
  server.removeAllListeners('request');
  for (const h of handlers) server.on('request', withRequest(h, analytics));
  return server;
}
/** Production wiring: meter the process-wide fetch (the engine and the core it loads call models through it) and flush on exit. */
export function installServerAnalytics({ env = process.env } = {}) {
  const analytics = createServerAnalytics({ env, fetchImpl: globalThis.fetch });
  if (analytics.metering) {
    globalThis.fetch = meterFetch(globalThis.fetch, analytics);
    process.once('beforeExit', () => { void analytics.flush(); });   // a restart loses at most the last ~5 s of events
    globalThis.__howmuchAnalyticsFlush = () => analytics.flush();   // Cloud Run (server/cloudrun.mjs) sends the queue before a response ends
  }
  return analytics;
}
