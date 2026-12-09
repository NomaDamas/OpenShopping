# Architecture & Decision Record: Unified Research Engine, Global/GPS Search & Mobile Thermal Optimization

## 1. Unified Agentic Research Architecture (Generalized)

### Decision: Merge A/B into One Unified "3 Core + Dynamic Specialists" Architecture
- **Rejected alternative 1 (Multi-stage Planner → Subagents → LLM Judge → Escalation)**: Adds serial VLM round trips per scanned item; unacceptable latency when researching up to 4 products concurrently.
- **Rejected alternative 2 (Permanent A/B split between 3-agent Mode A and 1-agent Mode B)**: Maintaining two corroboration regimes adds complexity, and a single agent doing 5 sequential searches can actually be slower than 3 parallel agents settling on the fastest 2 while weakening independent cross-agent identity verification.
- **Adopted design**:
  - **3 Core Parallel Agents (Main Model)**: Domestic retailers, price-comparison sites, and official/cross-check retailers always run in parallel for speed and independent corroboration.
  - **Dynamic Specialist Subagents (Capped at +2, Light Model, 20s Timeout)**: Spawned only when the product, settings, or shopper intent requires them:
    - Cross-country search (`extraRegions`)
    - Overseas direct-buy (`overseas`: Temu, AliExpress, Shein, Amazon Global, eBay)
    - GPS nearby store / local market (`localStoreBeta`, off by default)
    - Shopper intent (`detectSpecialists` from `question`/`intent`: `ingredients`, `used`, `recommend`)
  - **Hard cap**: `3 core + max 2 specialists = 5` agents total to bound tail latency and token cost.

### Aside Patterns Adopted Across All Agents
From static analysis of the local Aside daemon (`websearch` / `webfetch` / subagent profiles):
1. **Human-like pivot**: Agents are instructed never to settle for blocked or thin search snippets; when a listing page hides stock/shipping or blocks access, pivot to another accessible retailer, price-comparison page, or official store and open it.
2. **Transient timeout retry**: `runAgent` retries once on `TimeoutError` (capped to 30s) when the parent request is still active.
3. **Model tiering**: `HOWMUCH_LIGHT_MODEL` (falling back to `VLM_MODEL`) is used for `quickName` and dynamic specialist subagents (`index >= 3`).
4. **No browser/scraper dependency**: Preserves `AGENTS.md` agent-only, zero-scraper architecture and single `VLM_API_KEY` deployment simplicity.

## 2. Three-Layer Verification Gates (`server/agent-research.mjs`)
1. **Gate 1 — Citation Grounding (`citedUrls`)**: When the provider emits `web_search_call` / `annotation` URLs, offers whose URL and root domain never appeared in search/open logs are dropped (blocks hallucinated URLs). Automatically bypassed on proxies that omit citations.
2. **Gate 2 — Page-Verified Priority (`openedUrls` → `pageVerified`)**: Offers whose exact canonical URL was opened via `open_page` are tagged `pageVerified: true` (confidence `0.8` vs `0.6`). When ≥2 corroborated offers are page-verified, they take precedence over snippet-only offers.
3. **Gate 3 — Accessory & Extreme-Low Cut + Delivered Price**:
   - Filters accessory/refill/case/charger traps unless the target product itself is an accessory, plus drops extreme low outliers (`< 35%` of cohort median when ≥3 offers exist).
   - Parses numeric `shipping` (rejecting booleans) so `finalizeMarket()` compares delivered total (`price + shipping`).

## 3. Global, Cross-Country & GPS Local Store Search (Beta)
- **Country-neutral prompts & 25 currencies**: Removed Korea-only hardcoding; arbitrary ISO-2 countries work with ECB FX conversion.
- **Auto (GPS + locale fallback)**: `Permissions-Policy: geolocation=(self)` + offline bounding boxes (`regionFromCoords`) detect the shopper's country without external geocoding APIs.
- **Nearby Store Search (Beta, default OFF)**: Enabled only in `Settings → Advanced`. Uses coarse city-level `locationHint` (~65 km radius with `cos(lat)` scaling; street addresses are never stored or sent; cleared immediately when toggled off).
- **Future extension (500 m specific store + menu lookup)**: Can plug Kakao Local / Google Places API in front of `locationHint` when explicit local-store resolution is desired.

## 4. Mobile Thermal Optimization & Smart Sleep
- **Web (`src/main.jsx`)**: `1280×960 @ 20–24fps` capture, `100ms`/`140ms` tracking intervals, Smart Sleep while modals/detail/settings/pocket (`blindRef`) are active.
- **iOS (`CameraService.swift`, `AppModel+Tracking.swift`, `AppModel+Scanning.swift`)**: `20fps` capture cap (re-applied after `setHighResolution`), `280ms` pick tracking, modal gating without blocking `decideBusy`, and `thermalState >= .serious` backoff.
- **Android (`CameraEngine.kt`)**: `180ms` (~5.5fps) analysis throttle while preserving `1280×960` analysis for label/QR OCR and `1920×1440` `ImageCapture`.

## 5. Two countries everywhere (issue #95; owner decision 2026-12-08)
One resolver, `src/lib/country.js`, feeds every request (`unitBody()` in `src/lib/unit-prefs.js`: research, label, shelf, decide, ask, sellers) and every price on screen.
- **Current country** (where the shopper is): own choice (Settings "쇼핑하는 나라 🇯🇵 일본 ›" — no chip on the camera screen since 2026-12-08 —, onboarding) > coarse location (`regionFromCoords`, refined by the time zone inside the euro area) > the IANA time-zone id (never the UTC offset). Never the IP. A choice is kept until the detected country changes, then asked once ("아직 일본 가격으로 볼까요?"). Shops searched and prices shown in its currency.
- **Residence**: only from a trustworthy signal — iOS shell: App Store storefront (`howmuchCountry` message handler, StoreKit `Storefront.current`) > device region; Android shell (`HowMuchCountry`): device region > SIM country unless SIM ≠ network (travel eSIM) — or the shopper's own choice (Settings "사는 나라 ›", or the one-line question "어느 나라에 사세요?", asked once when the language's region differs from the time zone's country, nothing preselected). Never the phone language (2026-12-08: an en-US iPhone in Seoul on an older shell got the US as its residence and "$ ≈ ₩" prices), never GPS. Without one, the residence is the shopping country itself: nothing converted, nothing "home". A residence stored earlier from a guess (`locale`, or `asked` with the guess preselected) is dropped.
- **Onboarding** "어디서 쇼핑하세요?": preselected from the time zone; Skip → one-line reason → coarse location; declined → time zone, and asked once more at the first scan ("현지 가격을 정확히 찾으려고요"); nothing known at all → a blocking country list.
- **First scan**: immediate with a choice / location; with only the time zone and location allowed, waits at most 1.5 s for coarse GPS.
- **Supported countries** (shop search works today): KR, US, JP, CN, GB, CA, AU, DE, FR. Anywhere else: tag reading, no online search (prices in the local money; the second currency as below).
- **One currency by default; the second currency only on request**: Settings → "다른 통화로도 보기" (off by default; target = the residence's money) shows a smaller "≈ ₩13,500" line under every price (card, detail, label scan, shelf rows, answers). Abroad with a trusted residence in another currency, the first result card asks once per trip country "원화로도 볼까요?" — yes turns the same setting on for that trip; reset back home. "원화로 보여줘" does the same. Never on a guessed residence. Numbers come from the ECB table (`GET /api/fx`, #91's loader), converted in code; the rate date is shown in the detail.
- **Home comparison** on request ("한국이랑 비교해줘", the detail button): the same product researched in the residence country's shops; a price only for the same exact model, direct-import listings kept and labelled "해외직구 (배송비 포함)"; a verdict only at a gap of 10 % or more, with "단순 환율 기준 · 세금/배송비 별도".
- #91's extra countries stay a Settings option next to this.

## 6. Merge decisions (dogfood/merge-main, 2026-12-09; the owner may overrule)
- **Specialist cap vs the 3 extra countries**: what the shopper turned on (up to 3 extra countries, overseas direct-buy, the nearby-store Beta) always runs; automatic intent specialists only fill what is left of 3 core + 2. `HOWMUCH_AGENTS` caps the 3 core agents only.
- **One coarse-location request**: the nearby-store Beta reuses the country resolver's lookup (`src/lib/country.js`, reason first); only the city name is kept and sent, and only while the Beta is on.
- **Gates + verify tier**: #92's three gates run in the core; the engine's verify tier (`verified`, option fields) passes through on top; both raise confidence to 0.8.
- **Intent specialists → criteria (#94, decided 2026-12-09)**: the app sends no `question`/`intent` to research; it sends the
  shopper's **criteria** (`criteria: [{key, value?}]`, read in code from the question by `src/lib/criteria.js`, ko / en / zh).
  Only criteria that need facts research brings wake a specialist: ingredient / origin → `ingredients` (the product's own page,
  printed words in `facts`), used → `used`, rating / reviews / gift / brand / ingredient / origin → `recommend` (alternatives
  that fit better, in `alternatives`). Code-only criteria (가성비, size, budget, free shipping, new) add no agent and no search.
  Every agent's prompt carries the criteria and reports evidence per listing (`rating`, `reviewCount`, `delivery`,
  `deliveryDays`, `sizeText`, `facts`); filters, unit prices and the ranking are code (`rankByCriteria`), the lowest real total
  stays the default. The hosted fast lane is skipped for a criteria search (it only looks for the lowest new price).
- **Used price on an exact model**: used listings only, counted when two agree within 20 % or a page was opened; none →
  the new price with `usedNotFound: true` and the app says it is the new price (never a silent fallback).
