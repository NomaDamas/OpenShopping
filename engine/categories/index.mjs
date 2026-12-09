// Product category registry (core docs/SEGMENTS-LOGIN.md §1): an OPEN taxonomy collected by the agent. Every researched
// product, shelf row, memory row and label read gets one top-level `category` key. The model is shown the current registry
// and picks a key; when nothing fits it proposes `new_category: {key, ko, en, zh}`. A proposal is validated here (shape,
// not a near-duplicate of an existing key, not a brand / product name, short labels in their own script), stored as pending,
// and offered to every request once confirmed by a second independent use (the prompt offers the seed + the 40 most used). `other` only when the model cannot tell. Table categories(key, ko, en, zh, created_at, uses) lives in
// the same SQLite file as the store (HOWMUCH_ENGINE_DB). A new category is reported to PostHog as `category_added`.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { currentRequest } from '../analytics/context.mjs';

import { SYNONYMS, BRANDS, lev, singular, tokens, LABEL_RE, CATEGORY_KEY, SEED, normalizeKey, cleanLabel, OFFER_MAX, CONFIRMATIONS, MAX_PROPOSED } from './static.mjs';
export { CATEGORY_KEY, SEED, STORE_TYPES, STORE_TYPE_HINT, normalizeKey, cleanLabel, OFFER_MAX, CONFIRMATIONS, MAX_PROPOSED, staticCategories } from './static.mjs';

const hash = v => createHash('sha256').update(String(v)).digest('hex').slice(0, 32);

/**
 * The registry. Seed keys are always offered. A valid proposal is stored as `pending` and becomes `active` (offered to every
 * request, `category_added` to PostHog) once CONFIRMATIONS independent requests / devices proposed or used it. The prompt offers the
 * seed plus the OFFER_MAX most used active keys; at most MAX_PROPOSED non-seed rows are ever stored.
 */
export function createCategoryRegistry({ db, file = ':memory:', analytics = null, now = Date.now } = {}) {
  if (!db) { if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true }); db = new DatabaseSync(file); if (file !== ':memory:') db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;'); }
  db.exec(`CREATE TABLE IF NOT EXISTS categories(key TEXT PRIMARY KEY, ko TEXT NOT NULL, en TEXT NOT NULL, zh TEXT NOT NULL, created_at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS category_votes(key TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(key, voter));`);
  try { db.exec("ALTER TABLE categories ADD COLUMN status TEXT NOT NULL DEFAULT 'active'"); } catch { /* already there */ }
  const seedKeys = new Set(SEED.map(c => c.key));
  const q = { add: db.prepare("INSERT OR IGNORE INTO categories(key,ko,en,zh,created_at,uses,status) VALUES(?,?,?,?,?,0,?)"),
    offered: db.prepare(`SELECT key,ko,en,zh FROM categories WHERE status='active' AND key NOT IN (${[...seedKeys].map(k => `'${k}'`).join(',')}) ORDER BY uses DESC, created_at LIMIT ${OFFER_MAX}`),
    all: db.prepare('SELECT key,status FROM categories'), proposed: db.prepare(`SELECT count(*) n FROM categories WHERE key NOT IN (${[...seedKeys].map(k => `'${k}'`).join(',')})`),
    use: db.prepare('UPDATE categories SET uses=uses+1 WHERE key=?'), get: db.prepare('SELECT key,ko,en,zh,created_at,uses,status FROM categories WHERE key=?'),
    vote: db.prepare('INSERT OR IGNORE INTO category_votes(key,voter,at) VALUES(?,?,?)'), votes: db.prepare('SELECT count(*) n FROM category_votes WHERE key=?'),
    activate: db.prepare("UPDATE categories SET status='active' WHERE key=? AND status='pending'"), version: db.prepare('PRAGMA data_version') };
  for (const c of SEED) q.add.run(c.key, c.ko, c.en, c.zh, 0, 'active');
  // Cache, refreshed whenever any connection (another process on the same file) committed a write.
  let cache = null, version = -1;
  const load = () => { const v = q.version.get().data_version; if (!cache || v !== version) { const rows = q.all.all(); cache = { offered: [...SEED, ...q.offered.all().map(r => ({ key: r.key, ko: r.ko, en: r.en, zh: r.zh }))], status: new Map(rows.map(r => [r.key, r.status])) }; version = v; } return cache; };
  const list = () => load().offered;
  const statusOf = k => load().status.get(k) || '';

  /** An existing key (active or pending) this word means: the key itself, singular / plural, or a listed synonym — no fuzzy match. */
  function alias(k) {
    if (!k) return '';
    const have = load().status;
    if (have.has(k)) return k;
    const s = k.split('_').map(singular).join('_'), syn = SYNONYMS[k] || SYNONYMS[s];
    if (syn && have.has(syn)) return syn;
    for (const h of have.keys()) if (h.split('_').map(singular).join('_') === s) return h;
    return '';
  }
  /** Is a proposed category acceptable? { ok, key, ko, en, zh, reason }. An existing key under another spelling is `alias`. */
  function check(proposal, who = {}) {
    const key = normalizeKey(proposal?.key);
    if (!key) return { ok: false, reason: 'bad_key' };
    const same = alias(key); if (same) return { ok: false, key: same, reason: 'alias' };
    const parts = key.split('_'), have = [...load().status.keys()].filter(h => h !== 'other');   // `other` is the fallback, not a word to compare with
    // Near-duplicate: a close spelling, or one word of an existing key inside it ("baby_food", "pet_toys").
    if (have.some(h => lev(key, h) <= (Math.min(key.length, h.length) < 6 ? 1 : 2) || h.split('_').some(w => parts.map(singular).includes(singular(w))) || (h.length >= 4 && key.includes(h)) || (key.length >= 4 && h.includes(key)))) return { ok: false, reason: 'near_duplicate' };
    // Brand / product name: a listed brand, a word of the product's brand or model, the first word of its romanized key
    // ("brand product-name …"), or all of the key's words taken from the product's own name / key.
    const own = new Set([...tokens(who.brand), ...tokens(who.model), ...tokens(who.key).slice(0, 1)].filter(w => w.length >= 2));
    const named = new Set([...tokens(who.name), ...tokens(who.key)]), joined = parts.join('');
    if (parts.some(w => BRANDS.has(w) || own.has(w)) || BRANDS.has(joined) || [tokens(who.name), tokens(who.key)].some(t => t.length && (t.join('') === joined || t[0] === joined)) || (named.size && parts.every(w => named.has(w)) && named.size > parts.length)) return { ok: false, reason: 'brand' };
    const ko = cleanLabel(proposal.ko, 'ko'), en = cleanLabel(proposal.en, 'en'), zh = cleanLabel(proposal.zh, 'zh');
    if (!ko || !en || !zh) return { ok: false, reason: 'labels' };
    return { ok: true, key, ko, en, zh };
  }
  /** One independent use of a pending key (a device, else the request); the CONFIRMATIONS-th activates it. */
  function confirm(key, voter) {
    q.vote.run(key, hash(voter), now());
    if (q.votes.get(key).n < CONFIRMATIONS || q.activate.run(key).changes !== 1) return false;
    cache = null; const c = q.get.get(key);
    try { if (analytics?.enabled !== false) analytics?.capture?.('category_added', { key: c.key, ko: c.ko, en: c.en, zh: c.zh }); } catch { /* analytics is best effort */ }
    return true;
  }
  /**
   * The final key for one answer ({category, new_category?}) about a product ({brand, model, name, key, voter}). A known key (or
   * a spelling of one) wins; else a valid proposal is stored as pending (at most ctx.newLeft per call); else `other`. Counts a use.
   */
  function resolve(answer = {}, who = {}, ctx = {}) {
    const voter = who.voter || currentRequest()?.device || ctx.voter || globalThis.crypto.randomUUID();
    let key = alias(normalizeKey(answer?.category));
    const proposal = answer?.new_category && typeof answer.new_category === 'object' ? answer.new_category : null;
    if ((!key || key === 'other') && proposal) {
      const c = check(proposal, who);
      if (c.ok && (ctx.newLeft ?? 1) > 0 && q.proposed.get().n < MAX_PROPOSED) { if (q.add.run(c.key, c.ko, c.en, c.zh, now(), 'pending').changes) cache = null; if (ctx.newLeft != null) ctx.newLeft--; key = c.key; }
      else if (c.reason === 'alias') key = c.key;
    }
    key = key || 'other';
    if (statusOf(key) === 'pending') confirm(key, voter);
    q.use.run(key);
    return key;
  }
  /** For a prompt: "food (식품/Food), drinks (…)" — the seed plus the most used confirmed keys. */
  const prompt = () => list().map(c => `${c.key} (${c.ko}/${c.en})`).join(', ');
  return { list, prompt, resolve, check, alias, get: key => q.get.get(key) || null };
}

