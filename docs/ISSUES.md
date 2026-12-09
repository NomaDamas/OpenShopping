# Issue and sub-issue register

Use these issue keys in GitHub. Each parent issue must link its sub-issues and may merge only after every acceptance check passes.

## HM-1 Camera and selection

- HM-1.1 Camera permission, orientation, and denial recovery
- HM-1.2 Auto / Touch-draw toggle and session persistence
- HM-1.3 Tap-to-select without persistent bounding-box chrome
- HM-1.4 Freeform draw path, simplify, clear, and retry
- HM-1.5 Stable-frame capture and duplicate suppression

**Acceptance:** mobile Safari and Chrome can open the camera; the user can switch modes, select one object, retry, and see a clear in-progress state.

## HM-2 Segmentation and spatial tracking

- HM-2.1 Segmentation provider interface and mock mask
- HM-2.2 Feathered transparent cutout renderer
- HM-2.3 Device-side object tracking between responses
- HM-2.4 Occlusion/loss timeout and reacquisition
- HM-2.5 Edge-aware 3D-like HUD placement and perspective
- HM-2.6 Segmentation-first dashed preview before identity; never a full-screen panel.
- HM-2.7 Multi-object registry with stable track IDs, up to four independent automatic research jobs/cards, tap-to-switch, and an active-card/cost cap. Each manual selection adds its own subject; previous investigations continue until individually dismissed.
- HM-2.8 Acquire/lost hysteresis to prevent flicker during brief occlusion.
- HM-2.9 Camera transform tests for cover, rotation, mirror, and safe areas.

**Acceptance:** the card follows the object, never relies on a persistent rectangle, disappears when the object leaves view, and returns when reacquired.

## HM-3 Commercial VLM identification

- HM-3.1 Strict schema and malformed-response retry
- HM-3.2 Cutout plus surrounding-scene prompt
- HM-3.3 Candidate reconciliation and uncertainty copy
- HM-3.4 Generic, produce, apparel, electronics prompt fixtures

**Acceptance:** no OCR dependency; VLM returns candidate identity and search queries with confidence and explicit unknown states.

## HM-4 Agentic visual and text research

- HM-4.1 `visual_search` tool contract
- HM-4.2 `text_search` tool contract
- HM-4.3 Concurrent visual/text research run
- HM-4.4 Browser Use/Playwright evidence adapter
- HM-4.5 Crawl4AI/Firecrawl/SearXNG permitted extraction adapter
- HM-4.6 Evidence schema and source timestamp
- HM-4.7 Research state machine with concurrent visual/text branches and stale-run cancellation.
- HM-4.8 AI evidence reviewer binding each offer to URL/page evidence, merchant, condition, availability, currency, and timestamp.
- HM-4.9 Reject unsupported, login-only, snippet-only, stale, or title-mismatched offers.
- HM-4.10 Provider fallback prohibition: failures return typed `research_unavailable`; no silent search API substitution.
- HM-4.11 Visual-search provenance without storing raw frames by default.

**Acceptance:** every shown offer has source evidence; tool failure yields a visible no-result state; no search API fallback is silently introduced.

## HM-5 Price normalization

- HM-5.1 Currency, shipping, and condition normalization
- HM-5.2 Duplicate URL and outlier removal
- HM-5.3 Lowest verified price plus median/range
- HM-5.4 TTL cache, rate limits, and request coalescing

**Acceptance:** output distinguishes new/used/refurbished and exposes checked time, confidence, source count, and no-result states.

## HM-6 Privacy and playful person mode

- HM-6.1 Ephemeral frame processing and retention config
- HM-6.2 Anonymous event schema and delete-session action
- HM-6.3 Explicit opt-in person mode
- HM-6.4 Style/game card with sensitive-inference blocks

**Acceptance:** raw frames are not stored by default; person mode never emits attractiveness, body value, age, health, race, or body measurement claims.

## HM-7 Web release gate

- HM-7.1 Local demo script and fixture dataset
- HM-7.2 Provider terms checklist and attribution UI
- HM-7.3 Mobile Safari/Chrome smoke test
- HM-7.4 Accessibility and reduced-motion pass
- HM-7.5 Isolated GPT-6.2 Astra High review and merge gate
- HM-7.6 Multi-object enter/leave/occlusion fixture.
- HM-7.7 Segmentation-first dashed-preview visual fixture.
- HM-7.8 Missing URL/stale/mismatch/unavailable/provider-error evidence fixtures.
- HM-7.9 Short-lived QR/deep-link pairing to the same research job.
- HM-7.10 Versioned TypeScript/Python SDK and OpenAPI/MCP contract fixtures.

**Acceptance:** build, tests, smoke test, provider checklist, and isolated review pass before merge.

**PR checklist:** no persistent bounding box; multi-object lifecycle tests; dashed preview before identity; evidence for every price; no silent fallback; AGPL source link and provider terms; QR/REST/MCP/SDK compatibility; tests, build, mobile smoke, and isolated GPT-6.2 Astra High review pass.

## HM-8 Native app after web acceptance

- HM-8.1 iOS AVFoundation/SwiftUI shell
- HM-8.2 Android CameraX/Compose shell
- HM-8.3 ARKit/ARCore anchors and offline fallback
- HM-8.4 Store privacy, permissions, crash and performance readiness
- HM-8.5 Native multi-object tracking parity
- HM-8.6 QR handoff from native camera to research job
- HM-8.7 Public TypeScript/Python SDK release and migration notes

**Acceptance:** native clients consume the same API contracts and preserve the web overlay behavior.

## HM-9 Auth & BYOK UX (OAuth login and Bring Your Own Key)

- HM-9.1 OAuth sign-in flow (Google / Apple / GitHub) in Settings, non-blocking for anonymous demo use
- HM-9.2 Session & preference sync (saved comparison history, language, quota tier)
- HM-9.3 BYOK (Bring Your Own Key) settings panel with key validation, model selection, and clear hosted-vs-BYOK quota routing (keys never logged or committed)

**Acceptance:** users can either sign in via OAuth or enter their own API key safely, while anonymous camera use remains friction-free.

## HM-10 AI Smart Glasses Hardware Integration & Field Validation

- HM-10.1 Android XR / optical see-through AR glasses field test (`?glasses=1`, `#000` optical transparency, readability in bright store lighting)
- HM-10.2 Bluetooth audio / camera smart glasses hands-free verification (1.3 s gaze lock, TTS spoken feedback, tap-to-talk trigger)
- HM-10.3 Closed-ecosystem companion SDK bridges (e.g. Meta Ray-Ban Wearables SDK / visionOS native handoff) forwarding JPEG frame + voice to `POST /api/decide` and speaking `result.spoken`

**Acceptance:** hands-free gaze scan and voice Q&A complete reliably on real smart glasses hardware without touching a phone screen.

## HM-11 In-Store Onboarding & Zero-Friction Label Guidance

- HM-11.1 First-run 2-step micro-onboarding (skippable): (1) hold `+` 1.3s to snap & price, (2) hold a card or thumbnail 0.85 s & drag to compare or onto the ask bar, (3) show sticker/label only when comparing in-store unit prices
- HM-11.2 Contextual non-intrusive label hint: never nag during online lookups; show compact `[가격표 비추기]` inside CompareCard cells only when store price or weight is missing

**Acceptance:** first-time shoppers understand scanning, drag-comparing, and label close-ups in under 10 seconds without reading a manual.

## HM-12 Vision-Only Physical Size / Length Estimation (Deferred)

- **Scope decision:** Keep printed package capacity/size text extraction (`g/kg/lb/oz/ml/L`, `2+1`) in production; defer monocular/LiDAR physical dimension estimation to this issue.
- **Why deferred:** On non-LiDAR monocular phones (e.g., iPhone 13 mini), depth estimation has 15–30% variance that hurts product-search precision and plane-calibration gestures break instant-scan UX.
- **Future path:** Silent bounding-box physical dimension hints on LiDAR-equipped devices (ARKit SceneDepth / ARCore Depth API) with zero extra user gestures.

## HM-13 Online Price Market for Non-Korean Regions — implemented 2026-12-04, field check pending

- Done: the search market follows Settings → 국가/지역 (KR, US, JP, GB, EU, CA, AU). Market-specific domains, search words and prompts; prices kept in the market currency; other countries' stores and currencies rejected; caches never cross markets. See PRODUCT_DECISIONS §12.
- Pending: in-store checks in a non-Korean market; tuning each market's domain list on real results.

## HM-14 On-Device Verification Backlog (iPhone 13 mini / Android)

Code-complete but not yet confirmed by hand on a device:
- Sideways drag thumbnail → thumbnail and card → thumbnail (native scroll is blocked once armed; confirm on iOS Safari/WKWebView and Android Chrome).
- Shake-to-lock in mobile Safari (needs the DeviceMotion permission prompt, asked on the first camera tap).
- Glasses-mode tap-to-talk and TTS unlock on iOS.
- Voice recognition stability after the `Voice.swift` session-guard rewrite.
- Dock collapse by swiping down on the handle row; the "max 5" message when dropping a 6th compare item.
- Phone memory sharing to `/monitor` (turn on in the memory dashboard).
- Android: Volume Up now changes the volume again (APK rebuilt, not installed on a device).
- Compare table on a real phone with 3–5 items; add-info chooser → tag capture → Cancel returns to the comparison.
- Drop-target lens and strip edge auto-scroll while dragging; shake pause / resume haptics (native iOS bridge).
- Memory dashboard photos and scenes on the phone and on `/monitor`; search-site voice commands ("쿠팡 빼고 검색해줘").


## HM-15 — AR pins that survive walking (6 DoF) — done in the iOS app (§18); Android / browsers keep motion-sensor pins with reset
AR mode now pins price tags by default with the motion sensors (turning away and back keeps them in place). Pins that stay put while you walk need ARKit; ARKit cannot share the camera with the web view's getUserMedia, so AR mode would have to run on a native ARKit view that also feeds frames to the web app. Today the separate "공간 보기" session does that.

## HM-16 — Hardware echo cancellation on iPhone (duplex works today with the software echo check, §18)
With Apple voice processing on, the iPhone 13 mini test device delivered no microphone buffers (route: built-in mic / speaker), even with the input wired into the graph and a fresh engine per session. The app detects this within 1.5 s and listens without it, ignoring its own spoken answer. Next: try `AVAudioSession` mode `.voiceChat` with `setPreferredInput`, or the `AVAudioUnit` VPIO directly, on more devices.

## HM-17 — Native screen (after the product settles)
Today the iPhone app is a native shell (speech, haptics, on-device cut-out and text check, ARKit, keyboard) around a React screen. Moving the screen itself to native (SwiftUI / UIKit) once the product is stable would give:
- **AR that feels real:** labels and outlines drawn in the same frame as the camera image (no lag or slip between video and tags), 60 fps tracking, full camera resolution, LiDAR depth directly.
- **Camera without WebKit quirks:** no preview shrinking after the background, no frame hand-off between AR engine and page, faster label scans (frames straight to Vision).
- **HUD:** native glass materials and blur, smoother gestures and drags, lower battery use.
Costs: a second screen codebase per platform (Android Kotlin too), slower iteration (app updates instead of server deploys), App Store review for every change. Plan: move the camera + HUD layer first, keep sheets and settings shared.

## HM-18 — Native iPhone and Android apps in parallel ([#53](https://github.com/NomaDamas/OpenShopping/issues/53))
Detailed plan in the issue: shared server APIs unchanged; phase 0 contract (OpenAPI + recorded fixtures), design tokens and strings exported; then camera/cards, compare/voice/label/memory, AR/settings on both platforms in parallel, with `docs/PRODUCT_DECISIONS.md` as the acceptance checklist.

- **HM-18 addendum (2026-12-06):** shelf map with native AR tracking (ARKit / ARCore): anchor each shelf row read at its world position, show which part of the shelf is read, re-highlight the pick when the camera returns; dedupe rows by anchor. Agreed with the owner; see #53 comment.
