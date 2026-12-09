// Product analytics (PostHog) without an SDK: events are batched and posted to PostHog's HTTP capture API ({host}/batch/).
// Schema: docs/ANALYTICS.md. Anonymous: one random id per install (localStorage howmuch-device-id). No photos, no audio,
// no session recording. Off when VITE_POSTHOG_KEY is missing at build time, or when the shopper turns off
// Settings → Advanced → Send usage data (localStorage howmuch-analytics = '0').
import { parseModeCommand, isChooseQuestion, parseCartCommand } from './voice-commands.js';
import { scrubSecrets } from './byok-core.js';

export const ID_KEY = 'howmuch-device-id', OPT_KEY = 'howmuch-analytics', ACCOUNT_KEY = 'howmuch-account-id';
export const SESSION_GAP_MS = 30 * 60 * 1000, FLUSH_MS = 5000, HEARTBEAT_MS = 30000;
const MAX_BATCH = 50, MAX_QUEUE = 500, MAX_ERRORS = 20;

/** ios_shell / android_shell: the web app inside the HowMuch iPhone / Android apps (user agent contains HowMuchApp). */
export function detectPlatform(ua = '') {
  if (!/HowMuchApp/.test(ua)) return 'web';
  return /Android/i.test(ua) ? 'android_shell' : 'ios_shell';
}

const uuid4 = () => {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* insecure context */ }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
};
const safeStorage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
export const domainOf = url => { try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch { return ''; } };

// The shopper's own API keys (BYOK) never reach an event: key-named properties are dropped and any text that contains a key
// this app holds (or looks like one) is scrubbed (src/lib/byok-core.js).
const SECRET_PROP = /^(byok|apikey|api_key|serpapikey|serp_api_key|googlekey|google_key|authorization|key)$/i;
const scrubObject = v => { try { return JSON.parse(scrubSecrets(JSON.stringify(v, (kk, vv) => SECRET_PROP.test(kk) ? undefined : vv))); } catch { return undefined; } };
export function clean(props) {
  const out = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || typeof v === 'function' || SECRET_PROP.test(k)) continue;
    if (typeof v === 'string') out[k] = scrubSecrets(v).slice(0, 500);
    else if (Array.isArray(v)) out[k] = v.slice(0, 30).map(x => typeof x === 'string' ? scrubSecrets(x).slice(0, 120) : x && typeof x === 'object' ? scrubObject(x) : x);
    else if (typeof v === 'number') out[k] = Number.isFinite(v) ? v : null;
    else if (v && typeof v === 'object') { const c = scrubObject(v); if (c !== undefined) out[k] = c; }
    else out[k] = v;
  }
  return out;
}

/** Where the visitor came from (the experiment's channels): utm_source / utm_medium / utm_campaign from the address and the
 *  referring site's host only (never its path; our own host is no referrer). Kept for the session (`session`: get/set of one
 *  string, sessionStorage in the app), so a reload or a later app_opened in the same tab keeps the channel. */
export function attributionOf({ href = '', referrer = '', session = null } = {}) {
  let here = null; try { here = new URL(href); } catch { /* no address */ }
  const fresh = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) { const v = here?.searchParams.get(k); if (v) fresh[k] = v.replace(/[^\p{L}\p{N}._ -]+/gu, '').trim().slice(0, 60); }
  try { const r = new URL(referrer); if (/^https?:$/.test(r.protocol) && r.host && r.host !== here?.host) fresh.referrer_host = r.hostname.replace(/^www\./, '').slice(0, 80); } catch { /* none */ }
  let kept = {}; try { kept = JSON.parse(session?.get() || '{}') || {}; } catch { kept = {}; }
  const out = Object.keys(fresh).length ? fresh : kept;
  if (Object.keys(fresh).length) try { session?.set(JSON.stringify(fresh)); } catch { /* storage off */ }
  return Object.fromEntries(Object.entries(out).filter(([k, v]) => ['utm_source', 'utm_medium', 'utm_campaign', 'referrer_host'].includes(k) && typeof v === 'string' && v));
}

/** The analytics client. Everything it touches is injectable, so the tests run it in node with fake time and storage. */
export function createAnalytics({ key = '', host = '', storage = safeStorage(), fetchImpl = (...a) => globalThis.fetch(...a), sendBeacon = null,
  now = Date.now, newId = uuid4, timers = globalThis, platform = 'web', appVersion = 'dev', context = () => ({}), attribution = () => ({}) } = {}) {
  const url = String(host || '').replace(/\/+$/, '') + '/batch/';
  let queue = [], flushTimer = null, beatTimer = null, memId = '', errors = 0;
  let sessionId = '', visibleMs = 0, visibleSince = 0, hiddenAt = 0, extra = {}, nextInput = '';
  const get = k => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const put = (k, v) => { try { storage?.setItem(k, v); } catch { /* storage may be unavailable */ } };

  const configured = () => Boolean(key && host);
  const enabled = () => configured() && get(OPT_KEY) !== '0';
  function deviceId() {
    const known = get(ID_KEY); if (known) return known;
    if (!memId) { memId = newId(); put(ID_KEY, memId); }
    return get(ID_KEY) || memId;
  }
  /** The person events belong to: the account id once logged in (after $identify), else the device's anonymous id. */
  const distinctId = () => get(ACCOUNT_KEY) || deviceId();
  const observers = new Set();
  function newSession() { sessionId = newId(); visibleMs = 0; visibleSince = now(); errors = 0; }
  const sessionSeconds = () => Math.round((visibleMs + (visibleSince ? now() - visibleSince : 0)) / 1000);

  function track(event, props = {}) {
    if (!enabled() || !event) return null;
    if (!sessionId) newSession();
    let ctx = {}; try { ctx = context() || {}; } catch { /* context is best effort */ }
    const e = { event, distinct_id: distinctId(), timestamp: new Date(now()).toISOString(),
      properties: clean({ $lib: 'howmuch-web', platform, app_version: appVersion, session_id: sessionId, ...ctx, ...extra, ...props }) };
    queue.push(e);
    for (const fn of observers) { try { fn(event, props); } catch { /* an observer never breaks tracking */ } } if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    if (queue.length >= MAX_BATCH) flush();
    else if (!flushTimer) flushTimer = timers.setTimeout(() => { flushTimer = null; flush(); }, FLUSH_MS);
    return e;
  }
  /** Sends what is queued. beacon: the page is going away (hidden) — sendBeacon / keepalive so it survives. */
  function flush(beacon = false) {
    if (flushTimer) { timers.clearTimeout(flushTimer); flushTimer = null; }
    if (!queue.length || !configured()) return false;
    const batch = queue.splice(0, queue.length), body = JSON.stringify({ api_key: key, batch });
    if (beacon && sendBeacon) {
      // text/plain keeps the beacon a simple request (no CORS preflight); PostHog reads the JSON body either way.
      try { if (sendBeacon(url, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) return true; } catch { /* fall back to fetch */ }
    }
    try {
      Promise.resolve(fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'omit' }))
        .catch(() => { queue = [...batch, ...queue].slice(-MAX_QUEUE); });   // offline: keep them for the next flush
    } catch { queue = [...batch, ...queue].slice(-MAX_QUEUE); }
    return true;
  }

  function startBeat() { stopBeat(); beatTimer = timers.setInterval(() => track('app_heartbeat', { seconds: HEARTBEAT_MS / 1000 }), HEARTBEAT_MS); }
  function stopBeat() { if (beatTimer) { timers.clearInterval(beatTimer); beatTimer = null; } }
  /** App start (cold) — call once. The channel (attributionOf) goes on app_opened and on every event of the session, and the
   *  person gets first_seen (and the first channel) once ($set_once). */
  function open() {
    if (!sessionId) newSession();
    let a = {}; try { a = attribution() || {}; } catch { a = {}; }
    extra = { ...extra, ...a };
    const first = Object.fromEntries(Object.entries(a).map(([k, v]) => ['first_' + k, v]));
    track('app_opened', { cold: true, $set_once: { first_seen: new Date(now()).toISOString(), ...first } }); startBeat();
  }
  /** visibilitychange: hidden ends the visible stretch (and flushes); back after 30 min hidden starts a new session. */
  function visibility(hidden) {
    const t = now();
    if (hidden) {
      if (!visibleSince) return;
      visibleMs += t - visibleSince; visibleSince = 0; hiddenAt = t; stopBeat();
      track('app_backgrounded', { session_seconds: sessionSeconds() }); flush(true);
      return;
    }
    if (visibleSince) return;
    if (hiddenAt && t - hiddenAt > SESSION_GAP_MS) { newSession(); track('app_opened', { cold: false }); }
    else visibleSince = t;
    hiddenAt = 0; startBeat();
  }
  function setEnabled(on) { put(OPT_KEY, on ? '1' : '0'); if (!on) { queue = []; if (flushTimer) { timers.clearTimeout(flushTimer); flushTimer = null; } } }
  const setContext = obj => { extra = { ...extra, ...obj }; };
  /** x-howmuch-device for requests to our own server, so server events (model cost) join the same anonymous id. */
  const headers = () => enabled() ? { 'x-howmuch-device': deviceId() } : {};
  // ── person (docs/SEGMENTS-LOGIN.md §4): login joins the anonymous history to the account; logout starts a new anonymous id ──
  /** $identify: distinct_id = account id, $anon_distinct_id = this device's anonymous id; set: person properties (never email / name). */
  function identify(accountId, set = {}) {
    if (!enabled() || !accountId || get(ACCOUNT_KEY) === accountId) return null;
    const anon = deviceId(); put(ACCOUNT_KEY, accountId);
    return track('$identify', { $anon_distinct_id: anon, $set: clean(set) });
  }
  /** Person properties: $set (and $unset: names to remove). */
  const setPerson = (set = {}, unset = []) => track('$set', { $set: clean(set), ...(unset.length ? { $unset: unset } : {}) });
  /** Logged out / account deleted: forget the account id and start a new anonymous id. */
  function reset() { flush(); put(ACCOUNT_KEY, ''); try { storage?.removeItem?.(ACCOUNT_KEY); } catch { /* ignore */ } memId = newId(); put(ID_KEY, memId); newSession(); }
  /** fn(event, props) after every tracked event (segments.js learns the person properties from them). */
  const onTrack = fn => { observers.add(fn); return () => observers.delete(fn); };
  const errorOnce = (where, message) => { if (errors >= MAX_ERRORS) return; errors++; track('error', { where, message: String(message || '').slice(0, 200) }); };

  // ── event helpers (keep the call sites in main.jsx / ui.jsx to one line) ──────────────────────────────────────────────
  const scans = new Map();
  /** scan_started + feature_used(snap_*). The id is remembered so a quick removal counts as a misfire (scan_discarded). */
  function scanStarted(id, trigger, mode) {
    scans.set(id, { at: now(), trigger }); if (scans.size > 50) scans.delete(scans.keys().next().value);
    track('scan_started', { trigger, mode }); track('feature_used', { feature: 'snap_' + trigger, trigger });
  }
  function cardRemoved(id) {
    const s = scans.get(id); scans.delete(id);
    if (s && s.trigger === 'auto' && now() - s.at <= 10000) track('scan_discarded', { after_ms: now() - s.at, trigger: s.trigger });
  }
  const markInput = kind => { nextInput = kind; };
  /** criteria: the conditions read from the question (#94, criteria.js criteriaKeys), e.g. ['rating', 'ingredient:no_sugar']. */
  function question(text, { byVoice = false, category = '', criteria = [], ...flags } = {}) {
    const input = byVoice ? 'voice' : nextInput || 'text'; nextInput = '';
    const classification = classifyQuestion(text, flags);
    // a "my rules" command says allergies / diet (health information): its words never leave the phone
    track('question_asked', { text: classification === 'rules' ? '' : String(text || '').slice(0, 500), classification, input, criteria: classification === 'rules' ? [] : Array.isArray(criteria) ? criteria.filter(x => typeof x === 'string').slice(0, 6) : [], ...(category ? { category } : {}) });
    track('feature_used', { feature: 'ask_' + input, trigger: input });
    if (classification === 'compare') track('feature_used', { feature: 'compare_ask', trigger: input });
    return classification;
  }
  let voiceAt = 0, sentences = 0;
  /** info (when it ends): why it ended (end_reason: user_stop / no_speech / error / native_idle / cancel), error code, partial
   *  results, recogniser restarts, … (voice.js / Voice.swift), so a session that dies at once shows its cause. */
  function voice(state, locale = '', info = null) {
    if (state === 'final') { sentences++; return; }
    if (state === 'listening') { if (!voiceAt) { voiceAt = now(); sentences = 0; } return; }
    if (state !== 'idle') return;
    if (voiceAt) { track('voice_session', { seconds: Math.round((now() - voiceAt) / 1000), sentences, locale, ...(info && typeof info === 'object' ? info : {}) }); voiceAt = 0; }
  }
  return { track, flush, open, visibility, enabled, configured, setEnabled, setContext, deviceId, distinctId, identify, setPerson, reset, onTrack, headers, errorOnce, scanStarted, cardRemoved, markInput, question, voice,
    get sessionId() { return sessionId; }, get queued() { return queue.length; } };
}

// ── pure helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────
const COMMAND = [/^(카드\s*)?(접어|숨겨|내려|접어줘|숨겨줘|minimize|collapse|hide cards?)$/i, /^(카드\s*)?(펼쳐|보여줘|열어|펼쳐줘|expand|show cards?)$/i];
/** What kind of question it is, in the order askDecision handles it: app commands, search-site commands, unit requests, a
 *  criterion for the open comparison, then the agent's kinds (compare / pick / memory / other). site, units, rules: the caller's own parsers matched. */
export function classifyQuestion(text, { site = false, units = false, compareOpen = false, shelf = false, rules = false } = {}) {
  const q = String(text || '').trim();
  if (rules) return 'rules';
  if (COMMAND.some(re => re.test(q)) || parseModeCommand(q) || parseCartCommand(q)) return 'command';
  if (site) return 'site';
  if (units) return 'units';
  if (/비교|compare|\bvs\.?\b|versus|어느\s*게\s*더|对比|比较/i.test(q)) return 'compare';
  if (compareOpen) return isChooseQuestion(q) ? 'pick' : 'criterion';   // "which of the two should I read?" picks one of the open items
  if (/아까|전에\s*본|기억|earlier|before|previous|remember|seen|刚才|之前|记得/i.test(q)) return 'memory';
  if (shelf || /추천|골라|뭐\s*(사|살)|어떤\s*(게|걸)|제일|가장|싼|가성비|which|best|cheapest|recommend|pick|choose|should i buy|哪个|推荐|最便宜|划算/i.test(q)) return 'pick';
  return 'other';
}
/** research_completed properties from a research result. */
export function researchSummary(r) {
  const offers = Array.isArray(r?.offers) ? r.offers : [], id = r?.identity || {}, c = r?.candidates?.[0] || {};
  return { category: id.category || c.category || '', subcategory: id.subcategory || '', brand: id.brand || c.brand || '', pricing_mode: r?.pricingMode || '', offers: offers.length,
    ...(Array.isArray(r?.alternatives) && r.alternatives.length ? { alternatives: r.alternatives.length } : {}), ...(r?.usedNotFound === true ? { used_not_found: true } : {}),
    merchants: [...new Set(offers.map(o => domainOf(o.url) || String(o.merchant || '').replace(/^www\./, '')).filter(Boolean))], status: r?.status || '', ...verifySummary(r?.verify), ...lensSummary(r?.lens) };
}
/** The engine's verify tier (product pages opened when the quick search looked doubtful): verify_* counters, when it reports them. */
function verifySummary(v) {
  if (!v || typeof v !== 'object') return {};
  const n = k => Number.isFinite(v[k]) ? Math.max(0, Math.round(v[k])) : 0;
  return { verify_ran: v.ran === true, verify_reason: typeof v.reason === 'string' ? v.reason.slice(0, 20) : '', verify_pages: n('pages'), verify_confirmed: n('confirmed'), verify_corrected: n('corrected'),
    verify_dropped: n('dropped'), verify_unsure: n('unsure'), verify_failed: n('failed'), verify_ms: n('ms'),
    verify_hops: n('hops'), bookshop_tried: n('bookshop_tried'), bookshop_hits: n('bookshop_hits'), bookshop_ms: n('bookshop_ms'), search_retries: n('retries'), search_retry_found: n('retry_found') };   // deep search (engine feat/deep-search)
}
/** Google Lens as the identifier (engine packages/fast/lens.mjs): lens_* counters, when the engine reports them. */
function lensSummary(l) {
  if (!l || typeof l !== 'object') return {};
  const n = k => Number.isFinite(l[k]) ? Math.max(0, Math.round(l[k])) : 0, word = k => typeof l[k] === 'string' && /^[a-z_]{0,20}$/.test(l[k]) ? l[k] : '';
  return { lens_ran: l.ran === true, lens_named: l.named === true, lens_ms: n('ms'), lens_via: word('via'), lens_fallback_reason: word('fallback_reason'), lens_conflict: word('conflict'),
    lens_candidates: n('candidates'), lens_verified: n('verified'), lens_pages: n('pages') };
}
/** decision_shown properties. */
export function decisionSummary(res) {
  const mode = res?.mode || 'none';
  const items = mode === 'compare' ? (res.compare?.items?.length || 2) : mode === 'pick' ? 1 + (res.alternatives?.length || 0) : 0;
  return { mode, items, basis: res?.compare?.priceBasis || '' };
}
/** link_clicked properties: rank is 1-based; vs_lowest = price / lowest price in the same currency among the listed offers. */
export function linkSummary(offer, { rank = 0, source = 'results', offers = [] } = {}) {
  const price = Number(offer?.price) || null, currency = offer?.currency || '';
  const same = offers.map(o => Number(o?.price)).filter((p, i) => p > 0 && (offers[i]?.currency || '') === currency);
  const lowest = same.length ? Math.min(...same) : null;
  return { merchant: offer?.seller || offer?.merchant || '', domain: domainOf(offer?.url), rank, price, currency, vs_lowest: price && lowest ? Math.round(price / lowest * 1000) / 1000 : null, source };
}

// ── the app's instance ─────────────────────────────────────────────────────────────────────────────────────────────────
const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
/* global __APP_VERSION__ */
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
const hasWindow = typeof window !== 'undefined' && typeof document !== 'undefined';
let contextFn = null;   // the app's live context (lang, region), read at each event
const sessionSlot = key => ({ get: () => { try { return globalThis.sessionStorage?.getItem(key) ?? null; } catch { return null; } }, set: v => { try { globalThis.sessionStorage?.setItem(key, v); } catch { /* storage off */ } } });
export const analytics = createAnalytics({
  attribution: () => hasWindow ? attributionOf({ href: location.href, referrer: document.referrer, session: sessionSlot('howmuch-attribution') }) : {},
  key: env.VITE_POSTHOG_KEY || '', host: env.VITE_POSTHOG_HOST || '', appVersion, context: () => contextFn ? contextFn() : {},
  platform: detectPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
  sendBeacon: typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' ? (u, b) => navigator.sendBeacon(u, b) : null,
});
export const track = (event, props) => analytics.track(event, props);
export const setTrackContext = obj => analytics.setContext(obj);
export const analyticsEnabled = () => analytics.enabled();
export const analyticsConfigured = () => analytics.configured();
export const setAnalyticsEnabled = on => analytics.setEnabled(on);

/** Adds x-howmuch-device to every request to our own origin (all API calls go through window.fetch), in one place. */
export function installDeviceHeader(win = window, a = analytics) {
  if (!win?.fetch || win.fetch.__howmuchDevice) return;
  const orig = win.fetch.bind(win);
  const own = input => { try { const u = typeof input === 'string' ? input : input?.url || String(input); return new URL(u, win.location.href).origin === win.location.origin; } catch { return false; } };
  const wrapped = (input, init) => {
    const h = a.headers();
    if (!h['x-howmuch-device'] || !own(input)) return orig(input, init);
    const headers = new Headers(init?.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined));
    headers.set('x-howmuch-device', h['x-howmuch-device']);
    return orig(input, { ...init, headers });
  };
  wrapped.__howmuchDevice = true; win.fetch = wrapped;
}
/** Starts the app's analytics (props: initial values of context the app updates later, e.g. scan_mode): app_opened, heartbeats, background / foreground, uncaught errors, the device header. */
export function initAnalytics({ context, props } = {}) {
  if (!hasWindow || !analytics.configured()) return;
  if (context) contextFn = context;
  if (props) analytics.setContext(props);   // values the app sets later (scan_mode), known before its first render
  installDeviceHeader();
  analytics.open();
  document.addEventListener('visibilitychange', () => analytics.visibility(document.hidden));
  window.addEventListener('pagehide', () => analytics.flush(true));
  window.addEventListener('error', e => analytics.errorOnce('window', e?.message || e?.error?.message));
  window.addEventListener('unhandledrejection', e => { const r = e?.reason; if (r?.name === 'AbortError') return; analytics.errorOnce('promise', r?.message || r); });
}
