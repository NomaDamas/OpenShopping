// The shopper's own keys in the app (BYOK, src/lib/byok-core.js): loaded once from the phone's vault (src/lib/key-vault.js)
// into memory, attached to the requests that need a model (withByok), checked through the server ("확인"), edited in
// Settings → "My API keys". Never synced to an account, never in analytics (registerSecrets → analytics scrubs them), never in
// an error report. Non-secret status (which check passed, when) is kept in localStorage.
import { useSyncExternalStore } from 'react';
import { PROVIDERS, parseByok, validParts, registerSecrets } from './byok-core.js';
import { pickVault } from './key-vault.js';
import { apiFetch } from './engine-client.js';

const STATUS_KEY = 'howmuch-byok-status', SEEN_KEY = 'howmuch-byok-seen', OLD_GKEY = 'howmuch-google-key';
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const readStatus = () => { try { const s = JSON.parse(ls()?.getItem(STATUS_KEY) || 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };

let vault = null, keys = null, status = readStatus(), required = false, customBase = false, loaded = false, sheet = false, vaultKind = '';
const listeners = new Set();
let snapshot = null;
const emit = () => { snapshot = null; listeners.forEach(fn => fn()); };
/** { loaded, keys, status, required, sheet, vault } for React. `keys` holds the secrets: render only masked values. */
export function keysState() {
  return snapshot ??= { loaded, keys, status, required, customBase, sheet, vault: vaultKind, hasModel: Boolean(keys?.apiKey), hasSerp: Boolean(keys?.serpApiKey) };
}
export function useKeys() { return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, keysState); }

const register = () => registerSecrets(keys?.apiKey, keys?.serpApiKey, keys?.googleKey);
const sameRecord = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

/** Boot: read the vault (and move an old plain-text Google key out of localStorage into it), ask the server whether it needs keys.
 *  keysReady() resolves once the vault was read: requests and saves wait for it (a save never races the first read). */
let loadP = null, rev = 0;
export const keysReady = () => loadP || Promise.resolve(keys);
export function loadKeys({ g = globalThis, fetchImpl = (...a) => apiFetch(...a) } = {}) {
  loadP = (async () => {
    vault = pickVault(g); vaultKind = vault?.kind || '';
    try { const got = await vault?.get() || null; if (!rev) keys = got; } catch { /* unreadable: no keys */ }
    const old = ls()?.getItem(OLD_GKEY);
    if (old) { keys = { ...(keys || {}), googleKey: old }; try { await vault?.set(keys); ls()?.removeItem(OLD_GKEY); } catch { /* keep the old copy until it can move */ } }
    register(); loaded = true; emit();
    return keys;
  })();
  // asked once the vault was read: whether the phone's own engine answers (src/lib/engine-client.js) depends on the keys
  void loadP.then(() => fetchImpl('/api/byok/status')).then(r => r.ok ? r.json() : null).then(d => { if (d) { required = required || d.required === true; customBase = d.customBase === true; emit(); } }, () => { /* offline: learnt from the first byok_required answer */ });
  return loadP;
}
const opts = () => ({ allowCustom: customBase });
async function persist() {
  try { if (keys) await vault?.set(keys); else await vault?.clear(); return true; }
  catch { return false; }   // private browsing, a closed database: the keys last until the app is closed
}

/** Saves the shopper's keys on this phone. Each part is shape-checked on its own: a malformed part is not saved (the saved one
 *  stays) and is named in `rejected`. -> { keys, changed, rejected: ['model'|'serp'], saved: false when the vault refused }. */
export async function saveKeys(next) {
  await keysReady();
  const rec = { ...(keys?.googleKey ? { googleKey: keys.googleKey } : {}) }, rejected = [];
  const provider = PROVIDERS[next?.provider] ? next.provider : next?.provider === 'custom' ? 'custom' : '';
  if (provider && next.apiKey?.trim()) {
    const m = { provider, apiKey: next.apiKey.trim(), model: (next.model || '').trim() || PROVIDERS[provider]?.model || '', ...(provider === 'custom' ? { baseUrl: String(next.baseUrl || '').trim() } : {}) };
    if (parseByok(m, opts()).ok) Object.assign(rec, m);
    else { rejected.push('model'); if (keys?.apiKey) Object.assign(rec, { provider: keys.provider, apiKey: keys.apiKey, model: keys.model, ...(keys.baseUrl ? { baseUrl: keys.baseUrl } : {}) }); }
  }
  if (next?.serpApiKey?.trim()) {
    const v = next.serpApiKey.trim();
    if (parseByok({ serpApiKey: v }).ok) rec.serpApiKey = v; else { rejected.push('serp'); if (keys?.serpApiKey) rec.serpApiKey = keys.serpApiKey; }
  }
  const at = Date.now(), bad = { ...(rejected.includes('model') ? { model: { status: 'malformed', at } } : {}), ...(rejected.includes('serp') ? { serp: { status: 'malformed', at } } : {}) };
  if (sameRecord(rec, keys || {})) { if (rejected.length) { setStatus(bad); emit(); } return { keys, changed: false, rejected, saved: true }; }
  const changedModel = rec.apiKey !== keys?.apiKey || rec.model !== keys?.model || rec.provider !== keys?.provider || rec.baseUrl !== keys?.baseUrl, changedSerp = rec.serpApiKey !== keys?.serpApiKey;
  keys = Object.keys(rec).length ? rec : null; rev++;
  setStatus({ ...(changedModel ? { model: null } : {}), ...(changedSerp ? { serp: null } : {}), ...bad });
  register(); emit();
  return { keys, changed: true, rejected, saved: await persist() };
}
/** Removes the model + SerpApi keys (the Google key in Settings → Advanced is separate). */
export async function clearKeys() { await keysReady(); const g = keys?.googleKey; keys = g ? { googleKey: g } : null; rev++; setStatus({ model: null, serp: null }); register(); emit(); return persist(); }

/** The shopper's Google (Vision) key for Settings → Advanced → Google search: same vault. */
export const googleKeyOf = () => keys?.googleKey || '';
export async function setGoogleKey(k) { await keysReady(); keys = { ...(keys || {}), googleKey: k }; if (!k) delete keys.googleKey; if (!Object.keys(keys).length) keys = null; rev++; register(); emit(); return persist(); }

function setStatus(patch) {
  status = { ...status, ...patch }; for (const k of Object.keys(status)) if (status[k] == null) delete status[k];
  try { ls()?.setItem(STATUS_KEY, JSON.stringify(status)); } catch { /* storage off */ }
}

/** The request field for the keys this phone holds: only the parts that pass the shape check (the server checks again). */
export function byokField(k = keys) {
  if (!k) return null;
  const v = validParts(k, opts());
  return Object.keys(v).length ? { ...(v.apiKey ? { provider: v.provider, apiKey: v.apiKey, model: v.model, ...(v.provider === 'custom' ? { baseUrl: v.baseUrl } : {}) } : {}), ...(v.serpApiKey ? { serpApiKey: v.serpApiKey } : {}) } : null;
}
/** A request body with the shopper's keys attached (research / jobs, sellers, observe, decide only). */
export function withByok(body) { const b = byokField(); return b ? { ...body, byok: b } : body; }
/** No model key while this server needs one: the scan shows "connect your keys" instead of searching. */
export const needKeys = () => required && !byokField()?.apiKey;
/** The vault has been read (background reads wait for it rather than going out without the keys). */
export const keysLoaded = () => loaded;
/** An answer said byok_required / byok_invalid / byok_quota: remember that this server needs keys, keep the reason. */
export function noteByokError(code) {
  if (code === 'byok_required') { if (!required) { required = true; emit(); } return; }
  if (code === 'byok_invalid' || code === 'byok_quota') { setStatus({ model: { status: code === 'byok_invalid' ? 'invalid' : 'quota', at: Date.now() } }); emit(); }
}
/** byok_required / byok_invalid / byok_quota from an error (a 400 invalid_byok reads as byok_invalid: fix the keys). */
export const byokCodeOfError = e => { const m = String(e?.code || e?.message || ''); return /^byok_(required|invalid|quota)$/.test(m) ? m : m === 'invalid_byok' ? 'byok_invalid' : ''; };

/** "확인": checks the keys with cheap calls through the server (the keys are used for that call only). A result that arrives
 *  after the keys were changed or removed is dropped. */
export async function checkKeys(k = keys, { fetchImpl = (...a) => apiFetch(...a) } = {}) {
  const mine = rev, byok = byokField(k), at = Date.now();
  const malformed = { ...(k?.apiKey && !byok?.apiKey ? { model: { status: 'malformed' } } : {}), ...(k?.serpApiKey && !byok?.serpApiKey ? { serp: { status: 'malformed' } } : {}) };
  let out = {};
  if (byok) try {
    const r = await fetchImpl('/api/byok/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ byok }) });
    out = r.ok ? await r.json() : { ...(byok.apiKey ? { model: { status: r.status === 400 ? 'malformed' : 'unreachable' } } : {}), ...(byok.serpApiKey ? { serp: { status: r.status === 400 ? 'malformed' : 'unreachable' } } : {}) };
  } catch { out = { ...(byok.apiKey ? { model: { status: 'unreachable' } } : {}), ...(byok.serpApiKey ? { serp: { status: 'unreachable' } } : {}) }; }
  out = { ...out, ...malformed };
  if (rev !== mine) return out;   // stale: the keys changed meanwhile
  setStatus({ ...(out.model ? { model: { status: out.model.status, search: Boolean(out.model.search), at } } : {}), ...(out.serp ? { serp: { status: out.serp.status, ...(Number.isFinite(out.serp.searchesLeft) ? { searchesLeft: out.serp.searchesLeft } : {}), at } } : {}) });
  emit();
  return out;
}

/** Settings → "My API keys" (also from a card's "connect your keys"). */
export function openKeys(on = true) { if (sheet !== on) { sheet = on; emit(); } }
/** The onboarding page was shown (so it is not shown again after an app update). */
export const markKeysSeen = () => { try { ls()?.setItem(SEEN_KEY, '1'); } catch { /* ignore */ } };
/** Masked for display: the last four characters only. */
export const masked = v => v ? '••••' + String(v).slice(-4) : '';
/** Test hook: the module state as on a fresh start. */
export function __resetKeys() { vault = null; loadP = null; rev = 0; keys = null; status = {}; required = false; customBase = false; loaded = false; sheet = false; vaultKind = ''; register(); emit(); }
export function __setKeysForTest(k, req = false) { keys = k; required = req; loaded = true; register(); emit(); }
