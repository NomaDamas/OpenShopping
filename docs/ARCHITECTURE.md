# Camera and price research

The camera page can track the selected silhouettes in image space. The backend identifies and researches each object independently. An optional immersive session matches those same objects against XR camera pixels and measured depth, and displays each current research result at its own world position. No mobile browser automatically gets a 3D pose from a SAM mask.

1. Automatic mode waits for 3.5 seconds of relatively stable frames. A SAM 2.1 worker samples foreground points; when fewer than four masks survive, installed NanoDet weights can suggest extra prompt boxes to SAM. Manual tap, long press and freehand selection skip the detector. Detection proposals are never drawn or supplied as identity evidence.
2. Each mask gets a dashed contour, a tracking ID and an independent research request. The tracker compares sparse landmarks inside the contour and estimates translation, rotation and scale, with bounded patch search when landmarks are insufficient. It hides a lost track. SAM 2 video propagation can refresh the contour using an earlier frame and its mask. Refreshes on the same track reuse its result; this is not persistent cross-session recognition.
3. The commercial VLM sees the isolated cutout and scene, plus an optional separate label close-up from the same item. Apparel and eyewear need visible model and brand evidence. If missing, the interface asks for a close-up and resubmits the original scene and cutout with the extra frame. The label is not uploaded to image search.
4. For ordinary merchandise the browser agent uploads the cutout to the image-search UI, opens VLM-generated text searches and relevant catalog pages concurrently, and asks the model which product pages to inspect. Price numbers must come from observations on opened merchant pages. Exact-model listings must also match the brand and model. A blocked UI, no match, unknown stock or missing currency data cannot establish the lowest price. “Lowest” means lowest among verified comparable offers in this run, not the entire internet.
5. Food and other shop-independent goods use a direct unit-market-price research (no model); unknown models get a rough average of comparable listings plus a request for the model name. See [AGENT_RESEARCH.md](AGENT_RESEARCH.md).
6. The web camera maps image contours to the preview crop and keeps cards inside the viewport. WebXR, ARKit and ARCore support automatic product-relative placement when appearance and depth or native features agree. Explicit manual placement instead stays on a chosen stationary surface. See [placement and hardware checks](WORLD_ANCHORS.md).

The REST API, MCP tool, TypeScript and Python clients pass the same research input. Jobs support SSE replay. Paired phones use a separate trusted HTTPS origin: a single-use invitation gives a short-lived session cookie. No search API, OCR pipeline, embedding store or vector index is used. Camera media and label requests are transient; the optional person game is unrelated to appearance or price.


## Extension points and measurement

The research core is open and complete on its own. The engine (`engine/`, see [LOCAL_ENGINE.md](LOCAL_ENGINE.md)) injects its pieces through `agentResearch(body, deps)`:
`deps.cache` (PriceCache: `find(name)`, `put(result)`), `deps.strategy` (`{ foci }`) and `deps.onMetric`. `server/core-interfaces.mjs` documents
the interfaces and ships the defaults (in-process cache, local telemetry, open gate). Every search appends one line to `.howmuch/metrics.jsonl`
(`HOWMUCH_METRICS=off` disables it): timings, token counts and outcome only, never images, names or prices.

Measured on 15 catalogue-photo cases with the agents in this repository (3 parallel agents, 3 searches budget): name after ~2 s, first agent answer
~15 s, finished ~27 s (median; range 14-40 s); ~39k input and ~1.5k output tokens per search. `HOWMUCH_AGENT_EFFORT=low` gave ~22 s median.
Hit rates on that set varied between runs (6/15, 8/15, 11/15), so differences of a few cases are noise.

The engine replaces the research function itself (`createAgentServer(research, …)`): it answers in about 5 s (median 5.1-5.5 s over
five runs of the same 15 cases, price inside the expected band in 11-13 of 15) and falls back to the agents here when it finds nothing. The settings were tuned on those same 15
cases, so expect worse on new objects. `HOWMUCH_ENGINE=core` runs the core's agents alone.

## Where the engine runs

One engine, three placements, the same code ([LOCAL_ENGINE.md](LOCAL_ENGINE.md)):

```
 phone app (iPhone / Android)                 your PC or server
 ┌──────────────────────────────────┐         ┌──────────────────────────────────────────────┐
 │ web app (bundled, own origin)    │         │ browser ── /api ──> server/analyze.mjs        │
 │   └ Web Worker: engine/          │         │                       └ /agent ──> engine/    │
 │       every outside call ──┐     │         │                             (agent-runtime)   │
 │ native bridge (URLSession /│     │         │   Node fetch ──> AI provider, SerpApi, shops  │
 │   HttpURLConnection) <─────┘     │         │   SAM segmentation (GPU) on the PC            │
 │   ──> AI provider, SerpApi, shops│         └──────────────────────────────────────────────┘
 └──────────────────────────────────┘
```

- `engine/agent/engine.mjs` builds the four answers (research, decide, observe, sellers) from three network functions: model calls,
  shop pages, SerpApi. On Node they are `fetch`; in the app, the shell's native bridge (https to public hosts only).
- `engine/platform/index.mjs` (Node) / `web.mjs` (app) is the only platform switch; SQLite, PostHog and the quota gateway are server-only.
- `server/api-core.mjs` holds the gateway's request and answer rules without HTTP, so the phone's answers match the server's.
- `src/lib/engine-client.js` routes each engine request: the phone's engine in the apps, the server in a browser, or "no engine
  here" on a static copy.
