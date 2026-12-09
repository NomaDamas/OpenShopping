# Onboarding v5: short auto demo over the live camera (spec, 2026-12-07)

Owner feedback on v4: doing every gesture yourself is tedious, there are too many steps, and the AI-generated shelf looks
bad. Replace the hands-on practice with a **short auto-playing demo of the direct gestures**, over the **live camera**.

## Background
- Every onboarding page and the demo sit on the **live camera feed** (the app's own camera view, softly dimmed / blurred
  under the question cards). No AI shelf photo anywhere (delete public/onboarding/* and shelf.json, the practice code and
  its strings/events). Before camera permission or without a camera: the app's dark gradient.

## Pages
1. **Language** — only the language choice (English · 한국어 · 中文) and Next; **no description line** (remove "Point your
   camera — see the price." and the logo card text above it; a small HowMuch wordmark at the top is fine).
2. Login → job → age → gender → consent — one per page, as v4 (glass card over the camera).

## Demo (after consent; auto-advances; total ≈ 27.5 s)
Five steps, **5.5 s each** (1.5 s, then 3 s, then 3.5 s were too fast on the phone — owner 2026-12-08: "너무 빨라", each step
~2 s longer), then the real app starts. Each step shows the gesture being done by a ghost hand on the real app
UI over the live camera, with its result:
1. **Hold to scan** — the + with the lock ring filling, a price card flies into the dock.
2. **Tap to pick** — a tap on the screen, a second card appears.
3. **Drag to compare** — one card dragged onto the other, a compact comparison opens.
4. **Swipe for shelf mode** — a sideways swipe, the mode switches to shelf mode with a few rows.
- Caption: one short line per step (≤ 4 words, e.g. "Hold to scan"), progress dots, Skip. **The caption and dots never
  cover the gesture or its result**: place them in a reserved band (top, under the header) and lay each step's demo out
  below that band, clear of the dock / ask bar; check every step at 360×640, 390×844 and 430×932.
- Demo content is local (sample cards with names and prices, no photos, no server calls, nothing saved), torn down at the
  end; reduce motion shows each step's end state for 5.5 s.
- Settings → Advanced: "Show the demo again"; "Change my answers" unchanged.

Events: `onboarding_page` (language … consent, demo), `onboarding_demo_skipped {at_step}`; remove the practice events.
Keep v4's app-wide fixes (crosshair halo, shelf header layout, one unit per shelf list, hidden hint pill during onboarding).

## Implementation notes
- **Pages** (src/Onboarding.jsx): the overlay is a dimmed, blurred veil (`backdrop-filter`) over the App's own camera view,
  which starts as soon as the camera gate allows (the v4 camera hold is gone); with no camera the App's dark gradient shows
  through. Language page: a small wordmark and three large language buttons, Next; no tagline.
- **Demo** (src/Demo.jsx): `DemoLayer` drives the real App UI through a small API from src/main.jsx (`demoApi`): the lock
  ring (`lockPct`), the snap animation (`snapAnim`), sample jobs in the dock (`addJob`, prices in the shopper's currency with
  the pack size so unit prices are real), the comparison (`buildMultiCompare` from server/decide.mjs, same as a real drag),
  and shelf mode (`sanitizeShelf` rows, the mode flash). A ghost hand (CSS animations) plays each gesture. 5 steps × 5.5 s =
  27.5 s (owner feedback: 3.5 s was still too fast) — gesture ≈ 1.9–2.4 s, result held ≈ 3 s. Every beat inside a step (the
  lock ring, the snap, the tap, the drag, the swipe, the rows, the shakes, the ghost hand's CSS animations) is scaled with the
  step (`PACE = STEP_MS / 3500` in src/Demo.jsx, ×1.57), so captions and gestures keep their place; the fades keep their
  length (≈ 0.2–0.35 s), and a panel is removed only after its fade has ended. scripts/onboarding-browser.mjs checks the total
  (≈ 27.5 s) and each step's length (5.2–5.9 s). Step 3 is the strip's real drag
  look: the hand presses the chips thumb (it arms), lifts it (`drag-src`; a `.drag-ghost` card with the pack follows the
  hand in an arc), carries it onto the crackers thumb (`drag-over` + the drop lens), lets go, then the comparison opens.
- **Sample products** (src/assets/demo/{chips,crackers,granola}.webp, fictional brands: CRUNO 감자칩 오리지널 150g, MIRA
  쌀과자 120g, TAVO 그래놀라 500g) float in the camera view (`.demo-scene` inside the stage, under the +, dock and cards;
  soft shadow, gentle bob, gliding between layouts — `sceneLayout()`): step 1 the chips under the +, step 2 chips left and
  crackers right (the tap lands on the crackers), step 4 all three in a row above the shelf panel. The snap flies the pack's
  image, and the cards, dock thumbnails and comparison use it as their thumbnail (`selection.cutoutDataUrl`). Vite emits them
  as assets/*.webp; serveDist allows webp (image/webp) for / and /preview/ (server/serve-dist.test.mjs). In the demo the
  comparison leaves out its same-size row (`[data-row=same]`) so it fits under the band at 360×640. A shield (fixed, above the app) swallows real touches; the caption band (caption ≤ 4 words, dots, Skip) is a
  fixed 46 px band under the header, and in the demo the comparison is compact (`.demo-on .compare-card`) so every result
  sits below the band; the floating products sit below the band and above the dock / shelf panel — asserted by geometry
  (and that the images load) in scripts/onboarding-browser.mjs at 390×844, 360×640 and 430×932.
- **Local only, torn down**: a layout effect in the App owns both ends (it runs before the demo's own effects, and its
  cleanup is the teardown, so StrictMode / remounts stay sound): on start it stops work in flight (a pending pick or snap,
  voice, research still running), sets aside the user's cards, active card, scan mode, snap skin and shelf list / selection /
  chips / aisle / session; on end it removes the demo's jobs, comparison and shelf rows and puts all of that back.
  "Show the demo again" does not fetch the login providers. Scans, background
  memory and shelf reads stay held during onboarding (`modalOpenRef`), the crosshair shows no "held" dimming in the demo,
  and no hint pill / held note shows while onboarding is open. No server calls (asserted).
- **Reduce motion**: each step's end state is set at once and stays 5.5 s; no ghost hand, no bob or glide.
- **Events**: `onboarding_page {page: 'demo'}` when it starts, `onboarding_demo_skipped {at_step: hold|tap|compare|shelf}`
  on Skip; the practice events, assets (public/onboarding/*), code and the server's onboarding/* serving are removed.
- Settings → Advanced → "Show the demo again" opens the demo alone (closes Settings).

## Owner feedback round (app-wide, with v5)
- Scan mode names: en "Target mode" / "Shelf" / "Pause"; ko "타겟 모드" / "진열대 스캔" / "일시정지"; zh "目标模式" /
  "货架扫描" / "暂停" — the mode button label, the mode-switch toast, the mode hints, the shelf panel ("진열대에서 n개 읽음")
  and the demo caption. "매대" is gone from the UI strings (the voice-command phrases are unchanged).
- The + has no dark circle behind it any more (the v4 halo is removed); a thin shadow on its strokes keeps it readable.
- The mode-switch toast is plain shadowed text over a soft blurred glow: no pill edge, no outline.

## Owner feedback round 2
- **Where do you shop?** A page right after Language (en "Where do you shop?", ko "어느 나라에서 쇼핑하세요?", zh "您在哪个国家购物？"):
  the same setting as Settings → Country (`howmuch-region`: prices, currency, units and the shopping sites the search uses —
  no new search logic). The detected country (device locale; or the saved choice) is preselected; the eight supported markets
  (those with MARKET_SITES: flag + name in the UI language) plus Other / Auto; one tap selects; Next / Skip this question
  (skipping keeps 'auto'; choosing the detected country while on auto keeps 'auto').
  Owner feedback 2026-12-08 (iPhone 13 mini, 375 pt: names were cut off): the tiles are **flag + two-letter code** (🇰🇷 KR) in
  three columns, so they always fit; the selected country's full name shows under the grid ("🇰🇷 South Korea"); each tile's
  accessible name is the full name. Checked at 360×640 and 375×812 in en / ko / zh (scrollWidth ≤ clientWidth for every tile,
  every tile inside the card, no sideways scroll). Events `onboarding_page {page: 'country'}`
  and `country_chosen {region, detected, changed}`; person property `shop_region` (the effective region: app config, sent
  with or without marketing consent, never among the marketing properties; also updated on a Settings change).
- **Smooth everywhere.** Pages cross-fade (the page left fades out ~200 ms as an inert, aria-hidden copy on the same spot while
  the new one fades in ~250 ms with a slight rise; the foot keeps one height on every page, the dots never move); the pages
  fade out onto the camera when they hand over to the demo (or end); demo captions cross-fade; cards, the comparison, the
  shelf panel and its rows fade and scale in, and the comparison, the dock and the shelf panel fade out before they go; packs
  glide between layouts and fade out when they leave; at the end the demo layer and its UI fade out and the app's dock fades
  back in. Reduce motion: opacity-only, short fades. Checked frame by frame in scripts/onboarding-browser.mjs (an in-page
  sampler on every animation frame: never a blank frame between pages, the pages overlap, the dots / button never jump, the
  caption never blanks, what leaves is faded on its last frame, the demo fades out).
- **Shake to pause** (5th step, after the shelf): the camera view wiggles (a phone icon shakes), auto-scan pauses — the toast
  says Pause, the mode button shows it, the packs dim — then a second shake brings Target mode back.
- **Shelf step = many products at once**: caption "Sweep a shelf — every item at once" (2 lines allowed in the band); the three
  packs line up, a price tag pops over each as it is read, five rows fill one after another (two more products from the same
  shelf come as rows only), then the best value (lowest unit price) gets its ★. On short screens the panel's chips are hidden
  in the demo so the packs and all rows fit.
