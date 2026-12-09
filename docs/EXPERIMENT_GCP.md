# The 7-day demand experiment on Cloud Run

Anyone opens the web app on a phone and scans on the server's keys within a small hard budget (about ₩50,000: SerpApi
Starter $25 + xAI prepaid $10). The service runs in a **new, dedicated GCP project** with no route to the owner's machines:
no Tailscale, no SSH keys, no repository credentials, no proxy, no VPC connector — internet egress only.

## What runs

| Piece | Where |
|---|---|
| Gateway (web app, API, experiment gate, waitlist) | `server/cloudrun.mjs` → `server/analyze.mjs` on `$PORT` |
| Engine (research, sellers, label reads, questions) | `engine/` in the same process on `127.0.0.1:18791` (no SAM: taps and strokes get the box around the point) |
| Limits | `server/experiment.mjs` — per device 2 scans a Korea day, 4 in all; per IPv4 / IPv6 /64 6 a day; all devices 40 a day, 260 in all; $2 a day measured spend |
| Spend meter | the engine appends each paid model call to `/tmp/howmuch/spend.jsonl` (tokens × `MODEL_PRICES_JSON` + $0.005 per hosted web search); the gateway reads it |
| State | `/tmp/howmuch/{experiment.json,spend.jsonl,waitlist.jsonl}` → `gs://<bucket>/experiment/…` after each request that changed them, every minute, on shutdown; restored at start |
| SSRF guard | `server/ssrf-guard.mjs`: no fetch (or redirect, or DNS answer) may reach 169.254.169.254, `metadata.google.internal` or any private / loopback / link-local / CGNAT range; only the local engine is allowed by exact origin |
| Model | xAI direct (`https://api.x.ai/v1`), one Grok model for every call, including the label check |

The image (`deploy/cloudrun/Dockerfile`) is built on the Mac from this repo only, runs as the unprivileged `node` user, and its
files are root-owned and read-only; the process writes only to `/tmp`. Secrets never enter the image: Secret Manager → env.

## One time

The project `howmuch-experiment` exists with billing linked and the Cloud Run, Artifact Registry, Secret Manager and Storage
APIs on. The owner created the secrets `grok` (xAI API key) and `serpapi-key` (SerpApi, Starter plan). Run from the Mac or Cloud
Shell, in a checkout of this repo (needs gcloud, docker, node, openssl):

```bash
gcloud auth login && gcloud config set project howmuch-experiment
# Recommended: a budget alert at ₩60,000 on this project (Billing → Budgets & alerts).

# APIs (no-op when on), Artifact Registry repo, state bucket (uniform access, no public access), the service account with access
# to that bucket and its own secrets only; checks grok / serpapi-key exist; creates howmuch-auth-secret and howmuch-ops-token
# with random values generated here (openssl rand | gcloud secrets create --data-file=-, never printed).
scripts/gcp-deploy.sh setup
```

Other names: `GCP_PROJECT`, `XAI_SECRET`, `SERP_SECRET`, `GCP_REGION` (default `asia-northeast3`). `scripts/gcp-deploy.sh rotate`
makes new random auth / ops values (redeploy after).

PostHog: `~/.howmuch/posthog.env` must hold `POSTHOG_PROJECT_KEY` and `POSTHOG_HOST` (the project key is public). The deploy
script reads them without printing: they become `VITE_POSTHOG_KEY` / `VITE_POSTHOG_HOST` in the web build and plain env
`POSTHOG_PROJECT_KEY` / `POSTHOG_HOST` for the engine's `llm_call` events. In Cloud Shell, create that file first (or the build
ships without analytics — the script warns).

## Deploy

```bash
export HOWMUCH_EXPERIMENT_START=2026-12-10T00:00:00+09:00 HOWMUCH_EXPERIMENT_END=2026-12-17T00:00:00+09:00
# optional: export TURNSTILE_SITE_KEY=0x4AAA…   (and a secret howmuch-turnstile-secret with its secret key, then setup again)
# optional: export HOWMUCH_PUBLIC_HOST=try.how-much.example   (a mapped custom domain; default the service's run.app host)
scripts/gcp-deploy.sh deploy
```

It builds the web app with the PostHog key, stages `server/ engine/ src/lib/ dist/` (no tests), builds a linux/amd64 image,
pushes it to Artifact Registry and deploys with: `--min-instances 0 --max-instances 1 --concurrency 40 --cpu 1 --memory 1Gi
--timeout 300 --cpu-boost`, `--allow-unauthenticated`, the dedicated service account, env from a temporary 0600 file, and
`--set-secrets VLM_API_KEY=grok, SERPAPI_KEY=serpapi-key, HOWMUCH_AUTH_SECRET=howmuch-auth-secret, HOWMUCH_OPS_TOKEN=howmuch-ops-token (, TURNSTILE_SECRET)`.

Env set by the script: `HOWMUCH_EXPERIMENT=on`, `HOWMUCH_EXPERIMENT_START/_END`, `HOWMUCH_PUBLIC_HOST`, `HOWMUCH_STATE_BUCKET`,
`HOWMUCH_APP_ONLY=0`, `VLM_BASE_URL=https://api.x.ai/v1`, `VLM_MODEL` = `FAST_MODEL` = `FAST_CHECK_MODEL` = `LENS_CHECK_MODEL` =
`SELLER_MODEL` = `DECIDE_VISION_MODEL` = `OBSERVE_MODEL` = `HOWMUCH_LIGHT_MODEL` = `GROK_MODEL` (default
`grok-4.20-0309-non-reasoning`), `MODEL_PRICES_JSON` for that model (`GROK_PRICE_IN` / `GROK_PRICE_OUT`, default 1.25 / 2.5 $ per
1M tokens — check xAI's current price), `POSTHOG_PROJECT_KEY`, `POSTHOG_HOST`, `TURNSTILE_SITE_KEY`.
Limits the script passes (override any by exporting it before the deploy; the script's default in brackets):
`HOWMUCH_EXPERIMENT_PER_DAY` [12], `HOWMUCH_EXPERIMENT_PER_TOTAL` [60], `HOWMUCH_EXPERIMENT_PER_NETWORK` [30],
`HOWMUCH_EXPERIMENT_DAILY_SCANS` [120], `HOWMUCH_EXPERIMENT_TOTAL_SCANS` [700], `HOWMUCH_EXPERIMENT_DAILY_USD` [5]. Change them
later without a rebuild with `gcloud run services update --update-env-vars`. The app's limit texts read `perDay` / `perTotal`
from `/api/experiment`, so no copy needs to change.

## During the week

```bash
scripts/gcp-deploy.sh stats      # today's scans, refunds, devices, measured spend, caps (ops token from Secret Manager, not shown)
scripts/gcp-deploy.sh off        # kill switch: HOWMUCH_EXPERIMENT=off → no server-key use for keyless visitors (own keys still work)
node scripts/experiment-report.mjs --from 2026-12-10 --to 2026-12-16   # the numbers, from PostHog
scripts/gcp-deploy.sh waitlist   # waitlist count; add --csv for the list (downloaded to a 0600 temp file, removed after)
```

Check on a phone after the first deploy: iPhone Safari and Android Chrome open the camera (HTTPS is Cloud Run's), the
"무료 스캔 12번 남음" counter shows (the server's `HOWMUCH_EXPERIMENT_PER_DAY`), a scan finds a price, `stats` counts it,
and the scan after the day's last one shows the day's limit screen.

## After the experiment

1. `scripts/gcp-deploy.sh off`, then delete the service: `gcloud run services delete howmuch-experiment --region asia-northeast3`.
2. Export what is needed (`scripts/gcp-deploy.sh waitlist --csv`), send the launch notice, then delete the waitlist **within 90
   days** (the privacy page promises it): `gcloud storage rm gs://howmuch-experiment-howmuch-state/experiment/waitlist.jsonl`.
   The limit records (`experiment.json`, `spend.jsonl`) go within 30 days. Simplest: delete the whole project.
3. Rotate the xAI and SerpApi keys.

## Limits of the setup

- Cloud Run gives CPU only while a request runs: uploads to the bucket ride on requests, the minute timer and SIGTERM. A crash
  can lose the last minute of counters (the spend cap and the per-address limit still bound it).
- `max-instances=1` keeps the in-memory counters exact; do not raise it without moving the counters to a shared store.
- The client address is the last `X-Forwarded-For` entry (what Google's front end saw). Behind an extra load balancer, change
  `clientIp` in `server/cloudrun.mjs`.
