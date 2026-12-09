# HowMuch Visual Intelligence UX & Decision Contract

## Overview

HowMuch combines real-time camera segmentation and price research with an in-store **Visual Intelligence** decision flow. A shopper holds up their phone anywhere (supermarket, drugstore, electronics aisle, convenience store — no product category restriction), points at one or many items, and either:

- **Does nothing (Auto default):** stable objects are cut out and priced automatically.
- **Taps or draws directly on an object:** no mode switch is required; a tap selects immediately (on-device iOS Vision `Lift` first, SAM fallback) and a stroke over an object or loop around it segments that target.
- **Asks a question (Voice or Text):** HowMuch scans the visible items, highlights **one best pick** on the live camera, displays a translucent glass verdict card at the bottom, and enriches the pick with grounded online prices and deterministic unit prices (`10g당`, `100g당`, `100ml당`, `1개당`).
- **Compares with something seen earlier:** every scanned or picked item stays in the bottom thumbnail strip (up to 12 items). Long-pressing a card or thumbnail (0.85 s) and dropping it on another one, or asking by voice/text ("아까 본 거랑 뭐가 더 좋아?"), opens the same glass **CompareCard** (2 items full width, 3–5 items as a table).

---

## Screen Layout & Interaction Contract

1. **No Mode Switch**
   - The legacy `[Auto | Touch · Draw]` bottom switch is removed.
   - Automatic recognition is always on by default (and pauses cleanly while speaking, deciding, or reading a frozen view).
   - The camera gesture layer is always enabled: tapping selects an object, dragging strokes over it.

2. **Rainbow Edge Aura (`src/EdgeAura.jsx`)**
   - A Gaussian-blurred rounded SVG rectangle that hugs the phone's walls (corner radius 48, drawn at the real screen size so corners stay circular on every phone). It never fills the screen and has no hard line.
   - **Idle:** hidden (`opacity: 0`), fades in and out.
   - **Working** (segmenting, identifying, researching, deciding): 38 px rainbow wall (`#a974ff`, `#5ce1e6`, `#c8ff5a`, `#ff6ec7`, `#6c8cff`) humming every ~0.85 s.
   - **Listening** (voice active): wall thickness and brightness follow microphone loudness (`--amp`, `0..1`).

3. **Default Skin — Frame Snap (`액자 스캔`) & Optional AR mode (Beta) (`Settings > Scan style`)**
   - **Frame Snap (`frame`, default):** displays a subtle center `+` crosshair with a 1.3 s calibrated lock-on ring. Holding steady (or tapping/drawing anywhere immediately) highlights the target with **4 rounded corner brackets (transparent edges)**, runs a brief holographic grid scan sweep, flashes a shutter snap, and flies the cropped rectangle cleanly into the bottom Dock card (`조사 중…`) with **zero live tracking trail** on the camera. Works identically on iOS, Android Chrome (with installable PWA `manifest.webmanifest`), and desktop browsers.
   - **AR mode (`ar`, optional Beta skin in Settings):** preserves full organic rounded silhouette cut-out (`smoothContoursPath`), holographic scan mesh + leading neon beam, and live tracking (`Lift` on iPhone / SAM fallback).
   - **Quiet Background Shelf Observer (`POST /api/observe`):** when the camera has been steady on a new scene for 2.4 s (15 s cool-down), visible shelf items and the aisle are logged into a session memory (45-minute TTL enforced every minute, max 30 items, deduped by normalized name). Inspect it in Settings → 백그라운드 관측 대시보드, or on the computer at `http://localhost:8787/monitor` (dev: Vite proxies `/monitor`).
   - **Conservative Broad Category Loading:** before model confirmation completes, shows only safe broad categories (`전자기기`, `생활용품`, `식품·음료`, etc.) when high-confidence, avoiding misleading early guesses.

3. **Streaming Ask Bar + Bottom Glass Verdict Card (never a chat log)**
   - Speech streams character by character into the auto-growing ask bar itself (no floating caption). Focusing the bar opens the keyboard only: no inner box, no auto-popup chips.
   - Mic: a tap toggles listening; a hold of 650 ms or more works as push-to-talk.
   - Cards or thumbnails dropped on the ask bar become `[📎 name ×]` chips (the order HUD) and are sent as `attachedIds`.
   - Answers replace a single translucent **glass** bottom card (`DecisionCard` or `CompareCard`). While a shelf pick is still provisional (`pendingWinner`), the card shows both candidates and no highlight box, so a winner never visibly flips.

4. **AR Highlight + Arm-Fatigue Relief**
   - When a shelf pick returns a normalized `box`, the app attempts an on-device `Lift` cut-out at the box center on iOS; when shelf items are tightly packed and lumped together, it falls back cleanly to a glowing rounded highlight box + badge (`★ 추천`) tracked on the live camera, with small interactive dots marking runner-up alternatives.
   - Tilting the phone downward (gyro `beta < 24°`) or tapping the freeze control smoothly pauses the captured frame behind the glass so the user can lower their arm to read, then resumes live view when raised (`beta > 52°`) or tapped.

5. **Unified "Compare" (3 Entry Points → 1 CompareCard)**
   - **Drag (visual):** long-press a card or thumbnail for 0.85 s (18 px finger slop) → drop on another thumbnail (compare), on an open CompareCard (add, up to 5), or on the ask bar (attach). Once armed, native scrolling is blocked so a sideways drag is not stolen by the strip.
   - **Voice / text:** *"아까 본 거랑 뭐가 더 좋아?"*, *"2+1이 진짜 이득이야?"*, *"1oz당으로 비교해줘"*. With a CompareCard open, price/unit/origin follow-ups re-run that same comparison.
   - **Quick chips:** `가성비 최고?`, `아까 거랑 비교`, `뭐가 제일 나아?` (opened from the ✦ button only).
   - The old one-tap `⇄` buttons were removed: drag and voice cover the same need without extra chrome.

6. **Country-aware unit prices and search market**: see `PRODUCT_DECISIONS.md` §8 and §12. Every unit price on screen comes from `src/lib/units.js` (shared by browser and server). Compare verdicts are stated in the pack you actually buy; the per-unit gap, trade-offs and a weight-vs-volume note are small lines under the verdict.

---

## Voice Bridge (`src/lib/voice.js` & `native/ios/Shell/Voice.swift`)

- **iOS App Shell:** `VoiceBridge` (`WKScriptMessageHandler` named `voice`) uses `SFSpeechRecognizer` + `AVAudioEngine` input taps to stream live Korean/English partial transcripts and ~30 Hz smoothed RMS loudness into `window.__howmuchVoice`. Requires `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in `Shell/Info.plist`.
- **Web Browsers:** falls back to `SpeechRecognition` / `webkitSpeechRecognition` plus `getUserMedia({ audio: true })` with Web Audio `AnalyserNode` for live loudness. The gateway's `Permissions-Policy` permits `microphone=(self)`.

---

## Public Decision API Contract (`POST /api/decide`, `server/decide.mjs`)

- **Request:**
  ```json
  {
    "frameDataUrl": "data:image/jpeg;base64,...",
    "question": "잇몸에 좋은 가성비 뭐야?",
    "history": [{ "id": "j-1", "name": "...", "storePrice": 2900, "storePriceText": "₩2,900", "sizeText": "120g", "unitPrice": 242, "unitLabel": "10g당 242원", "onlinePrice": 2400, "onlinePriceText": "₩2,400", "onlineUrl": "https://..." }],
    "compareIds": ["j-1", "p-2"],
    "attachedIds": ["j-3"],
    "activeHistoryId": "j-1",
    "selectedBox": { "x": 0.2, "y": 0.3, "width": 0.25, "height": 0.3 },
    "locale": "ko-KR",
    "region": "KR",
    "currency": "KRW",
    "unitSystem": "metric"
  }
  ```
- **Streaming NDJSON Response (`Accept: application/x-ndjson`):**
  - `{"phase":"scanning"}` or `{"phase":"comparing"}`
  - `{"phase":"picked","decision":{ ...enriching:true }}` (immediate highlight + first verdict)
  - `{"phase":"enriching"}`
  - `{"result":{ mode, question, headline, spoken, pick, alternatives, scannedCount, compare, enriching:false, pendingWinner, completedAt }}`
- **Deterministic Unit-Price Math (`src/lib/units.js`, wrapped by `calcUnitPrice`):** all unit prices (including `120g x 3`, `140gx3`, `2+1`, `2L + 1.8L`, `16 oz`, `2 lb`, `12 fl oz`) are calculated in code, never by model arithmetic. Price/unit/bundle questions keep the deterministic verdict; the LLM verdict is used only for origin, grade, ingredients and similar. Missing sizes are reported as unconfirmed rather than guessed. `region` / `currency` / `unitSystem` are optional; the server derives them from `locale` when absent.
- **Core Injection:** `createAgentServer(baseResearch, { ..., decide })` allows private hosting deployments to plug in custom multi-stage vision and fast-search enrichment engines while keeping the open-source contract identical.
