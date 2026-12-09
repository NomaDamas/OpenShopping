// Free-tier limits, signed device tokens and budget pools. Server-side only: nothing here ships to a device.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import net from 'node:net';

/** Abuse key for an address: IPv4 as is, IPv6 reduced to its /64 (one household or one attacker's allocation). */
export function networkKey(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (net.isIPv4(a)) return a;
  if (!net.isIPv6(a)) return 'unknown';
  const parts = a.split('::'), head = parts[0] ? parts[0].split(':') : [], tail = parts[1] ? parts[1].split(':') : [];
  const full = [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].map(x => x.padStart(4, '0'));
  return full.slice(0, 4).join(':') + '::/64';
}

const b64 = b => Buffer.from(b).toString('base64url');
export function signToken(secret, { device = randomUUID(), tier = 'web', ttlSeconds = 7 * 86400, now = Date.now() } = {}) {
  const body = `${device}.${tier}.${Math.floor(now / 1000) + ttlSeconds}`;
  return `v1.${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export function verifyToken(secret, token, now = Date.now()) {
  const m = /^v1\.([\w-]{8,64})\.(web|app)\.(\d{9,11})\.([\w-]{43})$/.exec(String(token || ''));
  if (!m) return null;
  const body = `${m[1]}.${m[2]}.${m[3]}`, want = createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(m[4], 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Number(m[3]) * 1000 < now) return null;
  return { device: m[1], tier: m[2] };
}

export const DEFAULTS = {
  // searches per UTC day
  perDevice: { app: 20, web: 3 },
  // all devices behind one /64 or IPv4 address together
  perNetwork: { app: 60, web: 8 },
  // total uncached searches per day, separate pools so web abuse cannot starve the app
  pool: { app: 2000, web: 300 },
  // when a pool is below this share of its day budget, the answer degrades instead of refusing
  degradeBelow: 0.2
};

/** Usage counters. `store` has `get(key)` and `add(key, n)`; the in-memory one is for tests and single processes. */
export function memoryCounters() { const m = new Map(); return { get: k => m.get(k) || 0, add: (k, n = 1) => { m.set(k, (m.get(k) || 0) + n); return m.get(k); } }; }

export function createGate({ secret, counters = memoryCounters(), limits = {}, now = Date.now } = {}) {
  if (!secret || String(secret).length < 16) throw Error('gate_secret_too_short');
  const L = { ...DEFAULTS, ...limits, perDevice: { ...DEFAULTS.perDevice, ...limits.perDevice }, perNetwork: { ...DEFAULTS.perNetwork, ...limits.perNetwork }, pool: { ...DEFAULTS.pool, ...limits.pool } };
  const day = () => new Date(now()).toISOString().slice(0, 10);
  return {
    limits: L,
    /** Decide before any paid work. Returns mode: full | light (single agent) | cache_only, or a refusal. */
    admit({ token, ip }) {
      const who = verifyToken(secret, token, now());
      if (!who) return { ok: false, status: 401, reason: 'invalid_token' };
      const d = day(), net = networkKey(ip);
      const dev = counters.get(`dev:${d}:${who.device}`), nw = counters.get(`net:${d}:${who.tier}:${net}`);
      if (dev >= L.perDevice[who.tier]) return { ok: false, status: 429, reason: 'device_limit', retryAfter: 'tomorrow' };
      if (nw >= L.perNetwork[who.tier]) return { ok: false, status: 429, reason: 'network_limit', retryAfter: 'tomorrow' };
      const used = counters.get(`pool:${d}:${who.tier}`), left = 1 - used / L.pool[who.tier];
      const mode = left <= 0 ? 'cache_only' : who.tier === 'web' || left < L.degradeBelow ? 'light' : 'full';
      return { ok: true, ...who, mode, net, day: d };
    },
    /** Call once the request is accepted. `paid` is false for cache hits, which do not use the pool. */
    commit(adm, { paid }) {
      counters.add(`dev:${adm.day}:${adm.device}`); counters.add(`net:${adm.day}:${adm.tier}:${adm.net}`);
      if (paid) counters.add(`pool:${adm.day}:${adm.tier}`);
    },
    poolLeft(tier) { return Math.max(0, L.pool[tier] - counters.get(`pool:${day()}:${tier}`)); }
  };
}
