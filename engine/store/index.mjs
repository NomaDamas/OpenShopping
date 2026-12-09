// Persistent state for the hosted service (SQLite via node:sqlite): usage counters, the shared price cache,
// the search ledger (cost and time per search) and consented price observations. The category registry shares the file.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const words = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const VARIANT = new Set(['model', 'set', 'edition', 'version', 'ver', 'new', 'white', 'black', 'gray', 'grey', 'silver', 'blue', 'red', 'pink', 'green', 'the', 'and', '화이트', '블랙', '실버', '그레이', '블루', '레드', '핑크', '세트', '모델', '에디션', '신형']);
export const productKey = (brand, model) => { const w = [...new Set(words(`${brand} ${model}`).filter(x => !VARIANT.has(x)))].sort(); return w.length >= 2 ? w.join(' ') : ''; };

/** Without the core's rule: every key word in one of the probe texts. */
const defaultMatch = (key, probe) => { const k = key.split(' '); return (Array.isArray(probe) ? probe : [probe]).some(t => { const w = new Set(words(t)); return k.length >= 2 && k.every(x => w.has(x)); }); };

export function openStore(file = ':memory:', { now = Date.now } = {}) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS counters(k TEXT PRIMARY KEY, n INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cache(k TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, at INTEGER, tier TEXT, mode TEXT, cache INTEGER, status TEXT, total_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, searches INTEGER);
    CREATE TABLE IF NOT EXISTS observations(id INTEGER PRIMARY KEY, at INTEGER, product TEXT, store TEXT, shelf_price INTEGER, online_price INTEGER);`);
  const q = { get: db.prepare('SELECT n FROM counters WHERE k=?'), add: db.prepare('INSERT INTO counters(k,n) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET n=n+excluded.n'),
    cmarket: db.prepare('SELECT k,body,at FROM cache WHERE k >= ? AND k < ?'), cexp: db.prepare('DELETE FROM cache WHERE at < ?'), cput: db.prepare('INSERT OR REPLACE INTO cache(k,body,at) VALUES(?,?,?)'), chit: db.prepare('UPDATE cache SET hits=hits+1 WHERE k=?'), 
    led: db.prepare('INSERT INTO ledger(at,tier,mode,cache,status,total_ms,input_tokens,output_tokens,searches) VALUES(?,?,?,?,?,?,?,?,?)'),
    obs: db.prepare('INSERT INTO observations(at,product,store,shelf_price,online_price) VALUES(?,?,?,?,?)') };
  const ttl = env => Number(env?.HOWMUCH_CACHE_TTL_MS ?? process.env.HOWMUCH_CACHE_TTL_MS ?? 6 * 3600e3);   // reuse window: 6 h
  return {
    counters: { get: k => q.get.get(k)?.n || 0, add(k, n = 1) { q.add.run(k, n); return q.get.get(k).n; } },
    /** The research core's same-product reuse cache (core server/agent-research.mjs researchCache), shared by every request and
     *  kept across restarts: put(result, env, { market, gated }), find(probe, env, { market, strong, match }) → the verified answer
     *  with its age, or null. Only a complete exact-model answer is kept; the market (region|currency) is part of the key, so a
     *  price is never reused in another country; `gated` (a label or a typed name decided the model) is found only by printed or
     *  typed text (`strong`). `match(key, probe)` is the core's rule (sibling models and other sizes never match). */
    cache: {
      put(r, env, { market: m0 = '', gated = false } = {}) { const market = String(m0 ?? ''), i = r?.identity?.brand && r?.identity?.model ? r.identity : r?.candidates?.[0], key = productKey(i?.brand, i?.model);
        if (!(ttl(env) > 0) || !key || r?.pricingMode !== 'exact_model' || r.status !== 'complete' || r.reuse) return; q.cput.run(market + '\u0001' + key, JSON.stringify({ r, gated }), now()); },
      find(probe, env, { market: m0 = '', strong = false, match = defaultMatch } = {}) { const market = String(m0 ?? ''), t = ttl(env); if (!(t > 0)) return null;   // a zero / negative window turns reuse off, it never empties the cache
        q.cexp.run(now() - t); let best = null;   // older than the window: gone (every market)
        for (const row of q.cmarket.all(market + '\u0001', market + '\u0002')) {   // this market's rows only; the key is matched before the answer is read
          const key = row.k.slice(market.length + 1), n = key.split(' ').length; if ((best && (n < best.n || (n === best.n && row.at <= best.row.at))) || !match(key, probe)) continue;
          let v; try { v = JSON.parse(row.body); } catch { continue; } if (!v?.r || (v.gated && !strong)) continue;
          best = { n, row, r: v.r }; }   // the most specific product (most key words), then the newest
        if (!best) return null; q.chit.run(best.row.k);
        return { ...best.r, reuse: { checkedAt: new Date(best.row.at).toISOString(), ageSec: Math.max(0, Math.round((now() - best.row.at) / 1000)) } }; }
    },
    ledger: { record: e => q.led.run(now(), e.tier ?? null, e.mode ?? null, e.cache ? 1 : 0, e.status ?? null, e.totalMs ?? null, e.inputTokens ?? null, e.outputTokens ?? null, e.searches ?? null),
      summary: () => db.prepare('SELECT COUNT(*) searches, SUM(cache) cache_hits, AVG(total_ms) avg_ms, SUM(input_tokens) in_tokens, SUM(output_tokens) out_tokens FROM ledger').get() },
    /** Opt-in: an in-store shelf price a user chose to share next to the online price we found. No image, no location. */
    observations: { add(o) { if (!productKey(o.brand, o.model) || !Number.isInteger(o.shelfPrice) || o.shelfPrice <= 0) throw Error('invalid_observation');
      q.obs.run(now(), productKey(o.brand, o.model), String(o.store || '').slice(0, 60), o.shelfPrice, Number.isInteger(o.onlinePrice) ? o.onlinePrice : null); },
      forProduct: p => db.prepare('SELECT at,store,shelf_price,online_price FROM observations WHERE product=? ORDER BY at DESC LIMIT 50').all(p) },
    db,   // the same SQLite file for the category registry (engine/categories)
    close: () => db.close()
  };
}
