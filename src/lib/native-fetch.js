// The phone's one way out to the internet for the in-app engine: the shell's native HTTP client, reached through a message
// bridge (no CORS in the way, which a web page has for SerpApi and shop pages):
//   iPhone : window.webkit.messageHandlers.howmuchFetch.postMessage({op:'fetch', …}) → Promise<reply>   (native/ios/Shell/NativeFetch.swift)
//   Android: window.HowMuchFetch.send(JSON) → window.__howmuchFetchReply(JSON)                          (native/android/…/NativeFetch.java)
// Request: { id, url, method, headers, body (base64), timeoutMs, redirect } (src/engine-local/wire.js). Reply: { status, headers
// (a few), body (base64), url } or { error }. Both shells accept only https to a public host, never follow a redirect themselves,
// cut the body at 6 MB, answer only the app's own page (main frame), keep no cookies and log no request (keys ride in headers).
// A plain browser has no bridge: window.fetch is used, which works for the AI providers only (they allow CORS).
import { bridgeFetch, fromBase64, toBase64, KEEP } from '../engine-local/wire.js';

/** The shell's transport { kind, send(request) -> Promise<reply>, cancel(id) }, or null outside the apps. */
export function nativeTransport(g = globalThis) {
  const ios = g.webkit?.messageHandlers?.howmuchFetch;
  if (ios && typeof ios.postMessage === 'function') return { kind: 'ios', send: req => ios.postMessage({ op: 'fetch', ...req }), cancel: id => { try { void ios.postMessage({ op: 'cancel', id })?.catch?.(() => {}); } catch { /* gone */ } } };
  const and = g.HowMuchFetch;
  if (and && typeof and.send === 'function') {
    const pending = g.__howmuchFetchPending ??= new Map();
    g.__howmuchFetchReply ??= text => { let d; try { d = JSON.parse(text); } catch { return; } const p = pending.get(d?.id); if (p) { pending.delete(d.id); p(d); } };
    return { kind: 'android', send: req => new Promise(res => { pending.set(req.id, res); and.send(JSON.stringify(req)); }),
      cancel: id => { const p = pending.get(id); pending.delete(id); p?.({ id, error: 'cancelled' }); try { and.cancel(id); } catch { /* gone */ } } };
  }
  return null;
}
export const hasNativeFetch = (g = globalThis) => Boolean(nativeTransport(g));

/** No bridge: the page's own fetch (credentials never sent; CORS decides what answers). */
export function browserTransport(fetchImpl = (...a) => globalThis.fetch(...a)) {
  const live = new Map();
  return { kind: 'browser',
    async send(req) {
      const ac = new AbortController(); live.set(req.id, ac);
      try {
        const r = await fetchImpl(req.url, { method: req.method, headers: req.headers, ...(req.body ? { body: fromBase64(req.body) } : {}), redirect: req.redirect === 'follow' ? 'follow' : 'manual', credentials: 'omit', signal: AbortSignal.any([ac.signal, AbortSignal.timeout(req.timeoutMs || 150000)]) });
        const headers = {}; for (const k of KEEP) { const v = r.headers.get(k); if (v != null) headers[k] = v; }
        return { status: r.status || 0, headers, body: toBase64(new Uint8Array(await r.arrayBuffer())), url: r.url };
      } catch { return { error: 'network' }; } finally { live.delete(req.id); }
    },
    cancel: id => live.get(id)?.abort() };
}

/** Puts the bridge where the rest of the page looks for it (src/lib/lens.js): globalThis.howmuchNativeFetch(url, init) → Response. */
export function installNativeFetch(g = globalThis) {
  const t = nativeTransport(g);
  if (t && typeof g.howmuchNativeFetch !== 'function') g.howmuchNativeFetch = bridgeFetch(t.send, t.cancel);
  return t;
}
