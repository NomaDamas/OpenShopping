// The experiment's waitlist (POST /api/waitlist): an email for the launch notice only, with explicit consent. Kept in the
// gateway's own small store — a JSON-lines file in the data dir (<dir>/waitlist.jsonl, 0600, directory 0700) — never in
// analytics and never in a log line. Deleted within 90 days after the experiment (node scripts/waitlist-export.mjs --purge).
// A repeated email appends a newer line; readers keep the latest line per email.
import { appendFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LIMIT_KINDS } from './experiment.mjs';

export const WAITLIST_SOURCES = new Set([...LIMIT_KINDS, 'counter', 'settings', 'onboarding']);
const EMAIL = /^[A-Za-z0-9.!#$%&*+/=?^_`{|}~-]{1,64}@(?=.{4,190}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}$/;

/** A clean email (domain lowercased) or ''. */
export function cleanEmail(v) {
  if (typeof v !== 'string') return '';
  const e = v.trim(); if (e.length > 254 || !EMAIL.test(e) || e.includes('..')) return '';
  const at = e.lastIndexOf('@'); return e.slice(0, at) + '@' + e.slice(at + 1).toLowerCase();
}
/** The record to store, or { error } (no field of the input is echoed back). */
export function waitlistRecord(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'invalid_input' };
  if (body.consent !== true) return { error: 'consent_required' };
  const email = cleanEmail(body.email); if (!email) return { error: 'invalid_email' };
  if (typeof body.wantsPaid !== 'boolean') return { error: 'invalid_input' };
  const price = Number(body.priceSeen), source = WAITLIST_SOURCES.has(body.source) ? body.source : 'other';
  const lang = ['ko', 'en', 'zh'].includes(body.lang) ? body.lang : '';
  return { record: { at: new Date(now).toISOString(), email, wantsPaid: body.wantsPaid, priceSeen: Number.isInteger(price) && price >= 0 && price <= 1e6 ? price : null, source, ...(lang ? { lang } : {}), consent: 'launch_notice_only' } };
}

export function createWaitlist({ dir = resolve(process.env.HOWMUCH_DATA_DIR || '.howmuch'), file = join(dir, 'waitlist.jsonl'), now = Date.now, perHour = 5 } = {}) {
  const hits = new Map();
  /** At most perHour submissions per key (client address, device) and hour. */
  function allowed(key) {
    const t = now(); for (const [k, v] of hits) if (v.until <= t) hits.delete(k);
    const v = hits.get(key) || { until: t + 3600e3, n: 0 }; hits.set(key, v); return ++v.n <= perHour;
  }
  return {
    file, allowed,
    /** Validates and stores one submission. -> { ok: true } | { ok: false, error } */
    add(body) {
      const r = waitlistRecord(body, now()); if (r.error) return { ok: false, error: r.error };
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(file, JSON.stringify(r.record) + '\n', { mode: 0o600 }); chmodSync(file, 0o600);
      return { ok: true };
    },
  };
}

/** The stored list, the latest line per email (email compared case-insensitively). */
export function readWaitlist(file) {
  let text = ''; try { text = readFileSync(file, 'utf8'); } catch { return []; }
  const latest = new Map();
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { const r = JSON.parse(line); if (r?.email) latest.set(String(r.email).toLowerCase(), r); } catch { /* a torn line */ } }
  return [...latest.values()];
}
/** A CSV cell that a spreadsheet will not run as a formula. */
export const csvCell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function waitlistCsv(rows) {
  return ['email,wants_paid,price_seen,source,lang,at', ...rows.map(r => [r.email, r.wantsPaid, r.priceSeen, r.source, r.lang || '', r.at].map(csvCell).join(','))].join('\n') + '\n';
}
