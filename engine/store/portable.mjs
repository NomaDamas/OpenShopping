// The same-product price cache without SQLite (the phone's in-app engine): the same contract as ./index.mjs `cache` — put(result,
// env, { market, gated, key }) / find(probe, env, { market, strong, match }) — kept in a Map and, when `storage` is given, saved
// to it (IndexedDB in the app: src/engine-local/idb-cache.js) so a product priced this morning is shown at once after a restart.
// Only a complete exact-model answer is kept, per market (region|currency), for HOWMUCH_CACHE_TTL_MS (default 6 h); `gated`
// answers (a label or a typed name decided the model) are found only by printed or typed text (`strong`). Answers only: a
// request's keys never reach the cache (the core strips them before it puts anything).

const DEFAULT_TTL = 6 * 3600e3;
const words = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** Without the core's rule: every key word in one of the probe texts. */
const defaultMatch = (key, probe) => { const k = key.split(' '); return (Array.isArray(probe) ? probe : [probe]).some(t => { const w = new Set(words(t)); return k.length >= 2 && k.every(x => w.has(x)); }); };

/** storage: { load() -> Promise<[[k, {r, at, gated}]…]>, save(entries) -> Promise } or null (memory only). */
export function createPortableCache({ storage = null, now = Date.now, max = 200, ttlMs = DEFAULT_TTL, saveDelayMs = 400 } = {}) {
  const rows = new Map();
  const ttl = env => { const v = Number(env?.HOWMUCH_CACHE_TTL_MS ?? ttlMs); return Number.isFinite(v) ? v : DEFAULT_TTL; };
  let timer = null;
  const save = () => { if (!storage) return; if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; storage.save([...rows]).catch(() => {}); }, saveDelayMs); };
  const ready = storage ? storage.load().then(list => {
    for (const [k, v] of Array.isArray(list) ? list : []) if (typeof k === 'string' && v?.r && Number.isFinite(v.at) && !rows.has(k)) rows.set(k, v);
  }).catch(() => {}) : Promise.resolve();
  const trim = () => { while (rows.size > max) rows.delete(rows.keys().next().value); };
  return {
    ready,
    async put(r, env, { market = '', gated = false, key = '' } = {}) {
      await ready;
      if (!(ttl(env) > 0) || !key || r?.pricingMode !== 'exact_model' || r.status !== 'complete' || r.reuse) return;
      const k = String(market ?? '') + '\u0001' + key;
      rows.delete(k); rows.set(k, { r: structuredClone(r), at: now(), gated: Boolean(gated) }); trim(); save();
    },
    async find(probe, env, { market = '', strong = false, match = defaultMatch } = {}) {
      await ready;
      const t = ttl(env); if (!(t > 0)) return null;   // a zero / negative window turns reuse off, it never empties the cache
      let best = null, dropped = false;
      for (const [k, v] of rows) {
        if (now() - v.at > t) { rows.delete(k); dropped = true; continue; }
        const i = k.indexOf('\u0001'), m = k.slice(0, i), key = k.slice(i + 1);
        if (m !== String(market ?? '') || (v.gated && !strong) || !match(key, probe)) continue;
        const n = key.split(' ').length;
        if (!best || n > best.n || (n === best.n && v.at > best.v.at)) best = { n, v };   // the most specific product, then the newest
      }
      if (dropped) save();
      if (!best) return null;
      return { ...structuredClone(best.v.r), reuse: { checkedAt: new Date(best.v.at).toISOString(), ageSec: Math.max(0, Math.round((now() - best.v.at) / 1000)) } };
    },
    size: () => rows.size,
    clear() { rows.clear(); save(); },
  };
}
