# Onboarding v3: live demo on the real app screen, one question per page (spec, 2026-12-07)

Owner feedback on v2: the feature tour must show the **real app screen working** (a demo), not separate illustrations; and
login plus the survey questions must be **one per page** — all on one page was overwhelming. Same on web, iOS and Android.
Data, consent rules and events of SEGMENTS-LOGIN / ONBOARDING-V2 stay (plus the events below).

## Flow (first launch; full screen — NOT a modal over the camera; Skip on every page ends at once, nothing asked)

Order (owner, 2026-12-07): **language → login → a few questions (one per page) → the app itself, running as a live demo.**
The onboarding pages are full-screen app pages with motion (the app's glass style, a subtle animated background drawn from the
app's own pieces — the + / lock ring, cards drifting), never a dialog floating over the camera.

1. **Language** — HowMuch logo + one line; English · 한국어 · 中文 (switches the app language immediately).
2. **Log in** — Apple · Google (only configured providers) and "Continue without logging in"; one line on what login gives.
3. **What do you do?** — chips; 기타 (직접 입력) opens the text field (≤ 40, cleaned as v2). Skip / Next / Back.
4. **Age range** — hidden when the login supplied one. Skip / Next / Back.
5. **Gender** — 남성 · 여성 · 논바이너리 · 응답하지 않음. Skip / Next / Back.
6. **Marketing consent** — what it is for, optional, changeable in Settings, 14+ notice, privacy / terms; **Agree** / **Not now**.
7. **Live demo on the real main screen** — the onboarding pages give way to the real camera screen in **demo mode**:
   - The camera view shows a drawn demo shelf (works without camera permission and in the Simulator / emulator). The real UI
     (crosshair, dock, cards, detail, compare, shelf panel, ask bar) runs a script with **local demo data** — no server calls,
     nothing to memory, history, analytics (except onboarding events) or the account.
   - Coach-mark bubble (glass, one short sentence, step dots, **Next** and **Skip demo**):
     1. *Point and hold* — the + moves onto a product, the lock ring fills (1.3 s), the scan runs, the card flies into the dock.
     2. *Details* — the card opens its detail (price range, shops), then closes.
     3. *Label* — the label scan frame on the product's label, text types out, "Model found".
     4. *Compare* — a second product is scanned, one card is dragged onto the other, the real comparison table opens.
     5. *Shelf mode (Beta)* — the mode button switches, the keyframe flash runs, rows fill, the best value gets a star.
     6. *Just ask* — mic pulses, "Which is the best value?" types into the ask bar, the answer card appears.
   - Each step plays by itself (~3–4 s); Next jumps ahead; real gestures don't break it; reduce motion shows end states.
   - At the end (or Skip demo) demo mode is fully torn down and the real camera starts: "You're ready" toast.

Progress dots across pages 1–6; Back on pages 2–6. Settings → Advanced: "Show the demo again" replays page 7, "Change my
answers" opens pages 3–6.

Events (added): `onboarding_demo_step {step, index}`, `onboarding_demo_skipped {at_step}`, `onboarding_page` for every page
(`language`, `login`, `job`, `age`, `gender`, `consent`, `demo`).

## Testing

Web: scripts/onboarding-browser.mjs covers the demo (each step shows the real component: crosshair lock, a dock card,
detail, label frame, compare table, shelf rows, answer card), Skip demo, teardown (no demo cards left, no server calls during
the demo), one question per page with Skip/Back, consent page Agree / Not now. Native: Simulator / emulator screenshots of
each demo step and each question page.

## Implementation notes (web, 2026-12-07)

- Pages: `src/Onboarding.jsx` (full-screen `.onboarding.ob3`, backdrop of the + / lock ring and drifting cards, Back / Skip /
  Next per page, Agree / Not now). Store: `src/lib/account.js` (`onboarding` = `first | demo | edit`, `obStage` = `pages | demo`;
  `completeOnboarding` on the consent page starts the demo on first launch; `holdsCamera` keeps the camera off during the pages
  and the demo; Settings "Show the demo again" = `openOnboarding('demo')`).
- Demo: `src/Demo.jsx` draws the shelf (a panning canvas over the camera view) and drives the real App state through
  `demoApi` in `src/main.jsx` (lock ring, snap animation, demo jobs in the dock, `detail`, label capture frame + `TypeOut`,
  `buildMultiCompare` → the real compare card, shelf mode + `sanitizeShelf` rows + pick, ask bar + answer card). The camera
  stays stopped (`ready` false), so no scan / memory / segment pipeline runs; a transparent shield takes real gestures; the
  detail-open and memory-share effects skip while the demo runs. `finish()` deletes the demo jobs, clears decision / detail /
  capture / shelf / voice, restores the scan mode and shows "You're ready"; then the camera starts.
- Reduce motion: no pans or typing; each step keeps its end state (`TypeOut` shows the whole text).
- Test: `scripts/onboarding-browser.mjs` (10 scenarios).
