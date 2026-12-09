# Segments, onboarding and login (spec, 2026-12-07)

Purpose: learn **who** uses HowMuch and **what** they shop for, so HowMuch can aim its own marketing (SNS content, Meta / Google
ad targeting and creatives). Nothing here changes what the app shows or does — the only visible additions are one short
onboarding screen at first launch, optional login, and two Settings items (consent, account). Same on web, iOS and Android.

## 1. Product categories (open taxonomy, collected by the agent)

- Every researched product, shelf row, memory row and label read gets `category` (top level) and `subcategory` (free text).
- The engine keeps a **category registry** (engine SQLite, HOWMUCH_ENGINE_DB, table `categories(key, ko, en, zh, created_at, uses)`),
  seeded with: `food, drinks, household, beauty, electronics, appliances, fashion, baby, pet, health, sports, other`.
- The model is given the current registry (keys + labels) and must pick one. **When nothing fits, it adds a new top-level
  category** (`new_category: {key, ko, en, zh}`, key = lowercase English, 1–2 words, no brand); the engine validates it
  (not a near-duplicate of an existing key, not a brand / product name), stores it, and every later request sees it.
  `other` is used only when the model cannot tell what the product is.
- The core sanitizers keep `category` / `subcategory`; the apps send them on analytics events (see §4). Not shown in the UI.

## 2. Inferred person properties (no questions; computed on the device, sent as PostHog person properties)

| Property | How |
|---|---|
| `top_category_1`, `top_category_2` | rolling counts of `category` over scans / shelf rows / compares / memory (last 90 days) |
| `place_main` | `mart` \| `convenience` \| `electronics` \| `market` \| `online` \| `other` — counts of the store type the memory / shelf reads report (`store_type` in observe answers) plus "online only" when a card is used without any store price or shelf read |
| `offline_ratio` | share of scans with a store price / shelf read |
| `shopper_type` | `price` \| `ingredients` \| `brand` — share of ingredient scans and questions about ingredients / sugar / additives vs price / value questions vs brand questions |
| `uses_shelf`, `uses_voice`, `uses_compare` | booleans |

Sent only while "Send usage data" is on. Updated at most every 5 minutes (`$set`).

## 3. Onboarding (first launch only; ≤ 10 seconds; skippable)

One screen:
- **Login** (optional): Google · Apple buttons, and "Start without logging in".
- **What do you do?** (single tap, skippable): 학생 · 직장인 · 자영업·상인 · 주부 · 프리랜서 · 기타 (`job`: `student`,
  `employee`, `self_employed`, `homemaker`, `freelancer`, `other`).
- **Age range** — always shown now (no offered provider gives one; the code that hides it for a provider-supplied band is kept): 10대 · 20대 · 30대 · 40대 · 50대+ (`age_band`: `10s` … `50s_plus`).
- **Gender** (optional, single choice): 남성 · 여성 · 논바이너리 · 응답하지 않음 (`gender`: `male`, `female`, `nonbinary`, `undisclosed`).
  Same consent rules as the other answers.
- **Answers and consent** (owner's decision 2026-12-07, same on iOS / Android): job, job_other, age band and gender are person
  properties and saved on the account (`PATCH /api/profile`) only while marketing consent is on; the server clears them on the
  account when consent is or turns off (an age band supplied by a login provider stays); `$unset` when deselected or consent is off.
- **Consent** (separate, optional, unchecked by default): "Use my answers and usage to shape HowMuch's marketing (ads and
  content). Optional — change any time in Settings." (`marketing_consent`).
- Notice line: "HowMuch is for people aged 14 and over." Links: Privacy policy, Terms.

Without consent, `job`, `age_band` and the inferred person properties are not sent; product analytics (if "Send usage data" is
on) continues as today. Settings → Advanced: "Marketing consent" switch, "Change my answers", and (when logged in) "Account":
log out, delete account.

Events: `onboarding_shown`, `onboarding_completed {login_provider, job_answered, age_answered, consent}`,
`onboarding_skipped`, `login_started {provider}`, `login_completed {provider}`, `login_failed {provider, reason}`,
`account_deleted`, `consent_changed {on}`.

## 4. Login

Optional. Providers offered: **Google and Apple** (owner's decision 2026-12-07; Apple is required by App Store rule 4.8 when
other social logins exist). Naver was dropped too, Kakao needs a business registration and Facebook was dropped — their server
code is kept but off (`HOWMUCH_AUTH_PROVIDERS`, default `google,apple`). Instagram is not possible (Meta ended consumer Instagram login).

Server (public core, `server/auth.mjs`, store `node:sqlite` at `HOWMUCH_AUTH_DB`):
- `accounts(id 'acct_<uuid>', provider, provider_user_id, email, name, age_band, job, marketing_consent, consent_at,
  created_at, deleted_at)`, unique (provider, provider_user_id). Sessions: random 32-byte token, stored hashed, 90-day expiry.
- Web: `GET /api/auth/:provider/start?return=…` → provider authorize URL (state + PKCE where supported) →
  `GET|POST /api/auth/:provider/callback` → code exchange → profile → upsert → `Set-Cookie: hm_session` (HttpOnly, Secure,
  SameSite=Lax) → redirect back. In the iPhone / Android **shells** the start URL opens in the system browser session
  (ASWebAuthenticationSession / Custom Tabs — Google refuses embedded web views) and returns through
  `howmuch://auth?code=<one-time code>`, which the page exchanges at `POST /api/auth/exchange` for the session cookie.
- Native apps: provider SDK sign-in → `POST /api/auth/:provider/token {id_token | access_token | authorization_code}` →
  server verifies (Google / Apple: ID token signature via JWKS, audience, expiry; Kakao: `kapi.kakao.com/v2/user/me`;
  Naver: `openapi.naver.com/v1/nid/me`; Facebook: `graph.facebook.com/debug_token` + `/me`) → `{session, account}`; the
  session goes in the Keychain / Keystore and is sent as `Authorization: Bearer`.
- `GET /api/auth/session` → `{account}` or 401; `POST /api/auth/logout`; `PATCH /api/profile {job, age_band,
  marketing_consent}`; `DELETE /api/account` (deletes the account row and sessions immediately; analytics person is
  marked deleted).
- Age from providers: Kakao `age_range`, Naver `age` → `age_band`. Email / name stay on the server only — **never sent to
  PostHog**.
- Credentials from env only: `GOOGLE_CLIENT_ID(_IOS/_ANDROID)`, `GOOGLE_CLIENT_SECRET`, `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`,
  `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `KAKAO_REST_KEY`, `KAKAO_CLIENT_SECRET`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`,
  `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`. A provider without credentials is hidden (`GET /api/auth/providers`).
- The app-only gate lets `/privacy`, `/terms` (plain pages) and the provider callbacks through for browsers.

PostHog: on login the client calls `$identify` with `distinct_id = account id` and `$anon_distinct_id = device id` (anonymous
history joins the person), then `$set {login_provider, age_band, job, marketing_consent}` (job / age / inferred only with
consent). Logout → new anonymous id.

## 5. Segment dashboard (PostHog "Segments")

Breakdowns of unique users and scans: job × category, age band × category, country × category, place × category,
shopper type × category; top products / brands / questions per segment; segment sizes and week-1 retention; onboarding
completion, consent rate, login rate by provider; new categories added over time. Cohorts: one per job, per age band, and
the top job × age × category combinations ("30s employee · food").

## 6. Law and stores

- Privacy policy and terms (ko / en) served at `/privacy` and `/terms`: items (usage events, questions, approximate
  location, job / age band, inferred interests; with login: provider id, email, name), purposes (service, analytics,
  shaping HowMuch's marketing), retention (account until deletion; analytics 1 year), withdrawal (Settings switch),
  deletion (Settings → Account → Delete, or email), 14+.
- Google Lens (2026-12-09, owner: "Lens는 필수"): the product photo goes to **SerpApi → Google Lens** for visual search, uploaded
  with the shopper's own SerpApi key (BYOK, `byok.serpApiKey`; or the service's key) to `https://serpapi.com/image` (at most
  500 KB, link valid 10 minutes) — HowMuch keeps no copy and gives it no public address. Optional fallback, off by default
  (`LENS_PUBLIC_BASE`): the gateway's `lensImageHost` keeps it in memory under a 128-bit token at `/api/lens-image/<token>.jpg`
  and deletes it within 2 minutes (or after 3 reads, or when the research ends). Listed on `/privacy` §4 (SerpApi, LLC →
  Google LLC, USA). The key is used for that request only, never stored or logged.
- Marketing use is a **separate optional consent** (PIPA; online targeted-advertising guideline). No data is shared with ad
  platforms or third parties → not "tracking" (no ATT prompt).
- App Store privacy: add Contact Info (email, name — linked, app functionality / account), Identifiers (user id — linked),
  Other data (job, age band) and Product Interaction for "Developer's Advertising or Marketing" (linked when logged in).
  Account deletion inside the app (rule 5.1.1(v)); Sign in with Apple offered.
- Google Play data safety: personal info (email, name, user id — optional, account management), app activity and in-app
  search for "Advertising or marketing" (optional, user-controlled); data deletion path in the app and on `/privacy`.
- Ready-to-paste App Store privacy and Play data safety answers: §8 below.

## 7. Implementation notes (2026-12-07)

### Where it lives
- Engine (hosted, private): `packages/categories` (registry, `categories` + `category_votes` tables in `HOSTING_DB`; a new key is
  `pending` until a second independent device / request uses it, then `active` + `category_added`; prompts offer the seed + the 40
  most used active keys; at most 300 proposed keys; labels must be short words in their own script; one new key per read),
  wired into `packages/fast` (research identity) and `packages/decide` (observe memory / shelf / label) and the gateway.
- Core: `server/categories.mjs` (seed list, key / store type validators), sanitizers in `server/decide.mjs`, envelope in
  `server/research-contract.mjs`; login `server/auth.mjs`; `/privacy` and `/terms` `server/legal.mjs`; wiring `server/analyze.mjs`.
- App: `src/lib/segments.js` (inferred person properties), `src/lib/account.js` (answers, consent, login, PostHog person),
  `src/Onboarding.jsx`, Settings → Advanced rows in `src/ui.jsx`; analytics `identify` / `setPerson` / `reset` in `src/lib/analytics.js`.
- Shells: `native/ios/Shell/ShellApp.swift` (ASWebAuthenticationSession), `native/android` (Custom Tabs + `howmuch://auth`).
- Tests: `server/auth.test.mjs`, `src/lib/segments.test.mjs`, `scripts/onboarding-browser.mjs`; dashboard `scripts/posthog-dashboards.mjs`.

### Field shapes
- Research result: `identity.category` (registry key), `identity.subcategory` (free text ≤ 60).
- Observe memory: `{aisle, store_type?, items:[{name, key, category, subcategory, …}]}`; shelf: `{aisle, store_type?, people, items:[{…, category, subcategory}]}`;
  label / ingredients: top-level `category`, `subcategory`. `category` is a key (`^[a-z]{2,20}(_[a-z]{2,20})?$`) or `''` — never the aisle.
  `store_type` ∈ mart | convenience | electronics | market | online | other, omitted when unknown.

### Login API (response shapes)
| Request | Response |
|---|---|
| `GET /api/auth/providers` | `{"providers":["google","apple"]}` (offered and configured ones only) |
| `GET /api/auth/:provider/start?return=/path` (web) | 302 to the provider; back at `return` with `?login=<provider>` (or `?error=<reason>&provider=`) and the `hm_session` cookie |
| `GET /api/auth/:provider/start?client=app&bind=<random>` (web page in a shell) · `client=ios|android` (native apps) | 302 to the provider; ends at `howmuch://auth?code=<one-time code>` or `howmuch://auth?error=<reason>` |
| `GET|POST /api/auth/:provider/callback` | provider redirect target (Apple: `form_post`) |
| `POST /api/auth/exchange {code, bind?}` | `{"session","expiresAt","account","provider"}` + `Set-Cookie: hm_session` · 401 `invalid_or_expired` |
| `POST /api/auth/:provider/token` — Google / Apple `{id_token, nonce?, name?}`; Naver `{authorization_code, state}` (exchanged with the client secret: a raw Naver access token proves no audience); Kakao `{access_token}` only with `KAKAO_APP_ID` (else 501); Facebook `{access_token}` (debug_token) | `{"session","expiresAt","account"}` · 401 `verification_failed` |
| `GET /api/auth/session` | `{"account":{…}}` or 401 |
| `POST /api/auth/logout` | `{"ok":true}` (cookie cleared, session deleted) |
| `PATCH /api/profile {job?, age_band?, marketing_consent?}` | `{"account":{…}}` (a provider's age band is not overwritten) |
| `DELETE /api/account` | `{"deleted":true,"analytics":"marked"|"erase_scheduled"}` |

`account` = `{id, provider, age_band, age_from_provider, job, job_other, gender, marketing_consent, email, name, created_at}`. Email and name are
for the owner's own display; the web app drops them on arrival and nothing sends them to PostHog. Google / Apple tokens are checked
against the provider JWKS (cached, refetched on an unknown key at most once a minute), `iss`, `aud`, `exp`, `nonce`; Google uses
PKCE (S256). Sessions: 32 random bytes, stored as SHA-256, 90 days; cookie `hm_session` (HttpOnly, Secure, SameSite=Lax) or
`Authorization: Bearer`. Login CSRF in the shells: the page passes a random `bind` to `start` and must present it at `exchange`, so
a `howmuch://auth?code=` link from someone else's login fails; codes started without `bind` (native apps) are accepted only without it.

Shell bridge (web page ↔ shell): iOS `webkit.messageHandlers.howmuchAuth.postMessage({url})`, Android `HowMuchAuth.start(url)`;
the shell answers with `window.dispatchEvent(new CustomEvent('howmuch-auth',{detail:{code}|{error}}))` (`cancelled`, `failed`), or
loads the app with `?auth_code=` when the page is not loaded.

### Env
Login (all optional; a provider without them is hidden): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CLIENT_ID_IOS`,
`GOOGLE_CLIENT_ID_ANDROID` (extra accepted audiences for native ID tokens), `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
`APPLE_PRIVATE_KEY` (the .p8 contents; `\n` escapes allowed), `APPLE_BUNDLE_ID` (native identity token audience, default
`org.nomadamas.howmuch`), `KAKAO_REST_KEY`, `KAKAO_CLIENT_SECRET`, `KAKAO_APP_ID` (required for Kakao native tokens: app check), `NAVER_CLIENT_ID`,
`NAVER_CLIENT_SECRET`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`. Store: `HOWMUCH_AUTH_DB` (default `.howmuch/auth.sqlite`).
`HOWMUCH_AUTH_ORIGIN` overrides the origin used in redirect URIs (default `https://$HOWMUCH_PUBLIC_HOST`).
Redirect URIs to register at each provider: `https://<public host>/api/auth/<provider>/callback`.
Legal pages: `HOWMUCH_CONTACT_EMAIL` (shown on /privacy and /terms; otherwise the GitHub issues page).
Optional analytics erase on account deletion: `POSTHOG_PERSONAL_KEY` (person write), `POSTHOG_PROJECT_ID`, `POSTHOG_APP_HOST`
(default `https://us.posthog.com`) — the person and its events are deleted 2 minutes after the account; without them the app
marks the person `account_deleted: true` and removes job / age / inferred properties.

## 8. App Store / Google Play answers (ready to paste)

### App Store Connect → App Privacy
"Do you or your third-party partners collect data from this app?" **Yes.** Tracking: **No** (no data is linked with third-party
data for advertising or shared with data brokers; no ATT prompt).

| Data type | Collected | Linked to the user | Used for tracking | Purposes |
|---|---|---|---|---|
| Contact Info → Email Address | Yes (only with login) | Yes | No | App Functionality (account) |
| Contact Info → Name | Yes (only with login) | Yes | No | App Functionality (account) |
| Identifiers → User ID | Yes (only with login) | Yes | No | App Functionality, Analytics |
| Identifiers → Device ID (random app install id) | Yes | No (Yes when logged in) | No | Analytics |
| Usage Data → Product Interaction | Yes (when "Send usage data" is on) | No (Yes when logged in) | No | Analytics, Developer's Advertising or Marketing (only with marketing consent) |
| Search History (questions typed / spoken as text) | Yes | No (Yes when logged in) | No | App Functionality, Analytics |
| Other Data (job, age range, gender, inferred interests) | Yes (only with marketing consent) | No (Yes when logged in) | No | Developer's Advertising or Marketing, Analytics |
| Photos or Videos (camera frames for recognition; the cut-out also to SerpApi / Google Lens for visual search) | Yes, not stored | No | No | App Functionality |
| Coarse Location (country / city from IP) | Yes | No (Yes when logged in) | No | Analytics |

Review notes: "Login is optional (Google, Apple; Sign in with Apple is offered — guideline 4.8). Accounts
can be deleted inside the app: Settings → Advanced → Account → Delete account (guideline 5.1.1(v)). Marketing use of answers is a
separate optional consent, off by default. Privacy policy: https://<public host>/privacy · Terms: https://<public host>/terms.
The app is rated for ages 14+ in its terms; App Store age rating 4+/9+ unchanged (no objectionable content)."

### Google Play Console → Data safety
- Does your app collect or share required user data types? **Yes, collects; does not share** (processors only: PostHog analytics,
  AI model provider, SerpApi / Google Lens (visual search of the product photo), Cloudflare — processing on our behalf is not "sharing").
- Is all data encrypted in transit? **Yes.** Can users request deletion? **Yes** — in the app (Settings → Advanced → Account →
  Delete account) and at `https://<public host>/privacy` (deletion section / contact).

| Category → type | Collected | Optional? | Purposes |
|---|---|---|---|
| Personal info → Email address | Yes | Optional (login) | Account management |
| Personal info → Name | Yes | Optional (login) | Account management |
| Personal info → User IDs | Yes | Optional (login) | Account management, Analytics |
| Personal info → Other info (job, age range, gender) | Yes | Optional (consent) | Advertising or marketing, Analytics |
| App activity → App interactions | Yes | Optional ("Send usage data") | Analytics, Advertising or marketing (with consent) |
| App activity → In-app search history | Yes | Optional ("Send usage data") | App functionality, Analytics, Advertising or marketing (with consent) |
| App activity → Other actions (inferred interests) | Yes | Optional (consent) | Advertising or marketing |
| Location → Approximate location (from IP) | Yes | Optional ("Send usage data") | Analytics |
| Photos and videos → Photos | Yes (processed, not stored: ephemeral) | Required for recognition | App functionality |
| Device or other IDs | Yes | Optional ("Send usage data") | Analytics |

Data deletion URL (Play "Delete account" requirement): `https://<public host>/privacy` (section 5).
