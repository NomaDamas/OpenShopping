// One outside request as plain data and back: what crosses the native bridge (iOS WKScriptMessageHandlerWithReply, Android
// WebMessage) and the worker boundary. Bodies always travel as base64 bytes (a JSON prompt, a multipart image upload, a shop page
// in EUC-KR alike), so nothing is re-encoded on the way. Shared by the main thread (src/lib/native-fetch.js) and the engine worker.

export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;    // a research prompt with its pictures is ~1–3 MB
export const MAX_RESPONSE_BYTES = 6 * 1024 * 1024;   // the native side cuts a body here (the verify tier reads at most 1.5 MB of a page)
export const DEFAULT_TIMEOUT_MS = 150000;
// Request headers the engine may set. Everything else (host, origin, referer, content-length, accept-encoding, connection…) is
// dropped here and again on the native side.
const SEND = new Set(['accept', 'accept-language', 'authorization', 'cache-control', 'content-type', 'cookie', 'upgrade-insecure-requests', 'user-agent', 'x-goog-api-key', 'http-referer', 'x-title']);
// Response headers handed back (the engine reads only these).
export const KEEP = ['content-type', 'location', 'cf-mitigated', 'retry-after', 'set-cookie'];

export const toBase64 = bytes => { let s = ''; const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
export const fromBase64 = b64 => { const s = atob(b64 || ''), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };

/** https to a host name that can be public: no IP literal, no localhost / .local / .internal / .lan, default port, no credentials.
 *  The native side checks the same (and refuses addresses on the phone's own network). */
export function publicHttps(raw) {
  let u; try { u = new URL(String(raw)); } catch { return null; }
  const h = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || !h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[') || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(h)) return null;
  return u;
}

/** fetch(url, init) → { url, method, headers, body (base64), timeoutMs, redirect }. A FormData / Blob body becomes its exact
 *  bytes with the matching content-type (multipart boundary included). Throws TypeError for what may not leave the phone. */
export async function serializeRequest(input, init = {}) {
  const url = typeof input === 'string' ? input : input?.url;
  const u = publicHttps(url); if (!u) throw new TypeError('blocked_url');
  const method = String(init.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'HEAD'].includes(method)) throw new TypeError('blocked_method');
  const headers = {};
  for (const [k, v] of new Headers(init.headers || {})) if (SEND.has(k)) headers[k] = v;
  let body = '';
  if (init.body != null && method === 'POST') {
    const req = new Request(u.href, { method, body: init.body, headers: init.headers });   // FormData → multipart bytes + boundary
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_REQUEST_BYTES) throw new TypeError('request_too_large');
    body = toBase64(bytes);
    const ct = req.headers.get('content-type'); if (ct) headers['content-type'] = ct;
  }
  const timeoutMs = Math.max(1000, Math.min(DEFAULT_TIMEOUT_MS, Number(init.timeoutMs) || DEFAULT_TIMEOUT_MS));
  return { url: u.href, method, headers, body, timeoutMs, redirect: ['manual', 'error'].includes(init.redirect) ? init.redirect : 'follow' };
}

const NULL_BODY = new Set([101, 204, 205, 304]);
/** The bridge's answer { status, headers, body (base64), url } → a real Response. Set-Cookie (which a constructed Response
 *  drops) stays readable through headers.get('set-cookie') / getSetCookie() — the bookshops need their region cookie. */
export function responseFrom(reply, url = '') {
  const status = Number(reply?.status) || 0;
  if (status < 200 || status > 599) throw new TypeError('network_error');
  const h = new Headers(), cookies = [];
  for (const [k0, v] of Object.entries(reply.headers || {})) {
    const k = k0.toLowerCase(); if (!KEEP.includes(k)) continue;
    for (const one of Array.isArray(v) ? v : [v]) { if (typeof one !== 'string') continue; if (k === 'set-cookie') cookies.push(one); else h.append(k, one); }
  }
  const res = new Response(NULL_BODY.has(status) ? null : fromBase64(reply.body), { status, headers: h });
  if (cookies.length) {   // a Headers-like view with the cookies added (the real Headers object refuses set-cookie)
    const list = () => [...h, ['set-cookie', cookies.join(', ')]].sort(([a], [b]) => a < b ? -1 : 1);
    const view = { get: k => String(k).toLowerCase() === 'set-cookie' ? cookies.join(', ') : h.get(k), has: k => String(k).toLowerCase() === 'set-cookie' || h.has(k), getSetCookie: () => [...cookies],
      forEach: (fn, self) => list().forEach(([k, v]) => fn.call(self, v, k, view)), entries: () => list()[Symbol.iterator](), keys: () => list().map(([k]) => k)[Symbol.iterator](), values: () => list().map(([, v]) => v)[Symbol.iterator](), [Symbol.iterator]: () => list()[Symbol.iterator]() };
    Object.defineProperty(res, 'headers', { value: view });
  }
  Object.defineProperty(res, 'url', { value: reply.url || url });
  return res;
}

/** A fetch over a transport `send(request) -> Promise<reply>` with `cancel(id)`: aborts, redirect handling ('follow': up to 3,
 *  https / public host each time; 'manual': the 3xx itself; 'error': a TypeError), the same Response the engine expects. */
export function bridgeFetch(send, cancel = () => {}) {
  let seq = 0;
  return async function outside(input, init = {}) {
    const signal = init.signal;
    let req = await serializeRequest(input, init);
    for (let hop = 0; ; hop++) {
      signal?.throwIfAborted();
      const id = 'f' + (++seq) + '-' + Math.random().toString(36).slice(2, 8);
      const reply = await new Promise((resolve, reject) => {
        const onAbort = () => { cancel(id); reject(signal.reason ?? new DOMException('aborted', 'AbortError')); };
        signal?.addEventListener('abort', onAbort, { once: true });
        send({ ...req, id }).then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
      });
      if (reply?.error) throw new TypeError(String(reply.error).slice(0, 40));
      const res = responseFrom(reply, req.url);
      if (res.status < 300 || res.status > 399 || req.redirect === 'manual' || res.status === 304) return res;
      if (req.redirect === 'error') throw new TypeError('redirect_refused');
      const loc = res.headers.get('location'); if (!loc) return res;   // a 3xx without a Location is the answer itself (Fetch)
      let next = null; try { next = publicHttps(new URL(loc, req.url).href); } catch { /* malformed */ }
      if (!next || hop >= 3) throw new TypeError('redirect_refused');
      const sameHost = next.host === new URL(req.url).host, headers = sameHost ? req.headers : Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['authorization', 'cookie', 'x-goog-api-key'].includes(k)));   // credentials never follow to another host
      req = { ...req, url: next.href, headers, ...(res.status === 303 || ((res.status === 301 || res.status === 302) && req.method === 'POST') ? { method: 'GET', body: '' } : {}) };
    }
  };
}
