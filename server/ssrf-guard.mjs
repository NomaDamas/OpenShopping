// Outbound request guard for the sandboxed Cloud Run service (docs/EXPERIMENT_GCP.md). The engine reads shop pages whose
// addresses come from the web (verify tier, bookshops): such a page, or a redirect from it, must never reach the metadata
// server (169.254.169.254 / metadata.google.internal — the service account's token) or any private, loopback or link-local address.
// Two layers, installed process-wide (installSsrfGuard, or `node --import ./server/ssrf-guard.mjs` with HOWMUCH_SSRF_GUARD=1):
//  1. dns.lookup is wrapped: a name that resolves to a blocked address fails at connect time (also on redirects and DNS rebinding,
//     because every connection — fetch's too — resolves through it);
//  2. fetch is wrapped: a URL whose host is a blocked IP literal or a metadata name is refused, and redirects are followed by hand
//     (at most 5) with the same check on every hop.
// HOWMUCH_SSRF_ALLOW: exact origins that may be private (comma-separated, e.g. the local engine http://127.0.0.1:18791).
import dns from 'node:dns';
import net from 'node:net';

const V4_BLOCK = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const v4num = ip => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const v4blocked = ip => { const n = v4num(ip); return V4_BLOCK.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4num(base) / 2 ** (32 - bits))); };
function v6words(ip) {
  let a = ip.toLowerCase().split('%')[0];
  const tail4 = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail4) { const n = v4num(tail4[1]); a = a.slice(0, -tail4[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16); }
  const [h, t] = a.split('::'), head = h ? h.split(':') : [], tail = t !== undefined && t ? t.split(':') : [];
  const fill = a.includes('::') ? Array(8 - head.length - tail.length).fill('0') : [];
  return [...head, ...fill, ...tail].map(x => parseInt(x || '0', 16));
}
/** True for any address a page fetch must never reach (private, loopback, link-local, CGNAT, multicast, reserved, metadata). */
export function blockedAddress(ip) {
  const a = String(ip || '').replace(/^\[|\]$/g, '');
  if (net.isIPv4(a)) return v4blocked(a);
  if (!net.isIPv6(a)) return true;   // not an address: refuse
  const w = v6words(a);
  if (w.length !== 8 || w.some(x => !Number.isInteger(x) || x < 0 || x > 0xffff)) return true;
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (w.slice(0, 5).every(x => x === 0) && (w[5] === 0xffff || w[5] === 0)) return w[5] === 0 && w[6] === 0 && w[7] <= 1 ? true : v4blocked(v4(w[6], w[7]));   // ::, ::1, ::ffff:a.b.c.d, ::a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b) return v4blocked(v4(w[6], w[7]));   // NAT64
  if (w[0] === 0x2002) return v4blocked(v4(w[1], w[2]));                    // 6to4
  if ((w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0 || (w[0] & 0xff00) === 0xff00) return true;   // ULA, link-local, site-local, multicast
  if (w[0] === 0x2001 && (w[1] === 0x0db8 || w[1] < 0x200)) return true;   // documentation, Teredo / ORCHID / benchmarking
  return false;
}
const BLOCKED_NAME = /(^|\.)(localhost|internal|local|localdomain|home\.arpa)$|^metadata(\.google\.internal)?$/i;
export const blockedName = host => BLOCKED_NAME.test(String(host || '').replace(/\.$/, ''));

function allowList(env = process.env) { return new Set(String(env.HOWMUCH_SSRF_ALLOW || '').split(',').map(s => s.trim()).filter(Boolean).map(s => { try { return new URL(s).origin; } catch { return ''; } }).filter(Boolean)); }
/** Why a URL may not be fetched ('' = fine). */
export function urlProblem(u, allow = allowList()) {
  let url; try { url = new URL(u); } catch { return 'bad_url'; }
  if (allow.has(url.origin)) return '';
  if (!['http:', 'https:'].includes(url.protocol)) return 'scheme';
  if (url.username || url.password) return 'credentials';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return blockedAddress(host) ? 'blocked_address' : '';
  if (blockedName(host)) return 'blocked_name';
  return '';
}
const refuse = why => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(Error('ssrf_blocked: ' + why), { code: 'ESSRF' }) });

/** A fetch that refuses blocked destinations and follows redirects itself, checking every hop. */
export function guardFetch(fetchImpl, { allow = allowList(), maxRedirects = 5 } = {}) {
  if (fetchImpl.__howmuchGuarded) return fetchImpl;
  const guarded = async (input, init = {}) => {
    let url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    let opts = { ...(typeof input === 'object' && !(input instanceof URL) ? { method: input.method, headers: input.headers, body: input.body, signal: input.signal } : {}), ...init };
    const mode = opts.redirect || 'follow';
    for (let hop = 0; ; hop++) {
      const why = urlProblem(url, allow); if (why) throw refuse(why);
      const res = await fetchImpl(url, { ...opts, redirect: 'manual' });
      if (mode !== 'follow' || ![301, 302, 303, 307, 308].includes(res.status) || !res.headers.get('location')) return res;
      if (hop >= maxRedirects) throw refuse('too_many_redirects');
      const next = new URL(res.headers.get('location'), url).href; try { await res.body?.cancel(); } catch { /* already read */ }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && !['GET', 'HEAD', undefined].includes(String(opts.method || 'GET').toUpperCase()))) opts = { ...opts, method: 'GET', body: undefined };
      if (new URL(next).origin !== new URL(url).origin && opts.headers) { const h = new Headers(opts.headers); h.delete('authorization'); h.delete('cookie'); opts = { ...opts, headers: h }; }
      url = next;
    }
  };
  guarded.__howmuchGuarded = true;
  return guarded;
}

let installed = false;
/** Process-wide: dns.lookup filters blocked answers; globalThis.fetch refuses blocked URLs and checks redirects. */
export function installSsrfGuard({ env = process.env } = {}) {
  if (installed) return; installed = true;
  const allow = allowList(env), allowHosts = new Set([...allow].map(o => new URL(o).hostname));
  const orig = dns.lookup;
  dns.lookup = function guardedLookup(host, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    const opts = typeof options === 'number' ? { family: options } : { ...(options || {}) };
    if (allowHosts.has(host) || net.isIP(host)) return orig.call(this, host, opts, callback);   // an IP literal (a server's listen address) resolves to itself; fetch checks literals
    if (blockedName(host)) return process.nextTick(callback, Object.assign(Error('ssrf_blocked: ' + host), { code: 'ESSRF' }));
    return orig.call(this, host, { ...opts, all: true }, (err, list) => {
      if (err) return callback(err);
      const ok = (list || []).filter(a => !blockedAddress(a.address));
      if (!ok.length) return callback(Object.assign(Error('ssrf_blocked: ' + host), { code: 'ESSRF' }));
      if (opts.all) return callback(null, ok);
      return callback(null, ok[0].address, ok[0].family);
    });
  };
  globalThis.fetch = guardFetch(globalThis.fetch, { allow });
}
if (process.env.HOWMUCH_SSRF_GUARD === '1') installSsrfGuard();   // `node --import ./server/ssrf-guard.mjs …` in the container
