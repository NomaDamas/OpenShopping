// The in-app engine in a Web Worker, so the camera UI never waits on it. Outside calls cannot leave from here: a worker has no
// native bridge, so each one is handed to the page (src/lib/engine-client.js), which sends it through howmuchNativeFetch (or
// window.fetch in a plain browser) and hands the answer back. The worker's own fetch is that same function: nothing in the
// engine reaches the network any other way.
import './process-shim.js';
import { createLocalApi } from './api.js';
import { bridgeFetch } from './wire.js';
import { serveRequest } from './host.js';
import { idbCacheStorage } from './idb-cache.js';
import { createPortableCache } from '../../engine/store/portable.mjs';

const waiting = new Map(), running = new Map();
const send = req => new Promise((resolve, reject) => { waiting.set(req.id, { resolve, reject }); postMessage({ op: 'fetch', fid: req.id, request: req }); });
const cancel = id => { const w = waiting.get(id); waiting.delete(id); w?.reject(new DOMException('aborted', 'AbortError')); postMessage({ op: 'cancelFetch', fid: id }); };
const outside = bridgeFetch(send, cancel);
globalThis.fetch = outside;

let storage = null; try { storage = idbCacheStorage(); } catch { /* memory only */ }
const api = createLocalApi({ fetchImpl: outside, cache: createPortableCache({ storage }) });

self.onmessage = async ({ data: m }) => {
  if (!m || typeof m !== 'object') return;
  if (m.op === 'fetched') { const w = waiting.get(m.fid); waiting.delete(m.fid); if (!w) return; if (m.error) w.reject(new TypeError(String(m.error).slice(0, 40))); else w.resolve(m.reply); return; }
  if (m.op === 'abort') { running.get(m.id)?.abort(); return; }
  if (m.op !== 'request') return;
  const ac = new AbortController(); running.set(m.id, ac);
  try { await serveRequest(api, m, { signal: ac.signal, head: (status, type) => postMessage({ op: 'head', id: m.id, status, type }), line: text => postMessage({ op: 'line', id: m.id, text }) }); }
  finally { running.delete(m.id); postMessage({ op: 'end', id: m.id }); }
};
postMessage({ op: 'ready' });
