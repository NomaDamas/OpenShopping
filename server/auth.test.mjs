import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto';
import { gateway } from './analyze.mjs';
import { createAuth, authStore, ageBand, configuredProviders, appleClientSecret, verifyIdToken, jwksCache, browserAuthRoute, tokenKey, openToken, cleanJobOther } from './auth.mjs';
import { legalPage } from './legal.mjs';

const ENV = { HOWMUCH_AUTH_PROVIDERS: 'google,apple,kakao,naver,facebook',   // all five exercised here; the default offer is google, apple
  GOOGLE_CLIENT_ID: 'gweb.apps', GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_CLIENT_ID_IOS: 'gios.apps', KAKAO_REST_KEY: 'krest', KAKAO_APP_ID: '777', NAVER_CLIENT_ID: 'nid', NAVER_CLIENT_SECRET: 'nsecret',
  FACEBOOK_APP_ID: 'fbapp', FACEBOOK_APP_SECRET: 'fbsecret', APPLE_SERVICES_ID: 'org.example.web', APPLE_TEAM_ID: 'TEAM123', APPLE_KEY_ID: 'KEY123' };
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
ENV.APPLE_PRIVATE_KEY = ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).replace(/\n/g, '\\n');   // as it sits in an env file
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims, { kid = 'k1', key = rsa.privateKey } = {}) {
  const data = b64({ alg: 'RS256', kid }) + '.' + b64({ exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000), ...claims });
  return data + '.' + sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
}

/** Fake provider endpoints: no network. */
function providerMock(over = {}) {
  const calls = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'max-age=600' } });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: u, init });
    const body = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
    if (over[u.origin + u.pathname]) return over[u.origin + u.pathname](u, init, body);
    switch (u.origin + u.pathname) {
      case 'https://www.googleapis.com/oauth2/v3/certs': case 'https://appleid.apple.com/auth/keys': return reply({ keys: [jwk] });
      case 'https://oauth2.googleapis.com/token': return reply({ id_token: idToken({ iss: 'https://accounts.google.com', aud: 'gweb.apps', sub: 'g-1', email: 'a@example.com', name: 'Ann', nonce: over.nonce?.() }) });
      case 'https://kauth.kakao.com/oauth/token': return reply({ access_token: 'kakao-access' });
      case 'https://kapi.kakao.com/v2/user/me': return init.headers?.authorization === 'Bearer kakao-access' ? reply({ id: 4242, kakao_account: { email: 'k@example.com', age_range: '30~39', profile: { nickname: 'Kim' } } }) : reply({}, 401);
      case 'https://nid.naver.com/oauth2.0/token': return u.searchParams.get('code') === 'bad' || u.searchParams.get('client_secret') !== 'nsecret' ? reply({ error: 'invalid_request' }) : reply({ access_token: 'naver-access' });
      case 'https://kapi.kakao.com/v1/user/access_token_info': return reply({ id: 4242, app_id: init.headers?.authorization === 'Bearer kakao-access' ? 777 : 999 });
      case 'https://openapi.naver.com/v1/nid/me': return init.headers?.authorization === 'Bearer naver-access' ? reply({ resultcode: '00', response: { id: 'n-9', email: 'n@example.com', name: 'Lee', age: '20-29' } }) : reply({ resultcode: '024' }, 401);
      case 'https://graph.facebook.com/v19.0/debug_token': return reply({ data: { is_valid: u.searchParams.get('input_token') === 'fb-access', app_id: 'fbapp', user_id: 'fb-7' } });
      case 'https://graph.facebook.com/v19.0/me': return reply({ id: 'fb-7', name: 'Park' });
      case 'https://graph.facebook.com/v19.0/oauth/access_token': return reply({ access_token: 'fb-access' });
      case 'https://appleid.apple.com/auth/token': return reply({ id_token: idToken({ iss: 'https://appleid.apple.com', aud: 'org.example.web', sub: 'apple-1', email: 'x@privaterelay.appleid.com', nonce: over.nonce?.() }) });
    }
    return reply({ error: 'unexpected ' + url }, 500);
  };
  return { fetchImpl, calls };
}

async function fixture(t, { env = ENV, over } = {}) {
  const store = await authStore(':memory:'), mock = providerMock(over);
  const auth = createAuth({ env, store, fetchImpl: mock.fetchImpl });
  const app = http.createServer(gateway({ research: async () => ({}), auth }).host); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); store.close(); return new Promise(r => app.close(r)); });
  const base = 'http://127.0.0.1:' + app.address().port;
  const call = (path, init = {}) => fetch(base + path, { redirect: 'manual', ...init });
  const jsonCall = (path, method, body, headers = {}) => call(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { base, call, jsonCall, store, mock };
}
const cookieOf = r => r.headers.get('set-cookie')?.split(';')[0] || '';

test('age ranges from Kakao / Naver become age bands', () => {
  assert.equal(ageBand('10~14'), '', 'may be under 14'); assert.equal(ageBand('15~19'), '10s'); assert.equal(ageBand('20~29'), '20s'); assert.equal(ageBand('30-39'), '30s'); assert.equal(ageBand('40~49'), '40s');
  assert.equal(ageBand('50~59'), '50s_plus'); assert.equal(ageBand('70~79'), '50s_plus'); assert.equal(ageBand('1~9'), ''); assert.equal(ageBand(''), ''); assert.equal(ageBand(undefined), '');
});

test('only providers with credentials are offered', async t => {
  assert.deepEqual(configuredProviders({}), []);
  assert.deepEqual(configuredProviders({ HOWMUCH_AUTH_PROVIDERS: 'google,kakao', KAKAO_REST_KEY: 'x', GOOGLE_CLIENT_ID: 'only-id' }), ['kakao']);
  // default offer: Google and Apple only — Kakao / Naver / Facebook credentials alone don't show them
  assert.deepEqual(configuredProviders({ KAKAO_REST_KEY: 'x', FACEBOOK_APP_ID: 'f', FACEBOOK_APP_SECRET: 's', NAVER_CLIENT_ID: 'n', NAVER_CLIENT_SECRET: 's' }), []);
  assert.deepEqual(configuredProviders({ GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's', NAVER_CLIENT_ID: 'n', NAVER_CLIENT_SECRET: 's' }), ['google']);
  assert.deepEqual(configuredProviders(ENV), ['google', 'apple', 'kakao', 'naver', 'facebook']);
  const f = await fixture(t, { env: { GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', NAVER_CLIENT_ID: 'a', NAVER_CLIENT_SECRET: 'b' } });
  assert.deepEqual(await (await f.call('/api/auth/providers')).json(), { providers: ['google'] });
  assert.equal((await f.call('/api/auth/naver/start')).status, 404, 'a provider not offered is hidden');
  assert.equal((await f.call('/api/auth/apple/start')).status, 404, 'unconfigured provider is hidden');
});

test('Google web login: state + PKCE, ID token verified, HttpOnly session cookie', async t => {
  let nonce = ''; const f = await fixture(t, { over: { nonce: () => nonce } });
  const start = await f.call('/api/auth/google/start?return=/?x=1');
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location'));
  assert.equal(to.origin + to.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(to.searchParams.get('client_id'), 'gweb.apps'); assert.equal(to.searchParams.get('code_challenge_method'), 'S256'); assert.ok(to.searchParams.get('code_challenge'));
  assert.equal(to.searchParams.get('redirect_uri'), f.base.replace('127.0.0.1', '127.0.0.1') + '/api/auth/google/callback');
  nonce = to.searchParams.get('nonce');
  assert.equal((await f.call('/api/auth/google/callback?code=c&state=forged')).status, 400, 'unknown state refused');
  const cb = await f.call('/api/auth/google/callback?code=abc&state=' + to.searchParams.get('state'), { headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(cb.status, 302); assert.equal(cb.headers.get('location'), '/?x=1&login=google');
  assert.match(cb.headers.get('set-cookie'), /^hm_session=[\w-]{40,}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=7776000$/);
  const tokenCall = f.mock.calls.find(c => c.url.hostname === 'oauth2.googleapis.com');
  assert.ok(new URLSearchParams(tokenCall.init.body).get('code_verifier'), 'PKCE verifier sent');
  assert.equal((await f.call('/api/auth/google/callback?code=abc&state=' + to.searchParams.get('state'))).status, 400, 'state is single-use');
  const s = await f.call('/api/auth/session', { headers: { cookie: cookieOf(cb) } }); const body = await s.json();
  assert.equal(s.status, 200); assert.match(body.account.id, /^acct_[0-9a-f-]{36}$/); assert.equal(body.account.provider, 'google');
  assert.equal(body.account.email, 'a@example.com', 'the account owner sees their own email (for display; never sent to analytics)');
  const row = f.store.db.prepare('SELECT * FROM accounts').get(); assert.equal(row.email, 'a@example.com'); assert.equal(row.name, 'Ann');
  assert.ok(!JSON.stringify(f.store.db.prepare('SELECT * FROM sessions').all()).includes(cookieOf(cb).split('=')[1]), 'session token stored only hashed');
  assert.equal((await f.call('/api/auth/session')).status, 401);
});

test('return address must stay on this site', async t => {
  const f = await fixture(t);
  for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example']) {
    const to = new URL((await f.call('/api/auth/kakao/start?return=' + encodeURIComponent(bad))).headers.get('location'));
    const cb = await f.call('/api/auth/kakao/callback?code=c&state=' + to.searchParams.get('state'));
    assert.equal(cb.headers.get('location'), '/?login=kakao');
  }
});

test('app shells: system browser → howmuch://auth one-time code bound to the device → session cookie; Kakao age band', async t => {
  const f = await fixture(t);
  assert.equal((await f.call('/api/auth/kakao/start?client=app&bind=short')).status, 400, 'bind must be a long random value');
  const bind = 'b'.repeat(32);
  const to = new URL((await f.call('/api/auth/kakao/start?client=app&bind=' + bind)).headers.get('location'));
  assert.equal(to.origin + to.pathname, 'https://kauth.kakao.com/oauth/authorize'); assert.equal(to.searchParams.get('client_id'), 'krest');
  const cb = await f.call('/api/auth/kakao/callback?code=k&state=' + to.searchParams.get('state'));
  const back = new URL(cb.headers.get('location')); assert.equal(back.protocol + '//' + back.host, 'howmuch://auth');
  assert.equal(cb.headers.get('set-cookie'), null, 'the system browser gets no session');
  const code = back.searchParams.get('code'); assert.match(code, /^[\w-]{40,}$/);
  assert.equal((await f.jsonCall('/api/auth/exchange', 'POST', { code, bind: 'x'.repeat(32) })).status, 401, 'a code opened on another device fails');
  const to2 = new URL((await f.call('/api/auth/kakao/start?client=app&bind=' + bind)).headers.get('location'));
  const code2 = new URL((await f.call('/api/auth/kakao/callback?code=k&state=' + to2.searchParams.get('state'))).headers.get('location')).searchParams.get('code');
  const ex = await f.jsonCall('/api/auth/exchange', 'POST', { code: code2, bind });
  assert.equal(ex.status, 200); const { account } = await ex.json();
  assert.equal(account.age_band, '30s'); assert.equal(account.age_from_provider, true); assert.match(cookieOf(ex), /^hm_session=/);
  assert.equal((await f.jsonCall('/api/auth/exchange', 'POST', { code: code2, bind })).status, 401, 'one-time');
  // native apps (client=ios|android) start without bind and exchange without it; the page (always with bind) cannot use such a code
  const nativeCode = async () => { const s = new URL((await f.call('/api/auth/kakao/start?client=ios')).headers.get('location')).searchParams.get('state'); return new URL((await f.call('/api/auth/kakao/callback?code=k&state=' + s)).headers.get('location')).searchParams.get('code'); };
  assert.equal((await f.jsonCall('/api/auth/exchange', 'POST', { code: await nativeCode(), bind })).status, 401, 'unbound code refused to a page that binds');
  const nat = await f.jsonCall('/api/auth/exchange', 'POST', { code: await nativeCode() }); assert.equal(nat.status, 200);
  const natBody = await nat.json(); assert.match(natBody.session, /^[\w-]{40,}$/); assert.deepEqual(Object.keys(natBody.account).filter(k => ['id', 'provider', 'age_band', 'job', 'marketing_consent', 'email', 'name'].includes(k)).length, 7);
  assert.equal((await f.call('/api/auth/session', { headers: { authorization: 'Bearer ' + natBody.session } })).status, 200);
  // the provider says no → howmuch://auth?error=cancelled
  const to3 = new URL((await f.call('/api/auth/kakao/start?client=app&bind=' + bind)).headers.get('location'));
  const denied = new URL((await f.call('/api/auth/kakao/callback?error=access_denied&state=' + to3.searchParams.get('state'))).headers.get('location'));
  assert.equal(denied.searchParams.get('error'), 'cancelled');
});

test('Apple web login: form_post callback, ES256 client secret, name from the first sign-in', async t => {
  let nonce = ''; const f = await fixture(t, { over: { nonce: () => nonce } });
  const to = new URL((await f.call('/api/auth/apple/start')).headers.get('location'));
  assert.equal(to.searchParams.get('response_mode'), 'form_post'); nonce = to.searchParams.get('nonce');
  const cb = await f.call('/api/auth/apple/callback', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://appleid.apple.com', 'sec-fetch-site': 'cross-site' },
    body: new URLSearchParams({ code: 'ac', state: to.searchParams.get('state'), user: JSON.stringify({ name: { firstName: 'Jo', lastName: 'Kim' } }) }) });
  assert.equal(cb.status, 302); assert.equal(cb.headers.get('location'), '/?login=apple');
  const secret = new URLSearchParams(f.mock.calls.find(c => c.url.pathname === '/auth/token').init.body).get('client_secret');
  const [h, p, s] = secret.split('.'); const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).kid, 'KEY123'); assert.equal(claims.iss, 'TEAM123'); assert.equal(claims.sub, 'org.example.web'); assert.equal(claims.aud, 'https://appleid.apple.com');
  assert.ok(verify('sha256', Buffer.from(h + '.' + p), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(f.store.db.prepare('SELECT name FROM accounts').get().name, 'Jo Kim');
});

test('native token endpoints: Google / Apple ID tokens (JWKS, aud, exp), Kakao / Naver / Facebook access tokens', async t => {
  const f = await fixture(t);
  const ok = await f.jsonCall('/api/auth/google/token', 'POST', { id_token: idToken({ iss: 'accounts.google.com', aud: 'gios.apps', sub: 'g-2' }) });
  assert.equal(ok.status, 200); const out = await ok.json(); assert.match(out.session, /^[\w-]{40,}$/);
  assert.equal((await f.call('/api/auth/session', { headers: { authorization: 'Bearer ' + out.session } })).status, 200, 'Bearer for native apps');
  for (const bad of [idToken({ iss: 'accounts.google.com', aud: 'someone-else', sub: 'g' }), idToken({ iss: 'https://evil', aud: 'gios.apps', sub: 'g' }),
    idToken({ iss: 'accounts.google.com', aud: 'gios.apps', sub: 'g', exp: Math.floor(Date.now() / 1000) - 3600 }), idToken({ iss: 'accounts.google.com', aud: 'gios.apps', sub: 'g' }, { key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey }),
    'not.a.jwt'])
    assert.equal((await f.jsonCall('/api/auth/google/token', 'POST', { id_token: bad })).status, 401);
  assert.equal((await f.jsonCall('/api/auth/apple/token', 'POST', { id_token: idToken({ iss: 'https://appleid.apple.com', aud: 'org.nomadamas.howmuch', sub: 'apple-2' }) })).status, 200, 'iOS bundle id audience');
  const naver = await (await f.jsonCall('/api/auth/naver/token', 'POST', { authorization_code: 'nc', state: 's' })).json(); assert.equal(naver.account.age_band, '20s');
  assert.equal((await f.jsonCall('/api/auth/naver/token', 'POST', { authorization_code: 'bad' })).status, 401);
  assert.equal((await f.jsonCall('/api/auth/naver/token', 'POST', { access_token: 'naver-access' })).status, 400, 'a raw Naver access token proves no audience: the code is exchanged instead');
  assert.equal((await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'kakao-access' })).status, 200);
  assert.equal((await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'token-of-another-kakao-app' })).status, 401, 'Kakao app id checked');
  assert.equal((await f.jsonCall('/api/auth/facebook/token', 'POST', { access_token: 'fb-access' })).status, 200);
  assert.equal((await f.jsonCall('/api/auth/facebook/token', 'POST', { access_token: 'token-of-another-app' })).status, 401);
  assert.equal((await f.jsonCall('/api/auth/google/token', 'POST', {})).status, 400);
});

test('JWKS keys are cached and refetched on rotation', async () => {
  let n = 0; const now = { t: 1e12 };
  const keyFor = jwksCache({ now: () => now.t, fetchImpl: async () => { n++; return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=60' } }); } });
  const opts = { jwksUrl: 'https://x/keys', issuers: ['i'], audiences: ['a'], keyFor, now: () => now.t };
  const tok = c => { const d = b64({ alg: 'RS256', kid: 'k1' }) + '.' + b64({ iss: 'i', aud: 'a', sub: 's', exp: now.t / 1000 + 60, ...c }); return d + '.' + sign('RSA-SHA256', Buffer.from(d), rsa.privateKey).toString('base64url'); };
  await verifyIdToken(tok(), opts); await verifyIdToken(tok(), opts); assert.equal(n, 1);
  now.t += 61e3; await verifyIdToken(tok(), opts); assert.equal(n, 2, 'expired cache refetched');
  await assert.rejects(verifyIdToken(tok({ nonce: 'other' }), { ...opts, nonce: 'mine' }), /bad_nonce/);
});

test('profile, consent, logout and account deletion', async t => {
  const f = await fixture(t);
  const { session } = await (await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'kakao-access' })).json();
  const auth = { authorization: 'Bearer ' + session };
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { job: 'astronaut' }, auth)).status, 400);
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { job: 'employee' })).status, 401);
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { gender: 'robot' }, auth)).status, 400);
  assert.equal((await (await f.jsonCall('/api/profile', 'PATCH', { gender: 'nonbinary' }, auth)).json()).account.gender, '', 'no consent: gender is not kept');
  assert.equal((await (await f.jsonCall('/api/profile', 'PATCH', { gender: 'nonbinary', marketing_consent: true }, auth)).json()).account.gender, 'nonbinary');
  assert.equal((await (await f.jsonCall('/api/profile', 'PATCH', { gender: '' }, auth)).json()).account.gender, '', 'cleared');
  await f.jsonCall('/api/profile', 'PATCH', { gender: 'female' }, auth);
  assert.equal((await (await f.jsonCall('/api/profile', 'PATCH', { marketing_consent: false }, auth)).json()).account.gender, '', 'consent off clears it');
  await f.jsonCall('/api/profile', 'PATCH', { marketing_consent: false }, auth);
  const p = await (await f.jsonCall('/api/profile', 'PATCH', { job: 'employee', age_band: '50s_plus', marketing_consent: true }, auth)).json();
  assert.equal(p.account.job, 'employee'); assert.equal(p.account.marketing_consent, true); assert.equal(p.account.age_band, '30s', 'the provider\'s age band is kept');
  assert.ok(f.store.db.prepare('SELECT consent_at FROM accounts').get().consent_at > 0);
  const del = await f.call('/api/account', { method: 'DELETE', headers: auth }); assert.equal(del.status, 200); assert.match(del.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await f.call('/api/auth/session', { headers: auth })).status, 401);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM accounts').get().n, 0, 'the row is gone');
  const again = await (await f.jsonCall('/api/auth/naver/token', 'POST', { authorization_code: 'nc' })).json();
  assert.equal((await f.call('/api/auth/logout', { method: 'POST', headers: { authorization: 'Bearer ' + again.session } })).status, 200);
  assert.equal((await f.call('/api/auth/session', { headers: { authorization: 'Bearer ' + again.session } })).status, 401);
});

test('privacy and terms pages (ko / en); the browser gate lets only the provider round trip through', async t => {
  const f = await fixture(t);
  const ko = await f.call('/privacy'); assert.equal(ko.status, 200); assert.match(ko.headers.get('content-type'), /text\/html/);
  const html = await ko.text(); for (const w of ['만 14세', '마케팅', '계정 삭제', '1년']) assert.ok(html.includes(w), w);
  assert.match(await (await f.call('/terms?lang=en')).text(), /Terms of service/);
  assert.match(legalPage('/privacy', 'en', { HOWMUCH_CONTACT_EMAIL: 'privacy@example.org' }), /mailto:privacy@example\.org/);
  assert.equal(legalPage('/nope'), null);
  assert.ok(browserAuthRoute('/api/auth/google/start') && browserAuthRoute('/api/auth/apple/callback'));
  assert.ok(!browserAuthRoute('/api/auth/exchange') && !browserAuthRoute('/api/auth/google/token') && !browserAuthRoute('/api/research'));
});

test('Apple client secret is a valid ES256 JWT', () => {
  const s = appleClientSecret(ENV, 'org.example.web', () => 1e12); const [h, p, sig] = s.split('.');
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'ES256'); assert.equal(JSON.parse(Buffer.from(p, 'base64url')).exp, 1e9 + 300);
  assert.ok(verify('sha256', Buffer.from(h + '.' + p), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('account deletion erases the analytics person when a PostHog personal key is configured (optional)', async t => {
  const calls = [];
  const env = { ...ENV, POSTHOG_PERSONAL_KEY: 'phx_test', POSTHOG_PROJECT_ID: '42', POSTHOG_APP_HOST: 'https://ph.example' };
  const mock = providerMock({
    'https://ph.example/api/projects/42/persons/': (u, init) => { calls.push({ url: u.href, method: init.method || 'GET', auth: init.headers?.authorization }); return new Response(JSON.stringify({ results: [{ id: 'person-uuid' }] }), { headers: { 'content-type': 'application/json' } }); },
    'https://ph.example/api/projects/42/persons/person-uuid/': (u, init) => { calls.push({ url: u.href, method: init.method }); return new Response(null, { status: 204 }); } });
  const store = await authStore(':memory:'), auth = createAuth({ env, store, fetchImpl: mock.fetchImpl, eraseDelayMs: 10 });
  const app = http.createServer(gateway({ research: async () => ({}), auth }).host); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); store.close(); return new Promise(r => app.close(r)); });
  const base = 'http://127.0.0.1:' + app.address().port;
  const { session, account } = await (await fetch(base + '/api/auth/naver/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ authorization_code: 'nc' }) })).json();
  const del = await (await fetch(base + '/api/account', { method: 'DELETE', headers: { authorization: 'Bearer ' + session } })).json();
  assert.equal(del.analytics, 'erase_scheduled');
  await new Promise(r => setTimeout(r, 60));
  assert.equal(calls[0].url, 'https://ph.example/api/projects/42/persons/?distinct_id=' + encodeURIComponent(account.id)); assert.equal(calls[0].auth, 'Bearer phx_test');
  assert.deepEqual(calls[1], { url: 'https://ph.example/api/projects/42/persons/person-uuid/?delete_events=true', method: 'DELETE' });
});

test('Kakao native tokens are refused without KAKAO_APP_ID; malformed request lines never crash the legal pages', async t => {
  const f = await fixture(t, { env: { ...ENV, KAKAO_APP_ID: '' } });
  assert.equal((await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'kakao-access' })).status, 501);
  const { serveLegal } = await import('./legal.mjs'); let wrote = false;
  assert.equal(serveLegal({ method: 'GET', url: '//', headers: {} }, { writeHead: () => { wrote = true; }, end() {} }), false); assert.equal(wrote, false);
  const r = await f.call('/privacy?lang=en'); assert.equal(r.headers.get('vary'), 'accept-language'); assert.match(await r.text(), /href="\/privacy\?lang=ko"/);
});

// ── Apple: refresh token sealed at login, revoked at deletion (docs/ONBOARDING-V2.md §2) ─────────────────────────────────────
const SECRET_ENV = { ...ENV, HOWMUCH_AUTH_SECRET: 'test-secret-'.padEnd(48, 'x') };
const REFRESH = 'r.apple-refresh-PLAINTEXT-0123456789';
const jwtClaims = jwt => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'));
async function appleFixture(t, { env = SECRET_ENV, revoke = () => 200, sub = 'apple-9', file, nonce = () => undefined, onSleep = null } = {}) {
  const { mkdtempSync, rmSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const dir = file ? null : mkdtempSync(join(tmpdir(), 'hm-auth-')); file ||= join(dir, 'auth.sqlite');
  const clock = { t: Date.now() }, now = () => clock.t, sleeps = [], revokes = [], exchanges = [];
  const mock = providerMock({
    'https://appleid.apple.com/auth/token': (u, init, body) => { exchanges.push(body);
      return new Response(JSON.stringify({ access_token: 'a', refresh_token: REFRESH, id_token: idToken({ iss: 'https://appleid.apple.com', aud: body.client_id, sub: body.code === 'other-user' ? 'someone-else' : sub, email: 'z@privaterelay.appleid.com', nonce: nonce() }) }), { headers: { 'content-type': 'application/json' } }); },
    'https://appleid.apple.com/auth/revoke': (u, init, body) => { revokes.push(body); const status = revoke(revokes.length); return new Response(status === 200 ? '' : JSON.stringify({ error: status === 400 ? 'invalid_grant' : 'server_error' }), { status }); },
  });
  const store = await authStore(file, now), auth = createAuth({ env, store, now, fetchImpl: mock.fetchImpl, sleep: async ms => { sleeps.push(ms); if (onSleep) await onSleep(ms); } });
  const app = http.createServer(gateway({ research: async () => ({}), auth }).host); app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); store.close(); if (dir) rmSync(dir, { recursive: true, force: true }); return new Promise(r => app.close(r)); });
  const base = 'http://127.0.0.1:' + app.address().port;
  const jsonCall = (path, method, body, headers = {}) => fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const login = async (body = { id_token: idToken({ iss: 'https://appleid.apple.com', aud: 'org.nomadamas.howmuch', sub }), authorization_code: 'native-code' }) => (await jsonCall('/api/auth/apple/token', 'POST', body)).json();
  const fileBytes = async () => { const { readFileSync, existsSync } = await import('node:fs'); return [file, file + '-wal'].filter(existsSync).map(f => readFileSync(f).toString('latin1')).join(''); };
  return { base, store, auth, mock, clock, sleeps, revokes, exchanges, jsonCall, login, fileBytes, file };
}

test('Apple web login: the authorization code is exchanged and the refresh token is kept only encrypted (AES-256-GCM)', async t => {
  let nonce = ''; const f = await appleFixture(t, { nonce: () => nonce || undefined });
  const start = await fetch(f.base + '/api/auth/apple/start', { redirect: 'manual' }); const to = new URL(start.headers.get('location'));
  nonce = to.searchParams.get('nonce');
  const cb = await fetch(f.base + '/api/auth/apple/callback', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://appleid.apple.com' }, body: new URLSearchParams({ code: 'web-code', state: to.searchParams.get('state') }) });
  assert.equal(cb.status, 302); assert.equal(cb.headers.get('location'), '/?login=apple');
  assert.equal(f.exchanges[0].client_id, 'org.example.web'); assert.equal(f.exchanges[0].grant_type, 'authorization_code');
  const row = f.store.db.prepare('SELECT * FROM apple_tokens').get();
  assert.equal(row.client_id, 'org.example.web', 'stored with the Services ID: revoke must use the same client id');
  assert.match(row.token_enc, /^v1\.[\w-]+$/);
  assert.equal(openToken(tokenKey(SECRET_ENV), row.token_enc, row.client_id), REFRESH, 'decrypts with the key from HOWMUCH_AUTH_SECRET');
  assert.throws(() => openToken(tokenKey({ HOWMUCH_AUTH_SECRET: 'another' }), row.token_enc, row.client_id), 'another secret cannot open it');
  assert.throws(() => openToken(tokenKey(SECRET_ENV), row.token_enc, 'org.nomadamas.howmuch'), 'bound to its client id');
  const everything = JSON.stringify(['accounts', 'apple_tokens', 'sessions', 'pending_revocations'].map(n => f.store.db.prepare('SELECT * FROM ' + n).all()));
  assert.ok(!everything.includes(REFRESH), 'no plaintext refresh token in any row');
  assert.ok(!(await f.fileBytes()).includes(REFRESH), 'no plaintext refresh token in the database file');
});

test('Apple native token: authorization_code alongside id_token is exchanged with the bundle id; a code alone works; a code of another user is refused', async t => {
  const f = await appleFixture(t);
  const out = await f.login(); assert.match(out.session, /^[\w-]{40,}$/);
  const ex = f.exchanges[0]; assert.equal(ex.client_id, 'org.nomadamas.howmuch'); assert.equal(ex.code, 'native-code');
  assert.equal(jwtClaims(ex.client_secret).sub, 'org.nomadamas.howmuch', 'client secret issued for the bundle id');
  const row = f.store.db.prepare('SELECT * FROM apple_tokens').get(); assert.equal(row.client_id, 'org.nomadamas.howmuch');
  assert.equal(openToken(tokenKey(SECRET_ENV), row.token_enc, row.client_id), REFRESH);
  const codeOnly = await f.jsonCall('/api/auth/apple/token', 'POST', { authorization_code: 'just-the-code' }); assert.equal(codeOnly.status, 200);
  assert.equal((await codeOnly.json()).account.id, out.account.id, 'same Apple user, same account');
  const mixed = await f.jsonCall('/api/auth/apple/token', 'POST', { id_token: idToken({ iss: 'https://appleid.apple.com', aud: 'org.nomadamas.howmuch', sub: 'apple-9' }), authorization_code: 'other-user' });
  assert.equal(mixed.status, 401, 'the code must belong to the same Apple user as the identity token');
  assert.equal((await f.jsonCall('/api/auth/apple/token', 'POST', {})).status, 400);
  assert.ok(!(await f.fileBytes()).includes(REFRESH));
});

test('deleting an Apple account revokes the refresh token first (client id, client secret, token, token_type_hint)', async t => {
  const f = await appleFixture(t); const { session } = await f.login();
  const del = await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session });
  assert.equal(del.status, 200); assert.equal((await del.json()).apple_revoke, 'revoked');
  assert.equal(f.revokes.length, 1); const r = f.revokes[0];
  assert.equal(r.client_id, 'org.nomadamas.howmuch'); assert.equal(r.token, REFRESH); assert.equal(r.token_type_hint, 'refresh_token');
  const secret = jwtClaims(r.client_secret); assert.equal(secret.sub, 'org.nomadamas.howmuch'); assert.equal(secret.iss, 'TEAM123'); assert.equal(secret.aud, 'https://appleid.apple.com');
  for (const n of ['accounts', 'apple_tokens', 'pending_revocations', 'sessions']) assert.equal(f.store.db.prepare('SELECT count(*) n FROM ' + n).get().n, 0, n + ' empty');
});

test('Apple revoke is retried with back-off and succeeds', async t => {
  const f = await appleFixture(t, { revoke: n => n < 3 ? 503 : 200 }); const { session } = await f.login();
  const del = await (await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session })).json();
  assert.equal(del.apple_revoke, 'revoked'); assert.equal(f.revokes.length, 3); assert.deepEqual(f.sleeps, [500, 1500]);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM pending_revocations').get().n, 0);
});

test('Apple down at deletion: the account is deleted, only the sealed token waits in pending_revocations, the hourly job revokes it', async t => {
  let appleUp = false; const f = await appleFixture(t, { revoke: () => appleUp ? 200 : 503 }); const { session } = await f.login();
  const del = await (await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session })).json();
  assert.equal(del.deleted, true); assert.equal(del.apple_revoke, 'pending'); assert.equal(f.revokes.length, 3, '3 attempts');
  for (const n of ['accounts', 'apple_tokens', 'sessions']) assert.equal(f.store.db.prepare('SELECT count(*) n FROM ' + n).get().n, 0, n + ' empty');
  const pending = f.store.db.prepare('SELECT * FROM pending_revocations').all();
  assert.equal(pending.length, 1); assert.deepEqual(Object.keys(pending[0]).sort(), ['attempts', 'client_id', 'id', 'next_at', 'token_enc'], 'nothing else about the user');
  assert.equal(pending[0].client_id, 'org.nomadamas.howmuch'); assert.equal(pending[0].attempts, 3); assert.ok(pending[0].next_at > f.clock.t);
  assert.ok(!JSON.stringify(pending).includes(REFRESH)); assert.ok(!(await f.fileBytes()).includes(REFRESH));
  assert.deepEqual(await f.auth.drainRevocations(), { skipped: false, revoked: 0, failed: 0 }, 'not due yet');
  f.clock.t += 3600e3 + 1; assert.deepEqual(await f.auth.drainRevocations(), { skipped: false, revoked: 0, failed: 1 }, 'still down: tried once, rescheduled');
  assert.equal(f.store.db.prepare('SELECT attempts FROM pending_revocations').get().attempts, 4);
  appleUp = true; f.clock.t += 3600e3 + 1;
  assert.deepEqual(await f.auth.drainRevocations(), { skipped: false, revoked: 1, failed: 0 });
  assert.equal(f.revokes.at(-1).token, REFRESH); assert.equal(f.revokes.at(-1).client_id, 'org.nomadamas.howmuch');
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM pending_revocations').get().n, 0, 'revoked → deleted');
  const stop = f.auth.startRevocationJob({ intervalMs: 3600e3 }); assert.equal(typeof stop, 'function'); stop();
});

test('without HOWMUCH_AUTH_SECRET no Apple token is stored and the revocation job does nothing', async t => {
  const { HOWMUCH_AUTH_SECRET, ...env } = SECRET_ENV; void HOWMUCH_AUTH_SECRET;
  const f = await appleFixture(t, { env }); const { session } = await f.login();
  assert.equal(f.exchanges.length, 1, 'the code is still exchanged (verifies the user)');
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM apple_tokens').get().n, 0);
  assert.ok(!(await f.fileBytes()).includes(REFRESH));
  assert.equal(f.auth.startRevocationJob(), null); assert.equal((await f.auth.drainRevocations()).skipped, true);
  const del = await (await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session })).json();
  assert.equal(del.apple_revoke, 'none'); assert.equal(f.revokes.length, 0);
  // and without Apple keys the job is a no-op too
  assert.equal(createAuth({ env: { HOWMUCH_AUTH_SECRET: 'x' }, store: f.store }).startRevocationJob(), null);
});

test('job "other": free text cleaned (no URLs, emails, phone numbers), ≤ 40 chars, kept only while job is other', async t => {
  assert.equal(cleanJobOther('  유튜버   크리에이터 '), '유튜버 크리에이터');
  assert.equal(cleanJobOther('designer me@example.com https://x.example/a www.y.com shop.kr 010-1234-5678 +82 10 1234 5678'), 'designer');
  assert.equal(cleanJobOther('a'.repeat(60)).length, 40); assert.equal(cleanJobOther('3년차 개발자 2024'), '3년차 개발자 2024', 'short numbers stay');
  assert.equal(cleanJobOther(42), '');
  const f = await fixture(t);
  const { session } = await (await f.jsonCall('/api/auth/naver/token', 'POST', { authorization_code: 'nc' })).json(); const auth = { authorization: 'Bearer ' + session };
  let a = (await (await f.jsonCall('/api/profile', 'PATCH', { job: 'other', job_other: ' 웹툰 작가 010 1234 5678 ', marketing_consent: true }, auth)).json()).account;
  assert.equal(a.job, 'other'); assert.equal(a.job_other, '웹툰 작가');
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { job_other: 5 }, auth)).status, 400);
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { job_other: '' }, auth)).json()).account; assert.equal(a.job_other, '', "'' clears");
  await f.jsonCall('/api/profile', 'PATCH', { job_other: '목수' }, auth);
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { job: 'student' }, auth)).json()).account; assert.equal(a.job_other, '');
  assert.equal(f.store.db.prepare('SELECT job_other FROM accounts').get().job_other, null, 'cleared when the job is no longer other');
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { job_other: '목수' }, auth)).json()).account; assert.equal(a.job_other, '', 'ignored unless job is other');
});

test('review fixes: the account is gone before Apple is called (a second DELETE gets 401); permanent refusals and a week of tries drop the token; a code alone checks its nonce', async t => {
  let second = null, f;
  f = await appleFixture(t, { revoke: () => 503, onSleep: async () => { if (!second) second = (await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session })).status; } });
  const { session } = await f.login();
  assert.equal((await (await f.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + session })).json()).apple_revoke, 'pending');
  assert.equal(second, 401, 'deleted at once, in one transaction with queuing the token'); assert.equal(f.store.db.prepare('SELECT count(*) n FROM pending_revocations').get().n, 1, 'queued once');
  // a week of hourly failures → dropped
  f.store.db.prepare('UPDATE pending_revocations SET attempts=167').run(); f.clock.t += 3600e3 + 1;
  await f.auth.drainRevocations(); assert.equal(f.store.db.prepare('SELECT count(*) n FROM pending_revocations').get().n, 0, 'given up after 168 tries');
  // a permanent refusal (invalid_client) at deletion → nothing kept
  const g = await appleFixture(t, { revoke: () => 401 }); const s2 = (await g.login()).session;
  assert.equal((await (await g.jsonCall('/api/account', 'DELETE', undefined, { authorization: 'Bearer ' + s2 })).json()).apple_revoke, 'none');
  assert.equal(g.revokes.length, 1, 'not retried'); assert.equal(g.store.db.prepare('SELECT count(*) n FROM pending_revocations').get().n, 0);
  // authorization_code alone with a nonce: the exchanged id_token must carry it
  const h = await appleFixture(t, { nonce: () => 'someone-elses-nonce' });
  assert.equal((await h.jsonCall('/api/auth/apple/token', 'POST', { authorization_code: 'native-code', nonce: 'mine' })).status, 401);
});

test('answers (job, job_other, age band, gender) are kept on the account only while marketing consent is on; a provider age band stays', async t => {
  const f = await fixture(t);
  const google = await (await f.jsonCall('/api/auth/google/token', 'POST', { id_token: idToken({ iss: 'accounts.google.com', aud: 'gios.apps', sub: 'g-consent' }) })).json();
  const auth = { authorization: 'Bearer ' + google.session };
  let a = (await (await f.jsonCall('/api/profile', 'PATCH', { job: 'other', job_other: '목수', age_band: '30s', gender: 'male' }, auth)).json()).account;
  assert.deepEqual([a.job, a.job_other, a.age_band, a.gender], ['', '', '', ''], 'no consent: nothing kept');
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { job: 'other', job_other: '목수', age_band: '30s', gender: 'male', marketing_consent: true }, auth)).json()).account;
  assert.deepEqual([a.job, a.job_other, a.age_band, a.gender], ['other', '목수', '30s', 'male']);
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { marketing_consent: false }, auth)).json()).account;
  assert.deepEqual([a.job, a.job_other, a.age_band, a.gender], ['', '', '', ''], 'consent off clears every answer');
  const row = f.store.db.prepare("SELECT job, job_other, age_band, gender FROM accounts WHERE provider='google'").get();
  assert.deepEqual({ ...row }, { job: null, job_other: null, age_band: null, gender: null });
  // a provider-supplied age band (Kakao, off by default) is not an answer: it stays
  const kakao = await (await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'kakao-access' })).json();
  const k = { authorization: 'Bearer ' + kakao.session };
  await f.jsonCall('/api/profile', 'PATCH', { job: 'student', marketing_consent: true }, k);
  a = (await (await f.jsonCall('/api/profile', 'PATCH', { marketing_consent: false }, k)).json()).account;
  assert.equal(a.job, ''); assert.equal(a.age_band, '30s');
});

test('"my rules" are kept on the account only while the shopper keeps them there (their own toggle, cleaned, null deletes)', async t => {
  const f = await fixture(t);
  const { session } = await (await f.jsonCall('/api/auth/kakao/token', 'POST', { access_token: 'kakao-access' })).json();
  const auth = { authorization: 'Bearer ' + session };
  assert.equal((await (await f.call('/api/auth/session', { headers: auth })).json()).account.rules, null, 'none by default');
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { rules: ['peanut'] }, auth)).status, 400);
  assert.equal((await f.jsonCall('/api/profile', 'PATCH', { rules: { avoidText: ['x'.repeat(5000)] } }, auth)).status, 400);
  const r = await (await f.jsonCall('/api/profile', 'PATCH', { rules: { avoid: ['peanut', 'nope'], diet: 'vegan', budget: { amount: 30000, currency: 'KRW' } } }, auth)).json();
  assert.deepEqual(r.account.rules.avoid, ['peanut']); assert.equal(r.account.rules.diet, 'vegan'); assert.deepEqual(r.account.rules.budget, { amount: 30000, currency: 'KRW' });
  assert.equal(r.account.marketing_consent, false, 'not tied to marketing consent');
  assert.deepEqual((await (await f.call('/api/auth/session', { headers: auth })).json()).account.rules.avoid, ['peanut']);
  assert.equal((await (await f.jsonCall('/api/profile', 'PATCH', { rules: null }, auth)).json()).account.rules, null, 'turned off: deleted');
  assert.equal(f.store.db.prepare('SELECT rules FROM accounts').get().rules, null);
});
