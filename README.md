# 🛒 OpenShopping

**Point your phone at a product in a store and know: what it is, what it costs online, and whether to buy it here.**

OpenShopping is an open-source, camera-first shopping agent. There's no shutter button and nothing to type. It reads the product and
its shelf tag, names the product with Google Lens, checks real prices on the shops' own pages, and helps you decide. It runs on
**your own API keys**.

> Formerly **HowMuch**. The app and parts of the code still use that name (the app's title, `HOWMUCH_*` settings, the `HowMuchClient` SDK).

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-22%2B-brightgreen)
![Languages](https://img.shields.io/badge/UI-English%20·%20한국어%20·%20中文-orange)

---

## 📑 Index

| | Section | What you'll find |
|---|---|---|
| 🚀 | [Quick start](#-quick-start) | Running in 3 commands |
| 🔑 | [Keys you need](#-keys-you-need) | Which keys to get, where to get them, and what they cost |
| ✨ | [What it does](#-what-it-does) | Features |
| 🧠 | [How a price is found](#-how-a-price-is-found) | The pipeline, step by step |
| 📱 | [Use it on your phone](#-use-it-on-your-phone) | Using it from your phone on the same Wi-Fi |
| 🏗️ | [Where things run](#️-where-things-run) | Your PC, a server, or the phone app |
| 🔐 | [Your keys and privacy](#-your-keys-and-privacy) | How keys are stored and what is sent where |
| 💰 | [Cost per scan](#-cost-per-scan) | How the cost is made up, cost per month, why it runs on your own keys |
| 🧩 | [Integrate](#-integrate) | REST, MCP, TypeScript and Python |
| 🧪 | [Test](#-test) | Unit and browser tests |
| 🗂️ | [Project layout](#️-project-layout) | Where the code is |
| 🤝 | [Contributing · Security · License](#-contributing--security--license) | |

---

## 🚀 Quick start

Requirements: **Node 22+** and npm.

```sh
git clone https://github.com/NomaDamas/OpenShopping.git
cd OpenShopping
npm ci
npm run demo
```

1. Open **http://localhost:5173** and allow the camera.
2. In onboarding, at **"Connect your keys / 내 키 연결"**, paste your keys ([which ones](#-keys-you-need)) and press **Check**.
3. Point the **+** at a product and hold it there for about a second. The name appears first, then verified prices.

> 💡 **Using a shell file instead of the app screen?** Put `VLM_API_KEY`, `VLM_BASE_URL`, `VLM_MODEL` and `SERPAPI_KEY` in your
> shell or in an untracked `.env` file (see [`.env.example`](.env.example)). Requests from the app then work without entering
> keys. Never prefix secrets with `VITE_`.

> 🤖 **Installing with an AI agent?** Paste this into Claude Code, Codex or another coding agent: *"Clone
> https://github.com/NomaDamas/OpenShopping.git, follow AGENTS.md, and run the demo."*

<details>
<summary>⚙️ Optional extras</summary>

- **Run the processes separately:** `npm run demo:agent` (research agent, :8791), `npm run demo:api` (API, :8787) and
  `npm run dev` (web app, :5173). On a server: `npm run api` + `npm run agent` behind your own HTTPS.
- **Sharper object outlines on a PC without an iPhone:** add the SAM 2.1 segmentation model (Python 3.10+, Apache-2.0) with
  `bash scripts/setup-segmentation.sh`, and optionally `--detector-only` (3.8 MB). Without it, the box around the + is used.
- **Timeouts:** `RESEARCH_TIMEOUT_MS` (default 180000; the API accepts 1–600 s).
- **Star prompt:** `npm install` / `npm run demo` ask once whether to star the repo on GitHub `[Y/n]`, through your own `gh`
  login. Your answer is remembered. To turn the prompt off, set `HOWMUCH_NO_STAR_PROMPT=1` or run in CI.

</details>

---

## 🔑 Keys you need

| Key | What it is for | Where to get it | Cost |
|---|---|---|---|
| 🤖 **AI model**: OpenAI **or** xAI | Price search (hosted web search) and reading labels | [OpenAI](https://platform.openai.com/api-keys) · [xAI](https://console.x.ai) | Pay per use ([cost per scan](#-cost-per-scan)) |
| 🔎 **SerpApi** (Google Lens, required) | Naming the product from the photo | [serpapi.com](https://serpapi.com/manage-api-key) | 250 free searches a month; then from $25 for 1,000 |

Which AI providers can search prices? OpenShopping uses the **Responses API** (`/responses`) with images and the provider's hosted
**`web_search`** tool:

| Provider | Price search | Notes |
|---|---|---|
| ✅ OpenAI | yes | Images and web search |
| ✅ xAI (Grok) | yes | Images and web search (up to 5 domains per search) |
| 🧪 OpenRouter | beta | **Check** tells you whether the chosen model accepts `web_search` |
| ⛔ Google Gemini | no | Its OpenAI-compatible endpoint has no Responses API |

**Check** calls `GET /models` (free), then makes one tiny Responses call with a 1-pixel image and `web_search` (well under a
cent). The SerpApi key is checked against its free account page. Each key gets a status chip: works / key refused / no credit /
cannot search prices.

---

## ✨ What it does

- 👀 **Know:** hold the phone at a product, tap it, or draw around it. The name and market price appear next to it.
  - **Label scan** reads the front label or the price tag.
  - **Shelf mode** reads every tag on a shelf and finds the best value.
- ⚖️ **Decide:**
  - The store price against online, unit prices, two products or a whole shelf.
  - The right option (size or colour).
  - **Your criteria** ("가성비", "reviews", "sugar-free", a budget).
  - **Your rules** (allergies, vegan, skin type), which give a pass / caution / overpriced verdict.
- 🛒 **Buy:** a cart with the exact option, the real total (shipping included) and a price re-check before checkout. Checkout
  happens on the shop's own page. OpenShopping never touches card data.
- 🌍 **Anywhere:** the shops and currency of the country you are in. On request, it compares with the country you live in.
- 🗣️ **Ask:** voice or text ("which of these two is cheaper?") in English · 한국어 · 中文.

---

## 🧠 How a price is found

```
📷 camera ──► 🔤 on-device text read (name, size, shelf tag)
          └─► 🔎 Google Lens (SerpApi, your key) ──► product name   ← shown at once
                                                        │
                    🤖 research agent (your AI key, hosted web search)
                       ├─ searches the market's shops for that exact name
                       └─ ✅ verifies each price on the shop's page
                          (exact option · new · in stock), corrects or drops it
                                                        │
                                   💬 price card · seller list · decide · cart
```

- **Lens names it; the agent prices it.** Lens matches are only *candidates*. A price is shown as final only after it has been
  verified on a product page. Lens's cheapest match is often an accessory, a used item or another variant.
- **The print wins.** If the label says 40 mm and Lens says 44 mm, the label's value is used.
- **Fallback:** if Lens finds nothing, or something that isn't a product, the AI model identifies the photo instead.
- **Honest gaps:** a price that can't be confirmed is labelled ("type only", "no seller found"). Nothing is guessed.
- **Measured** on 15 catalog photos: the exact product with a price in the expected range **11/15** (7/15 before Lens), price in
  the expected range 13/15, median 8.2 s.

More detail: [research architecture](docs/ARCHITECTURE.md) · [research evidence](docs/AGENT_RESEARCH.md) ·
[product direction](docs/PRODUCT_DIRECTION.md)

---

## 📱 Use it on your phone

The camera needs **HTTPS** on a phone. `npm run demo:phone` serves the app on your Wi-Fi with a private, local certificate.

1. Stop `npm run demo`, then run **`npm run demo:phone`**. This needs OpenSSL with `-addext`. Set `HOWMUCH_LAN_IP` if your PC
   has several network adapters. The command builds the app, creates a local CA and a 7-day certificate under `.howmuch/tls`,
   and serves the app on port 8443.
2. Copy **only** `.howmuch/tls/ca.crt` to the phone (AirDrop / USB) and compare its SHA-256 fingerprint with the launch output.
   Never share any `.key` file.
   - 🍎 iOS: Settings → General → VPN & Device Management (install), then General → About → Certificate Trust Settings (turn it on).
   - 🤖 Android: Security → Encryption & credentials → Install a certificate → CA certificate.
3. On the PC, open **http://localhost:5173 → Settings → Connect phone (QR)**. Scan it with the phone, check the HTTPS address, and tap
   **Connect**. The code works once and expires after 5 minutes.
4. Can't connect? Both devices must be on the same Wi-Fi, client isolation must be off, the firewall must allow port 8443, and
   the certificate must match the current IP. Restart the launcher after changing Wi-Fi.

To check pairing without a phone, run `npm run build && npm run smoke:pairing`.

---

## 🏗️ Where things run

| How you use it | Where the agent runs | Needs a PC or server? |
|---|---|---|
| 💻 **Browser on your PC** (`npm run demo`) | Your PC | Your PC |
| 📱 **Phone browser, same Wi-Fi** (`npm run demo:phone`) | Your PC | Your PC |
| ☁️ **Your own server** | Your server | Your server |
| 📱 **Phone app** | Inside the app (the engine runs on the phone) | **No.** The app calls the AI, Lens and shop pages itself with your keys (the app shells are not in this repository yet) |

Browsers block direct calls to SerpApi and to shop pages (no CORS), so in a browser the agent part runs outside it: on your PC
or your server. The phone app has no such limit, so it runs the same engine (`engine/`) inside the app. For testing, force a
path with `?engine=local|server|auto`. Details: [docs/LOCAL_ENGINE.md](docs/LOCAL_ENGINE.md). The AI providers (OpenAI, xAI, OpenRouter) are called with your keys and run the web searches on their side.
OpenShopping has **no central server**.

---

## 🔐 Your keys and privacy

- 🗝️ **Keys stay on your device, encrypted:**
  - Browser: AES-GCM with a non-extractable WebCrypto key in IndexedDB (never plain `localStorage`).
  - iPhone: Keychain. Android: Keystore.
  - Keys are never synced, and never appear in analytics or error reports.
- 📨 **Keys go only where they're needed:** they travel with requests that need a model (`/api/research`, `/api/jobs`,
  `/api/sellers`, `/api/observe`, `/api/decide`) in one field, `byok: {provider, baseUrl, apiKey, model, serpApiKey}`.
  - They are checked, used for that request only, and **never stored, logged, cached or echoed**.
  - The server only calls the presets' fixed addresses.
  - A custom OpenAI-compatible URL needs `HOWMUCH_BYOK_CUSTOM_BASE=1` (https, public host).
- 🖼️ **Photos:**
  - The product photo (the area around the + or a label close-up) goes to SerpApi → Google Lens with **your** key.
  - Questions and images go to the AI provider **you** chose.
  - OpenShopping keeps no copy.
- 🚫 **Missing keys:** a scan shows "Connect your keys to find prices" and the API answers `401 {"error":"byok_required"}`
  (`byok_invalid` / `byok_quota` if the provider refused the key or has no credit).
- 📊 **Analytics and login are optional and off by default.** Nothing is sent unless you configure them.

---

## 💰 Cost per scan

### How one scan's cost adds up

```
cost of one scan  =  AI tokens read (photo + search results + instructions) × token price
                  +  hosted web searches the AI runs × price per search
                  +  1 Google Lens search (SerpApi)
                  (+ the seller list, only when you open a product's details)
```

Most of the cost is the **search results the AI has to read**: the pages it found go back into the model as input text,
about 18,000 tokens per scan. The answer itself is short (~450 tokens).

| Part | Measured per scan | Unit price (list) | ≈ per scan |
|---|---|---|---|
| 🤖 AI reading (Grok 4.20) | 2.4 calls · ~18,400 input + ~450 output tokens | $1.25 / 1M input · $2.50 / 1M output | **$0.024** |
| 🌐 Hosted web search | ~2–5 searches (estimate) | $5 / 1,000 | **$0.01–0.02** |
| 🔤 Label check (GPT, only when the print is unclear) | ~0.5 calls · ~1,400 tokens | $1 / 1M input · $5 / 1M output | **$0.002** |
| 🔎 Google Lens (SerpApi) | 1 search | free 250 / month · $25 for 1,000 · $75 for 5,000 | **$0–0.025** |
| **Total** | | | **≈ $0.04–0.07 (≈ ₩55–100)** |

Measured on the 15-photo benchmark (Dec 2026); the number of web searches per call is not logged and is estimated. Repeated
scans of the same product reuse results for 6 hours.

### What that means per person per month

| Use | Scans / month | AI + web search | Google Lens (SerpApi) | **Total / month** |
|---|---|---|---|---|
| 🙂 Light (3 a day) | 90 | $3–4 | free (≤ 250 a month) | **≈ $3–4 (₩4–6k)** |
| 🛒 Regular (10 a day) | 300 | $11–14 | over 250 → $25 plan | **≈ $36–39 (₩50–55k)**, or $11–14 if the last 50 skip Lens |
| 🔥 Heavy (30 a day) | 900 | $32–41 | $25 plan (1,000 a month) | **≈ $57–66 (₩80–92k)** |

SerpApi has no pay-as-you-go option: past the free 250 searches a month, Lens needs a monthly plan.

### Why OpenShopping runs on your own keys

Every scan is a real AI research run, so the cost grows with each scan. Our tests suggest a regular shopper costs about
₩15–55k a month, so a free app (price-comparison apps usually are) or a cheap subscription cannot cover it. That is why
OpenShopping is open source and runs on **your own keys**: you pay the providers directly, at cost, with nobody in between.

## 🧩 Integrate

- **REST:** `POST /api/research` returns the final result. `POST /api/jobs` returns a job ID with SSE and polling URLs.
  `GET /api/jobs/{id}/events` replays the job's status; `Last-Event-ID` resumes. See [OpenAPI](contracts/openapi.yaml).
- **MCP:** a **stdio** server, `command: "node"`, `args: ["/absolute/path/to/OpenShopping/server/mcp.mjs"]`. Run the API first.
  `tools/list` exposes `research_object`. For the CLI, use `npm run --silent mcp`.
- **TypeScript:**
  ```js
  import { HowMuchClient } from './sdk/howmuch-client.mjs';
  const client = new HowMuchClient();
  const job = await client.startJob(input);
  for await (const e of client.events(job.jobId)) console.log(e.status);
  ```
- **Python** (standard library):
  ```python
  from sdk.howmuch_client import HowMuchClient
  client = HowMuchClient(); job = client.start_job(payload)
  print([e["status"] for e in client.events(job["jobId"])])
  ```

---

## 🧪 Test

```sh
npm test                                # unit + integration (fixtures, no real keys)
npx playwright install chromium         # once, for the browser tests
node scripts/ui-browser.mjs             # also: camera, label-scan, onboarding, byok, cart, rules, criteria, travel, options
npm run build                           # static frontend
```

Passing fixture tests do not prove that live prices or a physical device work.

---

## 🗂️ Project layout

| Path | What |
|---|---|
| `src/` | The web app (React): camera, scan, cards, decide, cart, onboarding, settings |
| `src/lib/` | Shared logic: BYOK, Lens client, options, cart, rules, criteria, countries, i18n |
| `engine/` | The research engine: Lens, quick searches, shop-page checks, sellers, decide, label / shelf reads, cache (runs on a PC, a server or inside the phone app) |
| `server/` | API gateway, research agent, decide, observe, MCP server, segmentation bridge |
| `contracts/` · `sdk/` | OpenAPI contract, TypeScript and Python clients |
| `scripts/` | Launchers, browser tests, eval and benchmark tools |
| `eval/` | Benchmark cases (`node scripts/eval-prices.mjs`) |
| `docs/` | Architecture, research, product direction |

---

## 🤝 Contributing · Security · License

- 🤝 [CONTRIBUTING.md](CONTRIBUTING.md): open an issue first, keep pull requests small, and make sure `npm test` passes.
- 🛡️ [SECURITY.md](SECURITY.md): report vulnerabilities privately to developerminsing@gmail.com.
- 📝 [CHANGELOG.md](CHANGELOG.md)
- 📄 **AGPL-3.0.** If you run a modified OpenShopping as a service, share your changes under the same license.
- ⭐ If OpenShopping helps you, a star on GitHub supports the developer.

Made by **NomaDamas · MinXing**.
