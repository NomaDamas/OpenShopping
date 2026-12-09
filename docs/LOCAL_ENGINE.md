# The engine and where it runs

HowMuch has one engine (`engine/`), open source in this repository. It names the product (Google Lens through SerpApi, else
two readings of the picture), searches prices (three quick searches with the AI provider's hosted `web_search`), checks the
cheapest pages on the shops' own sites (the verify tier), finds more sellers, decides between products, and reads labels and
shelves. It runs in three places with the same code:

| Where | How it starts | Keys | Outside calls |
|---|---|---|---|
| **Phone app** (iPhone / Android) | built into the app: `npm run build:app`, then build the app | the shopper's own, in the phone's Keychain / Keystore | the app's native HTTP bridge |
| **Your PC** | `npm run demo` (web app + API + engine) | `VLM_*` / `SERPAPI_KEY` in the environment, or each shopper's own (BYOK) | Node's `fetch` |
| **A server** | `npm run api` + `npm run agent` | same as the PC | Node's `fetch` |

A plain browser cannot run the engine by itself: SerpApi and shop pages send no CORS headers, so a web page may not read them
(the AI providers — OpenAI, xAI, OpenRouter — do allow it). The web version therefore keeps the split: the page in the browser,
the engine on your PC or server. A static copy of the web app with nothing behind it says so ("run it on your PC or install the
app").

## Layout

```
engine/
  core.mjs            the research core the engine plugs into (server/agent-research.mjs, decide.mjs, src/lib/byok-core.js)
  agent/engine.mjs    createEngine(): research, decide, observe, sellers — portable, one fetch function per kind of call
  agent/server.mjs    the self-hosted agent: createEngine behind server/agent-runtime.mjs createAgentServer, SQLite store
  fast/               Lens, the quick lane, the verify tier (shop pages), bookshops, sellers
  decide/             decide (pick / compare / answer) and observe (label, ingredients, shelf, memory)
  byok/               per-request engines with the shopper's keys
  categories/         static.mjs (portable) and the open registry (index.mjs, SQLite)
  store/              index.mjs: SQLite price cache (6 h), ledger, observations; portable.mjs: the same cache in a Map / IndexedDB
  analytics/          context.mjs (portable, a no-op in the app); index.mjs: PostHog llm_call / api_error (off without a key)
  quota/, gateway/    an optional quota gateway for a public server (signed device tokens, daily limits) — not used by the app
  strategy/           research foci for the gateway's light mode
  platform/           index.mjs (Node: AsyncLocalStorage, DNS) / web.mjs (in-app: no-ops) — the only platform-specific file
server/api-core.mjs   the gateway's request / answer rules without HTTP (shared by server/analyze.mjs and the phone)
src/engine-local/     the phone's engine: api.js (the routes), worker.js (Web Worker), wire.js (the bridge format), host.js
src/lib/engine-client.js   which path a request takes (local / server / none) and apiFetch()
src/lib/native-fetch.js    the shells' bridges (iOS / Android) and the browser fallback
```

`engine/platform/index.mjs` is the only file with Node imports the portable engine needs; the Vite build (`vite.config.js`) puts
`engine/platform/web.mjs` in its place for the app. SQLite (`engine/store/index.mjs`, `engine/categories/index.mjs`), the quota
gateway and PostHog analytics are server-only and never bundled. `node:crypto` uses were replaced by WebCrypto
(`globalThis.crypto`, the same in Node 22 and the app).

## Self-hosting (`npm run demo`, `npm run agent`)

`server/agent-runtime.mjs` starts the engine in-process (`engine/agent/server.mjs`): the same `/agent/research`, `/agent/decide`,
`/agent/observe`, `/agent/sellers` routes as before, plus SAM's `/agent/segment` and `/agent/track`. `server/analyze.mjs` (the web
gateway) is unchanged in behaviour and calls it as before.

- Keys: `VLM_API_KEY`, `VLM_BASE_URL`, `VLM_MODEL` (and optionally `SERPAPI_KEY` for Lens) in the environment, used for requests
  without `byok`; a request's own keys (BYOK) always replace them for that request. Without either, model requests answer
  `401 {"error":"byok_required"}` and the app shows "connect your keys". `FAST_MODEL` (the quick readings and searches) defaults
  to `VLM_MODEL`.
- Cache, ledger and category registry: one SQLite file, `HOWMUCH_ENGINE_DB` (default `.howmuch/engine.sqlite`); the same
  product in the same market is reused for `HOWMUCH_CACHE_TTL_MS` (default 6 h).
- Analytics: off. `POSTHOG_PROJECT_KEY` + `POSTHOG_HOST` turn on server-side `llm_call` / `api_error` events (model, tokens, cost —
  never keys, images or names). The web app sends nothing either without `VITE_POSTHOG_KEY`.
- `HOWMUCH_ENGINE=core` runs only the core's own agents (no Lens, fast lane or verify tier).
- Node 22.13 or later (`node:sqlite`).

## In the app

The store builds (iOS Release, Android release) open the hosted beta, `https://how-much.jinminseong.com`, by default
(`HowMuchHostedURL` / `BuildConfig.HOSTED_URL`; see [STORE_LISTING.md](STORE_LISTING.md)); there the shopper's model key on the
phone still runs this engine through the bridge ("an app pointed at a server" below), and the server-address dialog's "앱 안에서
실행" switches to the bundled copy. Dev builds leave the hosted URL empty, and the iPhone and Android shells show the web app built into them (`npm run build:app` copies the build to
`native/ios/Shell/web/` and `native/android/app/src/main/assets/web/`; both are git-ignored):

- iOS: `howmuch-app://localhost/` (`native/ios/Shell/NativeFetch.swift`, `BundledApp`: a `WKURLSchemeHandler` serving only that folder).
- Android: `https://appassets.androidplatform.net/` (`MainActivity.shouldInterceptRequest`, files from `assets/web` only).

The bundled page has `connect-src 'self'` (plus PostHog when analytics are configured): it cannot reach the internet itself.
The engine runs in a Web Worker (`src/engine-local/worker.js`) so the camera never waits on it; the worker's every outside call —
the AI provider's `/responses` (with `web_search`), SerpApi's Lens upload and search, the shops' product pages, the ECB rates — is
handed to the page and sent through the shell's bridge:

- iOS: `window.webkit.messageHandlers.howmuchFetch` (`WKScriptMessageHandlerWithReply` → `URLSession`).
- Android: `window.HowMuchFetch.send(json)` → `window.__howmuchFetchReply(json)` (`@JavascriptInterface` → `HttpURLConnection`).

Both bridges: answer only the app's own page (iOS: main frame and the page's whole origin; Android: while the app's own page is
shown, the same check as the key vault); accept only `https` to a public host name (no IP literal, no `localhost` / `.local` /
`.internal` / `.lan`, port 443, no credentials, and the name must not resolve to a private, loopback, link-local, CGNAT or ULA
address); never follow a redirect (the page follows up to three, re-checking each host and dropping `authorization` / `cookie` on
another host); keep no cookies or cache; cut a body at 6 MB (requests at 8 MB); time out at 150 s; return
`{status, headers (content-type, location, cf-mitigated, retry-after, set-cookie), body (base64), url}`; log nothing. The
shopper's keys travel only inside the request headers / body to their own provider (the model key to the AI provider, the
SerpApi key to SerpApi) and live in memory for that request only.

Answers keep the server's contract (`server/api-core.mjs`, `research-contract.mjs`): the same ndjson phases for research
(`identifying` → `researching` with the name → `progress` / `preliminary` → `result`, or `reused` first when the product was
verified in the last 6 h), sellers in batches, decide phases. The same-product cache lives in IndexedDB
(`engine/store/portable.mjs` + `src/engine-local/idb-cache.js`): answers only, never keys or pictures.

Segmentation (SAM) needs a GPU and stays on a PC. In the app a tap uses the phone's own cut-out (iOS Lift) or, without it, the box
around the tap / the drawing / the +. Live tracking (`/agent/track`) is off in the app. Android could use ML Kit subject
segmentation for a real cut-out (not built).

## Which path a request takes (`src/lib/engine-client.js`)

| Page | Path |
|---|---|
| iPhone / Android app showing its bundled web app | local (the phone's engine) |
| an app pointed at a PC / server, with the shopper's model key on the phone | local |
| an app pointed at a PC / server, without a model key | server |
| a browser on `npm run demo` / your server | server |
| a static copy of the web app (no `/api` behind it, or built with `VITE_HOWMUCH_STATIC=1`) | none: "run it on your PC or install the app" |

Force it for testing with `?engine=local`, `?engine=server` or `?engine=auto` in the address (remembered), or in
**Settings → My API keys → Price engine**. Forcing `local` in a plain browser works for the AI provider calls only.

## Tests

- `npm test` — core and engine unit tests, including `src/engine-local/api.test.mjs` (a scan through the bridge format: the name,
  then a price the shop's own page confirmed; keys only to their own hosts) and `wire.test.mjs` (what crosses the bridge).
- `npm run smoke:local-engine` — Chromium with a stand-in iOS bridge (`scripts/fixtures/outside-stub.js`): the engine runs in a
  Web Worker, the card shows the name then the verified price, no request reaches `/api/research` or the segmenter;
  `?engine=server` forces the server; a static copy shows the "no engine" notice.
- iOS: `xcodebuild -project native/ios/HowMuchAR.xcodeproj -scheme HowMuch -configuration Release -sdk iphoneos -destination generic/platform=iOS -derivedDataPath .howmuch/ios-build CODE_SIGNING_ALLOWED=NO build`
  (after `npm run build:app`; `xcodegen generate` in `native/ios` after changing `project.yml`).
