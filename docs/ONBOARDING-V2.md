# Onboarding v2, Apple account deletion, single model request (spec, 2026-12-07)

Owner-approved. Same on web, iOS and Android. Replaces the one-screen onboarding of docs/SEGMENTS-LOGIN.md §3 (the data
collected, consent rules and events stay the same, plus the events below).

## 1. Onboarding v2 (first launch; every page skippable)

A short paged flow. Top right on every page: **Skip** (ends onboarding at once; nothing is asked). Bottom: page dots and
**Next**. Swiping sideways moves between pages. Total ≤ 7 pages; each page readable in ~3 s.

1. **Intro + language** — HowMuch logo, one line: "Point your camera — see the price." / "카메라로 비추면 가격이 보여요." /
   "用相机一照，价格就出来。"; language choice **English · 한국어 · 中文** (default English; picking one switches the whole flow
   at once and is saved as the app language, same setting as Settings → Language).
2–6. **Feature tour** — one feature per page: a short title, one line, and a small looping animation (2–3 s, drawn in the app —
   no video, respects reduce-motion: shows the last frame):
   - **Point and hold** — the + lands on a product, the lock ring fills (1.3 s), a card flies into the dock with the price.
     "Hold the + on a product for a moment — HowMuch finds the price."
   - **Read the label** — the scan frame sweeps a label; the text types out letter by letter; "Model found".
     "Scan the label for the exact model."
   - **Drag to compare** — one card is held, dragged onto another, a comparison table opens (store vs online).
     "Hold a card and drop it on another to compare."
   - **Shelf mode (Beta)** — the view sweeps along a shelf, rows fill the list, the best value gets a star.
     "Sweep a shelf — see every price and the best value."
   - **Just ask** — the mic pulses, "Which is the best value?" types into the ask bar, an answer card appears.
     "Ask by voice or text — it remembers what you saw."
7. **About you** (optional, skippable as a whole and per question):
   - Login: Apple · Google (only configured providers; Naver dropped 2026-12-07) and "Continue without logging in".
   - What do you do? — 학생 · 직장인 · 자영업·상인 · 주부 · 프리랜서 · **기타 (직접 입력)**: choosing Other opens a short text
     field (≤ 40 characters) → `job = "other"`, `job_other = "<text>"`.
   - Age range — always shown (no offered provider gives one).
   - Gender (optional): 남성 · 여성 · 논바이너리 · 응답하지 않음 → `gender` = `male | female | nonbinary | undisclosed`; same consent
     rules as job / age band (docs/SEGMENTS-LOGIN.md §3).
   - Separate, unchecked marketing consent; 14+ notice; privacy / terms links.
   - **Start** button.

Settings → Advanced → "Show the introduction again" replays pages 1–6; "Change my answers" opens page 7 alone.

Events (in addition to SEGMENTS-LOGIN): `onboarding_page {page, index}` when a page is shown, `onboarding_skipped {at_page}`,
`onboarding_completed {pages_seen, language, login_provider, job_answered, age_answered, gender_answered, consent}`, `language_chosen {lang}`.
Person property `job_other` (with consent only, ≤ 40 chars, trimmed, no URLs / emails / phone numbers — strip them).

## 2. Sign in with Apple: account deletion revokes Apple's authorization

- At Apple login (web callback and the native `/api/auth/apple/token`), exchange the `authorization_code` at
  `https://appleid.apple.com/auth/token` (client_id = the Services ID for web, the bundle id for native; client_secret = the
  ES256 JWT) and keep the **refresh token encrypted** (AES-256-GCM, key from `HOWMUCH_AUTH_SECRET`, never logged).
- `DELETE /api/account` for an Apple account calls `https://appleid.apple.com/auth/revoke` (token = refresh token,
  `token_type_hint=refresh_token`) before deleting the row; retry up to 3 times with back-off; if Apple still fails, the
  account is deleted anyway and the encrypted token is kept only in a `pending_revocations` table that a retry job (on
  server start and every hour) drains — then the token is deleted. Nothing else about the user is kept.
- No other provider tokens are stored (Google only verifies identity at login).
- Tests with mocked Apple endpoints: token exchange, revoke on delete, retry and pending drain, no plaintext token at rest.

## 3. One model request per read (half the cost)

Label, ingredients, memory (background) and shelf reads used to send the **same request to the model twice at the same time**
and use whichever answered first — so every read was paid twice. Now: send one request; only if it has not answered within
`HEDGE_MS` (default 3500 ms) send a second, use the first answer, and cancel the other. Applies wherever the engine uses
`Promise.any([ask(), ask()])` (packages/decide). The `llm_call` analytics events show the effect.

## 4. Implementation notes (2026-12-07)

- §1 — `src/Onboarding.jsx` (pages `intro`, `point`, `label`, `compare`, `shelf`, `ask`, `about`; modes `first`, `intro` = Settings
  "Show the introduction again" (pages 1–6, ends with Done, asks nothing), `edit` = "Change my answers"). Scenes are CSS keyframes on
  the app's own pieces (`.crosshair` + lock ring, `.label-frame` corners + `TypeOut`, card styling, `.shelf-row`, `.ask-bar`/`.ask-mic`),
  replayed every 3.6 s by remounting; `prefers-reduced-motion` shows each scene's last frame and the whole text. Swipe, ←/→ keys,
  page dots. A web login returns to the About-you page. `job_other` is cleaned the same way on the client and the server
  (`cleanJobOther`: no emails, URLs, domains, phone numbers; ≤ 40 chars) and sent as a person property only with consent.
  Events: `onboarding_shown`, `onboarding_page {page, index, replay?}`, `language_chosen {lang}`, `onboarding_skipped {at_page}`,
  `onboarding_completed {pages_seen, language, login_provider, job_answered, age_answered, gender_answered, consent}`. Test: `scripts/onboarding-browser.mjs`.
- §2 — `server/auth.mjs`: Apple refresh tokens in `apple_tokens` (AES-256-GCM, key = HKDF-SHA256 of `HOWMUCH_AUTH_SECRET`, client_id
  bound as additional data); `DELETE /api/account` revokes first (3 attempts, 0.5 s / 1.5 s back-off; `invalid_grant` = already
  revoked), else the encrypted token waits in `pending_revocations` and the job in `server/analyze.mjs` start() drains it at start and
  hourly. Response field `apple_revoke`: `revoked | pending | none`. Native iOS should send `authorization_code` with `id_token` to
  `/api/auth/apple/token` (exchanged with client_id `APPLE_BUNDLE_ID`), otherwise nothing can be revoked.
  Env: `HOWMUCH_AUTH_SECRET` (new; long random; without it no token is stored; changing it drops stored tokens), `APPLE_BUNDLE_ID`,
  `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`.
- §3 — hosting `packages/decide/hedge.mjs` `hedged(ask, {ms, signal, max})`: one request, a second only after `HEDGE_MS` (default 3500)
  or at once when the first fails; the loser is aborted. Used by decide's comparison, the decide vision read (`DECIDE_COPIES` = most
  requests per read, default 2), label / ingredients and memory reads. Shelf was already one streamed request.
  `packages/fast` keeps its careful identify check (`FAST_CHECK_COPIES`, default 2; set 1 to halve it).
