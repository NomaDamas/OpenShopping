// BYOK in the engine (self-hosted or in the app): each request may bring the shopper's own model provider, key and model (and a SerpApi key for
// Lens) in `body.byok` (shape rules: the core's src/lib/byok-core.js). Every model call of that request — fast lane, the
// independent check, verify, sellers, decide, observe / label, criteria agents — then uses the shopper's key and model, through
// engines built for that one request. Without a key in the request and without a server key the answer is `byok_required`.
// The server's own env keys keep working (self-hosting). Keys are never stored, logged or cached here:
// they live only in the per-request env object, which nothing keeps.
import { markByok } from '../analytics/context.mjs';

/** The engine's model settings for one request: the shopper's model everywhere (the server's model names are for its own
 *  provider), one copy per read instead of hedged duplicates (the shopper pays), and no reasoning setting where the provider's
 *  models may refuse it. */
/** reasoning.effort "none" exists only on OpenAI's GPT-5.1 and later; other models get no reasoning setting at all. */
export const acceptsNoEffort = byok => byok?.provider === 'openai' && /^gpt-(5\.[1-9]|[6-9])/i.test(String(byok.model || ''));
export function engineEnv(core, env, byok) {
  const e = core.byokEnv(env, byok);
  if (!core.hasModelKey(byok)) return e;
  const m = byok.model;
  return { ...e, FAST_MODEL: m, FAST_CHECK_MODEL: m, LENS_CHECK_MODEL: m, SELLER_MODEL: m, DECIDE_VISION_MODEL: m, OBSERVE_MODEL: m,
    FAST_CHECK_EFFORT: acceptsNoEffort(byok) ? 'none' : 'off', FAST_CHECK_COPIES: '1', DECIDE_COPIES: '1' };
}

/** Wraps an engine factory `make(env, fetchImpl)` so each request runs with its own keys. `empty(out)`: an answer that found
 *  nothing (then a key the provider refused says so: byok_invalid / byok_quota). */
export function perRequest({ core, env = process.env, make, empty = () => false, fetchImpl = (...a) => globalThis.fetch(...a) }) {
  let shared = null;
  return async function run(body, opts = {}) {
    const p = core.parseByok(body?.byok, { allowCustom: env.HOWMUCH_BYOK_CUSTOM_BASE === '1' });
    if (!p.ok) throw Object.assign(Error('invalid_byok'), { status: 400 });
    const byok = p.byok;
    if (!core.hasModelKey(byok)) {
      if (!core.serverHasModelKey(env)) throw core.byokError('byok_required');
      if (!byok) return (shared ??= make(env, fetchImpl))(body, opts);
      return make(core.byokEnv(env, byok), fetchImpl)(body, opts);   // the shopper's SerpApi key with the server's model
    }
    markByok();
    const flags = {}, engine = make(engineEnv(core, env, byok), core.byokFetch(fetchImpl, byok, flags));
    let out;
    // byokFailed: the research stops before a second round of calls once the provider refused the key (engine/fast)
    try { out = await engine(body, { ...opts, byokFailed: () => !!core.byokFailure(flags) }); }
    catch (e) { const why = core.byokFailure(flags); if (why && !core.byokCodeOf(e)) throw core.byokError(why); throw e; }
    const why = core.byokFailure(flags);
    if (why && empty(out)) throw core.byokError(why);
    return out;
  };
}
