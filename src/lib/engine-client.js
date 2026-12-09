// Where the app's engine requests go (research, sellers, decide, observe, label / shelf reads, key checks, exchange rates):
//   local  — the engine runs inside the app (src/engine-local/, in a Web Worker): the iPhone / Android shells, which have the
//            native bridge for outside calls. Used when the page is the app's own bundled copy, or the shopper's model key is
//            on the phone. Nothing goes to a HowMuch server.
//   server — the same paths on the server that served the page (`npm run demo` on your PC, or your own server). A browser
//            cannot run the engine itself: SerpApi and shop pages refuse a web page (no CORS).
//   none   — a static copy of the web app with no engine behind it: every engine request answers 503 {error: "no_engine"} and
//            the app says "run it on your PC or install the app".
// Settings → engine, or ?engine=local|server|auto in the address, forces a path (kept in localStorage `howmuch-engine`).
import { useSyncExternalStore } from 'react';
import { nativeTransport, browserTransport, installNativeFetch } from './native-fetch.js';
import { bridgeFetch } from '../engine-local/wire.js';
import { keysState, useKeys } from './byok.js';

export const ENGINE_ROUTES = new Set(['/api/research', '/api/jobs', '/api/decide', '/api/observe', '/api/sellers', '/api/byok/status', '/api/byok/check', '/api/fx', '/api/image-search/status']);
const MODE_KEY = 'howmuch-engine';
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const listeners = new Set();
const changed = () => { listeners.forEach(fn => fn()); };
let serverState = import.meta.env?.VITE_HOWMUCH_STATIC === '1' ? 'none' : 'server';

/** ?engine=local|server|auto in the address (testing): remembered until changed. */
function readForced() {
  try {
    const q = new URLSearchParams(globalThis.location?.search || '').get('engine');
    if (q && ['local', 'server', 'auto'].includes(q)) { if (q === 'auto') ls()?.removeItem(MODE_KEY); else ls()?.setItem(MODE_KEY, q); }
  } catch { /* no location */ }
  const v = ls()?.getItem(MODE_KEY);
  return v === 'local' || v === 'server' ? v : '';
}
let forced = readForced();
export const engineSetting = () => forced || 'auto';
export function setEngineSetting(v) { forced = v === 'local' || v === 'server' ? v : ''; if (forced) ls()?.setItem(MODE_KEY, forced); else ls()?.removeItem(MODE_KEY); changed(); }

/** The page is the app's own bundled copy (iOS howmuch-app://, Android's appassets host): there is no server behind it. */
export const bundledApp = (loc = globalThis.location) => loc?.protocol === 'howmuch-app:' || loc?.host === 'appassets.androidplatform.net';

export function engineMode() {
  if (forced) return forced;
  if (nativeTransport()) return bundledApp() || keysState().hasModel ? 'local' : 'server';
  return serverState;
}
export function useEngineMode() { useKeys(); return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, engineMode); }   // the keys decide it in an app pointed at a server

// ---- the local engine: a worker, or in the page when a worker cannot start ----------------------------------------------------
let enginePromise = null;
const pathOf = input => { try { return new URL(typeof input === 'string' ? input : input.url, globalThis.location?.href || 'http://localhost/').pathname; } catch { return ''; } };

function transport() { installNativeFetch(); return nativeTransport() || browserTransport(); }

/** The worker: answers requests; asks the page for every outside call. Resolves { request(msg, sink) } once it says ready. */
function startWorker() {
  return new Promise((resolve, reject) => {
    let w; try { w = new Worker(new URL('../engine-local/worker.js', import.meta.url), { type: 'module' }); } catch (e) { reject(e); return; }
    const sinks = new Map(), out = transport();
    let ready = false;
    const timer = setTimeout(() => { w.terminate(); reject(Error('worker_timeout')); }, 8000);
    // A worker that dies (e.g. memory pressure) fails what it was answering; the next request starts a fresh engine.
    w.onerror = e => { clearTimeout(timer); w.terminate(); if (!ready) reject(e?.error || Error('worker_failed')); else enginePromise = null; for (const s of sinks.values()) s.fail(); sinks.clear(); };
    w.onmessage = ({ data: m }) => {
      if (m?.op === 'ready') { ready = true; clearTimeout(timer); resolve({ kind: 'worker', request: (msg, sink) => { sinks.set(msg.id, sink); w.postMessage({ op: 'request', ...msg }); }, abort: id => w.postMessage({ op: 'abort', id }) }); return; }
      if (m?.op === 'fetch') { out.send(m.request).then(reply => w.postMessage({ op: 'fetched', fid: m.fid, reply }), e => w.postMessage({ op: 'fetched', fid: m.fid, error: String(e?.message || 'network').slice(0, 40) })); return; }
      if (m?.op === 'cancelFetch') { out.cancel(m.fid); return; }
      const s = sinks.get(m?.id); if (!s) return;
      if (m.op === 'head') s.head(m.status, m.type); else if (m.op === 'line') s.line(m.text); else if (m.op === 'end') { sinks.delete(m.id); s.end(); }
    };
  });
}
/** The same engine in the page (no worker): tests, and a web view that cannot start one. */
async function startInline() {
  const [{ createLocalApi }, { serveRequest }, { createPortableCache }, { idbCacheStorage }] = await Promise.all([
    import('../engine-local/api.js'), import('../engine-local/host.js'), import('../../engine/store/portable.mjs'), import('../engine-local/idb-cache.js')]);
  const out = transport(), live = new Map();
  let storage = null; try { storage = idbCacheStorage(); } catch { /* memory only */ }
  const api = createLocalApi({ fetchImpl: bridgeFetch(out.send, out.cancel), cache: createPortableCache({ storage }) });
  return { kind: 'inline',
    request: (msg, sink) => { const ac = new AbortController(); live.set(msg.id, ac); serveRequest(api, msg, { signal: ac.signal, head: sink.head, line: sink.line }).finally(() => { live.delete(msg.id); sink.end(); }); },
    abort: id => live.get(id)?.abort() };
}
export function localEngine() {
  return enginePromise ??= (globalThis.__howmuchInlineEngine || typeof Worker === 'undefined' ? startInline() : startWorker().catch(() => startInline()));
}

let seq = 0;
/** One engine request answered on the phone, as a Response (ndjson stream when the caller accepts it). */
export async function localFetch(path, init = {}) {
  const eng = await localEngine(), id = 'r' + (++seq), signal = init.signal;
  const accept = new Headers(init.headers || {}).get('accept') || '';
  const body = typeof init.body === 'string' ? init.body : '';
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const enc = new TextEncoder(); let ctl = null, done = false, closed = false, buffered = [];
    const stream = new ReadableStream({ start(c) { ctl = c; for (const b of buffered) c.enqueue(b); buffered = null; }, cancel() { closed = true; eng.abort(id); } });
    const push = text => { if (closed) return; const b = enc.encode(text); try { if (ctl && !buffered) ctl.enqueue(b); else buffered.push(b); } catch { closed = true; } };   // a line still in flight after a cancel is dropped
    const onAbort = () => { eng.abort(id); const err = signal.reason ?? new DOMException('aborted', 'AbortError'); if (!done) { done = true; reject(err); } else if (!closed) { closed = true; try { ctl?.error(err); } catch { /* closed */ } } };
    signal?.addEventListener('abort', onAbort, { once: true });
    eng.request({ id, route: path, body, stream: accept.includes('application/x-ndjson') }, {
      head: (status, type) => { if (done) return; done = true; resolve(new Response(stream, { status, headers: { 'content-type': type, 'cache-control': 'no-store' } })); },
      line: push,
      end: () => { signal?.removeEventListener('abort', onAbort); if (!done) { done = true; reject(new TypeError('engine_failed')); } if (!closed) { closed = true; try { ctl?.close(); } catch { /* closed */ } } },
      fail: () => { signal?.removeEventListener('abort', onAbort); if (!done) { done = true; reject(new TypeError('engine_failed')); } else if (!closed) { closed = true; try { ctl?.error(new TypeError('engine_failed')); } catch { /* closed */ } } },
    });
  });
}

const noEngine = () => new Response(JSON.stringify({ error: 'no_engine' }), { status: 503, headers: { 'content-type': 'application/json' } });
/** fetch() for the app's engine routes: the local engine, the server, or "no engine here". Other paths are plain fetch. */
export async function apiFetch(input, init = {}) {
  const path = pathOf(input);
  if (!ENGINE_ROUTES.has(path)) return globalThis.fetch(input, init);
  const mode = engineMode();
  if (mode === 'local') return localFetch(path, init);
  if (mode === 'none') return noEngine();
  const r = await globalThis.fetch(input, init);
  // The first key-status call tells whether a server stands behind this page: a static copy answers a plain 404 or its own HTML
  // page. Any JSON answer (an older server's 404 too) or a server down for a moment (a proxy's 5xx) is still a server.
  if (path === '/api/byok/status' && !forced && !nativeTransport()) {
    const type = r.headers.get('content-type') || '', none = !type.includes('json') && (r.status === 404 || (r.ok && type.includes('text/html')));
    const next = none ? 'none' : type.includes('json') ? 'server' : serverState;
    if (next !== serverState) { serverState = next; changed(); }
    if (none) return noEngine();
  }
  return r;
}
/** No segmentation server in the app (SAM needs a GPU): the phone's own cut-out (iOS) or the box around the + is used instead. */
export const noSegmenter = () => engineMode() === 'local';
