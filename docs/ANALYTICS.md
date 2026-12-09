# Analytics (PostHog)

One event schema for the web app (inside the iPhone / Android shells) and the native apps. Server-side events carry the model
cost. No photos, no audio, no session recording (other shoppers are on camera). A setting ("Send usage data", on by default)
turns client events off.

## Identity and common properties

- `distinct_id`: an anonymous random id per install (localStorage `howmuch-device-id`; native: stored in app storage). Sent to the
  server as header `x-howmuch-device` so server events join the same person.
- Every event: `platform` (`ios_shell` | `android_shell` | `ios_native` | `android_native` | `web`), `app_version`, `lang`,
  `region` (app country), `scan_mode`, `session_id` (new after 30 min in the background). Country also comes from PostHog GeoIP.

## Client events

| Event | Properties | Answers |
|---|---|---|
| `app_opened` | `cold`; the channel: `utm_source`, `utm_medium`, `utm_campaign` (from the address, kept for the session — every event of the session carries them), `referrer_host` (host only); `$set_once` `first_seen` (+ `first_utm_*`, `first_referrer_host`) | sessions, MAU / DAU, channels |
| `scan_completed` | `product_key` (a hash of the product's name — never the name), `trial` (the free trial, no own keys), `category` | the experiment: people who scanned, a 2nd different product |
| `experiment_limit` | `kind` (`device_day` \| `device_total` \| `daily` \| `total` \| `ended`), `via` (`scan` \| `sellers` \| `label` \| `decide`) | free-trial limit screens |
| `paywall_view` / `paywall_click` | `price` (4900) | the fake door "월 4,900원으로 계속 쓰기" on the device_total screen |
| `waitlist_view` / `waitlist_submitted` | `source` (the screen), `wantsPaid` — **never the email** (it goes to the server's own file only, server/waitlist.mjs) | launch waitlist |
| `app_heartbeat` | every 30 s while visible: `seconds` | usage time per session |
| `app_backgrounded` | `session_seconds` | usage time |
| `feature_used` | `feature` (see list), `trigger` | each feature's use per session |
| `scan_started` | `trigger` (`auto` \| `tap` \| `draw`), `mode` | scans |
| `scan_discarded` | `after_ms`, `trigger` — a card removed within 10 s of an automatic scan | misfire rate |
| `card_merged` | `by` (`key` \| `name` \| `photo+name`) | duplicate rate |
| `research_completed` | `category`, `brand`, `product`, `product_key`, `label_text` (the label's printed name was sent), `pricing_mode`, `offers`, `merchants` (domains), `latency_ms`, `status`, `current_region`, `residence_region`, `converted` (the shopper's two countries, src/lib/country.js); from the engine's verify tier (product pages opened when the quick search looked doubtful): `verify_ran`, `verify_reason` (`few` \| `size` \| `spread`), `verify_pages`, `verify_confirmed`, `verify_corrected`, `verify_dropped`, `verify_unsure`, `verify_failed`, `verify_ms`, `verify_hops`, `bookshop_tried`, `bookshop_hits`, `bookshop_ms`, `search_retries`, `search_retry_found` (deep search); from Google Lens as the identifier (engine `packages/fast/lens.mjs`): `lens_ran`, `lens_named` (Lens's name was the identity: no identify model call), `lens_ms`, `lens_via` (`upload` \| `image_id` \| `url`), `lens_fallback_reason` (`no_key` \| `typed` \| `off` \| `no_image` \| `timeout` \| `upload` \| `http` \| `error` \| `empty` \| `not_product` \| `conflict`), `lens_conflict` (`printed`: the phone's print replaced Lens's size / generation; `checked`: one quick model look decided; `unresolved`), `lens_candidates` (Lens's priced matches kept after filtering), `lens_verified` (confirmed on the shop's own page), `lens_pages`; shelf price tags of a + scan (src/lib/price-tag.js, measured in the app, so the server path and the in-app engine alike): `name_ms` / `first_price_ms` (from the capture), `lens_bytes`, `lens_union` (Lens got the product with its tag), `lens_q` (with the tag's words as its text query), `tag_source` (`device` \| `server` \| `none`), `tag_count`, `tag_matched`, `tag_ms`, `store_price_shown`, `name_corrected_by_tag`; `criteria` (the conditions the search carried, #94), `via: criteria` (a card searched again with its criteria), `alternatives` (other products that fit better), `used_not_found` (a used price was asked for and none found) | categories / products, malls that appear |
| `research_failed` | `reason`, `latency_ms` | bugs |
| `country_detected` | `current`, `source` (`manual` \| `gps` \| `tz`), `residence`, `residence_source` (`storefront` \| `device` \| `sim` \| `asked` \| `manual` \| `current` — none set: the shopping country; `locale` no longer exists) — once per (current, residence) pair; country codes only | where people shop, travellers |
| `travel_conversion` | `answer` (`yes` \| `no` \| `voice`) — the once-per-trip "원화로도 볼까요?" or a spoken request | conversion use |
| `compare_home_requested` | `current`, `residence`, `via` (`voice` \| `button`) | home-price comparisons |
| `cart_add` | `source` (`card` \| `detail` \| `voice` \| `text`), `shop` (the picked seller's host), `price` (unit), `currency`, `has_option` — one per line added (src/lib/cart.js `cartAddEvent`, issue #101) | money funnel: added to cart; cart use, where adding starts |
| `cart_open` | `via` (`button` \| `voice` \| `text`), `lines` (open lines) | cart use |
| `checkout_start` | `items` (pieces), `lines`, `shops` (count), `shop_list` (hosts), `total` + `currency` (one currency; else `totals` per currency), `shipping_unknown` — "구매하러 가기" tapped | money funnel: checkout start |
| `price_changed_at_checkout` | `changes`, `kinds` (`price`,`shipping`,`stock`,`option`), `lines` (lines checked again: older than 30 min) | how often a cart price is stale |
| `checkout_shop_open` | `shop`, `domain`, `total` (that shop's items + shipping), `currency`, `lines`, `items`, `shipping_known` — once per shop per checkout, a shop's product page opened (was `checkout_shop_opened` before 0.2.0 build 202612091) | money funnel: shop opened (hand-off) |
| `purchase_marked` | `shop`, `total` (that shop's items + shipping), `currency`, `lines`, `items`, `shipping_known`, `opened` (its page was opened in this checkout) — "구매함" tapped for a shop | money funnel: marked purchased |
| `question_asked` | `text` (raw question; empty for `rules` — allergies / diet are health information), `classification` (`compare` \| `pick` \| `criterion` \| `command` \| `site` \| `units` \| `rules` \| `memory` \| `other`), `input` (`voice` \| `text` \| `chip`), `mode`, `criteria` (the shopper's conditions read from the question, #94: e.g. `rating`, `ingredient:no_sugar`, `budget`; empty when none) | queries and what people ask |
| `rules_set` | `kinds` (`allergy`, `diet`, `skin`, `budget` — which kinds are set, never the ingredients), `via` (`settings` \| `voice` \| `text`) — "내 규칙" changed (src/lib/rules-store.js) | rules adoption |
| `verdict_shown` | `verdict` (`caution` \| `overpriced` \| `cheaper` \| `pass`), `rule_kinds`, `surface` (`card` \| `detail` \| `shelf`) — once per item, verdict and place | how often rules / store-vs-online decide |
| `decision_shown` | `mode` (`compare` \| `pick` \| `answer`), `items`, `basis`, `latency_ms` | |
| `shelf_read` | `items`, `priced`, `latency_ms`, `aisle`, `tiles_failed`; timing: `shelf_first_tag_ms` (the engine's first priced tag line), `shelf_all_tags_ms` (the keyframe read to the list), `shelf_session_first_tag_ms` (from entering shelf mode), `shelf_streamed` | shelf mode use / quality |
| `shelf_diag` | every 5 s in shelf mode, at its end and on an error (`reason`): ticks skipped per cause (`hidden`, `blind`, `hands`, `view`, `no_capture`, `motion`, `phone_moving`, `settling`, `not_sharp`, `in_flight`, `dup_scene`, `shakes_ignored`), `keyframes`, `reads_ok` / `reads_failed` / `reads_dropped`, `tiles_sent` / `tiles_cached` / `tiles_failed`, `ocr_null`, `error`, `motion_p50` / `motion_p90` (area-averaged image motion, gate 9), `motion_old_p50` (the former direct 16×12 measure), `rot_p50` / `rot_p90` (°/s), `lin_p90` (m/s²), `video`, `frame`, `ocr`, `motion_sensor`, `zoom` | why shelf mode reads or not |
| `label_read` | `purpose` (`label` \| `ingredients`), `found`, `latency_ms` | |
| `link_clicked` | `merchant`, `domain`, `rank`, `price`, `currency`, `vs_lowest` (ratio), `source` (`results` \| `sellers` \| `compare` \| `home_compare`) | link clicks, malls people go to |
| `voice_session` | `seconds`, `sentences`, `locale`, `end_reason` (user_stop / no_speech / error / native_idle / cancel / final), `error`, `partials`, `resets` (iOS transcript restarts after a pause), iOS: `ios_buffers`, `ios_rms_max`, `ios_restarts`, `ios_task_error`, `ios_start_error`, `ios_vp`, `ios_context` | voice use, why a session ended |
| `memory_read` | `items`, `merged` | memory collection |
| `error` | `where`, `message` | bugs |

`feature`: `snap_auto`, `snap_tap`, `snap_draw`, `mode_switch`, `shelf_mode`, `compare_drag`, `compare_ask`, `ask_text`,
`ask_voice`, `ask_chip`, `label_scan`, `ingredients_scan`, `type_info`, `detail_open`, `sellers_open`, `results_toggle`,
`settings_open`, `ar_mode`, `glasses_mode`, `shake_pause`, `memory_open`, `basis_switch`, `country_change` (`country`), `residence_change` (`country`, `same` = none: the shopping country), `second_currency_on`, `second_currency_off` (Settings → "다른 통화로도 보기"), `rules_sync_on`, `rules_sync_off` (내 규칙 → "내 계정에도 저장").

## Server events (the engine, self-hosted)

| Event | Properties |
|---|---|
| `llm_call` | `feature` (`research` \| `decide` \| `observe_label` \| `observe_shelf` \| `observe_memory` \| `sellers` \| …), `model`, `input_tokens`, `output_tokens`, `cost_usd`, `web_searches` (hosted web searches the call ran), `keys` (`server` \| `byok`: whose key paid), `latency_ms`, `ok`; when not ok: `error` (`timeout` \| `http_<status>` \| `network` \| `cancelled`) and `cancelled: true` for a call the engine stopped itself (a hedged duplicate that lost, a search no longer needed once the answer was settled) — **failure rate = ok false and not cancelled** |
| `api_error` | `route`, `status`, `reason` |

`cost_usd` uses the price table in the engine's env (`MODEL_PRICES_JSON`, $ per million input / output tokens).

## Dashboards (PostHog)

1. **Usage** — DAU / WAU / MAU, sessions, median session length, retention (week 1 / 4).
2. **Features** — feature_used by feature, per session; scan triggers; shelf / voice / compare use.
3. **Demand** — top categories, brands, products; top question texts and classifications; countries.
4. **Shops** — malls appearing in results, malls clicked, click-through (link_clicked / research_completed).
5. **Cost & quality** — cost per session and per user (from `llm_call`), tokens by feature, research failure rate, misfire rate
   (scan_discarded / scan_started), duplicate merges, errors.
6. **Segments** — see below.
MRR / ARR: no billing yet; a placeholder tile until payments exist.

## Segments (docs/SEGMENTS-LOGIN.md)

- **Events:** `onboarding_shown`, `onboarding_completed {login_provider, job_answered, age_answered, consent}`,
  `onboarding_skipped`, `login_started {provider}`, `login_completed {provider}`, `login_failed {provider, reason}`,
  `account_deleted`, `consent_changed {on}`; engine: `category_added {key, ko, en, zh}`. `category` (registry key) and
  `subcategory` are added to `research_completed`, `shelf_read`, `memory_read`, `label_read`, `decision_shown` and
  `question_asked` (the open card's); `shelf_read` / `memory_read` also carry `store_type`.
- **Person properties** (`$set`; only with marketing consent, except `login_provider` and `marketing_consent`): `job`,
  `age_band`, `marketing_consent`, `login_provider`, `top_category_1`, `top_category_2`, `place_main`, `offline_ratio`,
  `shopper_type`, `uses_shelf`, `uses_voice`, `uses_compare`. Country: PostHog GeoIP (`$geoip_country_code`; engine events
  are left out of segment counts).
- **Dashboard "HowMuch · Segments"**: segment sizes (persons and 30-day active users per job / age band / country / place /
  shopper type, login provider, consent); users and scans by job / age band / country / place / shopper type × category
  (tables and charts); top products, brands and questions per segment; weekly retention by job and age band and a week-1
  retention table per segment; onboarding funnel and weekly completion / skip / answer rates; consent rate; login by provider
  (started / completed / failed, failures by reason); interests (`top_category_1`), reads by store type; new categories
  (`category_added` by week, categories added, first time each category appears in scans, top subcategories).
- **Cohorts** (one per job, per age band, and the top age × job × category combinations, e.g. "30s employee · food") are
  defined in the script and created only with `--cohorts` (needs `cohort:read` / `cohort:write` on the personal key).

## Implementation

- Web app: `src/lib/analytics.js` (no SDK; PostHog HTTP batch API, flush every 5 s and on hide via `sendBeacon`). Built with
  `VITE_POSTHOG_KEY` (project key) and `VITE_POSTHOG_HOST` (e.g. `https://us.i.posthog.com`); without them it does nothing
  (tests, local builds). The setting appears in Settings → Advanced only when a key is built in. The device header
  `x-howmuch-device` is added in one place (a `window.fetch` wrapper for same-origin requests), only while sending is on.
- The page CSP allows `https://*.posthog.com` in `connect-src` (`HOWMUCH_ANALYTICS_ORIGIN` adds another origin, e.g. a proxy).
- Core gateway (`server/analyze.mjs`) forwards `x-howmuch-device` on every engine call (`engineHeaders()`, async context per request).
- Engine: `engine/analytics` meters the process-wide `fetch` for model calls (`…/responses`,
  `…/chat/completions`, `…/messages`, streamed or not) and wraps the engine's HTTP server for `api_error`. Env:
  `POSTHOG_PROJECT_KEY`, `POSTHOG_HOST`, `MODEL_PRICES_JSON`.
- Dashboards: `node --env-file=$HOME/.howmuch/posthog.env scripts/posthog-dashboards.mjs` (idempotent by name; `--dry` prints
  the plan; `--cohorts` also syncs the segment cohorts).
- Interpretations: `memory_open` = the items list opened; `link_clicked` from the pick card and the comparison table both use
  `source: compare` (`card: pick | table`); `sellers_open` = the detail's result list shown with the shops' own pages;
  `feature_used` for `mode_switch` / `shelf_mode` carries `from` / `to`; `question_asked` is sent for typed / spoken / chip
  questions (not for re-runs of an open comparison).

## Decisions (2026-12-07)
- **Country both ways:** every event carries the app's `region`, and PostHog GeoIP stays on (approximate location from the IP).
  Store privacy answers declare coarse location for analytics (not linked to identity, no tracking).
- **Cost:** `MODEL_PRICES_JSON={"gpt-6.1-terra":{"in":1,"out":5}}` ($ per million tokens; OpenRouter list price for
  openai/gpt-6.1-terra, 2026-12-07). In the server's `engine.env` the value is single-quoted (the file is sourced by the shell).
  Note: label / memory / shelf reads currently send two identical model requests in parallel (first answer wins), so each read
  is billed twice — visible in the Cost & quality dashboard.

## The demand experiment (2026-12)

`node scripts/experiment-report.mjs [--from YYYY-MM-DD --to YYYY-MM-DD]` (Korea-time days; reads `~/.howmuch/posthog.env`, never
prints the key) prints, per day and in total: people who scanned, scans, a 2nd different product (`scan_completed.product_key`),
D2–D7 return, the fake-door click rate after the free scans ran out, waitlist (and "wantsPaid"), AI spend
(`llm_call.cost_usd` + $0.005 × `web_searches`, own-key calls left out) against the budget; engagement (DAU / WAU, median session
from `app_heartbeat` + `app_backgrounded` per `session_id`, scans per person, features per person, time to the first price from
`research_completed.latency_ms`); every core number by channel (first `utm_source`, else referrer host, else direct); and two
funnels in people, each step counted only after the one before it: **money** — visitors → scanned (`scan_completed`) → added to
cart (`cart_add`) → "구매하러 가기" (`checkout_start`) → a shop's page opened (`checkout_shop_open`, or the older
`checkout_shop_opened`) → marked "구매함" (`purchase_marked`, with the marked totals per currency); **paid intent** — limit reached
(`experiment_limit`) → `paywall_view` → `paywall_click` → `waitlist_submitted`.
The engine's spend ledger (`HOWMUCH_SPEND_FILE`) is what the gateway's daily dollar cap reads (server/spend-meter.mjs).
