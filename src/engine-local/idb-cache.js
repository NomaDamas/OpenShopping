// Where the in-app engine keeps its same-product price answers between launches (engine/store/portable.mjs `storage`): one
// IndexedDB record. Answers only (names, prices, shop links, when checked) — never a key, never a picture.
const DB = 'howmuch-engine', STORE = 'kv', KEY = 'price-cache';

export function idbCacheStorage(idb = globalThis.indexedDB) {
  if (!idb) return null;
  let dbp = null;
  const open = () => dbp ??= new Promise((res, rej) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => { const db = r.result; db.onclose = db.onversionchange = () => { dbp = null; try { db.close(); } catch { /* closed */ } }; res(db); };
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => { const t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }));
  return { load: () => tx('readonly', s => s.get(KEY)).then(v => Array.isArray(v) ? v : []), save: entries => tx('readwrite', s => s.put(entries, KEY)) };
}
