// Optional login (docs/SEGMENTS-LOGIN.md §4): Google, Apple, Kakao, Naver, Facebook.
// Web: GET /api/auth/:provider/start → provider → GET|POST /api/auth/:provider/callback → session cookie (hm_session) → back.
// App shells: the same start URL with ?client=app runs in the system browser (ASWebAuthenticationSession / Custom Tabs; Google
// refuses embedded web views) and ends at howmuch://auth?code=<one-time code>, which the page trades at POST /api/auth/exchange
// (with the random `bind` it passed to start, so a code from someone else's login is refused).
// Native SDKs: POST /api/auth/:provider/token {id_token | access_token | authorization_code} → {session, account} (Bearer).
// Store: node:sqlite at HOWMUCH_AUTH_DB (default .howmuch/auth.sqlite). Session tokens, one-time codes: only their SHA-256.
// Email / name stay here (never returned to the page, never sent to analytics). Credentials come from env only; a provider
// without credentials is not offered (GET /api/auth/providers).
// Apple (docs/ONBOARDING-V2.md §2): the authorization code is exchanged at login and Apple's refresh token is kept, encrypted
// (AES-256-GCM, key derived from HOWMUCH_AUTH_SECRET; without the secret it is not stored), only so that account deletion can
// revoke the app's Apple authorization. If Apple cannot be reached then, only the encrypted token (+ client id, attempts, next
// try) waits in pending_revocations until the hourly job revokes it. No other provider tokens are stored.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes, randomUUID, sign as signData, verify as verifyData } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { cleanRules } from '../src/lib/my-rules.js';

export const PROVIDERS = ['google', 'apple', 'kakao', 'naver', 'facebook'];
export const JOBS = ['student', 'employee', 'self_employed', 'homemaker', 'freelancer', 'other'];
export const GENDERS = ['male', 'female', 'nonbinary', 'undisclosed'];
export const AGE_BANDS = ['10s', '20s', '30s', '40s', '50s_plus'];
export const SESSION_MS = 90 * 24 * 3600e3;
const BIND = /^[\w-]{16,128}$/, STATE_MS = 10 * 60e3, CODE_MS = 2 * 60e3, FB = 'https://graph.facebook.com/v19.0';
const sha = v => createHash('sha256').update(String(v)).digest('hex');
const token = (n = 32) => randomBytes(n).toString('base64url');
const b64url = v => Buffer.from(v).toString('base64url');
const clip = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '';

/** Free-text job ("Other"): no URLs, emails or phone numbers (they are removed), spaces collapsed, ≤ 40 characters. */
export const JOB_OTHER_MAX = 40;
export function cleanJobOther(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')                                   // emails
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ')                                    // URLs with a scheme or www.
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|kr|io|co|me|ly|app|dev|xyz|info|biz|cn|jp)\b\S*/gi, ' ')   // bare domains
    .replace(/\+?\d[\d\s().-]{5,}\d/g, m => m.replace(/\D/g, '').length >= 7 ? ' ' : m)   // phone numbers (7+ digits, separators allowed)
    .replace(/\s+/g, ' ').trim().slice(0, JOB_OTHER_MAX).trim();
}

// ── Apple refresh tokens at rest: AES-256-GCM, key = HKDF-SHA256(HOWMUCH_AUTH_SECRET) ────────────────────────────────────────
/** The 32-byte key, or null when HOWMUCH_AUTH_SECRET is not set (then no token is stored). */
export function tokenKey(env = process.env) {
  const secret = env.HOWMUCH_AUTH_SECRET; if (!secret) return null;
  return Buffer.from(hkdfSync('sha256', String(secret), 'howmuch-auth', 'apple-refresh-token/v1', 32));
}
/** "v1.<iv|tag|ciphertext base64url>"; the client id is bound as additional data (revoke must use the same one). */
export function sealToken(key, plaintext, clientId) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from('apple:' + clientId));
  const ct = Buffer.concat([c.update(String(plaintext), 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
export function openToken(key, sealed, clientId) {
  const raw = Buffer.from(String(sealed).replace(/^v1\./, ''), 'base64url'); if (!String(sealed).startsWith('v1.') || raw.length < 29) throw Error('bad_sealed_token');
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)); d.setAAD(Buffer.from('apple:' + clientId)); d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
const appleKeys = env => Boolean(env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY);
const appleBundleId = env => env.APPLE_BUNDLE_ID || 'org.nomadamas.howmuch';
export const REVOKE_RETRY_MS = 3600e3, REVOKE_MAX_TRIES = 168;   // hourly for a week, then the sealed token is dropped

/** Kakao age_range "20~29", Naver age "20-29" → age_band. Under 14 / unknown → ''. */
export function ageBand(range) {
  const m = String(range || '').match(/^(\d{1,2})\s*[~-]\s*(\d{1,2})?/), lo = Number(m?.[1]), hi = Number(m?.[2]);
  if (!Number.isFinite(lo)) return '';
  if (Number.isFinite(hi) && hi > 0 && hi <= 14) return '';   // Kakao "10~14": may be under 14 — no band (14+ service)
  if (lo >= 50) return '50s_plus';
  if (lo >= 40) return '40s'; if (lo >= 30) return '30s'; if (lo >= 20) return '20s'; if (lo >= 10) return '10s';
  return '';
}

/** Providers offered: Google and Apple (owner's decision 2026-12-07: Naver dropped too; Kakao needs a business registration, Facebook dropped).
 *  HOWMUCH_AUTH_PROVIDERS can widen it later (the Kakao / Facebook code is kept). */
export const OFFERED_DEFAULT = ['google', 'apple'];
const offered = env => String(env.HOWMUCH_AUTH_PROVIDERS || OFFERED_DEFAULT.join(',')).split(',').map(x => x.trim()).filter(Boolean);
/** Which offered providers have credentials. */
export function configuredProviders(env = process.env) {
  const allow = offered(env);
  return PROVIDERS.filter(p => allow.includes(p)).filter(p => ({
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET,
    apple: env.APPLE_SERVICES_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY,
    kakao: env.KAKAO_REST_KEY,
    naver: env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET,
    facebook: env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET,
  })[p]);
}

// ── store ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function authStore(file = process.env.HOWMUCH_AUTH_DB || resolve('.howmuch', 'auth.sqlite'), now = Date.now) {
  const { DatabaseSync } = await import('node:sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_user_id TEXT NOT NULL, email TEXT, name TEXT,
      age_band TEXT, age_from_provider INTEGER DEFAULT 0, job TEXT, marketing_consent INTEGER DEFAULT 0, consent_at INTEGER, created_at INTEGER NOT NULL,
      deleted_at INTEGER, UNIQUE(provider, provider_user_id));
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
    CREATE TABLE IF NOT EXISTS oauth_states(state TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT, nonce TEXT, client TEXT, return_to TEXT, bind_hash TEXT, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_codes(code_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, provider TEXT NOT NULL, bind_hash TEXT, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS apple_tokens(account_id TEXT PRIMARY KEY, client_id TEXT NOT NULL, token_enc TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pending_revocations(id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, token_enc TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL);`);
  try { db.exec('ALTER TABLE accounts ADD COLUMN job_other TEXT'); } catch { /* already there */ }
  try { db.exec('ALTER TABLE accounts ADD COLUMN gender TEXT'); } catch { /* already there */ }
  try { db.exec('ALTER TABLE accounts ADD COLUMN rules TEXT'); } catch { /* already there */ }   // "내 규칙": only while the shopper keeps them in the account (NULL = off)
  const q = sql => db.prepare(sql);
  const purge = () => { const t = now(); q('DELETE FROM oauth_states WHERE expires_at<=?').run(t); q('DELETE FROM auth_codes WHERE expires_at<=?').run(t); q('DELETE FROM sessions WHERE expires_at<=?').run(t); };
  return {
    db,
    upsert({ provider, providerUserId, email = '', name = '', ageBand: band = '' }) {
      const found = q('SELECT * FROM accounts WHERE provider=? AND provider_user_id=?').get(provider, providerUserId);
      if (found) {
        q('UPDATE accounts SET email=coalesce(nullif(?,\'\'),email), name=coalesce(nullif(?,\'\'),name), age_band=CASE WHEN ?<>\'\' THEN ? ELSE age_band END, age_from_provider=CASE WHEN ?<>\'\' THEN 1 ELSE age_from_provider END WHERE id=?')
          .run(email, name, band, band, band, found.id);
        return this.account(found.id);
      }
      const id = 'acct_' + randomUUID();
      q('INSERT INTO accounts(id,provider,provider_user_id,email,name,age_band,age_from_provider,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, provider, providerUserId, email || null, name || null, band || null, band ? 1 : 0, now());
      return this.account(id);
    },
    account: id => q('SELECT * FROM accounts WHERE id=? AND deleted_at IS NULL').get(id) || null,
    updateProfile(id, { job, job_other, age_band, gender, marketing_consent, rules }) {
      const a = this.account(id); if (!a) return null;
      // Answers (job, job_other, age band, gender) are kept only while marketing consent is on: cleared whenever consent is (or
      // turns) off. Exception: an age band a login provider supplied stays.
      const consentNow = marketing_consent !== undefined ? marketing_consent : Boolean(a.marketing_consent);
      if (!consentNow) q(`UPDATE accounts SET job=NULL, job_other=NULL, gender=NULL${a.age_from_provider ? '' : ', age_band=NULL'} WHERE id=?`).run(id);
      else {
        if (job !== undefined) q('UPDATE accounts SET job=? WHERE id=?').run(job || null, id);
        const jobNow = job !== undefined ? job : a.job;   // the free text is kept only while the job is "other"
        if (jobNow !== 'other') q('UPDATE accounts SET job_other=NULL WHERE id=?').run(id);
        else if (job_other !== undefined) q('UPDATE accounts SET job_other=? WHERE id=?').run(job_other || null, id);
        if (age_band !== undefined && !a.age_from_provider) q('UPDATE accounts SET age_band=? WHERE id=?').run(age_band || null, id);
        if (gender !== undefined) q('UPDATE accounts SET gender=? WHERE id=?').run(gender || null, id);
      }
      if (rules !== undefined) q('UPDATE accounts SET rules=? WHERE id=?').run(rules === null ? null : JSON.stringify(cleanRules(rules)), id);   // its own consent (the toggle), not marketing consent
      if (marketing_consent !== undefined && Boolean(a.marketing_consent) !== marketing_consent) q('UPDATE accounts SET marketing_consent=?, consent_at=? WHERE id=?').run(marketing_consent ? 1 : 0, now(), id);
      return this.account(id);
    },
    deleteAccount(id) { q('DELETE FROM sessions WHERE account_id=?').run(id); q('DELETE FROM auth_codes WHERE account_id=?').run(id); q('DELETE FROM apple_tokens WHERE account_id=?').run(id); return q('DELETE FROM accounts WHERE id=?').run(id).changes > 0; },
    // Apple refresh token (already sealed): one per account, the latest sign-in wins.
    saveAppleToken(accountId, clientId, tokenEnc) { q('INSERT INTO apple_tokens VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET client_id=excluded.client_id, token_enc=excluded.token_enc, updated_at=excluded.updated_at').run(accountId, clientId, tokenEnc, now()); },
    appleToken: accountId => q('SELECT client_id, token_enc FROM apple_tokens WHERE account_id=?').get(accountId) || null,
    addPendingRevocation(clientId, tokenEnc, attempts, nextAt) { return Number(q('INSERT INTO pending_revocations(client_id, token_enc, attempts, next_at) VALUES(?,?,?,?)').run(clientId, tokenEnc, attempts, nextAt).lastInsertRowid); },
    /** One transaction: the sealed Apple token (if any) is queued for revocation and the account, its sessions and tokens are gone —
     *  a second DELETE gets 401 at once and a crash while Apple is slow loses nothing. → the pending row id, or 0. */
    deleteAccountQueued(id, nextAt) {
      db.exec('BEGIN IMMEDIATE');
      try { const row = this.appleToken(id), pid = row ? this.addPendingRevocation(row.client_id, row.token_enc, 0, nextAt) : 0; this.deleteAccount(id); db.exec('COMMIT'); return pid; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    pendingRevocation: id => q('SELECT * FROM pending_revocations WHERE id=?').get(id) || null,
    pendingRevocationTried(id, tries, nextAt) { q('UPDATE pending_revocations SET attempts=attempts+?, next_at=? WHERE id=?').run(tries, nextAt, id); },
    duePendingRevocations: (limit = 50) => q('SELECT * FROM pending_revocations WHERE next_at<=? ORDER BY next_at LIMIT ?').all(now(), limit),
    pendingRevocationDone(id) { q('DELETE FROM pending_revocations WHERE id=?').run(id); },
    pendingRevocationFailed(id, nextAt) { q('UPDATE pending_revocations SET attempts=attempts+1, next_at=? WHERE id=?').run(nextAt, id); },
    newSession(accountId) { purge(); const t = token(); q('INSERT INTO sessions VALUES(?,?,?,?)').run(sha(t), accountId, now(), now() + SESSION_MS); return { token: t, expiresAt: now() + SESSION_MS }; },
    session(t) { if (!t) return null; const s = q('SELECT * FROM sessions WHERE token_hash=?').get(sha(t)); if (!s || s.expires_at <= now()) return null; const a = this.account(s.account_id); return a ? { session: s, account: a } : null; },
    endSession: t => { if (t) q('DELETE FROM sessions WHERE token_hash=?').run(sha(t)); },
    saveState(s) { purge(); q('INSERT INTO oauth_states VALUES(?,?,?,?,?,?,?,?)').run(s.state, s.provider, s.verifier || null, s.nonce || null, s.client, s.returnTo, s.bind ? sha(s.bind) : null, now() + STATE_MS); },
    takeState(state, provider) { if (typeof state !== 'string' || !state) return null; const s = q('SELECT * FROM oauth_states WHERE state=?').get(state); if (!s) return null; q('DELETE FROM oauth_states WHERE state=?').run(state); return s.provider === provider && s.expires_at > now() ? s : null; },
    newCode(accountId, provider, bindHash) { purge(); const c = token(); q('INSERT INTO auth_codes VALUES(?,?,?,?,?)').run(sha(c), accountId, provider, bindHash, now() + CODE_MS); return c; },
    // bind: the random value the page passed to /start. The page always sends it, so a code from someone else's login (a hostile
    // howmuch://auth link) fails there; a code started without bind (native apps) is accepted only without bind.
    takeCode(c, bind) { if (typeof c !== 'string' || !/^[\w-]{16,128}$/.test(c) || (bind !== undefined && bind !== null && (typeof bind !== 'string' || !BIND.test(bind)))) return null; const row = q('SELECT * FROM auth_codes WHERE code_hash=?').get(sha(c)); if (!row) return null; q('DELETE FROM auth_codes WHERE code_hash=?').run(sha(c)); return row.expires_at > now() && (row.bind_hash || null) === (bind ? sha(bind) : null) ? row : null; },
    close: () => db.close(),
  };
}

// ── ID tokens (Google, Apple): RS256 signature against the provider's JWKS (cached), iss, aud, exp, nonce ───────────────────
export function jwksCache({ fetchImpl = fetch, now = Date.now } = {}) {
  const cache = new Map();   // url → {keys, until, fetchedAt}
  async function load(url) {
    const r = await fetchImpl(url); if (!r.ok) throw Error('jwks_unavailable');
    const maxAge = Number(String(r.headers?.get?.('cache-control') || '').match(/max-age=(\d+)/)?.[1]) || 3600;
    const entry = { keys: (await r.json()).keys || [], until: now() + Math.min(maxAge, 86400) * 1000, fetchedAt: now() };
    cache.set(url, entry); return entry;
  }
  return async function key(url, kid) {
    let entry = cache.get(url);
    if (!entry || entry.until <= now()) entry = await load(url);
    let jwk = entry.keys.find(k => k.kid === kid);
    if (!jwk && now() - entry.fetchedAt > 60e3) { entry = await load(url); jwk = entry.keys.find(k => k.kid === kid); }   // key rotation; at most once a minute
    if (!jwk) throw Error('unknown_key');
    return createPublicKey({ key: jwk, format: 'jwk' });
  };
}
export async function verifyIdToken(idToken, { jwksUrl, issuers, audiences, nonce, keyFor, now = Date.now }) {
  const parts = String(idToken || '').split('.'); if (parts.length !== 3) throw Error('malformed_token');
  let header, claims; try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch { throw Error('malformed_token'); }
  if (header.alg !== 'RS256') throw Error('bad_alg');
  const key = await keyFor(jwksUrl, header.kid);
  if (!verifyData('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'))) throw Error('bad_signature');
  const t = now() / 1000, aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!issuers.includes(claims.iss)) throw Error('bad_issuer');
  if (!aud.some(a => a && audiences.includes(a))) throw Error('bad_audience');
  if (!(claims.exp > t - 60)) throw Error('expired');
  if (claims.iat && claims.iat > t + 300) throw Error('issued_in_future');
  if (nonce && claims.nonce !== nonce && claims.nonce !== sha(nonce)) throw Error('bad_nonce');
  if (!claims.sub) throw Error('no_subject');
  return claims;
}
/** Apple's client_secret: an ES256 JWT signed with the Sign in with Apple key (valid 5 minutes here). */
export function appleClientSecret(env, clientId, now = Date.now) {
  const header = { alg: 'ES256', kid: env.APPLE_KEY_ID }, t = Math.floor(now() / 1000);
  const body = { iss: env.APPLE_TEAM_ID, iat: t, exp: t + 300, aud: 'https://appleid.apple.com', sub: clientId };
  const data = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(body));
  const key = createPrivateKey(String(env.APPLE_PRIVATE_KEY).replace(/\\n/g, '\n'));
  return data + '.' + signData('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

// ── providers ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const form = obj => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ''));
async function getJson(fetchImpl, url, init) {
  const r = await fetchImpl(url, init); let body = null; try { body = await r.json(); } catch { /* not json */ }
  if (!r.ok) throw Object.assign(Error('provider_error'), { status: r.status, body });
  return body || {};
}
function providerKit(env, fetchImpl, keyFor, now) {
  const googleAud = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_ID_IOS, env.GOOGLE_CLIENT_ID_ANDROID].filter(Boolean);
  const appleAud = [env.APPLE_SERVICES_ID, env.APPLE_BUNDLE_ID || 'org.nomadamas.howmuch'].filter(Boolean);
  const google = claims => ({ providerUserId: String(claims.sub), email: claims.email_verified === false ? '' : clip(claims.email, 200), name: clip(claims.name, 120) });
  const kakaoMe = async access => { const me = await getJson(fetchImpl, 'https://kapi.kakao.com/v2/user/me', { headers: { authorization: 'Bearer ' + access } }); const acc = me.kakao_account || {};
    if (!me.id) throw Error('no_subject'); return { providerUserId: String(me.id), email: clip(acc.email, 200), name: clip(acc.profile?.nickname || me.properties?.nickname, 120), ageBand: ageBand(acc.age_range) }; };
  const naverMe = async access => { const me = await getJson(fetchImpl, 'https://openapi.naver.com/v1/nid/me', { headers: { authorization: 'Bearer ' + access } }); const p = me.response || {};
    if (me.resultcode !== '00' || !p.id) throw Error('no_subject'); return { providerUserId: String(p.id), email: clip(p.email, 200), name: clip(p.name || p.nickname, 120), ageBand: ageBand(p.age) }; };
  const appleExchange = (code, clientId, redirectUri) => getJson(fetchImpl, 'https://appleid.apple.com/auth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ code, client_id: clientId, client_secret: appleClientSecret(env, clientId, now), redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
  const refreshOf = (t, clientId) => typeof t?.refresh_token === 'string' && t.refresh_token ? { token: t.refresh_token, clientId } : null;
  const facebookMe = async access => { const me = await getJson(fetchImpl, FB + '/me?' + form({ fields: 'id,name,email', access_token: access })); if (!me.id) throw Error('no_subject'); return { providerUserId: String(me.id), email: clip(me.email, 200), name: clip(me.name, 120) }; };
  return {
    google: {
      pkce: true,
      authorize: ({ redirectUri, state, challenge, nonce }) => 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256', nonce, prompt: 'select_account' }),
      async callback({ code, redirectUri, verifier, nonce }) {
        const t = await getJson(fetchImpl, 'https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }) });
        return google(await verifyIdToken(t.id_token, { jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs', issuers: ['accounts.google.com', 'https://accounts.google.com'], audiences: [env.GOOGLE_CLIENT_ID], nonce, keyFor, now }));
      },
      async token({ id_token, nonce }) { return google(await verifyIdToken(id_token, { jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs', issuers: ['accounts.google.com', 'https://accounts.google.com'], audiences: googleAud, nonce, keyFor, now })); },
    },
    apple: {
      formPost: true,
      authorize: ({ redirectUri, state, nonce }) => 'https://appleid.apple.com/auth/authorize?' + form({ client_id: env.APPLE_SERVICES_ID, redirect_uri: redirectUri, response_type: 'code', response_mode: 'form_post', scope: 'name email', state, nonce }),
      async callback({ code, redirectUri, nonce, params }) {
        const t = await appleExchange(code, env.APPLE_SERVICES_ID, redirectUri);
        const claims = await verifyIdToken(t.id_token, { jwksUrl: 'https://appleid.apple.com/auth/keys', issuers: ['https://appleid.apple.com'], audiences: [env.APPLE_SERVICES_ID], nonce, keyFor, now });
        let user = {}; try { user = JSON.parse(params.user || '{}'); } catch { /* the name comes only on the first sign-in */ }
        return { providerUserId: String(claims.sub), email: clip(claims.email, 200), name: clip([user?.name?.firstName, user?.name?.lastName].filter(Boolean).join(' '), 120),
          appleRefresh: refreshOf(t, env.APPLE_SERVICES_ID) };
      },
      // iOS native (AuthenticationServices): the identity token's audience is the app's bundle id. The app also sends the
      // authorization code, exchanged here with client_id = the bundle id, so the refresh token can be revoked at deletion.
      // With a valid identity token a failed exchange does not block the login (only no token is kept); a code alone must work.
      async token({ id_token, authorization_code, nonce, name }) {
        const verify = (tok, audiences) => verifyIdToken(tok, { jwksUrl: 'https://appleid.apple.com/auth/keys', issuers: ['https://appleid.apple.com'], audiences, nonce, keyFor, now });
        const claims = id_token ? await verify(id_token, appleAud) : null;
        let appleRefresh = null, sub = claims?.sub, email = claims?.email;
        if (authorization_code) {
          const bundle = appleBundleId(env);
          try {
            const t = await appleExchange(authorization_code, bundle);
            const c2 = await verifyIdToken(t.id_token, { jwksUrl: 'https://appleid.apple.com/auth/keys', issuers: ['https://appleid.apple.com'], audiences: [bundle], nonce: claims ? undefined : nonce, keyFor, now });   // code alone: its nonce is checked here
            if (claims && String(c2.sub) !== String(claims.sub)) throw Error('bad_subject');
            sub ||= c2.sub; email ||= c2.email; appleRefresh = refreshOf(t, bundle);
          } catch (e) { if (!claims || e.message === 'bad_subject') throw e; console.warn('[auth] apple code exchange failed', e?.status || e?.message || ''); }
        }
        if (!sub) throw Error('no_subject');
        return { providerUserId: String(sub), email: clip(email, 200), name: clip(name, 120), appleRefresh };
      },
    },
    kakao: {
      authorize: ({ redirectUri, state }) => 'https://kauth.kakao.com/oauth/authorize?' + form({ client_id: env.KAKAO_REST_KEY, redirect_uri: redirectUri, response_type: 'code', state }),
      async callback({ code, redirectUri }) {
        const t = await getJson(fetchImpl, 'https://kauth.kakao.com/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' }, body: form({ grant_type: 'authorization_code', client_id: env.KAKAO_REST_KEY, client_secret: env.KAKAO_CLIENT_SECRET, redirect_uri: redirectUri, code }) });
        return kakaoMe(t.access_token);
      },
      // A raw access token proves nothing about which app it was issued to: only with KAKAO_APP_ID to compare (else 501 above).
      async token({ access_token }) {
        const info = await getJson(fetchImpl, 'https://kapi.kakao.com/v1/user/access_token_info', { headers: { authorization: 'Bearer ' + access_token } }); if (String(info.app_id) !== String(env.KAKAO_APP_ID)) throw Error('bad_audience');
        return kakaoMe(access_token);
      },
    },
    naver: {
      authorize: ({ redirectUri, state }) => 'https://nid.naver.com/oauth2.0/authorize?' + form({ response_type: 'code', client_id: env.NAVER_CLIENT_ID, redirect_uri: redirectUri, state }),
      async callback({ code, state }) {
        const t = await getJson(fetchImpl, 'https://nid.naver.com/oauth2.0/token?' + form({ grant_type: 'authorization_code', client_id: env.NAVER_CLIENT_ID, client_secret: env.NAVER_CLIENT_SECRET, code, state }));
        if (!t.access_token) throw Error('token_failed');
        return naverMe(t.access_token);
      },
      // Naver has no way to check which app an access token belongs to, so native apps send the authorization code (with its
      // state) and the server exchanges it with the client secret: Naver itself then checks the client id.
      async token({ authorization_code, state }) {
        const t = await getJson(fetchImpl, 'https://nid.naver.com/oauth2.0/token?' + form({ grant_type: 'authorization_code', client_id: env.NAVER_CLIENT_ID, client_secret: env.NAVER_CLIENT_SECRET, code: authorization_code, state }));
        if (!t.access_token) throw Error('token_failed');
        return naverMe(t.access_token);
      },
    },
    facebook: {
      authorize: ({ redirectUri, state }) => 'https://www.facebook.com/v19.0/dialog/oauth?' + form({ client_id: env.FACEBOOK_APP_ID, redirect_uri: redirectUri, state, response_type: 'code', scope: 'public_profile,email' }),
      async callback({ code, redirectUri }) {
        const t = await getJson(fetchImpl, FB + '/oauth/access_token?' + form({ client_id: env.FACEBOOK_APP_ID, client_secret: env.FACEBOOK_APP_SECRET, redirect_uri: redirectUri, code }));
        return facebookMe(t.access_token);
      },
      async token({ access_token }) {
        const d = (await getJson(fetchImpl, FB + '/debug_token?' + form({ input_token: access_token, access_token: env.FACEBOOK_APP_ID + '|' + env.FACEBOOK_APP_SECRET }))).data || {};
        if (!d.is_valid || String(d.app_id) !== String(env.FACEBOOK_APP_ID)) throw Error('bad_audience');
        const me = await facebookMe(access_token); if (d.user_id && String(d.user_id) !== me.providerUserId) throw Error('bad_subject');
        return me;
      },
    },
  };
}

// ── optional: erase the analytics person when an account is deleted (POSTHOG_PERSONAL_KEY with person write, POSTHOG_PROJECT_ID) ──
export function analyticsEraser(env = process.env, fetchImpl = (...a) => globalThis.fetch(...a)) {
  const key = env.POSTHOG_PERSONAL_KEY, project = String(env.POSTHOG_PROJECT_ID || ''), host = String(env.POSTHOG_APP_HOST || 'https://us.posthog.com').replace(/\/+$/, '');
  if (!key || !/^\d+$/.test(project) || !/^https:\/\//.test(host)) return null;
  return async distinctId => {
    const headers = { authorization: 'Bearer ' + key }, base = host + '/api/projects/' + project + '/persons/';
    const r = await fetchImpl(base + '?' + new URLSearchParams({ distinct_id: distinctId }), { headers }); if (!r.ok) return false;
    const id = (await r.json())?.results?.[0]?.id; if (!id) return false;
    return (await fetchImpl(base + encodeURIComponent(id) + '/?delete_events=true', { method: 'DELETE', headers })).ok;
  };
}

// ── HTTP ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const COOKIE = 'hm_session';
const sendJson = (res, status, body, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }); res.end(JSON.stringify(body)); };
const redirect = (res, location, extra = {}) => { res.writeHead(302, { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...extra }); res.end(); };
async function readRaw(req, limit) { let n = 0; const chunks = []; for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(Error(), { status: 413 }); chunks.push(c); } return Buffer.concat(chunks).toString(); }
async function readJson(req, limit = 8192) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw Object.assign(Error(), { status: 415 });
  try { return JSON.parse(await readRaw(req, limit) || '{}'); } catch (e) { throw e.status ? e : Object.assign(Error(), { status: 400 }); }
}
const cookieOf = req => req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([\\w-]{20,100})'))?.[1] || '';
const bearerOf = req => String(req.headers.authorization || '').match(/^Bearer ([\w-]{20,100})$/)?.[1] || '';
const safeReturn = v => typeof v === 'string' && /^\/(?![\/\\])[\w\-./?=&%#]*$/.test(v) && v.length < 300 ? v : '/';
const withParams = (path, params) => { const u = new URL(path, 'http://x'); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); return u.pathname + u.search + u.hash; };
/** What the signed-in page / native app sees about its own account (email and name are for its own display only: the clients never send them to analytics). */
const rulesOf = v => { if (typeof v !== 'string' || !v) return null; try { return cleanRules(JSON.parse(v)); } catch { return null; } };
export const publicAccount = a => a && { id: a.id, provider: a.provider, age_band: a.age_band || '', age_from_provider: Boolean(a.age_from_provider), job: a.job || '', job_other: a.job === 'other' ? a.job_other || '' : '', gender: a.gender || '', marketing_consent: Boolean(a.marketing_consent), rules: rulesOf(a.rules),
  email: a.email || '', name: a.name || '', created_at: new Date(a.created_at).toISOString() };

/**
 * createAuth({env, store, fetchImpl}).handle(req, res, {route, origin}) → true when it answered. origin: this server's public
 * origin, used for the providers' redirect URIs (HOWMUCH_AUTH_ORIGIN overrides).
 */
export function createAuth({ env = process.env, store, fetchImpl = (...a) => globalThis.fetch(...a), now = Date.now, keyFor, eraseDelayMs = 120000,
  sleep = ms => new Promise(r => setTimeout(r, ms)), revokeAttempts = 3, revokeBackoffMs = [500, 1500], revokeTimeoutMs = 5000 } = {}) {
  const erase = analyticsEraser(env, fetchImpl);
  const sealKey = tokenKey(env);
  let warnedNoSecret = false;
  let storeP = store ? Promise.resolve(store) : null;
  const db = () => (storeP ||= authStore(env.HOWMUCH_AUTH_DB || resolve('.howmuch', 'auth.sqlite'), now));
  keyFor ||= jwksCache({ fetchImpl, now });
  const kit = providerKit(env, fetchImpl, keyFor, now);
  const providers = () => configuredProviders(env);
  const cookie = (value, maxAge) => COOKIE + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + maxAge;
  async function current(req) { const s = await db(); const t = bearerOf(req) || cookieOf(req); const found = t ? s.session(t) : null; return found ? { ...found, token: t } : null; }

  // ── Apple: keep the refresh token sealed; revoke it when the account is deleted ──
  function keepAppleToken(s, accountId, refresh) {
    if (!refresh) return;
    if (!sealKey) { if (!warnedNoSecret) { warnedNoSecret = true; console.warn('[auth] HOWMUCH_AUTH_SECRET is not set: Apple refresh tokens are not kept, so account deletion cannot revoke Apple sign-in'); } return; }
    s.saveAppleToken(accountId, refresh.clientId, sealToken(sealKey, refresh.token, refresh.clientId));
  }
  /** One call to Apple's revoke endpoint → true when the token is revoked (or Apple says it is no longer valid: nothing left to revoke). */
  async function revokeOnce(clientId, refreshToken) {
    if (!appleKeys(env)) return false;
    try {
      const r = await fetchImpl('https://appleid.apple.com/auth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(revokeTimeoutMs),
        body: form({ client_id: clientId, client_secret: appleClientSecret(env, clientId, now), token: refreshToken, token_type_hint: 'refresh_token' }) });
      if (r.ok) return true;
      let body = null; try { body = await r.json(); } catch { /* empty */ }
      if (r.status === 400 && body?.error === 'invalid_grant') return true;
      if (r.status >= 400 && r.status < 500 && r.status !== 429) return 'drop';   // permanent (invalid_client, invalid_request…): retrying cannot help
      return false;
    } catch { return false; }
  }
  async function revokeWithRetry(clientId, refreshToken) {
    if (!appleKeys(env)) return false;
    for (let i = 0; i < revokeAttempts; i++) {
      if (i) await sleep(revokeBackoffMs[Math.min(i - 1, revokeBackoffMs.length - 1)]);
      const r = await revokeOnce(clientId, refreshToken);
      if (r) return r;   // true or 'drop'
    }
    return false;
  }
  /** After the account is gone (its sealed token queued as pending row `pid`): 'revoked' | 'pending' (left for the hourly job) | 'none'. */
  async function revokeQueued(s, pid) {
    const row = pid && s.pendingRevocation(pid); if (!row) return 'none';
    let plain = null; try { plain = sealKey && openToken(sealKey, row.token_enc, row.client_id); } catch { plain = null; }
    if (!plain) { s.pendingRevocationDone(pid); return 'none'; }   // sealed with another secret: can never be revoked from here
    const r = await revokeWithRetry(row.client_id, plain);
    if (r === true) { s.pendingRevocationDone(pid); return 'revoked'; }
    if (r === 'drop') { s.pendingRevocationDone(pid); console.warn('[auth] Apple refused the revocation permanently; the sealed token was dropped'); return 'none'; }
    s.pendingRevocationTried(pid, revokeAttempts, now() + REVOKE_RETRY_MS);
    return 'pending';
  }
  /** The retry job: one try per due pending revocation; revoked (or undecryptable) rows are deleted. No-op without Apple keys + secret. */
  async function drainRevocations() {
    if (!appleKeys(env) || !sealKey) return { skipped: true, revoked: 0, failed: 0 };
    const s = await db(); let revoked = 0, failed = 0;
    for (const row of s.duePendingRevocations()) {
      let plain = null; try { plain = openToken(sealKey, row.token_enc, row.client_id); } catch { s.pendingRevocationDone(row.id); continue; }
      const r = await revokeOnce(row.client_id, plain);
      if (r === true) { s.pendingRevocationDone(row.id); revoked++; }
      else if (r === 'drop' || row.attempts + 1 >= REVOKE_MAX_TRIES) { s.pendingRevocationDone(row.id); failed++; console.warn('[auth] pending Apple revocation given up (' + (r === 'drop' ? 'refused' : 'too many tries') + '); the sealed token was dropped'); }
      else { s.pendingRevocationFailed(row.id, now() + REVOKE_RETRY_MS); failed++; }
    }
    return { skipped: false, revoked, failed };
  }
  /** On server start and every hour (unref'd: never keeps the process alive). Returns a stop function, or null when there is nothing to do. */
  function startRevocationJob({ intervalMs = REVOKE_RETRY_MS } = {}) {
    if (!appleKeys(env) || !sealKey) return null;
    const run = () => drainRevocations().catch(e => console.warn('[auth] pending Apple revocations: ' + (e?.message || 'failed')));
    run(); const timer = setInterval(run, intervalMs); timer.unref?.();
    return () => clearInterval(timer);
  }

  async function handle(req, res, { route, origin }) {
    if (!route.startsWith('/api/auth/') && route !== '/api/profile' && route !== '/api/account') return false;
    const base = (env.HOWMUCH_AUTH_ORIGIN || origin || '').replace(/\/+$/, '');
    const m = route.match(/^\/api\/auth\/(google|apple|kakao|naver|facebook)\/(start|callback|token)$/);
    try {
      if (route === '/api/auth/providers' && req.method === 'GET') return sendJson(res, 200, { providers: providers() }), true;
      if (route === '/api/auth/session' && req.method === 'GET') { const c = await current(req); return c ? sendJson(res, 200, { account: publicAccount(c.account) }) : sendJson(res, 401, { error: 'not_logged_in' }), true; }
      if (route === '/api/auth/logout' && req.method === 'POST') { const c = await current(req); if (c) (await db()).endSession(c.token); sendJson(res, 200, { ok: true }, { 'set-cookie': cookie('', 0) }); return true; }
      if (route === '/api/auth/exchange' && req.method === 'POST') {
        const b = await readJson(req), s = await db(), row = s.takeCode(b?.code, b?.bind); if (!row) return sendJson(res, 401, { error: 'invalid_or_expired' }), true;
        const sess = s.newSession(row.account_id);
        sendJson(res, 200, { session: sess.token, expiresAt: new Date(sess.expiresAt).toISOString(), account: publicAccount(s.account(row.account_id)), provider: row.provider }, { 'set-cookie': cookie(sess.token, SESSION_MS / 1000) }); return true;
      }
      if (route === '/api/profile' && req.method === 'PATCH') {
        const c = await current(req); if (!c) return sendJson(res, 401, { error: 'not_logged_in' }), true;
        const b = await readJson(req), patch = {};
        if ('job' in b) { if (b.job !== '' && b.job !== null && !JOBS.includes(b.job)) return sendJson(res, 400, { error: 'invalid_job' }), true; patch.job = b.job || ''; }
        if ('gender' in b) { if (b.gender !== '' && b.gender !== null && !GENDERS.includes(b.gender)) return sendJson(res, 400, { error: 'invalid_gender' }), true; patch.gender = b.gender || ''; }
        if ('job_other' in b) { if (b.job_other !== null && typeof b.job_other !== 'string') return sendJson(res, 400, { error: 'invalid_job_other' }), true; patch.job_other = cleanJobOther(b.job_other || ''); }
        if ('age_band' in b) { if (b.age_band !== '' && b.age_band !== null && !AGE_BANDS.includes(b.age_band)) return sendJson(res, 400, { error: 'invalid_age_band' }), true; patch.age_band = b.age_band || ''; }
        if ('marketing_consent' in b) { if (typeof b.marketing_consent !== 'boolean') return sendJson(res, 400, { error: 'invalid_consent' }), true; patch.marketing_consent = b.marketing_consent; }
        if ('rules' in b) { if (b.rules !== null && (typeof b.rules !== 'object' || Array.isArray(b.rules) || JSON.stringify(b.rules).length > 4000)) return sendJson(res, 400, { error: 'invalid_rules' }), true; patch.rules = b.rules; }
        return sendJson(res, 200, { account: publicAccount((await db()).updateProfile(c.account.id, patch)) }), true;
      }
      if (route === '/api/account' && req.method === 'DELETE') {
        const c = await current(req); if (!c) return sendJson(res, 401, { error: 'not_logged_in' }), true;
        const s = await db();
        // The account goes first, in one transaction with queuing its sealed Apple token; then Apple's authorization is revoked
        // (retried) and the queued token deleted — if Apple still fails, only the sealed token waits for the hourly job.
        const pid = s.deleteAccountQueued(c.account.id, now() + REVOKE_RETRY_MS);
        const apple = c.account.provider === 'apple' ? await revokeQueued(s, pid) : undefined;
        // the app sends account_deleted first; the analytics person (and its events) is erased a little later, once those landed
        if (erase) { const id = c.account.id; const timer = setTimeout(() => erase(id).catch(() => {}), eraseDelayMs); timer.unref?.(); }
        sendJson(res, 200, { deleted: true, analytics: erase ? 'erase_scheduled' : 'marked', ...(apple ? { apple_revoke: apple } : {}) }, { 'set-cookie': cookie('', 0) }); return true;
      }
      if (!m) return sendJson(res, 404, { error: 'not_found' }), true;
      const [, provider, step] = m;
      if (!providers().includes(provider)) return sendJson(res, 404, { error: 'provider_not_configured' }), true;
      const p = kit[provider], redirectUri = base + '/api/auth/' + provider + '/callback';
      if (step === 'start' && req.method === 'GET') {
        if (!/^https?:\/\//.test(base)) return sendJson(res, 503, { error: 'auth_origin_unknown' }), true;
        // client=app (the web page in the iPhone / Android shells; it passes bind), ios / android (the native apps): back through howmuch://auth.
        const url = new URL(req.url, 'http://x'), client = ['app', 'ios', 'android'].includes(url.searchParams.get('client')) ? 'app' : 'web', bind = url.searchParams.get('bind') || '';
        if (bind && !BIND.test(bind)) return sendJson(res, 400, { error: 'invalid_bind' }), true;
        const state = token(24), verifier = p.pkce ? token(48) : '', nonce = token(16);
        (await db()).saveState({ state, provider, verifier, nonce, client, bind: client === 'app' ? bind : '', returnTo: safeReturn(url.searchParams.get('return') || '/') });
        const challenge = verifier ? createHash('sha256').update(verifier).digest('base64url') : '';
        return redirect(res, p.authorize({ redirectUri, state, challenge, nonce })), true;
      }
      if (step === 'callback' && (req.method === 'GET' || (req.method === 'POST' && p.formPost))) {
        const params = req.method === 'POST' ? Object.fromEntries(new URLSearchParams(await readRaw(req, 16384))) : Object.fromEntries(new URL(req.url, 'http://x').searchParams);
        const s = await db(), st = s.takeState(params.state, provider);
        if (!st) return sendJson(res, 400, { error: 'invalid_state' }), true;
        const back = (q) => st.client === 'app' ? redirect(res, 'howmuch://auth?' + new URLSearchParams(q)) : redirect(res, withParams(st.return_to || '/', q));
        if (params.error || !params.code) return back({ error: params.error === 'access_denied' || params.error === 'user_cancelled_authorize' || params.error_code === '200' ? 'cancelled' : 'provider_error', provider }), true;
        let profile;
        try { profile = await p.callback({ code: params.code, state: params.state, redirectUri, verifier: st.verifier, nonce: st.nonce, params }); }
        catch { return back({ error: 'verification_failed', provider }), true; }
        const { appleRefresh, ...who } = profile, account = s.upsert({ provider, ...who }); keepAppleToken(s, account.id, appleRefresh);
        if (st.client === 'app') return back({ code: s.newCode(account.id, provider, st.bind_hash) }), true;
        const sess = s.newSession(account.id);
        redirect(res, withParams(st.return_to || '/', { login: provider }), { 'set-cookie': cookie(sess.token, SESSION_MS / 1000) }); return true;
      }
      if (step === 'token' && req.method === 'POST') {
        const b = await readJson(req, 16384);
        if (!['id_token', 'access_token', 'authorization_code'].some(k => typeof b?.[k] === 'string' && b[k].length < 8192)) return sendJson(res, 400, { error: 'token_required' }), true;
        if (provider === 'apple' && !b.id_token && !b.authorization_code) return sendJson(res, 400, { error: 'id_token_required' }), true;
        if (provider === 'google' && !b.id_token) return sendJson(res, 400, { error: 'id_token_required' }), true;
        if (['kakao', 'facebook'].includes(provider) && !b.access_token) return sendJson(res, 400, { error: 'access_token_required' }), true;
        if (provider === 'naver' && !b.authorization_code) return sendJson(res, 400, { error: 'authorization_code_required' }), true;
        if (provider === 'kakao' && !env.KAKAO_APP_ID) return sendJson(res, 501, { error: 'kakao_app_id_not_configured' }), true;
        let profile; try { profile = await p.token({ id_token: b.id_token, access_token: b.access_token, authorization_code: b.authorization_code, state: typeof b.state === 'string' ? b.state : '', nonce: typeof b.nonce === 'string' ? b.nonce : '', name: b.name }); }
        catch { return sendJson(res, 401, { error: 'verification_failed' }), true; }
        const { appleRefresh, ...who } = profile, s = await db(), account = s.upsert({ provider, ...who }), sess = s.newSession(account.id);
        keepAppleToken(s, account.id, appleRefresh);
        return sendJson(res, 200, { session: sess.token, expiresAt: new Date(sess.expiresAt).toISOString(), account: publicAccount(account) }), true;
      }
      return sendJson(res, 405, { error: 'method_not_allowed' }), true;
    } catch (e) {
      sendJson(res, e?.status || 500, { error: ({ 400: 'malformed', 413: 'payload_too_large', 415: 'json_required' })[e?.status] || 'auth_error' }); return true;
    }
  }
  return { handle, providers, current, store: db, drainRevocations, startRevocationJob };
}

/** Routes a browser (no HowMuchApp user agent) may reach on the app-only public host: the provider round trip. */
export const browserAuthRoute = path => /^\/api\/auth\/(google|apple|kakao|naver|facebook)\/(start|callback)$/.test(path);
