// The 7-day demand experiment (owner, 2026-12-09): public visitors without their own keys may scan on the server's keys within a
// small hard budget. Requests that carry the shopper's own model key (BYOK) are never limited here.
//
// Env (all read on every request, so a restart is never needed to close it; off unless HOWMUCH_EXPERIMENT=on):
//   HOWMUCH_EXPERIMENT=on | off      on: the gate below; off: the kill switch — no server-key use at all for keyless visitors;
//                                    unset: the experiment does not exist (the older open-trial budget in analyze.mjs applies)
//   HOWMUCH_EXPERIMENT_START / _END  ISO times (optional); days are counted in Korea time (UTC+9)
//   HOWMUCH_EXPERIMENT_DAILY_SCANS   all devices per Korea day (default 40)
//   HOWMUCH_EXPERIMENT_TOTAL_SCANS   all devices over the experiment (default 260)
//   HOWMUCH_EXPERIMENT_DAILY_USD     measured model spend per Korea day (default 2; see server/spend-meter.mjs)
//   HOWMUCH_AUTH_SECRET              signs the device cookie (>= 16 characters; without it the experiment stays closed)
//   TURNSTILE_SITE_KEY / TURNSTILE_SECRET   optional Cloudflare Turnstile, checked once per device before its first scan
// Per device: 2 scans a Korea day and 4 in all (owner, 2026-12-09: the budget must reach 100+ people); per IPv4 address or IPv6 /64: 6 a day (cookie clearing does not reset that).
//   HOWMUCH_EXPERIMENT_ASKS_PER_DAY / _ASKS_PER_NETWORK   chat questions per device / address a day (60 / 150)
//   HOWMUCH_EXPERIMENT_READS_PER_DAY / _READS_PER_NETWORK picture reads (label, shelf) per device / address a day (120 / 300)
//   HOWMUCH_EXPERIMENT_PARALLEL / _QUEUE                   scans running at once per device / waiting (4 / 8)
// Instant kill without a restart: create the file <data dir>/experiment.off.
// State (counters, which devices passed Turnstile) is a small JSON file in the data dir (0600), so a restart keeps the counts.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import net from 'node:net';
import { createSpendMeter } from './spend-meter.mjs';

export const SCAN_ROUTES = new Set(['/api/research', '/api/jobs', '/api/sellers']);
export const EXTRA_ROUTES = new Set(['/api/decide', '/api/observe']);
export const LIMIT_KINDS = ['device_day', 'device_total', 'daily', 'total', 'ended', 'soon'];
export const DEVICE_COOKIE = '__Host-howmuch_exp';
const KST = 9 * 3600e3, DAY = 86400e3;

/** The Korea-time calendar day of a time, 'YYYY-MM-DD'. */
export const kstDay = t => new Date(t + KST).toISOString().slice(0, 10);
/** The next Korea-time midnight after t, as an ISO time (UTC). */
export const nextKstMidnight = t => new Date((Math.floor((t + KST) / DAY) + 1) * DAY - KST).toISOString();

/** Abuse key for an address (engine packages/quota): IPv4 as is, IPv6 reduced to its /64. */
export function networkKey(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (net.isIPv4(a)) return a;
  if (!net.isIPv6(a)) return 'unknown';
  const parts = a.split('::'), head = parts[0] ? parts[0].split(':') : [], tail = parts[1] ? parts[1].split(':') : [];
  const full = [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].map(x => x.padStart(4, '0'));
  return full.slice(0, 4).join(':') + '::/64';
}

// Signed device token (the engine's packages/quota format): v1.<device>.<tier>.<expires s>.<HMAC-SHA256 base64url>
export function signDevice(secret, { device = randomUUID(), ttlSeconds = 60 * 86400, now = Date.now() } = {}) {
  const body = `${device}.web.${Math.floor(now / 1000) + ttlSeconds}`;
  return `v1.${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export function verifyDevice(secret, token, now = Date.now()) {
  const m = /^v1\.([\w-]{8,64})\.(web)\.(\d{9,11})\.([\w-]{43})$/.exec(String(token || ''));
  if (!m || !secret) return null;
  const body = `${m[1]}.${m[2]}.${m[3]}`, want = createHmac('sha256', secret).update(body).digest(), got = Buffer.from(m[4], 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Number(m[3]) * 1000 < now) return null;
  return m[1];
}

export function experimentConfig(env = process.env) {
  const raw = String(env.HOWMUCH_EXPERIMENT || '').trim().toLowerCase();
  const num = (v, d) => { if (v === undefined || v === null || String(v).trim() === '') return d; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
  return {
    mode: raw === 'on' ? 'on' : raw === 'off' ? 'off' : '',
    start: Date.parse(env.HOWMUCH_EXPERIMENT_START || ''), end: Date.parse(env.HOWMUCH_EXPERIMENT_END || ''),
    perDay: num(env.HOWMUCH_EXPERIMENT_PER_DAY, 2), perTotal: num(env.HOWMUCH_EXPERIMENT_PER_TOTAL, 4), perNetwork: num(env.HOWMUCH_EXPERIMENT_PER_NETWORK, 6),
    daily: num(env.HOWMUCH_EXPERIMENT_DAILY_SCANS, 40), total: num(env.HOWMUCH_EXPERIMENT_TOTAL_SCANS, 260), dailyUsd: num(env.HOWMUCH_EXPERIMENT_DAILY_USD, 2),
    scanUsd: num(env.HOWMUCH_EXPERIMENT_SCAN_USD, 0.07),     // per scan, when no spend file is readable, and for scans still running
    refundsPerDay: 3,                                       // failed searches given back per device and day (more failures count)
    // Questions (chat, compare) and picture reads (label / shelf, sent every few seconds while the camera runs) have separate
    // allowances, so the camera's reads can never use up the shopper's questions (owner, 2026-12-09: chat failed after a few minutes).
    asksPerDay: num(env.HOWMUCH_EXPERIMENT_ASKS_PER_DAY, 60), asksPerNetwork: num(env.HOWMUCH_EXPERIMENT_ASKS_PER_NETWORK, 150),
    readsPerDay: num(env.HOWMUCH_EXPERIMENT_READS_PER_DAY, 120), readsPerNetwork: num(env.HOWMUCH_EXPERIMENT_READS_PER_NETWORK, 300),
    parallel: Math.max(1, num(env.HOWMUCH_EXPERIMENT_PARALLEL, 4)),   // scans running at once per device (the app runs up to 4)
    queue: num(env.HOWMUCH_EXPERIMENT_QUEUE, 8),                      // … and waiting behind them
    extraUsd: num(env.HOWMUCH_EXPERIMENT_EXTRA_USD, 0.01),  // per question / read, while it runs and when no spend file is readable
    secret: String(env.HOWMUCH_AUTH_SECRET || ''),
    turnstileSite: String(env.TURNSTILE_SITE_KEY || ''), turnstileSecret: String(env.TURNSTILE_SECRET || ''),
  };
}

const emptyDay = () => ({ scans: 0, refunds: 0, extras: 0, dev: {}, net: {}, ref: {}, ext: {}, netx: {}, rd: {}, netr: {} });

/**
 * The gate. dir: the data dir (state file, kill file); spend: { active(), today() } (server/spend-meter.mjs);
 * fetchImpl: for Turnstile's siteverify.
 */
export function createExperiment({ env = process.env, now = Date.now, dir = resolve(env.HOWMUCH_DATA_DIR || '.howmuch'), spend, fetchImpl = (...a) => globalThis.fetch(...a), persist = true } = {}) {
  const file = join(dir, 'experiment.json'), killFile = join(dir, 'experiment.off');
  const meter = spend || createSpendMeter({ file: env.HOWMUCH_SPEND_FILE || join(dir, 'spend.jsonl'), now, searchUsd: Number(env.HOWMUCH_WEB_SEARCH_USD) || 0.005 });
  let state = { v: 1, total: 0, devices: {}, days: {} };
  if (persist) try { const s = JSON.parse(readFileSync(file, 'utf8')); if (s && s.v === 1 && s.days && s.devices) state = s; } catch { /* first start */ }
  let inflight = 0, inflightExtras = 0;
  const locks = new Map();
  let killedAt = 0, killed = false;
  const cfg = () => experimentConfig(env);
  function isKilled() { const t = now(); if (t - killedAt > 2000) { killedAt = t; try { killed = existsSync(killFile); } catch { killed = false; } } return killed; }
  function save() {
    if (!persist) return;
    const keep = new Set(Object.keys(state.days).sort().slice(-21)); for (const d of Object.keys(state.days)) if (!keep.has(d)) delete state.days[d];
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); const tmp = file + '.' + process.pid + '.tmp'; writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 }); renameSync(tmp, file); chmodSync(file, 0o600); }
    catch (e) { console.error('experiment: state not saved', e?.code || ''); }
  }
  const today = () => { const d = kstDay(now()); return state.days[d] ||= emptyDay(); };
  /** The experiment governs keyless public requests (on, or switched off). */
  const enabled = () => cfg().mode !== '';
  const turnstileOn = c => Boolean(c.turnstileSite && c.turnstileSecret);
  // measured spend plus an estimate for what is still running (its cost is not in the ledger yet); without a ledger, an estimate
  // per scan and per question taken today (running ones included)
  function spentToday(c = cfg()) { const d = today(); return meter.active() ? meter.today() + inflight * c.scanUsd + inflightExtras * c.extraUsd : d.scans * c.scanUsd + d.extras * c.extraUsd; }
  /** Closed for everyone: why (kind) and until when, or null. */
  /** early: a request from the store apps (TestFlight / Play testers, app review) may use the beta before its start time. */
  function globalLimit(c = cfg(), early = false) {
    const t = now();
    if (c.mode !== 'on' || isKilled() || c.secret.length < 16) return { kind: 'ended', resetAt: null };
    if (Number.isFinite(c.end) && t >= c.end) return { kind: 'ended', resetAt: null };
    if (!early && Number.isFinite(c.start) && t < c.start) return { kind: 'soon', resetAt: new Date(c.start).toISOString() };   // before the launch: "opens at …"
    if (state.total >= c.total) return { kind: 'total', resetAt: null };
    const d = today();
    if (d.scans >= c.daily || spentToday(c) + c.scanUsd > c.dailyUsd) return { kind: 'daily', resetAt: nextKstMidnight(t) };   // one more scan would pass the day's dollars
    return null;
  }
  function deviceLimit(device, netKey, c = cfg()) {
    const d = today(), dev = state.devices[device];
    if ((dev?.n || 0) >= c.perTotal) return { kind: 'device_total', resetAt: null };
    if ((d.dev[device] || 0) >= c.perDay || (d.net[netKey] || 0) >= c.perNetwork) return { kind: 'device_day', resetAt: nextKstMidnight(now()) };
    return null;
  }
  const left = (device, netKey) => { const c = cfg(), d = today(), n = state.devices[device]?.n || 0; const total = Math.max(0, c.perTotal - n); return { today: Math.min(total, Math.max(0, c.perDay - (d.dev[device] || 0)), Math.max(0, c.perNetwork - (d.net[netKey] || 0))), total }; };   // the address's day limit too

  return {
    enabled, config: cfg, meter,
    /** The visitor's device id from the signed cookie; a new one (and its Set-Cookie value) when missing or not ours. */
    device(req) {
      const c = cfg(); if (c.secret.length < 16) return { id: '', cookie: '' };
      const raw = String(req.headers?.cookie || '').match(new RegExp('(?:^|;\\s*)' + DEVICE_COOKIE + '=([^;]+)'))?.[1];
      const known = verifyDevice(c.secret, raw, now()); if (known) return { id: known, cookie: '' };
      const id = randomUUID(), token = signDevice(c.secret, { device: id, now: now() });
      return { id, cookie: `${DEVICE_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${60 * 86400}` };
    },
    networkKey,
    /** What the app shows: remaining free scans, the limit that applies now, Turnstile site key when this device must pass it. */
    status(device, netKey, { early = false } = {}) {
      const c = cfg(); if (!c.mode) return { on: false };
      const lim = globalLimit(c, early) || (device ? deviceLimit(device, netKey, c) : null);
      return { on: true, open: !globalLimit(c, early), perDay: c.perDay, perTotal: c.perTotal, left: device ? left(device, netKey) : { today: 0, total: 0 }, limit: lim,
        endsAt: Number.isFinite(c.end) ? new Date(c.end).toISOString() : null, verify: turnstileOn(c) && device && !state.devices[device]?.v ? c.turnstileSite : null };
    },
    /** Reserve one scan before any paid work. -> { ok: true, ticket } | { ok: false, kind, resetAt } | { ok: false, verify: true } */
    take(device, netKey, { early = false } = {}) {
      const c = cfg(), lim = globalLimit(c, early) || deviceLimit(device, netKey, c);
      if (lim) return { ok: false, ...lim };
      if (turnstileOn(c) && !state.devices[device]?.v) return { ok: false, verify: true };
      const d = today(), dev = state.devices[device] ||= { n: 0, v: 0, first: kstDay(now()) };
      d.scans++; d.dev[device] = (d.dev[device] || 0) + 1; d.net[netKey] = (d.net[netKey] || 0) + 1; dev.n++; state.total++; inflight++;
      save();
      let settled = false; const day0 = kstDay(now());
      return { ok: true, ticket: { device, netKey, day: day0,
        /** counted: false gives the scan back (a failed search, a cache hit), up to refundsPerDay per device and day. */
        /** neverRan: refused while busy or left while waiting — nothing was spent, so it is always given back (not a refund). */
        settle(counted, { neverRan = false } = {}) {
          if (settled) return false; settled = true; inflight = Math.max(0, inflight - 1);
          if (counted) return false;
          const day = state.days[day0]; if (!day || (!neverRan && (day.ref[device] || 0) >= c.refundsPerDay)) return false;
          if (!neverRan) { day.ref[device] = (day.ref[device] || 0) + 1; day.refunds++; }
          day.scans = Math.max(0, day.scans - 1);
          day.dev[device] = Math.max(0, (day.dev[device] || 0) - 1); day.net[netKey] = Math.max(0, (day.net[netKey] || 0) - 1);
          const dv = state.devices[device]; if (dv) dv.n = Math.max(0, dv.n - 1); state.total = Math.max(0, state.total - 1);
          save(); return true;
        } } };
    },
    /** A question or a label read (no scan used): the global limits (its cost reserved while it runs), Turnstile, and daily
     *  allowances per device and per address. -> { ok: true, done() } | { ok: false, kind, resetAt } | { ok: false, verify: true } */
    extra(device, netKey, { early = false, read = false } = {}) {
      const c = cfg(), lim = globalLimit(c, early); if (lim) return { ok: false, ...lim };
      if (spentToday(c) + c.extraUsd > c.dailyUsd) return { ok: false, kind: 'daily', resetAt: nextKstMidnight(now()) };
      if (turnstileOn(c) && !state.devices[device]?.v) return { ok: false, verify: true };
      const d = today(), byDev = read ? (d.rd ||= {}) : d.ext, byNet = read ? (d.netr ||= {}) : (d.netx ||= {});
      const perDev = read ? c.readsPerDay : c.asksPerDay, perNet = read ? c.readsPerNetwork : c.asksPerNetwork;
      if ((byDev[device] || 0) >= perDev || (byNet[netKey] || 0) >= perNet) return { ok: false, kind: 'device_day', resetAt: nextKstMidnight(now()) };
      byDev[device] = (byDev[device] || 0) + 1; byNet[netKey] = (byNet[netKey] || 0) + 1; d.extras++; inflightExtras++; save();
      let open = true; return { ok: true, done() { if (open) { open = false; inflightExtras = Math.max(0, inflightExtras - 1); } } };
    },
    /** Up to `parallel` scans at once per device: resolves with release() when it is this request's turn; at most `queue` wait. */
    lock(device) {
      const c = cfg(), l = locks.get(device) || { running: 0, q: [] }; locks.set(device, l);
      const release = () => { const next = l.q.shift(); if (next) next(release); else if (--l.running <= 0) locks.delete(device); };
      if (l.running < c.parallel) { l.running++; return Promise.resolve(once(release)); }
      if (l.q.length >= c.queue) return Promise.reject(Object.assign(Error('experiment_busy'), { status: 429 }));
      return new Promise(r => l.q.push(rel => r(once(rel))));
    },
    /** Cloudflare Turnstile (invisible): the token the page got, checked once per device with Cloudflare's siteverify. */
    async verify(device, token, ip) {
      const c = cfg(); if (!turnstileOn(c)) return true;
      if (!device || typeof token !== 'string' || !token || token.length > 2048) return false;
      if (state.devices[device]?.v) return true;
      let ok = false;
      try {
        const body = new URLSearchParams({ secret: c.turnstileSecret, response: token, ...(ip ? { remoteip: String(ip) } : {}) });
        const r = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(8000) });
        ok = r.ok && (await r.json())?.success === true;
      } catch { ok = false; }
      if (ok) { (state.devices[device] ||= { n: 0, v: 0, first: kstDay(now()) }).v = 1; save(); }
      return ok;
    },
    /** For the operator (GET /api/experiment/stats): today's scans, spend and devices, and the whole experiment's scans. */
    stats() {
      const c = cfg(), d = today();
      return { mode: c.mode, killed: isKilled(), open: !globalLimit(c), limit: globalLimit(c), day: kstDay(now()), scans: d.scans, refunds: d.refunds, extras: d.extras,
        devices: Object.values(d.dev).filter(n => n > 0).length, spendUsd: Math.round(spentToday(c) * 1e4) / 1e4, spendMeasured: meter.active(), inflight,
        totalScans: state.total, totalDevices: Object.keys(state.devices).length, caps: { daily: c.daily, total: c.total, dailyUsd: c.dailyUsd, perDay: c.perDay, perTotal: c.perTotal, perNetwork: c.perNetwork } };
    },
  };
}
const once = fn => { let done = false; return () => { if (!done) { done = true; fn(); } }; };

/** A research answer that used a scan: a fresh answer, not a failure and not the reused (cached) one. */
export const researchCounts = r => Boolean(r) && !r.reuse && !['error', 'research_unavailable', 'no_result'].includes(r.status);
