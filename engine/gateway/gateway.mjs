// Hosted gateway: admits a request (token, quotas, pools), answers from the shared cache when it can, otherwise runs
// the research core with the private strategy, and records cost and time per search.
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
/** Constant-time comparison (hashes first, so the lengths never leak either). */
const sameSecret = (a, b) => typeof a === 'string' && timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(String(b)).digest());
import { createGate, signToken } from '../quota/index.mjs';
import { strategy, lightStrategy } from '../strategy/index.mjs';
import { markByok } from '../analytics/index.mjs';

const json = (res, n, body, h = {}) => { res.writeHead(n, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...h }); res.end(JSON.stringify(body)); };
const readBody = async (req, max) => { let n = 0; const c = []; for await (const x of req) { n += x.length; if (n > max) throw Object.assign(Error('too_large'), { status: 413 }); c.push(x); } try { return JSON.parse(Buffer.concat(c).toString() || '{}'); } catch { throw Object.assign(Error('bad_json'), { status: 400 }); } };

/** core: { agentResearch(body, deps), quickName(images, opts) } from the public HowMuch repository.
 *  verifiers: { web(proof, ip) -> bool, app(proof, ip) -> bool }. They must really check; there is no permissive default. */
export function createGateway({ core, store, secret, verifiers = {}, trustProxy = false, limits, adminToken, categories = null }) {
  const gate = createGate({ secret, counters: store.counters, limits });
  const ipOf = req => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
  return http.createServer(async (req, res) => {
    try {
      const route = new URL(req.url, 'http://x').pathname, ip = ipOf(req);
      if (req.method === 'POST' && route === '/v1/token') {
        const b = await readBody(req, 8e3), tier = b.platform === 'web' ? 'web' : ['ios', 'android'].includes(b.platform) ? 'app' : null;
        if (!tier) return json(res, 400, { error: 'platform_required' });
        const ok = await verifiers[tier]?.(b.proof, ip).catch(() => false);
        if (!ok) return json(res, 403, { error: 'verification_failed' });
        return json(res, 200, { token: signToken(secret, { tier }), tier });
      }
      if (req.method === 'POST' && route === '/v1/research') {
        const adm = gate.admit({ token: (req.headers.authorization || '').replace(/^Bearer /, ''), ip });
        if (!adm.ok) return json(res, adm.status, { error: adm.reason }, adm.status === 429 ? { 'retry-after': '3600' } : {});
        const body = await readBody(req, 25e6);
        // BYOK (the core's src/lib/byok-core.js): a malformed byok is refused, never replaced by the server's key
        const bk = core.parseByok ? core.parseByok(body.byok, { allowCustom: process.env.HOWMUCH_BYOK_CUSTOM_BASE === '1' }) : { ok: true, byok: null };
        if (!bk.ok) return json(res, 400, { error: 'invalid_byok' });
        if (core.hasModelKey?.(bk.byok)) markByok();
        else if (core.serverHasModelKey && !core.serverHasModelKey(process.env)) return json(res, 401, { error: 'byok_required' });
        let metric = {}; const t0 = Date.now();
        const deps = { cache: store.cache, strategy: adm.mode === 'light' ? lightStrategy : strategy, onMetric: m => { metric = m; },
          ...(categories ? { categories: () => categories.list(), resolveCategory: (a, who) => categories.resolve(a, who) } : {}) };   // identity.category through the open registry
        let result;
        if (adm.mode === 'cache_only') {
          const images = [body.imageContext?.cutoutDataUrl || body.cutoutDataUrl].filter(Boolean);
          const q = images.length ? await core.quickName(images, { language: String(body.locale || '').startsWith('ko') ? 'Korean' : 'English', ...(core.byokEnv ? { env: core.byokEnv(process.env, bk.byok) } : {}) }).catch(() => null) : null;
          const m = core.marketFor?.(body), market = m ? `${m.region || ''}|${m.currency || ''}` : '';   // the cache is per market
          result = (q?.name && await store.cache.find(body.modelHint || q.name, process.env, { market, strong: Boolean(body.modelHint), ...(core.reuseMatches ? { match: core.reuseMatches } : {}) })) || { status: 'budget_exhausted', candidates: q?.name ? [{ name: q.name, confidence: .6 }] : [], offers: [], note: 'daily_budget_cache_only' };
          metric.cache = !!result.pricingMode;
        } else result = await core.agentResearch(body, { ...deps, signal: AbortSignal.timeout(150000) });
        const agents = (metric.agents || []).filter(Boolean), cached = !!metric.cache || adm.mode === 'cache_only' && !!result.pricingMode;
        gate.commit(adm, { paid: !cached && adm.mode !== 'cache_only' });
        store.ledger.record({ tier: adm.tier, mode: adm.mode, cache: cached, status: result.status, totalMs: Date.now() - t0,
          inputTokens: agents.reduce((n, a) => n + (a.inputTokens || 0), 0), outputTokens: agents.reduce((n, a) => n + (a.outputTokens || 0), 0), searches: agents.reduce((n, a) => n + (a.searches || 0), 0) });
        return json(res, 200, { ...result, serving: { mode: adm.mode, cache: cached } });
      }
      if (req.method === 'POST' && route === '/v1/observations') {
        const adm = gate.admit({ token: (req.headers.authorization || '').replace(/^Bearer /, ''), ip });
        if (!adm.ok) return json(res, adm.status, { error: adm.reason });
        const b = await readBody(req, 2e3); if (b.consent !== true) return json(res, 400, { error: 'consent_required' });
        try { store.observations.add(b); } catch { return json(res, 400, { error: 'invalid_observation' }); }
        return json(res, 204, {});
      }
      if (req.method === 'GET' && route === '/v1/admin/summary' && adminToken && sameSecret(req.headers.authorization, 'Bearer ' + adminToken))
        return json(res, 200, { ledger: store.ledger.summary(), poolLeft: { app: gate.poolLeft('app'), web: gate.poolLeft('web') } });
      return json(res, 404, { error: 'not_found' });
    } catch (e) { const code = core.byokCodeOf?.(e); if (code) return json(res, 401, { error: code }); return json(res, [400, 413].includes(e?.status) ? e.status : 500, { error: e?.status ? e.message : 'server_error' }); }
  });
}
