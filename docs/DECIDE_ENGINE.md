# Decision & Comparison Engine (`engine/decide`)

This document covers the decide engine built by `engine/agent/engine.mjs` via `createDecideEngine({ core })` (the self-hosted agent and the phone's in-app engine alike): prompt tuning, hedging strategy, model selection and grounded search enrichment.

## Two-Stage Streaming Pipeline

### Path A: Explicit 2-Item Comparison (`compareIds: [leftId, rightId]`)
1. Emits `{ phase: 'comparing' }`.
2. Computes deterministic price / unit-price comparison via `core.buildBasicCompare(left, right)` and streams `{ phase: 'picked', decision: { ...initial, enriching: true } }` in `< 100 ms`.
3. In parallel:
   - Enriches either side missing `onlinePrice` or `sizeText` using grounded Korean web searches (`danawa/enuri` + Korean malls, `engine/fast` source/quote rules, skipping search/category URLs when product URLs exist).
   - If the shopper asked a qualitative question, runs a concise comparison call without inventing unsupported claims.
4. Recomputes deterministic unit prices and streams final `{ result }`.

### Path B: Live Shelf / Scene Decision (`frameDataUrl` + `question` + `history`)
1. Emits `{ phase: 'scanning' }`.
2. Sends hedged parallel high-detail vision requests (`DECIDE_VISION_MODEL` / `VLM_MODEL`, default `gpt-6.1-terra`, `reasoning: { effort: 'none' }`, `DECIDE_COPIES=2`) over `/responses` with a 1024px frame so shelf price tags remain legible.
   - Detects comparison intent against `history` (Korean/English keywords like `아까`, `방금`, `비교`, `compare`, `earlier`) and outputs `mode: "compare"` referencing the earlier item's `id`.
   - Otherwise outputs `mode: "pick"` with ONE winner, up to 2 runner-up alternatives, `scannedCount`, and tight normalized `{x, y, width, height}` boxes around one unit.
   - Never invents unread prices or weights; returns `mode: "none"` or an explicit `caveat` when unreadable.
3. Immediately emits `{ phase: 'picked', decision: { ...first, enriching: true } }` (~3–5 s typical) so the client highlights the target right away.
4. Emits `{ phase: 'enriching' }` and runs parallel grounded Korean price searches (`lookupOnline`, 5.5 s cap) on the picked product (and runner-up #1 if shelf size was unreadable) to attach:
   - Grounded `onlinePrice`, `onlineUrl`, `onlineMerchant`
   - Pack size extracted from verified listing titles when unreadable on the shelf, followed by deterministic `core.calcUnitPrice(...)` (avoiding currency mixing when shelf tags are non-KRW).
5. Streams final `{ result }` with `enriching: false`.

## Deployment
- `deploy/gajet/run.sh` exposes `HOWMUCH_AGENT_ROUTES=research,decide` on local port `18791`.
- The public gateway (`server/analyze.mjs`) derives `DECIDE_AGENT_ENDPOINT` automatically from `RESEARCH_AGENT_ENDPOINT` (`/agent/research` → `/agent/decide`).

## Units, currency and verdict ownership (2026-12-04)

- Requests may carry `region`, `currency`, `unitSystem` (from the app's Settings → 국가/지역 · 단위). `core.unitOptsFrom(body)` normalizes them; when absent they are derived from `locale`.
- `enrichCandidate(cand, signal, uo)` labels unit prices in the shopper's currency and units. The online lookup is Korean-market KRW, so a unit price is computed from the online price only in KRW and never mixed with a foreign store price.
- `buildMultiCompare(items, question, isKo, uo)` compares on price per base unit (g / ml / piece) with one shared display unit; `parsePreferredUnit(question)` honors "1oz당", "파운드로", "per fl oz".
- Verdict ownership: for price / unit / bundle questions the deterministic verdict stands; `qualitativeCompare` only adds origin / grade rows and is told to name products (never "A/B") and do no arithmetic. Two fresh items dragged together with no question get origin / grade rows automatically.

## Market by country, quality rows, verdict wording (2026-12-04, second pass)

- `MARKET_DOMAINS` (fast lane) holds each market's compare / mall / decide domains and the storefronts to reject; `core.marketFor(body)` picks the market from `region` (Settings) or the locale. The identify prompt, search words, price validation (`groundedOffers(data, market)`: decimals for USD etc., rejects other currencies' marks and foreign stores) and `lookupOnline(name, signal, market)` all follow it. Online prices carry `onlineCurrency`.
- `qualitativeCompare(items, question)` handles 2..5 items, is sent twice (first parsable answer wins, `DECIDE_QUAL_MS`, default 9000 ms), returns a quality `tradeoff`, and `mergeQuality` fills "—" cells of sticker-read origin / grade rows instead of adding duplicates. Its verdict replaces the computed one only for non-price questions.
- The deterministic verdict (core `buildMultiCompare`) is phrased in the winner's actual pack size ("단품 할인 120g이 같은 양의 행사 2+1보다 200원 싸요"), with `detail` (per-unit gap), `tradeoff` and `note` (weight vs volume) as separate small fields.

## Criteria, routing, label / ingredients, Google lead, China (2026-12-04, fourth and fifth passes)

- **Criteria on every comparison.** `qualitativeCompare` asks the vision model for the 2–4 criteria that matter for the products at hand (meat: origin / grade / cut; toothpaste: fluoride / function / flavour; phones: storage / chip). The price table is streamed first (`enriching: true`), the rows follow. Rows carry `scan: "label" | "ingredients" | ""` when a value would be printed on the package. Trade-offs are kept only when concrete; vague ones are dropped by prompt and by a filter.
- **Routing while a table is open.** `body.openCompareIds` + a question → `routeCompare` (one short call, `DECIDE_ROUTE_MS`, default 4.5 s): `criterion` re-runs the same items with the question (its criterion first), `items` compares the ids the model picked from the history, `other` falls through to the shelf path. Without a model the same items are re-run when the question looks like a comparison.
- **Price basis.** `body.priceBasis` (`store` | `online`) and `body.basisById` reach the core's `buildMultiCompare` through `unitOptsFrom`. `body.criteriaRows` reuses the rows already on screen when only the basis changed (no second model call).
- **Label / ingredients.** Observe `mode: "label"` also returns `ingredients`, `nutrition` and `ingredientsNeeded`; `mode: "ingredients"` reads the ingredients / nutrition panel. Items' ingredients and nutrition are passed to the criteria prompt.
- **Google lead (Beta, opt-in).** With `imageSearch: true`, the fast lane runs Google Vision web detection (server key or the shopper's own `googleKey`, shape-checked, used once, never stored or logged) for at most 2.5 s and gives its best guess to the naming step as untrusted text.
- **China.** `CN` market (CNY; JD, Tmall, Taobao, Pinduoduo, Suning; SMZDM / Manmanbuy for comparison). A bare `¥` is accepted only in the JPY and CNY markets. Prompts use Simplified Chinese for `zh` locales. History accepted per request: 20 items.
