# HowMuch Product Decisions & Requirement Log

This document records every founder UX/product decision, the rationale behind each trade-off, and what is verified vs still pending.

## 1. Zero-Toggle Hybrid Flow (Why NOT a Mode Toggle or Full-Screen Swipe Mode Switch)

**Options considered:**
1. **Manual `[Online | Offline]` button toggle:** adds UI complexity, splits the product identity into two apps, and forces hybrid shoppers (who want both an in-store `100g당` check and an online price check on the same aisle) to switch back and forth.
2. **Full-screen right→left swipe to change mode (with slide animation):**
   - *Rejected.* Conflicts directly with horizontal gestures already on the camera screen (freehand drawing over objects, horizontally swiping the bottom product card deck, and scrolling the thumbnail strip). Worse, hybrid users who want offline unit prices on groceries *and* online lowest prices on household/car goods in the same trip would still have to remember which mode they are in.
3. **Zero-Toggle Hybrid (Adopted):**
   - One single camera experience across all product categories (meat/groceries, household goods, car supplies, electronics).
   - Every scan runs **both** a fast sticker/label read (`storePrice`, `sizeText`, `100g당`/`100ml당` unit math, `origin`, `grade`, `modelHint`) **and** online price lookup in parallel on the **same card**.
   - If a store price/weight sticker is visible (meat pack, grocery item, mart-tagged car care item), the card shows the **store price + unified `100g당` unit price + origin** within ~2–3 s without waiting for online search, and attaches the online lowest price underneath when available.
   - If neither model nor sticker is readable, 1-tap **Scan the label** enters Cancel-only auto-capture mode and upgrades the exact same card's title & price automatically the moment the label becomes sharp.
   - All cards remain in **one unified deck** so any two to five items (offline-labeled or online-priced) can be compared together.

## 2. Camera-Only Pinch-to-Zoom (Page Zoom Locked)

**Problem:** Pinching on iOS zoomed the entire WKWebView web UI (and tapping a `<16px` input triggered iOS auto-zoom, pushing the top bar behind the iPhone 13 mini notch).
**Decision:**
- Lock page zoom (`user-scalable=no`, `maximum-scale=1`, `font-size: 16px` on inputs, `visualViewport` pinning, and `WKWebView.scrollView` zoom disabled in `ShellApp.swift`).
- Map two-finger pinch gestures directly to **camera zoom (`1.0×` – `4.5×`)**: uses hardware `MediaTrackConstraints.zoom` when supported, else clean digital preview zoom + center-cropped `snapshot(video, zoom)` so every SAM box, label read, and VLM analysis sees the zoomed-in frame.

## 3. Swipe-Down Mini-Pill Dock Collapse

**Problem:** Stacked thumbnails + result card can obstruct the lower half of the camera view when walking between aisles.
**Decision:**
- Keep the glass dock expanded by default, with a top grab handle (`─`).
- Swiping down collapses the dock into a **38 px single-line translucent glass mini-pill** (`[삼겹살 100g 3,000원 · 총 4개 ▲]`) right above the AskBar, freeing >90% of the camera view.
- Tapping or swiping up expands it back; voice/text commands (`"카드 접어"` / `"카드 펼쳐"`) trigger the same state.

## 4. Horizontal Scroll vs 0.85 s Long-Press Drag (cards and thumbnails)

**Problem:** Immediate pointer capture caused horizontal swipes to start a drag instead of scrolling. With a 1.35 s hold and a 10 px tolerance, a normal thumb roll cancelled the hold, so drag "did not work" on the iPhone.
**Decision:**
- `.thumb` keeps `touch-action: pan-x`, so a quick horizontal swipe scrolls the strip and the card deck.
- Holding a **card or a thumbnail** for **0.85 s** (18 px finger slop, border pulse + haptic) lifts a glass box (`.drag-ghost`). Drop it on another thumbnail (compare), an open CompareCard (add, up to 5) or the ask bar (attach as an order chip).
- Once a hold arms, a non-passive `touchmove` handler blocks native scrolling. Without it a sideways drag (thumb → thumb) would be taken over by the strip's scroll and cancelled.
- The one-tap `⇄` buttons were removed (owner decision): drag and voice cover the same need with less chrome.

## 5. Perception Transparency for Quiet Background Memory

**Problem:** Quiet background observation (`/api/observe`) logged shelf items invisibly, so users didn't know what the agent had perceived before asking `"아까 본 거랑 비교해줘"`.
**Decision:**
- Show a compact, unobtrusive **`기억 N`** glass pill inside the AskBar/strip only when background items exist; tapping opens a clean `MemorySheet` where users can inspect, tap to compare, or clear observed items (45-minute TTL, max 30 items).

## 6. Single-Model SAM 2.1 Box Detection & Default Frame Snap Skin

**Rationale:**
- Server-side `SAM 2.1` alone (`boxOnly: true`, skipping PNG cutout encoding) returns accurate tight boxes on crowded shelves without carrying YOLOE's extra memory overhead.
- Default **Frame Snap (`액자 스캔`)** shows only a minimal `+` crosshair (a translucent focus ring appears only during the calibrated 1.3 s steady hold; a spinning ring then shows while the box is being found, so the wait is never blank), flashes rounded 4-corner brackets + grid scan, and flies the still crop into the bottom Dock card — eliminating 200–400 ms server video-tracking lag and afterimages on both iOS and Android.
- **AR mode (`AR 모드 (Beta)`)** remains switchable in Settings as a Beta skin; **AI Smart Glasses HUD (`?glasses=1`)** provides optical `#000` transparency + hands-free TTS as a Beta toggle.

## 7. iOS Voice/Viewport Reliability, Card+Order-HUD Dragging & Observation Dashboard (2026-12-04)

- **iOS VoiceBridge stability (`native/ios/Shell/Voice.swift`)**: Added monotonic `sessionID` guard so an async cancellation callback from a prior `SFSpeechRecognitionTask` can never kill a newly started session; switched to `audioEngine.reset()`, `installTap(format: nil)`, and `.default` audio session mode with `[.defaultToSpeaker, .allowBluetoothHFP, .mixWithOthers]` to prevent camera/mic audio-route conflicts; raised AskBar mic push-to-talk threshold to `650ms` so normal taps never stop prematurely.
- **Full-bleed camera on resume**: `visualViewport` listener now shrinks `--vvh` ONLY when the software keyboard is actually open (`innerHeight - vv.height > 90`) and explicitly resets to full-bleed on `visibilitychange` / `pageshow` / `focus`.
- **Layout fixes**: Locked `.dock` to `grid-template-columns: minmax(0, 1fr)` with `.dock-mini { width: 100%; min-width: 0; overflow: hidden }` (fixes right-edge clipping); absolute-positioned `.card-dismiss` on `CompareCard` & `DecisionCard` (eliminates right dead column on 2-item compare); removed dark translucent bottom `.shade` band behind cards; tightened `.ask-bar` vertical padding to hug 16px text snugly; fixed `originCountry` vs coordinate `origin` collision (`[object Object]` eliminated).
- **Direct Card + Thumbnail Drag & Voice/Text Order HUD**: Holding either a **ProductCard** or a **thumbnail** for `0.85s` (with `18px` thumb movement tolerance) lifts a draggable glass box that drops onto another thumbnail (compare) OR onto the bottom AskBar/Order HUD (attaching `[📎 상품명 ×]` chips passed as `attachedIds` to `/api/decide` for targeted agentic orders with visual UI cards, never chat logs).
- **Auto-Scan Lock & Card Hide**: Long-press on empty camera screen (`0.68s`) OR **shake the phone** (`howmuch-shake` native event / `devicemotion`) toggles Auto-Scan Lock; auto-scan also pauses automatically while comparing, dragging, or attaching order items; tapping the already-selected thumbnail hides/restores the bottom price card.
- **Key-Value Observation Memory Dashboard (`MemorySheet`)**: Upgraded with live stats (`Count`, `Aisle`, `Deduped`), normalized name deduplication, per-item Key-Value dictionary cards (`id`, `aisle`, `storePrice`, `sizeText`, `unitLabel`, `thumbColor`, `ttlLeft`, `seenCount`), 1-tap `지금 화면 관측 테스트` trigger, and direct Settings entry even at `0` items.

## 8. Country-Aware Unit Prices & Cross-Unit Comparison (2026-12-04)

**Owner questions:** Can units be compared across systems (Korea uses grams, the US uses ounces)? Can the country setting pick the unit automatically? Should standard base sizes be hard-coded per category?

**Decisions:**
- **Cross-unit comparison: yes, always.** Every item is reduced to price per base unit (per gram, per ml, per piece) before comparing. 6 oz vs 120 g and 12 fl oz vs 500 ml compare directly, and all items in one comparison are shown on **one shared display unit**. Weight vs volume (500 g jelly vs 500 ml juice) is never unit-compared: the card says so instead of guessing a density.
- **Country decides the defaults.** Settings has 국가/지역 (Auto = device region; iOS reports e.g. `ko-KR` or `en-KR`) and 단위 (Auto / g·ml / oz·lb).
  - US (also LR, MM) uses oz · lb · fl oz; every other region uses g · ml.
  - The currency follows the country: KRW, USD, JPY, GBP, EUR and others.
  - An English UI in Korea keeps won and grams, because the region comes from the device, not the language.
- **No per-category table; scale plus one fresh-goods rule.** A hard-coded category list mislabels too often (the same toothpaste lands in different aisles). Instead:
  - **Metric:** under 400 g → per 10 g; otherwise per 100 g. Up to 80 ml → per 10 ml; otherwise per 100 ml. Counted goods → per 1 piece/sheet.
  - **US:** per oz; 3 lb and over → per lb; per fl oz; 1 gallon and over → per gal.
  - **Fresh / weight-sold goods** (meat, fish, produce keywords) follow the fresh-counter standard: per 100 g in Korea, per lb in the US. This matches real shelf tags.
- **Any unit by voice or text.**
  - "1oz당으로 비교해줘", "100g당", "파운드로 보여줘", "show per fl oz", "미국 단위로" are all understood.
  - With a comparison open, the request re-runs that comparison. "…보여줘 / 바꿔줘 / show" also switches every card.
  - A plain size mention ("500ml짜리랑 비교") is not treated as a unit request. A bare "g당" keeps the automatic 10 g/100 g scale.
- **2+1 / 1+1 are real comparisons:** bundles multiply the pack size (`120g 2+1` = 360 g), so a 2+1 that is worse than a discounted single item is caught.
- **One source of truth:** `src/lib/units.js` is shared by the browser cards, the server and the engine (engine/). Card labels and compare verdicts cannot disagree, and no number comes from an LLM.
- **Price verdicts stay deterministic.** For price/unit/bundle questions, the LLM's qualitative verdict no longer replaces the computed one. This fixed "A가 더 저렴해요" wording: the LLM is now told to use product names and to do no arithmetic.

**Verdict wording: in the pack you actually buy** (owner request, 2026-12-04).
- "1oz당 47원 싸요" alone is hard to act on. The headline now says how much cheaper the winner's actual pack is versus the same amount of the other item: "단품 할인 120g이 같은 양의 행사 2+1보다 200원 싸요". The per-unit gap stays as a small detail ("· 10g당 17원 차이").
- Same pack size: plain price gap ("치약 B가 치약 A보다 1,200원 싸요 (같은 120g)").
- Unknown pack size: one typical portion: 1인분 200g (8 oz in the US) for fresh food, one cup 250 ml (8 fl oz) for drinks. Other goods keep the per-unit wording.
- Trade-offs on one line under the verdict: the other item gives more but costs more per unit; the winner needs a big upfront purchase; plus a quality trade-off from the quality check (origin / grade).
- Weight vs volume: one small grey line ("무게·부피가 달라 단가 비교는 생략").
- Why product names, not "A/B": the cards show names, not A/B labels, so an "A가 더 싸요" sentence makes the shopper map letters to cards. The same LLM step was also doing its own arithmetic, which is how its numbers could disagree with the computed ones.

## 12. Search Market Follows the Country Setting

- Settings → 국가/지역 (or the device region) now picks where prices are searched, not just how they are displayed:
  - **KR:** Danawa, Enuri, Coupang, 11st…
  - **US:** Walmart, Target, Best Buy, Amazon.com, Costco
  - **JP:** Kakaku, Amazon.co.jp, Rakuten…
  - **GB, EU, CA, AU:** their own retailer and comparison sites
- Prices stay in that market's currency (USD with cents, JPY, GBP…). They are no longer converted to won.
- Every research path follows it:
  - the core's thorough agents (search angles written for the market)
  - the private fast lane (identify prompt, search words, allowed domains, price validation, rejection of other countries' stores and currencies)
  - the compare enrichment lookup
- Cached results from another market are not reused. Unsupported regions fall back to Korea.
- **Why:** a shopper in a US store needs US shelf prices. A won price converted from a Korean mall is not a price they can pay.

## 13. Watching Background Memory from the Mac

- In the app: Settings → 백그라운드 관측 대시보드 → **Mac 대시보드에 실시간 공유** (off by default).
- When on, the phone sends its actual memory after every change and once a minute: names, prices, sizes, aisle, seen count, time left. It keeps its own dedupe and 45-minute TTL.
- `http://localhost:8787/monitor` (via the SSH tunnel: `localhost:8789/monitor`) shows each sharing phone's items as key-value cards, next to the server's own view of every `/api/observe` answer.
- **Why opt-in:** the public demo serves other people too. Their memories must not be sent anywhere unless they turn it on.

## 14. Small Fixes (2026-12-04, second pass)

- **Dock:** swiping down anywhere on the handle's row (an invisible line across the dock) collapses it. Taps on the memory pill in the same row still work.
- **Compare limit:** dropping a 6th item onto a 5-item comparison used to do nothing visible (the list was silently cut back to 5). It now shows "최대 5개까지 비교할 수 있어요" with a haptic.
- **Android:** the shell swallowed the Volume Up key to open its server dialog, so the volume could not be raised in the app. The override is removed; the dialog still opens automatically when the page fails to load.
- **Origin / grade:**
  - Read from price stickers, origin and grade show as compare rows immediately.
  - The quality check fills gaps instead of duplicating rows, and also covers 3–5 items.
  - It sends two requests in parallel with a 9 s limit (was one at 6.5 s, which sometimes dropped the rows).
  - It returns a one-line quality trade-off.
- **History:** the tap-coordinate object was being sent as part of the item summary (`[object Object]`); fixed.

## 9. Naming: "AR mode (Beta)", Never a Third-Party Name

- The optional cut-out skin is called **AR 모드 (Beta) / AR mode (Beta)**. Internal key: `ar`; the old stored value is no longer read.
- **Why:** using another product's name (the earlier internal nickname) risks trademark or misappropriation claims. "누끼" is jargon. "AR mode" says what it does.

## 10. Store Price First, No Tilde, Honest Waiting

- **Zero-toggle hybrid card:** the store (sticker) price stays the headline once read. The online lowest price goes on the line below (`온라인 ₩…`) instead of replacing it.
- **No "~":** preliminary online prices no longer carry a trailing "~". The card's `prelim` styling and "임시 가격 · N건 기준" line already say it is provisional.
- **Provisional shelf pick (`pendingWinner`):** the card shows both candidates ("A · B") with no single price and no highlight box until stage 2 confirms. The pick no longer visibly flips.
- **Full dock:** with 12 cards, auto-scan used to fail silently. It now says the dock is full. Auto-scan still never deletes a card on its own.
- **Manual entry:** `[직접 입력]` appears only in compare cells that are missing a store/unit price and in the item detail sheet. It has two fields (price, size), a live unit preview, and saving re-runs the open comparison.

## 11. Reliability Fixes from the 2026-12-04 Audit

An independent read-through of everything previously reported as done found these gaps, now fixed:
- `AbortSignal.any` is missing before iOS 17.4: label reads threw and cards stuck in "identifying". Fix: a small fallback.
- The dragging flag was reset on every app re-render (an inline callback), so auto-scan could resume mid-drag. Fix: a stable callback.
- Background memory past 45 minutes stayed on screen and was still sent to `/api/decide`. Fix: TTL is enforced every minute and before sending.
- Label auto-capture sent the un-zoomed frame. Fix: it uses the pinch-zoomed crop.
- AR mode with digital zoom put overlays in the wrong place. Fix: AR mode uses hardware zoom only.
- Mobile Safari never asked for DeviceMotion permission, so web shake-to-lock could not fire. Fix: asked on the first camera tap.
- Glasses mode had no touch way to start voice. Fix: a tap anywhere toggles voice and unlocks iOS speech output.
- The phone HTTPS server did not serve the PWA manifest/icon. The edge glow's corners stretched on non-390×844 screens. `/monitor` was missing from the Vite dev proxy.
- Fresh goods (meat/fish/produce) dragged together with no question now also get origin / grade rows. The price verdict stays computed.

**Still to confirm on a device:** ISSUES HM-14.


## 15. Visual Compare Table, Add-Info Flow, Search Sites, Haptics (2026-12-04, third pass)

**Compare is a visual table, not a sentence** (owner: "비교는 시각적 UI 표가 직관적").
- **Banner:** the cheapest item, its saving in the pack you would actually buy ("수입 삼겹살 · 500g 기준 더 싸요 −1,350원"), and the per-unit gap as small text.
- **One column per item:** photo, name, price + pack size, a unit-price bar (shorter = cheaper), what the reference amount would cost ("500g 기준 13,250원 / 11,900원"), origin / grade chips, online price.
- **Trade-off chips:** quantity (📦), upfront cost (👛), quality (⭐ from the quality check).
- **An item with no size** is shown as "용량 미확인" and left out of the unit verdict, instead of turning the whole comparison into a pack-price comparison.
- 3 columns fit a 390 pt phone; 4–5 scroll sideways inside the card. Nothing sticks out.

**Missing price / size: one big button, then straight to the right field.**
- The two tiny in-cell buttons ("Show tag" / "Enter") stacked, overflowed with 3+ items and were hard to hit one-handed.
- Each item missing data now has one full-width "+ 가격 추가 / 용량 추가" button. It opens a chooser with two 56 pt buttons: 가격표 촬영 / 직접 입력.
- 직접 입력 opens with the cursor in the missing field. Labels are "가격표 가격" and "용량 · 개수". Sheets now follow the visual viewport, so the keyboard never covers them.
- **Decision on keeping manual entry:** keep it, but only behind that button. Tag photo is the first choice; typing is the fallback for bulk / market goods with no tag.

**Tag capture returns where it started.** "Show tag" from a comparison used to close the comparison, so Cancel landed on the item detail. Now:
- Cancel returns to the same comparison; a successful read re-runs it with the new price.
- A tag scan for a background-memory item updates that item (it used to scan for whichever card was active).
- A price tag with only price + weight counts as read (meat tags have no product name).

**Drag.**
- The drop target is shown enlarged above the strip with its name (fixed layer, so its border is no longer clipped).
- Holding near the strip's edge slides it to reveal hidden thumbnails.

**Search sites per country.**
- Settings → 검색 사이트 shows the country's default sites as on/off chips, plus your own domains, saved per country.
- Voice / text: "쿠팡 빼고 검색해줘", "코스트코도 검색해", "다나와만 검색해", "검색 사이트 보여줘", "검색 사이트 기본으로". A product question that only names a shop ("쿠팡 가격 알려줘") is not treated as a command.
- The choices are sent with every research / compare request. Turned-off sites are removed from all search filters and from results; added sites are searched with the stores.

**Other.**
- **Ask bar:** no hint text in the box; the ✦ / mic buttons are vertically centred; the dock rides above the bar's real height, so attached chips push the price card up.
- **Shake / long-press / pause button:** distinct haptics for pause (warning) and resume (success). On iOS this goes through a native `haptic` bridge, because `navigator.vibrate` does not exist there.
- **Long-press on the camera** no longer selects the page or opens copy / share.
- **Detail sheet:**
  - Glass cards: photo + name hero, lowest price card, fact chips (store / unit / size / origin / grade).
  - Stats and sources stay behind "Details" (owner rule: model + price first).
  - "Type price · size" only shows for items that already have part of a tag, or fresh food.
  - **Spatial view (AR anchor) only in AR mode (Beta):** it is an AR feature, not something every shopper needs on the detail sheet.
- **"본 상품 N" pill** (was "기억 N"): the number of items the background observer remembers; tap to open the memory dashboard.
- **Memory dashboard (app and Mac `/monitor`):**
  - "What it just looked at": the last 4 scenes, with recognized items boxed and named.
  - "What it remembers": a photo card per item, cropped from the frame it was seen in, with price, unit, aisle, times seen and a bar for time left. Raw key-values are behind a tap.

## 16. Criteria Table, Scan-First Entry, Back Means Back, Keyboard, Iridescent Glass (2026-12-04, fourth pass)

Owner feedback on the third pass, and what changed:

- **Compare is a table again, with criteria the agent picks.**
  - Products are columns, criteria are rows. The price rows are always there and computed (price + pack, cost of the same amount, unit price with a bar). Under them, the agent adds the 2–4 criteria that matter for *these* products: origin / grade / cut for meat, fluoride / function / flavour for toothpaste, storage / chip for phones. A question ("원산지 비교해줘") puts its criterion first.
  - The price table shows at once; the criteria rows arrive a few seconds later ("이 상품들에 맞는 비교 기준 채우는 중…"). The price verdict never comes from the model.
  - 3+ items slide sideways under a fixed criteria column instead of being squeezed into one card.
  - Dropping a card onto any item that is already compared adds it to that comparison (2 → 3 → … 5), not only onto the compare card.
- **Scan first, typing is an option.** A missing price / size cell has one "가격표 찍기" button that goes straight to the tag scan. The scan screen offers "직접 입력" (price · size) or, for a label, "모델명 입력". The separate "가격 추가 / 용량 추가" chooser and the detail's "type price · size" button are gone: people would not bother typing first.
- **Cancel goes back to where you were.** Every scan remembers its starting screen (detail, comparison, or camera) and returns there on Cancel or after a successful read. Closing the typing sheet returns to the scan.
- **Detail shows everything at once, in partitions:** the price (27 px, not 38), its full range "₩446,310 ~ ₩452,110" (never cut off), shelf facts (store price · unit price · size), origin · grade. No "Details" toggle, no explanation sentences ("rough average of similar items…"), no source list.
  - **Exact search with label** (shown only when the model is unknown): one "라벨 촬영" button; typing the model is an option on the scan screen.
- **Money shows the currency symbol only:** "$12.99", never "US$12.99". Ranges use "~".
- **Background memory is not shown on the phone.** It feeds questions and "compare with what I saw earlier". The in-app dashboard and the "본 상품 N" pill are removed; to check it, turn on Settings → 고급 설정 → "백그라운드 기억을 Mac에서 보기" and open `/monitor` on the server's Mac.
- **Settings:** language, text size, country, units and search sites on top; a "고급 설정" switch reveals scan style, glasses, fun mode, image search, the Mac memory view and phone pairing. "Source code" and the GitHub star prompt are deprecated (not shown) for now. Fixed the double divider under the fun-mode row.
- **Search sites per country:** pick any country in the sheet, turn its sites on/off, add your own. Defaults were widened (KR: Naver Shopping, Auction, Kurly, Homeplus; US: Kroger; JP: Yahoo! Shopping), and the engine (engine/) searches the same lists.
- **Keyboard (iOS bug: the ask bar stayed under the keyboard):** the camera never resizes. The app shells send the exact keyboard height (`howmuch-kb`; iOS keyboard notifications, Android visible-frame measure), browsers use visualViewport. Only the ask bar, its attached chips and sheets rise. While typing, the dock folds to its one-line summary so the camera stays visible. The iOS web view is also locked against panning, which caused the "camera only between the header and the ask bar after Settings" bug.
- **No cutouts in the default style:** after a question picks a product, the highlight is a rounded box; silhouette cutouts are the AR mode (Beta) look.
- **Voice:** text types itself while you talk; it is sent after ~1.6 s of quiet, and the mic turns itself off after ~7 s if nothing is said. On iOS the microphone input is now set up only after the audio session is in record mode (touching it earlier can give a 0-channel input and no transcript).
- **Look:** clear frosted glass with one rainbow gradient (cyan → lavender → pink → peach) on primary buttons, switches, selected states, the unit-price bars, the savings figure and a hairline rim on cards and the ask bar. The lime accent is gone.
- **Spatial price tags in AR:** in the main camera, AR mode already keeps the tag on the object as you move. Pinning 3D tags in the room needs ARKit, which cannot share the camera with the web view, so it stays a separate "공간 보기" session (where tags are placed automatically when the product is seen).

## 17. Approved Plan, Fifth Pass (2026-12-04): what the owner decided and why

The owner approved the plan below as a whole ("모두 동의"). Each item: the decision, then the reason.

- **Detail keeps the deep-research results.** Online price shows the lowest price large, with "최저 ~ 최고" (min ~ max) under it. The sellers found by the research agents are a **Search results** list, open at first; folding it is remembered until the shopper opens it again.
  *Why:* the researched prices and their sources are the product's core; the previous pass removed them by mistake while removing explanation sentences. The explanations stay removed.
- **"라벨로 정확히 찾기" is on every product** (not only when the model is unknown), and the detail has "가격표 찍기" (and "성분표 찍기" when useful). *Why:* identification can be wrong even when it looks exact; scanning first, typing as an option on the scan screen, is less work than a form.
- **Label vs ingredients panel.** A front-label read fills name / price / size / origin / grade, and the ingredients or nutrition panel too if it is legible. When the product normally has a panel worth reading (food, drinks, cosmetics, toothpaste, detergent) and it was not read, an ingredients scan is offered. Both are kept when both are read. In a comparison, an unknown cell says where to look ("라벨" / "성분표"), and the scan screen says it in text only (no extra box). *Why:* the front label and the panel are different surfaces; the agent can only compare what was read.
- **Comparison:** the agent picks the criteria for the products at hand; talking while a table is open is routed by the agent to "add this criterion to the same table" or "compare these other items". Price basis is **Store | Online** for the whole table and per item (also by voice: "온라인 기준으로 비교해줘"). Default: store prices when every item has one, otherwise online, so the table compares like with like. Switching the basis keeps the criteria rows (no second agent call). 3+ items: the next column peeks in, a "→ N개 더" pill and dots show there is more, and the table nudges once when it opens. *Why:* shoppers mix shelf and online prices; one switch per table plus per item covers both scenarios without a second screen.
- **Trade-offs only when concrete** (a number, an origin, a grade, a named ingredient). Vague sentences ("depends on your needs") are dropped. *Why:* the owner found "컴퓨터 조작이 필요한지 거울이 필요한지에 따라…" useless.
- **Cards:** store price large when it was read, "온라인 ₩a ~ ₩b" under it; otherwise the online range alone, in comma numbers (no "9만~15만원", no "비슷한 상품 N개" wording). "예상 가격대" is renamed "온라인 시세".
- **The "12 cards full" notice was a bug:** it appeared when 4 searches were running. Automatic scanning now waits quietly; a really full dock moves its oldest finished card into background memory. Background memory holds up to **50** items; a question sends the items it names first, then the most recent.
- **Background memory on the Mac** (`/monitor`, after Settings → 고급 설정 → "백그라운드 기억을 Mac에서 보기"): a live line ("지금 장면을 보는 중…" / last result), the scenes it looked at with boxes, and a **table** of everything remembered (photo, name, price, unit, size, aisle, times seen, last seen, time left, source). Clicking a row shows the saved photo and all key-values. *Why:* the owner wants to verify what the phone remembers while walking a store.
- **Voice is a conversation (full duplex).** The text types itself live; each sentence is sent after ~1.6 s of quiet and listening continues; ~10 s of silence turns the mic off. Answers to voice questions are read out; talking over an answer stops it. On iOS the answer plays through Apple's voice processing (echo cancellation) when the device delivers microphone audio with it; on the test iPhone 13 mini it delivered none, so the app falls back automatically to plain listening and ignores its own answer while it plays (half duplex during the answer only). Android pauses listening while it speaks.
  *Bug fixed:* the mic never started on iOS because a WebKit pointer-capture call threw `NotFoundError` before the start; capture is now never a blocker (diagnosed with `-howmuch.voicetest 1` and the device log).
- **Ask bar while answering:** the rim runs through the rainbow and "작업 중..." types its dots. **Exact search with label** shows a scan box with the product-scan shimmer and "읽는 중…" while reading.
- **Auto-scan pause haptic:** one short, strong tap (iOS heavy impact at full intensity, Android one-shot at full amplitude). **"화면 고정됨" and tilt-to-freeze are removed;** the camera always stays live and auto-scan pause is the one hold-still control.
- **AR mode pins by default:** turning AR mode on asks for motion access and keeps price tags pinned to where the products are in the room when you turn away and back (motion sensors, 3 degrees of freedom). Pins that also survive walking around need ARKit sharing the camera with the web view (HM-15).
- **Google search (Beta), bring your own key:** Settings → 고급 설정. The shopper's own Google Cloud API key (Vision API, `AIza…`) is kept on the phone and sent only with their own searches; the server checks its shape, uses it for that request only, and never stores or logs it. Its best guess is a naming lead for the agents, never a price source.
- **China and Chinese:** country 중국 (CNY ¥; JD, Tmall, Taobao, Pinduoduo, Suning, SMZDM, Manmanbuy), fresh food per 斤 (500 g), app language 中文 (Simplified), Chinese voice recognition and agent replies, Chinese site commands ("不要搜淘宝", "只搜京东"). Taobao / Tmall often hide prices without login, so results there can be thinner than in Korea.

## 18. AR Camera Sharing, Pin Reset, Software Full Duplex (2026-12-04, sixth pass)

- **AR mode (Beta) in the iOS app: the page and the AR engine use the camera at the same time.** iOS gives a camera to one owner, so the AR engine (ARKit) owns it: it draws the live camera behind a transparent page and hands the same frames (540 px wide, ~8 per second) to the page, whose scanning, tracking and research run on them unchanged. *Verified on the iPhone 13 mini:* frames reach the page (video 540×1169 ready) and a pin is placed.
  *Why:* the owner wants pins that stay in the room as the default of AR mode, while scanning keeps working.
- **Pins are the default in AR mode.** A priced product gets a 3D glass label at its real place (surface hit, or ~70 cm along the ray when no surface is known yet); its 2D tag steps aside. Pins stay put while walking.
- **If a pin may be wrong, it is reset, not kept.** In the app: tracking lost or relocalizing for 1.5 s, or an interruption → every pin is removed and placed again when the product is seen again. With motion sensors only (Android / browsers): when the product is not found again where its pin points (two misses), that pin is dropped. *Why (owner):* "어긋나면 초기화, 없는 걸로".
- **Full duplex voice without hardware echo cancellation.** Echo cancellation means removing the app's own spoken answer from what the microphone hears; otherwise the recogniser would take the answer for the shopper's words. On the test iPhone, Apple's voice processing gives no microphone audio (tried: input wired into the graph, fresh engine, no mix-with-others, automatic format), so the app falls back within 1.5 s and does it in software: while an answer plays, words that all belong to the answer are ignored as echo; any other words are the shopper cutting in → the answer stops and listening restarts clean. The microphone stays open the whole time.
- **Typed questions are never read aloud;** only questions asked by voice (and glasses mode, which has no screen) get a spoken answer.

## 19. Where Background Memory Lives; Mac Mirror On by Default (2026-12-04)

- **Background memory runs on the phone.** About every 15 s, and only when the view changed, the app sends one camera frame to the server's vision model, which only reads which products, prices and sizes are visible and answers. The memory itself (up to 50 items, 45-minute life, a small photo crop of each) is kept in the app on the phone, in memory only (it is gone when the app is closed). When the shopper asks a question, the app sends the remembered items the question needs with it.
- **The Mac mirror is on by default** (owner decision; Settings → 고급 설정 turns it off). The phone copies its memory to the server's `/monitor` page, which is reachable only on the server machine itself (localhost) and keeps copies in memory for at most 3 hours.
- **AR camera sharing and pins only in AR mode (Beta).** The default scan style keeps the normal camera.
- **The phone ignores its own voice:** while it reads an answer, what the microphone hears of that answer is dropped; other voices (the shopper talking over it) stop the answer. Sound that is not the app's own answer (store announcements, other people) is not filtered.

## 20. One Label Photo, One Typing Sheet (2026-12-04)

- **"라벨 찍기" is the price-tag photo too.** One photo of the label or the price tag reads everything printed: model / product name, price, size, origin, grade, and the ingredients panel when it is visible. The separate "가격표 찍기" and "라벨 촬영" are merged; "성분표 찍기" stays for the ingredients panel when it is worth reading.
- It sits right under the price in the detail (it was at the bottom, under the open seller list, where the owner could not find it), with **"모델·상품 정보 입력"** next to it, which opens the text fields at once.
- **Typing is one sheet:** model name, price on the tag, size. From the scan screen ("직접 입력") or the detail; Cancel returns to where it was opened. A model name re-runs the price search for that exact model.

## 21. Free Product Info, Card Status, Label Box That Follows, AR Resume (2026-12-04)

- **"상품 정보 입력" is one free text box** (name or model, price, size, anything else). The agents read it together with the photo and search again (up to 240 characters; data, never instructions). A price and a size written in it fill the shelf facts at once (e.g. "페리오 토탈7 150g 5,900원, 잇몸용" → ₩5,900, 150g, unit price). *Why:* the agent interprets free text better than three fixed fields, and people type what they know.
- **Card status:** a finished card's dot is blue. A card that is still searching is dimmed (translucent dark) with a loading sweep and a spinning ring over it; its live step text stays readable.
- **Label scan box follows the object:** the box (and its scan shimmer) is placed on the object in front of the camera — the phone's own cut-out every ~0.45 s on iPhone, the server's segmenter otherwise — instead of a fixed box in the middle. Comparison scans still show text only.
- **Bug fixed (AR mode, app):** coming back from the background, the AR engine's frames to the page stopped (a hand-off in flight never completed) and a page reload left the AR session running behind the normal camera. Now the session pauses and resumes with the app, a stuck hand-off is released after 1 s, the page restarts the shared camera if frames stop for 3 s, and every page (re)load stops AR until the page asks for it again. Verified on the iPhone with background → foreground: frames continue (34 → 44), and after switching back to the default style the AR view is hidden and the normal camera runs full screen.

## 22. Faster Label Reads, Ranked Shop Names, Dots That Go Away, Guided Free Text (2026-12-04)

- **Label scan speed.** Each server read of a label takes ~2.8–3.1 s (measured on the live server); before, frames were sent on a fixed 1.8 s timer whether or not a label was legible, so blurry frames wasted whole rounds. Now the iPhone first checks on the phone whether readable text is in view (Apple text recognition; measured 0.28 s first call, ~0.01 s on a blank frame) and sends a frame only when it is; reads run back to back. Elsewhere frames go to the server back to back.
- **Search results:** ranked by price, 1st / 2nd / 3rd…, each shown by the shop's name people know (쿠팡, 11번가, Amazon, 京东…), not its web address; unknown shops get the site's own name (shop.example.co.kr → Example). The product title is the small second line.
- **Status dots:** yellow = a partial result (price range only, model not confirmed, or a model is needed); blue = done. Once the shopper opens a card's detail, its dot is gone for good, even if that card searches again (owner: the dots clutter the strip).
- **Product info box:** one free text box, with the line "아는 것만 적어도 돼요" and chips 상품명 / 가격 / 용량 / 기타 that start a line ("가격: "), plus the grey example. *Why:* a blank box alone makes people hesitate, separate fields feel mandatory.
- **Background memory is working:** the Mac monitor showed the phone synced 18 s earlier with objects it passed by (not only the ones photographed), e.g. "Logitech wireless mouse", "MX Master 3S".

## 23. Real Sellers and Product Pages; Scan Is Only a Scan (2026-12-05)

- **Search results link to the product at the shop that sells it.** Measured on the live server before the fix: every result was a Danawa *search* page (`search.danawa.com/dsearch.php?query=…`), so links did not open the product and every row said "다나와". The search agent now must return the product page itself and, on a comparison site, the shop that sells it at that price ("seller"); search-result pages are dropped whenever a product page exists. A row reads "쿠팡 · 다나와 경유" when a comparison site pointed to the seller. After the fix (same photos): 롯데ON, 무신사, SSG.COM, 오늘의집 product pages; one 에누리 catalog page.
- **Label box states:** scanning (shimmer) → reading (the box turns into a pulsing rainbow rim with "작업 중…") → read (back to the card / comparison) or not readable (back to scanning, "인식하지 못했어요. 라벨을 다시 비춰 주세요.").
- **The label scan screen only scans** (Cancel). Typing lives on the detail ("상품 정보 입력"), where it can be done before scanning anyway. The info chips start their own line ("가격: ").
- **Background memory** also keeps what the camera passes by (shelf labels: product name, price, size), up to 50 items for 45 minutes, without deep research.

## 24. Sellers Found After the Price (2026-12-05)
- The price shows first; then, in the background, the **seller finder** (two agents) searches the market's shops for the same product and opens the shops' own product pages, so the Search results list every seller it can find (not only those a comparison site registered). Comparison-site rows (Danawa…) are replaced by the shops once found; "판매처 찾는 중…" shows meanwhile.
- *Why not read Danawa's seller list?* Tested on the server: both models opened a Danawa product page, but Danawa fills its seller list in the browser, so the agents saw only the product title (0 sellers). Searching the shops directly gives the product pages.
- Measured live: "페리오 토탈7 치약 120g" → 마켓컬리, SSG.COM, G마켓, 롯데ON ×2 with product pages, in about 30 s (agents open the pages, so the finder is allowed 40 s; it never delays the price).

## 25. Scan Modes and Shelf Mode (branch `feat/shelf-mode`, dogfooding before merge, 2026-12-05)

**The point:** a shopper slowly moves the camera along a crowded shelf and HowMuch picks what is best for them — an offline comparison in the store, from the shelf tags only (never online lowest prices).

- **Three scan modes:** 하나 (the + crosshair: one product, online research, works on crowded shelves too) · 매대 (the whole view is the scanner, reads every shelf tag) · 일시정지 (auto-scan paused; the background memory keeps running in every mode).
  - **Mode button** (top bar, where pause/play was): each tap moves to the next mode; its icon shows the mode (+ / scanner / pause).
  - **Long-press on the camera:** next mode (same order). **Shake:** paused ↔ the mode you were in. **Quick horizontal flick:** next / previous mode (slow strokes still select an object; to be revisited if it gets in the way).
  - A switch shows the mode name in the middle for a moment, with a haptic.
- **Shelf mode:** while the view keeps changing, every legible shelf tag is read (name, price, size, the unit price printed on the tag, promotions); the same product seen twice is one row. Price chips sit on the products for a moment. The list is sorted by unit price (recomputed from price + size when both are read). People are never read; a frame with people is not added to the memory.
  - **Ask by voice or text, or tap a chip** (가성비 / 대용량 / 무설탕·무첨가 / 유명 브랜드 / 행사): the agent chooses from the shelf list only (text-only, store prices) and explains why, with one concrete trade-off; the pick is highlighted in the list and on the camera chips.
  - **Compare:** "상위 3개 비교" or select rows → the comparison table at store prices, with no online lookups.
- **Dogfooding:** the branch build is served at `/preview/`; the app can point there (`-howmuch.setURL …/preview/`) while the live app stays at `/`. Merge or drop after use.
- **Recognition fix (after the owner's test, 2026-12-05):** every shelf read on the phone came back empty in ~2 s. Cause: the web camera opened at the browser default, 480×640 on the iPhone app, so tags were unreadable and the model correctly answered "none legible". Now: the camera asks for 1920×1440 (measured on the iPhone: 1440×1920); each frame is read as two overlapping high-resolution halves in parallel; every product in view is listed (its tag filled in when readable), not only clearly legible tags; on the iPhone the phone first reads all text lines and barcodes (Apple Vision, accurate) and sends them with the photo, so names and prices come from exact text and each barcode is attached to its product; tiles whose price tags / barcodes were all read before are not sent again (a per-shelf cache), so moving along the shelf only sends what is new.

## 26. Scanning without a shutter: when to pause, one card per product, shelf keyframes, memory (2026-12-06)
- **Using the phone is the pause — no button.** Touching the screen (swiping or dragging cards, tapping / drawing to pick) stops automatic scans (+, shelf, memory) until ~4.5 s after the last touch; an open view (detail, comparison, sheets, keyboard) keeps them stopped until it closes. The camera stays on. Mode button, long-press and shake keep working (a mode switched by gesture starts scanning at once). No tilt sensor (owner's call). Remaining gap: holding the phone tilted to look at a card without touching it.
- **+ mode reads the price tag too.** The label read gets the product plus its surroundings (the shelf tag usually sits right below) and fills the store price / size from that tag.
- **Same product, one card (name + photo).** The label read returns an identity key ("cass fresh 500ml", lowercase, romanized, as printed); research names are used when there is no key. Same key → the new card is merged into the existing one (no research spent). A look-alike photo holds research until the name is read and only merges when the names agree; names that differ in flavour / variant / size never merge; category words ("beer") and pack counts added by one read don't split a product. Rules: `src/lib/same-product.js` (tested). We tried sending the remembered keys to the model so it would reuse them — it then listed products that were not in view, so the list is not sent.
- **Shelf mode reads video keyframes.** ~8× a second a 16×12 thumbnail measures motion; while panning nothing is read; once the view settles (~0.4 s) the sharpest recent frame becomes a keyframe if it shows a new part of the shelf; two keyframes can be in flight. A corner/sweep flash shows each keyframe; new rows are highlighted. Engine: streamed one-line-per-product reads keep everything finished by the deadline (real shelf photos: no more empty reads). A shelf session ends when the aisle changes twice in a row or after 90 s without reading; the panel shows the aisle; the pick says its scope ("치약 12개 중").
- **Memory is one row per product.** Rows merge by identity key or name, so memory grows with the products seen, not the frames (test: 4 frames, 15 reads → 7 rows). Chosen (cards) and shelf items are kept 90 min, glimpses 25 min (at most 40). Background reads happen only when the view has settled on something new, at most every 8 s, never while the phone is in use.
- **Barcodes are not relied on** (shelf-edge codes are often store-internal and too small in video).
- **Moving → no automatic scan (2026-12-07, owner's test: it tried to scan the floor while walking).** The image check (16×12 thumbnail, brightness removed, "moved" when it changes by > 13 twice in a row) cannot see movement over a plain surface, so a floor looked "still" for 1.3 s while walking. Now the phone's motion sensor decides: turning faster than 35 °/s or accelerating more than 1.2 m/s² (gravity removed) counts as moving, and +, shelf and memory scans wait until it has been calm for 0.7 s (the 1.3 s hold starts after that). The iPhone app reads the sensor itself (CoreMotion, no permission prompt) and sends it to the page 10× a second; browsers use devicemotion. Values are first guesses, to tune on the phone. Rejected on the way: a minimum-detail rule (too many edge cases) and deleting cards the label read called "no object" (an automatic scan must not happen in the first place, and a floor tile can be the product). Kept: on the iPhone an automatic snap needs the phone's object finder to see some object (a tap always works).
- **Label scans always animate:** the scan frame and beam show for every label / ingredients scan (they were missing when started from the comparison, and while reading only "Working…" showed); while reading, the beam speeds up over a shimmering grid.
- **Voice listens in the shopping country's language:** it followed the screen language (English by default), so Korean speech typed nothing on the owner's phone (phone set to English, app country Korea). Now: app country → phone language → screen language. A spoken command shows in the ask bar with a working sweep while it runs, then a tick.
- **Same on every platform (2026-12-07):** web, iOS and Android behave identically — card drag arms after holding 0.85 s, and every
  scan timing / threshold matches the web (hold 1.3 s, touch pause 4.5 s, motion 35 °/s · 1.2 m/s² · 0.7 s, memory ≤ 8 s, …).
- **Compare price (2026-12-07):** a card is compared by the low end it shows (estimate min → lowest → representative min →
  cheapest); never the first, relevance-ordered offer (a dearer item had won a comparison).

## 27. Research searches the name printed on the item (2026-12-08)
- **Owner's test:** a Korean book (생각에 관한 생각, 김영사): the label read found it, but research named it "행동경제학 도서" with no
  price after ~25 s. Causes (reproduced on the engine host with the same cover): the research readings translated or romanized the
  title ("Thinking, Fast and Slow", "Kimyoungsa") or put it in the brand field, so shop titles never matched; the careful reading
  timed out at 4.8 s on text-heavy covers, so the quick reading stood alone and the slow agents ran after it; and the label read's
  name never reached research in + mode (research starts at the same time as the label read).
- **Printed name drives the search.** Both research readings now also return the name as printed (`printed`, in its own script —
  Korean stays Korean), the maker / publisher, a book's author and a code / ISBN. When it is read, it is the model name and the
  search words (with the maker or publisher); the reading's own names stay as aliases. Two readings of the same printed name are
  an exact match; a name read by one reading only is searched and shown, but stays a type. Printed names that differ in a number
  (1TB / 2TB, volume 1 / 2) never match.
- **The label read goes with the photo** as `labelText` (the name as printed, original script) whenever the app has it: a label
  scan, a + card whose research was held, a re-search. Research searches those words; it is exact only when a reading of the picture
  confirms it. A name the shopper typed replaces it. The romanized identity key stays only for "same product, one card".
- **Label read already keeps the script** (checked: 김영사 생각에 관한 생각 / 사피엔스 with the screen in English or Korean); its romanized
  `key` is what showed up as product_key — it stays only for matching cards.
- **Engine fixes found on the way:** the Korean malls search sent 8 domains and the search tool allows 5, so it failed (HTTP 400)
  on every research — a third of all quick-model calls; filters are now at most 5, most-used shops first, the shopper's added
  sites before the rest. The careful check waits 6.5 s (was 4.8 s). An answer with 0–2 listings waits for the other searches
  before the 1.2 s grace starts (it cut them off and the slow agents ran, +15–30 s). Calls the engine cancels itself are logged
  as `cancelled`, not failed (`llm_call.error`).
- **Measured on the engine host** (15 eval photos + 2 Korean book covers with the screen in English and in Korean): mean 11.7 s →
  6.7 s, slowest 28.5 → 9.4 s, slow-agent fallbacks 5 → 0, failed quick-model calls 24 / 91 → 0 / 82; the books went from
  "book" / "행동경제학 종이책" (or no price) to their printed title with the bookshop price (26,820원), exact on most runs.


## 28. Label scan: the box is the object, reads only its text, highlights it (2026-12-08)

Owner on the iPhone: the scan box did not grow with the item, reading was slow, and the text typing itself out was not wanted
("animate over the text instead"). PostHog for the owner's two label scans: every scan took two server reads (~5 s each) —
the first went out at once and read the keyboard behind the item (found: false, subcategory keyboard).

- Box: the phone's cut-out was asked with the tap rule (anything over 45% of the frame is "several things") and the page then
  ignored boxes over 80% and capped the height at 70% — so a close-up kept a small box. Now the label box takes any size
  (`lift(..., {anySize:true})`; a box over 80% becomes the whole view) and is clipped to the visible camera area.
- Reading: on the iPhone the phone reads the text lines first (~0.2 s); only lines on the object count, and the first server
  read waits for ≥ 4 such characters (or 2.5 s, then every 6 s as before). The picture sent is the object cropped with a 12%
  margin (the whole view when the object is tiny or fills it). `label_read.cropped` shows it.
- Speed: the price search starts as soon as the read is back; the scan frame stays 0.9 s longer to show what was read (it
  used to wait up to 1.4 s before the search even started).
- Look: the lines being read light up where they are printed (a box over each line with a light sweep, staggered); when the
  read is back the lines that carry the read name / price / size flash and stay lit, the rest dim; the name fades in whole
  at the bottom of the frame. Nothing types itself out. Reduce motion: no sweep. Web without the phone's text reader: the
  beam inside the box, as before.
- Test: `scripts/label-scan-browser.mjs` (fake cut-out and text reader).

Follow-up (owner, same day): no box per line — a dot (with a short trail) runs once over the lines being read, left to right
and line by line, when a read is sent; a found label plays a scan-complete check (corners turn green, a check draws itself)
with the name, then the frame closes onto the card, which shows the search running. Why it was slow: the phone reads the text
in ~0.2 s, but the server read that decides "is this a label, what is the product name" takes 3–4 s, and it answered "no label"
on text the phone read cleanly (an eyeglasses case: 3 reads, ~15 s). Now the phone's lines go with the read (the model takes
them as the exact printed text — engine `feat/label-ocr`), and after two "no label" answers while the phone reads ≥ 4
letters on the object, the phone's text (its two largest lines) is used as the name (`label_read.via_phone`).

Second follow-up (owner, same day — "the dots don't show; does the box have to fit; holding the label is tiring"): the phone's
cut-out often finds no object for a label held up close (PostHog: every read had 0 text lines and no crop — text was only
counted on an object, so there was nothing to animate). Now there is **no box at first**; the box is what looks like a
label: the phone's biggest block of printed text (lines close to each other; a keyboard's single keys never count), the object
it sits on when the cut-out has one, or the object alone. The moment the block is legible (≥ 4 letters / digits) the view
**freezes** on that frame ("you can lower the phone"), a dot runs once over each line, the still is read; "no label"
unfreezes after a short pause. `label_read.region` = object / text / none.

Third follow-up (owner: "the screen stopped — the text's object must be tracked live, with the text animation"): no freeze.
While the legible frame is read, the box keeps following the item (the phone's cut-out every 0.45 s, the text block every
0.25 s), and the dots are drawn inside the box (line positions relative to it), so they move with the item.

## 29. Sellers one by one, and a closer look only when the search looks doubtful (2026-12-08)
- **Sellers stream in.** The seller list (shops' own product pages, found after the price is on screen) took ~19 s
  (`llm_call` route `/agent/sellers`: 11–21 s) and showed nothing until both search agents were done. Now each agent's shops are
  sent as soon as it is done: the engine's `findSellers(body, { onOffers })` calls back per batch (only shops not sent before);
  `/agent/sellers` and `/api/sellers` answer `application/x-ndjson` — one `{"offers":[…]}` line per batch, then `{"done":true}` —
  when asked (`accept: application/x-ndjson`, or `"stream":true` in the body). Without it the single JSON answer stays (MCP,
  older apps, native contract fixtures). The gateway writes every line as it reads it from the engine; the stream is sent with
  `cache-control: no-cache, no-store, no-transform` and `x-accel-buffering: no` so the Cloudflare tunnel does not hold it.
  Shop ids continue across batches (`seller-0…`), at most 12 shops.
- **In the app** each batch joins the list (one row per page, by url) and the detail updates at once; the "finding sellers" row
  stays at the bottom of the search results with the count so far ("판매처 찾는 중 · 3곳" / "Finding more shops · 3 so far")
  until the stream ends.
- **Verify tier (engine, private): open the page only when needed.** The quick price search reads only what the search tool
  returned (1 tool call, ≤ 5 domains); it never opens a page. After it, the engine decides whether to look closer:
  fewer than 2 listings, a title naming another size / capacity / count than the product (2TB vs 1TB, 500ml vs 2L), or an exact
  product whose prices differ by more than 1.8×. Then the 2–3 most doubtful pages (another size first, then the prices farthest
  from the median, then the cheapest) are fetched directly — one plain GET each, browser user agent, 3 s, in parallel, 1.5 MB at
  most, never following a redirect to a login / captcha page, giving up on a Cloudflare / Akamai challenge. The price is read from
  JSON-LD `Product` / `Offer` / `AggregateOffer` (price, currency, availability, `hasVariant` or named offers), then product / og
  price meta tags (`og:price` for Aladin), and only then from the quoted price text on the page. Same price → confirmed; another
  price → corrected (the core's evidence says "Price checked on the shop's own page (the search showed …)"); out of stock or a
  "no longer sold" page → dropped; a page of another size → dropped. At most ~3.5 s, and the price is shown first: the engine
  sends the "preliminary" price before any page is opened and the checked offers update it.
- **Shop rules** (engine market data, checked from a Korean connection): never opened (`search_only`) — Coupang (403 Access
  Denied), Naver Shopping / smartstore / brand store (JavaScript, bot wall), Danawa, Enuri (lists built with JavaScript), Gmarket,
  Auction, Olive Young (Cloudflare challenge), SSG (Akamai 403), LotteOn, Homeplus (empty JavaScript shell). Opened (`fetch`,
  price in JSON-LD or og:price, 0.3–1.2 s): 11번가, Kurly, YES24, Kyobo, Aladin. Unknown domains and other markets: opened.
  Measured on three real pages in parallel (11번가, Kurly, YES24): 0.8–1.9 s for the whole check.
- **Options (HITL hook, no UI yet).** When a page lists options (capacity, colour, size, count) the one matching what was
  identified (label text, size, model words) is priced (`option`). If none or several match, the offer is kept with
  `optionUnsure: true` and `options: [{name, price}]` (≤ 6). The core passes these fields through unchanged (research offers and
  sellers); the app renders nothing new yet — a later change can ask the shopper which option they hold.
- **Sellers are checked the same way:** the cheapest 3 pages of each batch are opened (no trigger needed: sellers are async), so a
  shop whose page shows another price is corrected and a sold-out one dropped before it is sent.
- **Telemetry:** the research result carries `verify: {ran, reason, pages, confirmed, corrected, dropped, unsure, failed, ms}`;
  `research_completed` adds them as `verify_*` (docs/ANALYTICS.md). Page fetches are not model calls: no `llm_call`.
- *Why not a headless browser?* It would cost seconds per page and break the time budget; the shops that need one (JavaScript
  lists, bot walls) are exactly the ones the rules skip. The search's own quote stays the price there.

Fourth follow-up (owner: "scan label is too slow"): the server label read takes ~4 s (PostHog: observe_label avg 4.0 s, max
8.9 s; label_read 4.8–6.6 s on the phone). When the phone reads the name clearly (≥ 4 letters on the item, readable for 0.45 s
so the phone first finds the item it is on), the scan completes 1.2 s after the read started with the phone's text and the label
picture — the price search starts — and the server's fuller read (shelf price, size, origin, ingredients) is applied to the card
when it arrives (`label_read.fast`, `label_read_late`). A weak read still waits for the server.

## 30. One currency unless asked; the residence only from a trustworthy signal; the country moves to Settings (2026-12-08)
Evidence (the owner's iPhone, `research_completed`): `lang=en`, `current_region=KR`, `residence_region=US`, `converted=true` —
the owner lives in Korea with the phone in English. The installed iPhone shell was older (no storefront handler), so the web
rule ran, and the residence came from the language's region (US): every price showed both currencies (₩ and ≈ $).
- **Residence** (src/lib/country.js): only the shells' native signal (iOS storefront > device region; Android device region >
  SIM unless it looks like a travel eSIM) or the shopper's own choice (Settings "사는 나라 ›", or the one-line question). The
  phone language is never the residence, not even when it agrees with the time zone. The question "어느 나라에 사세요?" is asked
  once, only when the language's region differs from the time zone's country, and preselects nothing. Without a trusted
  residence, the residence **is the shopping country**: nothing converted, no "home" anything, no conversion question. A
  residence an earlier version stored from a guess (`locale`, or `asked` when the question preselected the guess) is dropped
  on start (asked again once); native and Settings choices are kept (new choices are stored `confirmed`).
- **One currency by default.** Prices show only the shopping country's money. The smaller second line ("≈ ₩13,500" on the
  card — the owner likes it smaller) shows only with Settings → "다른 통화로도 보기" on (default off; target = the residence's
  money), on the card, detail, label, shelf rows and answers alike (all through `country.toHome`). The travel question
  "원화로도 볼까요?" stays as a shortcut that turns the same setting on for that trip, asked only with a trusted residence in
  another currency — never on a guess; turning the setting off in Settings also ends a trip's yes. Tag-reading countries are
  no longer converted automatically: they ask the same way.
- **No country chip on the camera screen.** Settings has one row each — "쇼핑하는 나라 🇰🇷 한국 ›" and "사는 나라 … ›" (or
  "쇼핑하는 나라와 같음") — each opening the existing bottom-sheet country list (scrolls; closing it returns to Settings). The
  prompts that lived under the chip (keep the chosen country, the location reason, where you live, the tag-reading note) are a
  one-line banner at the top, one at a time, only when needed; the tag-reading note goes away by itself after ~6 s (or a tap).
- **Onboarding "Where do you shop?"**: flag + code tiles (🇰🇷 KR) that fit at 360–375 pt, the full name under the grid.
- **Onboarding demo**: 5.5 s a step (was 3.5 s: "너무 빨라"), every beat scaled with it, fades unchanged (docs/ONBOARDING-V5.md).
- Tests: src/lib/country.test.mjs (language-only → residence = shopping country, no conversion; storefront used; second currency
  only when turned on; guessed residences dropped), scripts/travel-browser.mjs (no chip; Settings rows open the sheet; the
  owner's en-US-in-Seoul case: won only), scripts/onboarding-browser.mjs (tiles fit at 360×640 / 375×812; 5.5 s steps).
