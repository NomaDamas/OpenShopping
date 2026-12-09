# Plan: web app complete + analytics + native release (2026-12-07)

Agreed with the owner in the session of 2026-12-06/07. Each item has an issue; work happens on isolated worktree branches with PRs,
reviewed by `scripts/review-openrouter.mjs` (OpenRouter `google/gemini-4-neon`, reasoning effort high).

## Web app (branch `feat/web-complete`, both repos)

1. **Compare is card-based — no extra lookup.** A comparison uses only what the cards / shelf rows already have. The "quick lookup"
   (an online search by product name during a comparison, meant to fill items that had no online price) is removed: it replaced
   researched card prices with another listing's price and pack size, and shelf / store comparisons never need it. An item with no
   online price shows "—" for online. (The pick answer to a question about the live camera may still look a price up: that object
   was never researched.)
2. **Memory collection works.** The background reader reads a frame whenever the view has settled on something new (colour
   fingerprint of the whole view), at most every 8 s, not while the phone moves / is used / a comparison or sheet is open, not
   while the camera is covered. One row per product (identity key / name). In shelf mode the shelf reader feeds memory (rows
   `from: shelf`) and the background reader rests (no double reads). Verified end-to-end in a browser with changing scenes.
3. **Shelf mode reads real shelves.** Verified with real shelf photos panned through a fake camera against the live server.
4. **Label reading shows the text being read, letter by letter.** While a label / tag is read, the recognised text appears in the
   scan frame character by character (iPhone: on-device text lines at their positions; elsewhere: the read result).
5. **Everything the owner asked for this session is in** (audit of the session transcript; gaps filled).
6. **Analytics (PostHog)** — see `docs/ANALYTICS.md`: usage time, every feature's use per session, categories and queries (raw
   question text and its classification), country, MAU, tokens and cost per session, shopping malls seen and clicked, link clicks,
   errors; dashboards in PostHog. MRR / ARR wait for billing. A setting turns sending off.
7. **Web address is app-only** (done in #60): browsers get a "use the app" page and no API. Native apps send `x-howmuch-client: app`.
   Follow-up: device attestation (App Attest / Play Integrity).
8. Test debt: `scripts/pairing-browser.mjs` assumes a Korean default screen.

## Native apps (branches `native/ios-app`, `native/android-app`)

Parity with everything above and with PRs #59/#60 (scan modes, shelf keyframes, touch = pause, motion-sensor pause, one card per
product, + reads the tag below, memory per product, voice in the app country's language, spoken-command bubble, label scan
animation incl. letter-by-letter text, "Type info", held notices, swipe ≠ draw, compare without extra lookups, app-only header,
analytics events). Run on the iOS Simulator and an Android emulator (screens checked), release builds signed / bundled,
store metadata ready. AR (Beta): better tracking (anchors refined from feature points / planes, pins re-found by look), lower
latency (frames shared without re-encoding where possible).

## Later (not now)

- Affiliate links: discuss later. Bigger idea from the owner: a store platform where merchants register (small businesses,
  traditional markets, later wellness).
