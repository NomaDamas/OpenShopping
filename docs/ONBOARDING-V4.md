# Onboarding v4: learn by doing on a realistic shelf (spec, 2026-12-07)

Owner feedback on v3: the design is weak, and the auto-playing demo on a drawn shelf is unrealistic. New users should
**learn each feature by doing it themselves**, guided step by step, on a **realistic shelf photo** that is wider than the
screen — only part of it is visible and the user turns the phone (or drags) to see the rest. Web first (the phone app shows
the web app); the native apps follow once the owner approves the web version.

## 1. Look

- One visual world: the question pages sit on the same shelf photo (blurred, darkened) with glass cards, so the onboarding
  already looks like the app's camera; large type, one question per card, generous spacing, big tap targets.
- Order stays: language → login → job → age → gender → consent → hands-on practice.

## 2. The practice shelf

- `public/onboarding/shelf.webp` — a photorealistic, wide snack-aisle photo with fictional brands (AI-generated, no real
  logos), plus `shelf.json` — each product's box (fractions of the photo), name, size and demo prices (store / online).
- The camera view shows the photo at screen height; the visible window is about 1/3 of its width. Moving the phone left /
  right pans it (iPhone app: CoreMotion forwarded as `howmuch-motion`; Android / browsers: `deviceorientation` /
  `devicemotion` rotation rate); edge arrows (press and hold) pan where there is no sensor. The + stays centred.
- Everything runs locally: no server calls, nothing to memory, history or the account; only onboarding events.

## 3. Missions (the user does each one; real app UI and gestures)

Each mission: a short coach card ("Turn your phone to look along the shelf"), a ghost-hand hint animation of the gesture
(repeats after 5 s without success), success feedback (tick + haptic where available) and the next mission. "Skip step" and
"Skip practice" always.

1. **Look around** — turn the phone (or drag the arrows) until ≥ 30 % of the shelf has passed.
2. **Point and hold** — aim the + at a product and hold still; the lock ring fills (1.3 s), the card flies into the dock.
3. **Tap to pick** — tap a different product on the screen; it is picked and its card is added.
4. **Draw to pick** — circle a product with a finger; its card is added.
5. **Open a card** — tap a card in the dock; the detail (prices, shops) opens; close it.
6. **Drag to compare** — hold a card and drop it on another; the comparison table opens; close it.
7. **Shake to pause** — shake the phone; auto-scan pauses (pause badge); shake again to resume. (No motion sensor: a
   "Pause" button stands in, with a note that shaking does it on the phone.)
8. **Swipe to change mode** — swipe sideways on the camera view; the mode switches to shelf mode.
9. **Sweep the shelf** — turn the phone along the shelf in shelf mode; rows fill and the best value gets a star.

Done: "You're ready" → the practice is torn down (demo cards, compare, shelf rows, mode and timers cleared, scan mode
restored) and the real camera starts. Settings → Advanced: "Practice again" replays §3; "Change my answers" opens the
questions.

Events: `onboarding_practice_step {step, index, result: done|skipped, ms}`, `onboarding_practice_skipped {at_step}`,
`onboarding_practice_done {steps_done}` (plus the v3 page events).

## 4. Testing

Browser test drives every mission with real gestures (pointer hold, tap, circle path, drag onto a card, synthetic
devicemotion shake, swipe, orientation pan), checks no server calls and the full teardown; screenshots of each mission on
a phone-sized viewport and on the real iPhone.

## 5. Implementation notes (web, 2026-12-07)

- Shelf data: `public/onboarding/shelf.json` — 54 product facings (box as fractions of `shelf.webp`, brand + flavour as printed,
  size, the shelf-tag price `store` in ₩ and a demo `online` price ≈ 8 % lower); boxes checked against the photo.
- Pages: `src/Onboarding.jsx` — the shelf photo (blurred, darkened, drifting) behind a glass card per question.
- Practice: `src/Practice.jsx` draws the visible window of the photo (photo at 74 % of the view height, about 1/5 of the shelf
  in view) into a canvas whose stream becomes the camera feed — the app's real pipeline (steady hold, tap / draw snap,
  cards, detail, drag-to-compare, shake, swipe, shelf reads) runs on it. `src/lib/practice-shelf.js` answers the app's own
  requests locally while the practice runs (segmentation → the product box under the point, research → the product's demo
  prices from three fictional shops, shelf reads → the products in view, decisions → compare / best value); nothing reaches a
  server and nothing is remembered. Missions are recognised from the app's own analytics events (`analytics.intercept`),
  which are then dropped — only onboarding events are sent. Pan: iPhone app `howmuch-motion.yaw` (°/s; the shell now sends
  it), browsers `devicemotion.rotationRate.gamma`, edge arrows (press and hold). App `practiceApi.finish()` removes the
  practice's cards, decision, shelf rows, memory / history changes, restores scan mode and skin, then the camera starts.
- Test: `scripts/onboarding-browser.mjs` (real gestures for all nine missions), `src/lib/practice-shelf.test.mjs`.
