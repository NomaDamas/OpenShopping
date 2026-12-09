// Where the shopper's own API keys rest on the phone (never on our server, never synced to an account, never in localStorage
// as plain text). One small JSON record — { provider, baseUrl, apiKey, model, serpApiKey, googleKey } — in the first vault
// that exists here:
//   iPhone app  : the Keychain (this device only, not in iCloud), through the shell's `howmuchKeys` message handler
//   Android app : AES-256-GCM with a key that never leaves the Android Keystore, through the shell's `HowMuchKeys` bridge
//   web         : AES-256-GCM (WebCrypto) with a NON-extractable key; key and ciphertext both in IndexedDB. Script on the page
//                 can use the key while the page is open, but can never read it out, and the stored bytes are useless elsewhere.
// Every backend has the same three calls: get() -> record | null, set(record), clear().

const DB = 'howmuch-vault', STORE = 'kv', ALG = { name: 'AES-GCM', length: 256 };

/** IndexedDB as a tiny key/value store (structured clone keeps a CryptoKey as it is: non-extractable stays non-extractable). */
export function idbKv(idb = globalThis.indexedDB) {
  let dbp = null;
  const open = () => dbp ??= new Promise((res, rej) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => { const db = r.result; db.onclose = db.onversionchange = () => { dbp = null; try { db.close(); } catch { /* closed */ } }; res(db); };   // WebKit closes idle connections
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  const once = (mode, fn) => open().then(db => new Promise((res, rej) => { const t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }));
  const tx = (mode, fn) => once(mode, fn).catch(e => { if (e?.name !== 'InvalidStateError') throw e; dbp = null; return once(mode, fn); });   // a connection closed meanwhile: open again once
  return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
}

/** The web vault. kv / subtle are injectable so the round trip is tested in node. */
export function webVault({ kv = idbKv(), subtle = globalThis.crypto?.subtle, random = a => globalThis.crypto.getRandomValues(a) } = {}) {
  let keyP = null;
  const cryptoKey = () => keyP ??= (async () => {
    const have = await kv.get('key');
    if (have) return have;
    const k = await subtle.generateKey(ALG, false, ['encrypt', 'decrypt']);   // extractable: false
    await kv.set('key', k);
    return k;
  })().catch(e => { keyP = null; throw e; });
  return {
    kind: 'web',
    async get() {
      const box = await kv.get('box');
      if (!box?.iv || !box?.ct) return null;
      try { return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, await cryptoKey(), box.ct))); }
      catch { return null; }   // another browser profile's bytes, a wiped key: read as no keys, the shopper enters them again
    },
    async set(record) {
      const iv = random(new Uint8Array(12));
      const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(), new TextEncoder().encode(JSON.stringify(record)));
      await kv.set('box', { v: 1, iv, ct });
    },
    async clear() { await kv.del('box'); },
  };
}

/** iPhone shell: WKScriptMessageHandlerWithReply "howmuchKeys" ({op:'get'|'set'|'clear', value}) → Keychain. */
export function iosVault(handler) {
  const call = (op, value) => handler.postMessage(value === undefined ? { op } : { op, value });
  return {
    kind: 'keychain',
    async get() { const s = await call('get'); try { return s ? JSON.parse(s) : null; } catch { return null; } },
    async set(record) { await call('set', JSON.stringify(record)); },
    async clear() { await call('clear'); },
  };
}
/** Android shell: @JavascriptInterface HowMuchKeys.get() / set(json) / clear() → Android Keystore (AES-GCM). */
export function androidVault(bridge) {
  return {
    kind: 'keystore',
    async get() { const s = bridge.get(); try { return s ? JSON.parse(s) : null; } catch { return null; } },
    async set(record) { if (bridge.set(JSON.stringify(record)) === false) throw Error('vault_write_failed'); },
    async clear() { bridge.clear(); },
  };
}

/** The best vault on this device, or null (no IndexedDB / WebCrypto: keys then last only while the app is open). */
export function pickVault(g = globalThis) {
  try {
    if (g.webkit?.messageHandlers?.howmuchKeys) return iosVault(g.webkit.messageHandlers.howmuchKeys);
    if (g.HowMuchKeys && typeof g.HowMuchKeys.get === 'function') return androidVault(g.HowMuchKeys);
    if (g.indexedDB && g.crypto?.subtle) return webVault({ kv: idbKv(g.indexedDB), subtle: g.crypto.subtle });
  } catch { /* fall through */ }
  return null;
}
