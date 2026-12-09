// The phone's own engine: the routes the app calls (/api/research, /api/decide, /api/observe, /api/sellers, /api/byok/*,
// /api/fx) answered on the phone, with the same engine (engine/) and the same request / answer rules (server/api-core.mjs) as a
// self-hosted server — no PC, no server. Every outside call (the AI provider's /responses with web_search, SerpApi's Lens upload
// and search, shop and bookshop pages for the verify tier, the ECB rates) goes through the one `fetchImpl` it is given: the
// native bridge in the iPhone / Android app (src/lib/native-fetch.js), window.fetch in a plain browser (AI providers only).
// The shopper's keys come with each request (BYOK) and live only for that request; nothing here logs or stores them.
import { compatFetch } from '../../engine/platform/provider-compat.mjs';
import './process-shim.js';
import { core } from '../../engine/core.mjs';
import { createEngine } from '../../engine/agent/engine.mjs';
import { createPortableCache } from '../../engine/store/portable.mjs';
import { researchBody, researchEvents, decideEvents, sellerBatches, sellersAsk, sanitizeSellerOffers } from '../../server/api-core.mjs';
import { isValidResearchInput } from '../../server/research-contract.mjs';
import { isValidDecideInput, isValidObserveInput, sanitizeDecision, sanitizeObservations, sanitizeShelf, sanitizeLabelCheck, unitOptsFrom } from '../../server/decide.mjs';
import { ecbRates } from '../../server/market.mjs';
import { parseByok, hasModelKey, byokCodeOf, checkKeys } from '../lib/byok-core.js';

/** The engine's settings in the app: no server keys (each request brings the shopper's), one plain answer per model call. */
export const LOCAL_ENV = Object.freeze({ HOWMUCH_AGENT_STREAM: '0', HOWMUCH_METRICS: 'off' });
const MODEL_ROUTES = new Set(['/api/research', '/api/jobs', '/api/decide', '/api/observe', '/api/sellers']);
export const LOCAL_ROUTES = new Set([...MODEL_ROUTES, '/api/byok/status', '/api/byok/check', '/api/fx', '/api/image-search/status']);
const any = (...s) => AbortSignal.any(s.filter(Boolean));

/** fetchImpl: the one way out. cache: the same-product cache (createPortableCache). env: extra engine settings (tests). */
export function createLocalApi({ fetchImpl, cache = createPortableCache(), env = {}, timeoutMs = 180000 } = {}) {
  if (typeof fetchImpl !== 'function') throw Error('fetch_required');
  const settings = { ...LOCAL_ENV, ...env };
  fetchImpl = compatFetch(fetchImpl);   // a shopper's own xAI key: the provider refuses OpenAI-only options
  const engine = createEngine({ core, env: settings, fetchImpl, pageFetch: fetchImpl, lensFetch: fetchImpl });
  let active = 0;

  /** One request. `emit(event)` gets ndjson events when `stream`; returns { status, body } (body undefined when streamed). */
  async function handle(route, input, { stream = false, signal, emit = () => {} } = {}) {
    if (route === '/api/byok/status') return { status: 200, body: { required: true, customBase: false, local: true } };
    if (route === '/api/image-search/status') return { status: 200, body: { available: false } };
    if (route === '/api/fx') { try { const fx = await ecbRates({ fetchImpl }); return { status: 200, body: { rates: fx.rates, date: fx.date, source: fx.url } }; } catch { return { status: 503, body: { error: 'exchange_rate_unavailable' } }; } }
    if (route === '/api/byok/check') {
      const p = parseByok(input?.byok);
      if (!p.ok || !p.byok) return { status: 400, body: { error: 'invalid_byok' } };
      return { status: 200, body: await checkKeys(p.byok, { fetchImpl, signal: any(signal, AbortSignal.timeout(30000)) }) };
    }
    if (!MODEL_ROUTES.has(route)) return { status: 404, body: { error: 'not_found' } };
    // the model routes: the shopper's keys, checked; only the clean copy goes on to the engine (no server keys here)
    const p = parseByok(input?.byok);
    if (!p.ok) return { status: 400, body: { error: 'invalid_byok' } };
    if (input && typeof input === 'object') { const { byok: _raw, ...rest } = input; input = p.byok ? { ...rest, byok: p.byok } : rest; }
    if (!hasModelKey(p.byok)) return { status: 401, body: { error: 'byok_required' } };
    const counted = route === '/api/research' || route === '/api/jobs' || route === '/api/decide';   // as on the server: at most 4 searches / decisions at once
    if (counted && active >= 4) return { status: 429, body: { error: 'busy' } };
    if (counted) active++;
    try { return await run(route, input, { stream, signal, emit }); }
    catch (e) { const code = byokCodeOf(e); if (code) return { status: 401, body: { error: code } }; return { status: e?.status || 502, body: { error: 'upstream_unavailable' } }; }
    finally { if (counted) active--; }
  }

  async function run(route, input, { stream, signal, emit }) {
    if (route === '/api/sellers') {
      const uo = unitOptsFrom(input), ask = sellersAsk(input, uo), limit = any(signal, AbortSignal.timeout(60000));
      if (!ask) return { status: 400, body: { error: 'invalid_input' } };
      if (stream || input?.stream === true) {
        let n = 0; const batch = sellerBatches(uo.currency, clean => emit({ offers: clean })), take = list => { n = batch(list); };
        try { const out = await engine.sellers(ask, { signal: limit, onOffers: take }); take(out?.offers); }
        catch (e) { const c = byokCodeOf(e); if (c && !n) emit({ error: c }); }
        emit({ done: true }); return { status: 200 };
      }
      const out = await engine.sellers(ask, { signal: limit }).catch(e => { if (byokCodeOf(e)) throw e; return { offers: [] }; });
      return { status: 200, body: { offers: sanitizeSellerOffers(out?.offers, uo.currency) } };
    }
    if (route === '/api/observe') {
      if (!isValidObserveInput(input)) return { status: 400, body: { error: 'invalid_image' } };
      const mode = input?.mode, label = ['label', 'ingredients'].includes(mode), empty = () => label ? sanitizeLabelCheck({}) : { aisle: '', items: [], observedAt: new Date().toISOString() };
      const data = await engine.observe(input, { signal: any(signal, AbortSignal.timeout(mode === 'shelf' ? 22000 : 16000)) }).catch(e => { if (byokCodeOf(e)) throw e; return null; });
      if (!data) return { status: 200, body: empty() };
      return { status: 200, body: label ? sanitizeLabelCheck(data) : mode === 'shelf' ? sanitizeShelf(data, unitOptsFrom(input)) : sanitizeObservations(data, unitOptsFrom(input)) };
    }
    if (route === '/api/decide') {
      if (!isValidDecideInput(input)) return { status: 400, body: { error: 'frame_or_compare_required' } };
      const limit = any(signal, AbortSignal.timeout(Math.min(60000, timeoutMs)));
      if (!stream) return { status: 200, body: sanitizeDecision(await engine.decide(input, { signal: limit }), input.question, input.currency) };
      emit({ phase: 'scanning' });
      const ev = decideEvents(input, emit);
      try { const out = await engine.decide(input, { signal: limit, onPhase: e => ev.event(e) }); ev.event({ result: out }); emit({ result: ev.result() }); }
      catch (e) { emit({ error: byokCodeOf(e) || 'decide_failed' }); }
      return { status: 200 };
    }
    // /api/research (and /api/jobs, which the app does not use on the phone: answered the same way)
    if (!isValidResearchInput(input)) return { status: 400, body: { error: 'image_and_selection_required' } };
    const limit = any(signal, AbortSignal.timeout(timeoutMs)), body = researchBody(input);
    const research = onPhase => engine.research(body, { signal: limit, cache, onPhase });
    if (!stream) { const ev = researchEvents(null); return { status: 200, body: ev.validated(await research(undefined)) }; }
    emit({ phase: 'identifying' });
    const ev = researchEvents(emit);
    try { const out = await research(e => { try { ev.event(e); } catch { /* a malformed event is not shown */ } }); ev.event({ result: out }); emit({ result: ev.result() }); }
    catch (e) { emit({ error: byokCodeOf(e) || 'research_failed' }); }
    return { status: 200 };
  }

  return { handle, routes: LOCAL_ROUTES, cache };
}
