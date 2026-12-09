# HowMuch AI Smart Glasses Mode (Beta)

HowMuch is designed so the same backend (`/api/research`, `/api/decide`, `/api/observe`, `/agent/segment`) and web client can run on **AI smart glasses** as well as phones.

## Activation
- Turn on **AI 글래스 HUD (Beta)** / **AI Glasses HUD (Beta)** in **Settings**, or open `https://how-much.jinminseong.com/?glasses=1`.

## What Changes in Glasses Mode
1. **Optical See-Through HUD (`#000` ground):** pure black background (transparent on waveguide / birdbath AR displays such as XREAL, Rokid, or Android XR glasses) and no dense touch chrome (thumbnails, drag strips, ask bar).
2. **Hands-Free 1.3 s Gaze / Crosshair Lock (`+`):** hold the center `+` on a product for about 1.3 s (slight head shake is tolerated) to snap a tight object box and price it without touching anything.
3. **Spoken Audio Feedback (TTS):** every price verdict and shelf decision includes a concise `spoken` line read aloud (`src/lib/speak.js`), so screenless camera + audio glasses work too. The first tap also unlocks speech output on iOS, which blocks speech that no gesture started.
4. **Temple Tap / Button Trigger:** a single tap anywhere on the view (a temple tap or touchpad tap on Android-based glasses arrives as a screen tap), `Space` or `Enter` starts or stops voice asking (`"이 중에 가성비 뭐야?"`, `"아까 본 거랑 비교해줘"`).

## Hardware Compatibility Matrix
| Glasses Type | How HowMuch Runs | Status |
| --- | --- | --- |
| **Android XR / Android-based AR glasses (e.g. Rokid, XREAL Beam, INMO)** | Open `https://how-much.jinminseong.com/?glasses=1` or install the Android WebView APK (`native/android`) | Code ready, not field-tested (HM-10). |
| **Audio + Bluetooth glasses paired with iPhone / Android** | Run HowMuch on the phone in glasses mode with Bluetooth mic/speaker routing | Code ready (iOS `Voice.swift` uses `.allowBluetoothHFP` + `.defaultToSpeaker` + `.mixWithOthers`), not field-tested |
| **Closed vendor smart glasses (e.g. Meta Ray-Ban, proprietary OS)** | Needs the vendor companion SDK to forward a JPEG frame + mic audio to `POST /api/decide` and play `result.spoken` | API contract ready; vendor bridge not built (needs vendor SDK and device) |
