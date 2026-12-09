// Onboarding answers, marketing consent, optional login and the PostHog person (docs/SEGMENTS-LOGIN.md §2–§4).
// - Answers (job, age band) and consent live on this device (howmuch-profile); with a login they are also saved to the account.
// - Person properties go to PostHog only while "Send usage data" is on: login_provider and marketing_consent always, job /
//   age_band / gender / inferred properties (segments.js) only with marketing consent. Email and name are never sent.
// - Login: the web goes to /api/auth/:provider/start and comes back with ?login=<provider>; the iPhone / Android shells open the
//   system browser through a native bridge and hand back a one-time code (howmuch-auth event, or ?auth_code= on a fresh load).
import { useSyncExternalStore } from 'react';
import { analytics, track } from './analytics.js';
import { getLang } from './i18n.js';
import { createSegments, INFERRED_KEYS, SEND_EVERY_MS } from './segments.js';
import { effectiveRegion } from './unit-prefs.js';
import { rulesAccount } from './rules-store.js';

export const LOCAL_ANSWERS_KEY = 'howmuch-profile-local';   // answers saved while logged out, still to be given to the account at login
export const ONBOARDED_KEY = 'howmuch-onboarded', PROFILE_KEY = 'howmuch-profile', LOGGED_IN_KEY = 'howmuch-logged-in', BIND_KEY = 'howmuch-auth-bind', SENT_KEY = 'howmuch-person-sent';
export const JOBS = ['student', 'employee', 'self_employed', 'homemaker', 'freelancer', 'other'];
export const AGE_BANDS = ['10s', '20s', '30s', '40s', '50s_plus'];
export const GENDERS = ['male', 'female', 'nonbinary', 'undisclosed'];
export const PROVIDERS = ['google', 'apple', 'kakao', 'naver', 'facebook'];

const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const get = k => { try { return ls()?.getItem(k) ?? null; } catch { return null; } };
const put = (k, v) => { try { ls()?.setItem(k, v); } catch { /* storage off */ } };
const del = k => { try { ls()?.removeItem(k); } catch { /* storage off */ } };

/** "Other" job, typed by the person: trimmed, at most 40 characters, with URLs, email addresses and phone numbers taken out. */
export function cleanJobOther(v) {   // the same rules as the server's cleanJobOther (server/auth.mjs)
  return String(typeof v === 'string' ? v : '').normalize('NFC').replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|kr|io|co|me|ly|app|dev|xyz|info|biz|cn|jp)\b\S*/gi, ' ')
    .replace(/\+?\d[\d\s().-]{5,}\d/g, m => (m.match(/\d/g) || []).length >= 7 ? ' ' : m)
    .replace(/\s+/g, ' ').trim().slice(0, 40).trim();
}
export function readProfile() {
  let p = {}; try { p = JSON.parse(get(PROFILE_KEY) || '{}') || {}; } catch { p = {}; }
  const job = JOBS.includes(p.job) ? p.job : '';
  return { job, job_other: job === 'other' ? cleanJobOther(p.job_other) : '', age_band: AGE_BANDS.includes(p.age_band) ? p.age_band : '', gender: GENDERS.includes(p.gender) ? p.gender : '', marketing_consent: p.marketing_consent === true };
}
const writeProfile = p => put(PROFILE_KEY, JSON.stringify({ job: p.job || '', job_other: p.job === 'other' ? cleanJobOther(p.job_other) : '', age_band: p.age_band || '', gender: GENDERS.includes(p.gender) ? p.gender : '', marketing_consent: Boolean(p.marketing_consent) }));

/** The person properties to send now (pure: tested). */
export function personProperties({ profile, account, inferred = {}, shopRegion = '' }) {
  const provider = account?.provider || 'none', consent = Boolean(profile?.marketing_consent);
  const out = { login_provider: provider, marketing_consent: consent };
  if (/^[A-Z]{2}$/.test(shopRegion)) out.shop_region = shopRegion;   // app config (where prices are searched): not consent-gated, not a marketing property
  if (!consent) return { set: out, unset: ['job', 'job_other', 'age_band', 'gender', ...INFERRED_KEYS] };
  const age = (account?.age_from_provider && account.age_band) || profile?.age_band || '';
  const other = profile?.job === 'other' ? cleanJobOther(profile?.job_other) : '';
  const gender = GENDERS.includes(profile?.gender) ? profile.gender : '';
  if (profile?.job) out.job = profile.job; if (other) out.job_other = other; if (age) out.age_band = age; if (gender) out.gender = gender;
  return { set: { ...out, ...inferred }, unset: [...(profile?.job ? [] : ['job']), ...(other ? [] : ['job_other']), ...(age ? [] : ['age_band']), ...(gender ? [] : ['gender'])] };   // a deselected answer leaves the person too
}

// ── store (React reads it through useAccount) ─────────────────────────────────────────────────────────────────────────────
const listeners = new Set();
// onboarding: null | 'first' (pages, then the demo) | 'demo' (Settings → Show the demo again) | 'edit' (Change my answers);
// obStage: 'pages' (the onboarding pages, over the live camera) | 'demo' (the auto demo on the real main screen)
let state = { account: null, providers: null, onboarding: null, obStage: null, busy: '', error: '' };
const emit = () => listeners.forEach(fn => fn());
const setState = patch => { state = { ...state, ...patch }; emit(); };
export const accountState = () => state;
export function useAccount() { return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, accountState); }

const segments = createSegments();
let sentAt = Number(get(SENT_KEY)) || 0, lastSent = '';
/** $set the person (throttled to every 5 minutes unless forced; only when something changed). */
export function syncPerson(force = false) {
  if (!analytics.enabled()) return false;
  const { set, unset } = personProperties({ profile: readProfile(), account: state.account, inferred: segments.properties(), shopRegion: effectiveRegion() });
  const body = JSON.stringify([set, unset]);
  if (body === lastSent && !force) return false;
  if (!force && Date.now() - sentAt < SEND_EVERY_MS) return false;
  analytics.setPerson(set, unset); lastSent = body; sentAt = Date.now(); put(SENT_KEY, String(sentAt)); return true;
}
analytics.onTrack((event, props) => { if (event.startsWith('$')) return; if (segments.observe(event, props) && readProfile().marketing_consent) syncPerson(); });

// ── server calls ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const call = async (url, init = {}) => { const r = await fetch(url, { credentials: 'same-origin', ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  let body = null; try { body = await r.json(); } catch { /* not json */ } return { ok: r.ok, status: r.status, body: body || {} }; };
export async function loadProviders() {
  if (state.providers) return state.providers;
  try { const r = await call('/api/auth/providers'); const list = Array.isArray(r.body?.providers) ? r.body.providers.filter(p => PROVIDERS.includes(p)) : []; setState({ providers: list }); return list; }
  catch { setState({ providers: [] }); return []; }
}
/** Only the fields the page uses (email / name stay out of the page's state, so they can never reach analytics). */
const pick = a => a && typeof a.id === 'string' ? { id: a.id, provider: PROVIDERS.includes(a.provider) ? a.provider : '', age_band: AGE_BANDS.includes(a.age_band) ? a.age_band : '', gender: GENDERS.includes(a.gender) ? a.gender : '', age_from_provider: Boolean(a.age_from_provider), job: JOBS.includes(a.job) ? a.job : '', job_other: a.job === 'other' ? cleanJobOther(a.job_other) : '', marketing_consent: Boolean(a.marketing_consent), rules: a.rules && typeof a.rules === 'object' && !Array.isArray(a.rules) ? a.rules : null } : null;

function loggedIn(account, provider, { completed = true } = {}) {
  put(LOGGED_IN_KEY, '1');
  // Answers saved on this device while logged out go to the account; otherwise the account's own answers come to this device
  // (a second phone or a reinstall must not reset the consent given before).
  const local = get(LOCAL_ANSWERS_KEY) === '1', mine = readProfile();
  const profile = local ? mine : { job: account.job, job_other: account.job_other, age_band: account.age_band, gender: account.gender, marketing_consent: account.marketing_consent };
  writeProfile({ ...profile, ...(account.age_from_provider && account.age_band ? { age_band: account.age_band } : {}) }); del(LOCAL_ANSWERS_KEY);
  setState({ account, busy: '', error: '' }); rulesAccount(account);
  if (completed) track('login_completed', { provider });
  const { set } = personProperties({ profile: readProfile(), account, inferred: segments.properties(), shopRegion: effectiveRegion() });
  analytics.identify(account.id, set); lastSent = '';
  // answers given before logging in go to the account (the provider's age band wins)
  const patch = {}; const p = readProfile();
  if (!local) return;
  // the answers reach the account only with marketing consent (the server clears them when consent is off)
  if (p.marketing_consent) Object.assign(patch, answersPatch(p, account));
  if (p.marketing_consent !== account.marketing_consent) patch.marketing_consent = p.marketing_consent;
  if (Object.keys(patch).length) void call('/api/profile', { method: 'PATCH', body: JSON.stringify(patch) }).catch(() => {});
}
function failed(provider, reason) { setState({ busy: '', error: reason === 'cancelled' ? '' : 'failed' }); track('login_failed', { provider, reason: String(reason || 'unknown').slice(0, 40) }); }

const shellBridge = () => {
  if (typeof window === 'undefined') return null;
  if (window.webkit?.messageHandlers?.howmuchAuth) return url => window.webkit.messageHandlers.howmuchAuth.postMessage({ url });
  if (window.HowMuchAuth?.start) return url => window.HowMuchAuth.start(url);
  return null;
};
const randomBind = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };

async function exchange(code, provider = '') {
  const r = await call('/api/auth/exchange', { method: 'POST', body: JSON.stringify({ code, bind: get(BIND_KEY) || '' }) }).catch(() => ({ ok: false, body: {} }));
  const account = pick(r.body?.account), p = provider || r.body?.provider || account?.provider || '';
  if (r.ok && account) loggedIn(account, p); else failed(p, 'exchange_failed');
}

/** Starts a login. In the shells: the system browser; on the web: a page navigation (comes back with ?login=). */
export function startLogin(provider) {
  if (!PROVIDERS.includes(provider)) return;
  track('login_started', { provider }); setState({ busy: provider, error: '' });
  const bridge = shellBridge();
  if (bridge) {
    const bind = randomBind(); put(BIND_KEY, bind); pendingProvider = provider;
    bridge(location.origin + '/api/auth/' + provider + '/start?client=app&bind=' + encodeURIComponent(bind));
    return;
  }
  try { sessionStorage.setItem('howmuch-login-pending', provider); } catch { /* ignore */ }
  const back = location.pathname + (state.onboarding ? '?onboarding=' + state.onboarding : '');
  analytics.flush();   // keepalive fetch: login_started survives the page change
  location.assign('/api/auth/' + provider + '/start?return=' + encodeURIComponent(back));
}
let pendingProvider = '';
if (typeof window !== 'undefined') window.addEventListener('howmuch-auth', e => {
  const d = e?.detail || {};
  if (typeof d.code === 'string' && /^[\w-]{16,128}$/.test(d.code)) void exchange(d.code, pendingProvider);
  else if (d.error) failed(pendingProvider, /^[a-z_]{1,40}$/.test(d.error) ? d.error : 'failed');
});

export async function logout() {
  await call('/api/auth/logout', { method: 'POST' }).catch(() => {});
  forget();
}
/** Logged out (or the session is gone): the account's answers and inferred interests leave this device, new anonymous id. */
function forget() { del(LOGGED_IN_KEY); del(PROFILE_KEY); del(LOCAL_ANSWERS_KEY); segments.clear(); setState({ account: null }); rulesAccount(null); analytics.reset(); lastSent = ''; }
export async function deleteAccount() {
  const r = await call('/api/account', { method: 'DELETE' }).catch(() => ({ ok: false }));
  if (!r.ok) return false;
  track('account_deleted', {}); analytics.setPerson({ account_deleted: true }, ['job', 'job_other', 'age_band', 'gender', ...INFERRED_KEYS]);
  forget();
  return true;
}
/** The answers for PATCH /api/profile (all = every field, else only what differs from the account); a provider's age band is never overwritten. */
function answersPatch(p, account, all = false) {
  const out = {}, take = (k, v) => { if (all || (v && v !== account?.[k])) out[k] = v || ''; };
  take('job', p.job); if (p.job === 'other') take('job_other', p.job_other);
  if (!account?.age_from_provider) take('age_band', p.age_band);
  take('gender', p.gender);
  return out;
}
const cleared = account => ({ job: '', job_other: '', gender: '', ...(account?.age_from_provider ? {} : { age_band: '' }) });
export function setConsent(on) {
  const p = readProfile(); if (p.marketing_consent === on) return;
  writeProfile({ ...p, marketing_consent: on }); if (!state.account) put(LOCAL_ANSWERS_KEY, '1'); track('consent_changed', { on });
  const acc = state.account;   // the page's copy of the account follows (never re-offers an old answer); the answers go with consent only
  setState({ account: acc && { ...acc, marketing_consent: on, ...(on ? answersPatch(p, acc, true) : cleared(acc)) } });
  if (acc) void call('/api/profile', { method: 'PATCH', body: JSON.stringify({ marketing_consent: on, ...(on ? answersPatch(p, acc, true) : {}) }) }).catch(() => {});
  syncPerson(true);
}

// ── onboarding ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const onboarded = () => get(ONBOARDED_KEY) === '1';
/** 'first' (first launch: language, login, questions, consent, then the demo), 'demo' (Settings → Show the demo again) or
 *  'edit' (Settings → Change my answers: job → consent). */
export function openOnboarding(mode = 'edit') { setState({ onboarding: mode, obStage: mode === 'demo' ? 'demo' : 'pages', resumeAbout: false }); if (mode !== 'demo') void loadProviders(); /* the demo makes no server calls */ if (mode === 'first') track('onboarding_shown', {}); }
/** Skip (any page) or close: nothing is asked. at_page: the page it was skipped on. */
export function skipOnboarding(atPage = '') { put(ONBOARDED_KEY, '1'); if (state.onboarding === 'first') track('onboarding_skipped', { at_page: atPage }); setState({ onboarding: null, obStage: null, error: '' }); }
// ── the demo (docs/ONBOARDING-V5.md): after the pages, a 14-second auto demo of the gestures over the live camera ───────────────
/** The demo ended (skippedAt: the step it was skipped on): onboarding is over. */
export function endDemo(skippedAt = '') {
  if (skippedAt) track('onboarding_demo_skipped', { at_step: skippedAt });
  put(ONBOARDED_KEY, '1'); setState({ onboarding: null, obStage: null });
}
/** A page of the flow came into view. */
export const onboardingPage = (page, index) => track('onboarding_page', { page, index, ...(state.onboarding !== 'first' ? { replay: true } : {}) });
/** The language picked on the first page (the same setting as Settings → Language). */
export const languageChosen = lang => track('language_chosen', { lang });
/** The shopping country changed (onboarding or Settings): the person's shop_region follows. */
export const shopRegionChanged = () => { if (analytics.enabled()) analytics.setPerson({ shop_region: effectiveRegion() }); };
/** Onboarding's country page: region = the tile chosen ('auto' = Other / Auto), detected = the device's region, changed = not the preselected one. */
export const countryChosen = ({ region, detected, changed }) => { track('country_chosen', { region, detected, changed: Boolean(changed) }); shopRegionChanged(); };
export function completeOnboarding({ job = '', job_other = '', age_band = '', gender = '', consent = false, pagesSeen = 0 }) {
  gender = GENDERS.includes(gender) ? gender : '';
  job_other = job === 'other' ? cleanJobOther(job_other) : '';
  const first = state.onboarding === 'first', before = readProfile(), account = state.account;
  const ageFromLogin = Boolean(account?.age_from_provider && account.age_band);
  writeProfile({ job, job_other, age_band: ageFromLogin ? account.age_band : age_band, gender, marketing_consent: consent }); if (!account) put(LOCAL_ANSWERS_KEY, '1');
  put(ONBOARDED_KEY, '1');
  if (first) track('onboarding_completed', { pages_seen: pagesSeen, language: getLang(), login_provider: account?.provider || 'none', job_answered: Boolean(job), age_answered: Boolean(age_band) && !ageFromLogin, gender_answered: Boolean(gender), consent });
  else if (before.marketing_consent !== consent) track('consent_changed', { on: consent });
  const answers = { job, job_other, age_band, gender };
  if (account) void call('/api/profile', { method: 'PATCH', body: JSON.stringify({ marketing_consent: consent, ...(consent ? answersPatch(answers, account, true) : {}) }) }).catch(() => {});   // answers only with consent
  // first launch: the answers are in; the demo comes last (onboarding ends when it does)
  setState({ onboarding: first ? 'first' : null, obStage: first ? 'demo' : null, error: '', account: account && { ...account, marketing_consent: consent, ...(consent ? { job, job_other, ...(ageFromLogin ? {} : { age_band }), gender } : cleared(account)) } });
  syncPerson(true);
}

/** At app start: finish a login that just came back, restore the session, show onboarding on the first launch. */
export async function bootAccount() {
  if (typeof window === 'undefined') return;
  const url = new URL(location.href), q = url.searchParams;
  const login = q.get('login'), loginError = q.get('error'), authCode = q.get('auth_code'), reopen = q.get('onboarding');
  let pending = ''; try { pending = sessionStorage.getItem('howmuch-login-pending') || ''; sessionStorage.removeItem('howmuch-login-pending'); } catch { /* ignore */ }
  if (login || authCode || reopen || (pending && loginError)) { for (const k of ['login', 'error', 'provider', 'auth_code', 'onboarding']) q.delete(k); history.replaceState(history.state, '', url.pathname + (q.toString() ? '?' + q : '') + url.hash); }
  if (reopen === 'first' || reopen === 'edit') setState({ onboarding: reopen, obStage: 'pages', resumeAbout: true }), void loadProviders();   // back from a web login: the About-you page again
  else if (reopen === 'reset') { try { localStorage.removeItem(ONBOARDED_KEY); } catch { /* ignore */ } openOnboarding('first'); }   // ?onboarding=reset: the whole first-launch flow again (testing)
  else if (!onboarded()) openOnboarding('first');
  if (authCode && /^[\w-]{16,128}$/.test(authCode)) { pendingProvider = ''; await exchange(authCode); return; }
  if (pending && loginError) { failed(pending, /^[a-z_]{1,40}$/.test(loginError) ? loginError : 'failed'); return; }
  if (login || get(LOGGED_IN_KEY) === '1') {
    const r = await call('/api/auth/session').catch(() => ({ ok: false, status: 0 }));
    const account = r.ok ? pick(r.body?.account) : null;
    if (account) { if (login) loggedIn(account, PROVIDERS.includes(login) ? login : account.provider); else { setState({ account }); rulesAccount(account); analytics.identify(account.id, personProperties({ profile: readProfile(), account, inferred: segments.properties(), shopRegion: effectiveRegion() }).set); } }
    else if (r.status === 401) forget();   // expired or deleted elsewhere: never keep sending events as that account
    if (login && !account) failed(login, 'no_session');
  }
}
