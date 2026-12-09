// The 7-day demand experiment in the app (server/experiment.mjs): keyless visitors scan on the server's keys within a small
// budget. This module keeps the server's answer (GET /api/experiment: free scans left, the limit that applies, Turnstile),
// the limit screen and the waitlist sheet that are open (src/Experiment.jsx), and the measurement events (docs/ANALYTICS.md):
// experiment_limit {kind}, paywall_view, paywall_click (the fake door "월 4,900원으로 계속 쓰기"), waitlist_view,
// waitlist_submitted {wantsPaid} (never the email), scan_completed {product_key: a hash of the product name}.
import { useSyncExternalStore } from 'react';
import { byokField } from './byok.js';
import { track } from './analytics.js';
import { getLang } from './i18n.js';

export const PRICE_SEEN = 4900;
/** The yearly plan next to it: ₩39,000 a year (₩3,250 a month, 34 % less than 12 × ₩4,900). */
export const PRICE_YEARLY = 39000;
export const PLANS = { monthly: PRICE_SEEN, yearly: PRICE_YEARLY };
export const GITHUB_URL = 'https://github.com/NomaDamas/OpenShopping';
const A2HS_KEY = 'howmuch-a2hs-seen';
const kstDay = t => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
let fetchedAt = 0, status = { on: false }, loaded = false, limit = null, waitlist = null, a2hs = null, installPrompt = null, snapshot = null;
const listeners = new Set();
const emit = () => { snapshot = null; listeners.forEach(fn => fn()); };
export const experimentState = () => snapshot ??= { status, loaded, limit, waitlist, a2hs, trial: trialMode(), left: leftToday() };
export const useExperiment = () => useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, experimentState);

/** A keyless visitor while the experiment runs: scans use the free budget. */
export const trialMode = () => status.on === true && !byokField()?.apiKey;
/** Free scans left today (also bounded by what is left in all), or null outside the trial. */
export function leftToday() { if (!trialMode() || !status.left) return null; return Math.max(0, Math.min(status.left.today ?? 0, status.left.total ?? 0)); }
/** The limit a new scan would hit now (from the last status), or ''. The server decides; this only spares a doomed request. */
export function blockedKind() {
  if (!trialMode()) return '';
  // a day's limit known from an earlier Korea day (a tab left open overnight) or past its reset time: the server decides again
  const now = Date.now(), stale = fetchedAt && kstDay(fetchedAt) !== kstDay(now);
  if (['device_day', 'daily', 'soon'].includes(status.limit?.kind) && (stale || (status.limit.resetAt && now >= Date.parse(status.limit.resetAt)))) { void refreshExperiment(); return ''; }
  if (stale && !status.limit) { void refreshExperiment(); return status.left && status.left.total <= 0 ? 'device_total' : ''; }
  if (status.limit?.kind) return status.limit.kind;
  if (status.left && status.left.total <= 0) return 'device_total';
  if (status.left && status.left.today <= 0) return 'device_day';
  return '';
}

let loadP = null;
/** GET /api/experiment (also sets the signed device cookie). Safe to call often; the last answer wins. */
export function refreshExperiment({ fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  loadP = (async () => {
    try { const r = await fetchImpl('/api/experiment', { credentials: 'same-origin' }); const d = r.ok ? await r.json() : null; if (d && typeof d === 'object') { status = d; fetchedAt = Date.now(); } }
    catch { /* offline: keep the last answer */ }
    loaded = true; emit(); return status;
  })();
  return loadP;
}
export const experimentReady = () => loadP || refreshExperiment();

/** The limit screen (src/Experiment.jsx). kind: device_day | device_total | daily | total | ended. */
export function showLimit(kind, resetAt = null, via = 'scan') {
  if (!kind) return;
  resetAt ||= status.limit?.kind === kind ? status.limit.resetAt : null;
  status = { ...status, ...(['daily', 'total', 'ended'].includes(kind) ? { open: false } : {}), limit: status.limit?.kind === kind ? status.limit : ['device_day', 'device_total'].includes(kind) ? null : { kind, resetAt }, ...(kind === 'device_day' && status.left ? { left: { ...status.left, today: 0 } } : {}), ...(kind === 'device_total' && status.left ? { left: { today: 0, total: 0 } } : {}) };
  limit = { kind, resetAt: resetAt || null, at: Date.now() }; emit();
  track('experiment_limit', { kind, via });
  if (kind === 'device_total') track('paywall_view', { price: PRICE_SEEN, price_yearly: PRICE_YEARLY, surface: inStoreApp() ? 'app_survey' : 'web' });
}
export function closeLimit() { if (limit) { limit = null; emit(); } }
/** The card's "자세히": the screen for the limit that applies now. */
export function reopenLimit() { const k = blockedKind() || 'device_day'; limit = { kind: k, resetAt: status.limit?.kind === k ? status.limit.resetAt : null, at: Date.now() }; emit(); }
/** The fake door: "월 4,900원" or "연 39,000원" → the waitlist ("가격이 정해지면 알려드릴게요"). plan: monthly | yearly. */
export function paywallClick(plan = 'monthly') { plan = plan === 'yearly' ? 'yearly' : 'monthly'; track('paywall_click', { price: PLANS[plan], plan, surface: inStoreApp() ? 'app_survey' : 'web' }); openWaitlist('device_total', true, plan); }
/** In the store apps the price is a survey answer, never a sale (App Store 3.1.1 / Play payments: no purchase outside in-app
 *  purchase, no link to one): "월 4,900원" / "연 39,000원" / "유료면 안 쓸래요", then the optional launch notice. */
export const inStoreApp = () => /\bHowMuchApp\b/.test(globalThis.navigator?.userAgent || '');
export function paywallDecline() { track('paywall_decline', { surface: inStoreApp() ? 'app_survey' : 'web' }); openWaitlist('device_total', false); }
export function openWaitlist(source = 'ended', wantsPaid = false, plan = null) { limit = null; waitlist = { source, wantsPaid, ...(wantsPaid && plan ? { plan } : {}) }; emit(); track('waitlist_view', { source, wantsPaid, ...(wantsPaid && plan ? { plan } : {}) }); }
export function closeWaitlist() { if (waitlist) { waitlist = null; emit(); } }
/** POST /api/waitlist. -> 'ok' | 'invalid_email' | 'consent_required' | 'rate_limited' | 'failed'. The email goes to our server only. */
export async function submitWaitlist({ email, consent, wantsPaid, source, plan = null }, { fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  if (consent !== true) return 'consent_required';
  if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim())) return 'invalid_email';
  try {
    const r = await fetchImpl('/api/waitlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: String(email).trim(), consent: true, wantsPaid: wantsPaid === true, priceSeen: plan === 'yearly' ? PRICE_YEARLY : PRICE_SEEN, source, lang: getLang() }) });
    if (r.ok) { track('waitlist_submitted', { wantsPaid: wantsPaid === true, source, ...(wantsPaid === true && plan ? { plan } : {}) }); return 'ok'; }
    if (r.status === 429) return 'rate_limited';
    const e = (await r.json().catch(() => null))?.error; return ['invalid_email', 'consent_required'].includes(e) ? e : 'failed';
  } catch { return 'failed'; }
}

/** An answer {error:'experiment_limit', kind, resetAt} (or a thrown error carrying it) → { kind, resetAt }, else null. */
export function limitOf(e) { return e && (e.error === 'experiment_limit' || e.code === 'experiment_limit') && e.kind ? { kind: String(e.kind), resetAt: e.resetAt || null } : null; }

/** A short hash of the product's name for scan_completed.product_key ("a 2nd different product"): the name never goes with it. */
export const normalName = name => String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export async function productKey(name) {
  const n = normalName(name); if (!n) return '';
  try { const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode('howmuch:' + n)); return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join(''); }
  catch { let h = 0x811c9dc5; for (const c of 'howmuch:' + n) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return 'f' + h.toString(16).padStart(8, '0'); }   // no WebCrypto (plain http): FNV-1a
}
/** A finished scan: scan_completed, the counter refreshed (and the home-screen hint offered once). */
export async function scanCompleted({ name, category = '' } = {}) {
  track('scan_completed', { product_key: await productKey(name), trial: trialMode(), ...(category ? { category } : {}) });
  if (status.on) void refreshExperiment();
  offerHomeScreen();
}

// ── Cloudflare Turnstile (invisible), once per device before its first scan (server: POST /api/experiment/verify) ───────────
let verifyP = null;
function turnstileToken(siteKey, doc = document) {
  return new Promise((resolve, reject) => {
    const done = setTimeout(() => reject(Error('turnstile_timeout')), 20000);
    const run = () => { try {
      const box = doc.createElement('div'); box.className = 'turnstile-box'; box.setAttribute('aria-hidden', 'true'); doc.body.appendChild(box);
      globalThis.turnstile.render(box, { sitekey: siteKey, callback: t => { clearTimeout(done); resolve(t); setTimeout(() => box.remove(), 0); }, 'error-callback': () => { clearTimeout(done); box.remove(); reject(Error('turnstile_error')); } });
    } catch (e) { clearTimeout(done); reject(e); } };
    if (globalThis.turnstile) return run();
    const s = doc.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = run; s.onerror = () => { clearTimeout(done); reject(Error('turnstile_load')); };
    doc.head.appendChild(s);
  });
}
/** Before a scan: passes Turnstile when the server asks for it (status.verify = its site key). -> true when the scan may go. */
export async function ensureVerified({ force = false, fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  if (!trialMode()) return true;
  if (force) await refreshExperiment({ fetchImpl });
  if (!status.verify) return true;
  verifyP ||= (async () => {
    try {
      const token = await turnstileToken(status.verify);
      const r = await fetchImpl('/api/experiment/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
      if (r.ok) { status = { ...status, verify: null }; emit(); return true; }
      return false;
    } catch { return false; } finally { verifyP = null; }
  })();
  return verifyP;
}

// ── "홈 화면에 추가" (once): iPhone Safari explains the Share menu; Android Chrome offers its install prompt ────────────────
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
export function homeScreenPlatform(nav = globalThis.navigator, win = globalThis) {
  const ua = String(nav?.userAgent || '');
  if (/HowMuchApp/.test(ua)) return '';
  try { if (win.matchMedia?.('(display-mode: standalone)').matches || nav?.standalone === true) return ''; } catch { /* old browser */ }
  if (/iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)) return 'ios';
  if (/Android/.test(ua) && installPrompt) return 'android';
  return '';
}
export function offerHomeScreen() {
  if (a2hs || ls()?.getItem(A2HS_KEY)) return;
  const platform = homeScreenPlatform(); if (!platform) return;
  a2hs = { platform }; try { ls()?.setItem(A2HS_KEY, '1'); } catch { /* storage off */ } emit();
  track('feature_used', { feature: 'a2hs_hint', platform });
}
export async function installHomeScreen() {
  const p = installPrompt; installPrompt = null; a2hs = null; emit();
  try { await p?.prompt?.(); const c = await p?.userChoice; track('feature_used', { feature: 'a2hs_' + (c?.outcome === 'accepted' ? 'accepted' : 'dismissed') }); } catch { /* the browser refused */ }
}
export function closeHomeScreen() { if (a2hs) { a2hs = null; emit(); } }
if (typeof window !== 'undefined') window.addEventListener?.('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
// Back to the tab (a phone keeps it suspended for hours): the counter and limits again, at most once a minute.
if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (!document.hidden && status.on && Date.now() - fetchedAt > 60000) void refreshExperiment(); });

/** Test hook. */
export function __setExperimentForTest(s) { status = s || { on: false }; loaded = true; limit = null; waitlist = null; a2hs = null; emit(); }
