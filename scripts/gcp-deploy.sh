#!/usr/bin/env bash
# The demand experiment on a sandboxed Cloud Run service (docs/EXPERIMENT_GCP.md). Run from the core repo on the Mac.
#   scripts/gcp-deploy.sh setup      one time: APIs, Artifact Registry, state bucket, service account, IAM; checks the owner's
#                                    secrets (grok, serpapi-key) and creates the auth secret and ops token with random values
#   scripts/gcp-deploy.sh rotate     new random auth secret / ops token (then deploy)
#   scripts/gcp-deploy.sh deploy     build the web app + image on this Mac, push, deploy (the default)
#   scripts/gcp-deploy.sh off        kill switch: HOWMUCH_EXPERIMENT=off (no server-key use; a new revision in seconds)
#   scripts/gcp-deploy.sh stats      today's scans / spend / devices (GET /api/experiment/stats with the ops token)
#   scripts/gcp-deploy.sh waitlist   the waitlist count (add --csv for the CSV) from the state bucket
# Runs on the Mac or in Cloud Shell (needs gcloud, docker, node, openssl; from a checkout of this repo).
# Settings (env; defaults in brackets): GCP_PROJECT [howmuch-experiment], XAI_SECRET [grok], SERP_SECRET [serpapi-key], GCP_REGION [asia-northeast3], SERVICE [howmuch-experiment],
# AR_REPO [howmuch], STATE_BUCKET [$GCP_PROJECT-howmuch-state],
# GROK_MODEL [grok-4.20-0309-non-reasoning], GROK_PRICE_IN / GROK_PRICE_OUT [$ per 1M tokens: 1.25 / 2.5],
# HOWMUCH_EXPERIMENT_START / _END (ISO), HOWMUCH_PUBLIC_HOST [the service's run.app host], TURNSTILE_SITE_KEY (optional; then
# also a secret howmuch-turnstile-secret with the Turnstile secret key). PostHog: read from ~/.howmuch/posthog.env (POSTHOG_PROJECT_KEY, POSTHOG_HOST) —
# never printed. Secret values never appear on the command line, in the image or in this script's output.
set -euo pipefail
cd "$(dirname "$0")/.."

GCP_PROJECT="${GCP_PROJECT:-howmuch-experiment}"   # the dedicated project (billing linked; Run, Artifact Registry, Secret Manager, Storage enabled)
REGION="${GCP_REGION:-asia-northeast3}" SERVICE="${SERVICE:-howmuch-experiment}" AR_REPO="${AR_REPO:-howmuch}"
BUCKET="${STATE_BUCKET:-$GCP_PROJECT-howmuch-state}"
SA="howmuch-run@$GCP_PROJECT.iam.gserviceaccount.com"
MODEL="${GROK_MODEL:-grok-4.20-0309-non-reasoning}"
# Secret Manager names. The owner created the first two (xAI key, SerpApi key); setup creates the other two with random values.
XAI_SECRET="${XAI_SECRET:-grok}" SERP_SECRET="${SERP_SECRET:-serpapi-key}" AUTH_SECRET="${AUTH_SECRET_NAME:-howmuch-auth-secret}" OPS_SECRET="${OPS_SECRET_NAME:-howmuch-ops-token}" TS_SECRET="${TS_SECRET_NAME:-howmuch-turnstile-secret}"
SECRETS=("$XAI_SECRET" "$SERP_SECRET" "$AUTH_SECRET" "$OPS_SECRET")
gc() { gcloud --project "$GCP_PROJECT" "$@"; }
# Temp files (env file, ops-token header, downloaded waitlist) go on every exit: errors and Ctrl-C included.
TMPS=(); cleanup() { [[ ${#TMPS[@]} -gt 0 ]] && rm -rf "${TMPS[@]}"; return 0; }; trap cleanup EXIT INT TERM
tmpfile() { TMP="$(mktemp)"; chmod 600 "$TMP"; TMPS+=("$TMP"); }   # sets TMP (not in a subshell, so cleanup knows it)
public_host() { echo "${HOWMUCH_PUBLIC_HOST:-$SERVICE-$(gc projects describe "$GCP_PROJECT" --format 'value(projectNumber)').$REGION.run.app}"; }   # the host the gateway answers

posthog() {   # POSTHOG_PROJECT_KEY / POSTHOG_HOST from ~/.howmuch/posthog.env, into this shell only (the project key is public; never echoed)
  local f="$HOME/.howmuch/posthog.env"
  [[ -f "$f" ]] || { echo "warning: $f missing — analytics off in this build" >&2; return 0; }
  POSTHOG_PROJECT_KEY="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}POSTHOG_PROJECT_KEY[[:space:]]*=[[:space:]]*//p' "$f" | tail -1 | sed "s/^[\"']//; s/[\"']$//")"
  POSTHOG_HOST="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}POSTHOG_HOST[[:space:]]*=[[:space:]]*//p' "$f" | tail -1 | sed "s/^[\"']//; s/[\"']$//")"
}

random_secret() {   # a new secret with a random value made on this machine, piped straight in (never printed or stored)
  gc secrets describe "$1" >/dev/null 2>&1 && return 0
  openssl rand -base64 48 | tr -d '\n' | gc secrets create "$1" --replication-policy automatic --data-file=- >/dev/null && echo "$1: created (random value)"
}
setup() {
  gc services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com
  gc artifacts repositories describe "$AR_REPO" --location "$REGION" >/dev/null 2>&1 || gc artifacts repositories create "$AR_REPO" --repository-format docker --location "$REGION"
  gcloud storage buckets describe "gs://$BUCKET" --project "$GCP_PROJECT" >/dev/null 2>&1 || gcloud storage buckets create "gs://$BUCKET" --project "$GCP_PROJECT" --location "$REGION" --uniform-bucket-level-access --public-access-prevention
  gc iam service-accounts describe "$SA" >/dev/null 2>&1 || gc iam service-accounts create howmuch-run --display-name "HowMuch experiment (Cloud Run)"
  # The service account may read and write objects in its own bucket and read its own secrets — nothing else in the project.
  gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --project "$GCP_PROJECT" --member "serviceAccount:$SA" --role roles/storage.objectUser >/dev/null
  for s in "$XAI_SECRET" "$SERP_SECRET"; do gc secrets describe "$s" >/dev/null 2>&1 || { echo "missing secret $s (the owner adds it: printf %s KEY | gcloud secrets create $s --data-file=-)" >&2; exit 1; }; done
  random_secret "$AUTH_SECRET"; random_secret "$OPS_SECRET"
  if [[ -n "${TURNSTILE_SITE_KEY:-}" ]]; then gc secrets describe "$TS_SECRET" >/dev/null 2>&1 || { echo "missing secret $TS_SECRET (Turnstile secret key)" >&2; exit 1; }; fi
  for s in "${SECRETS[@]}" ${TURNSTILE_SITE_KEY:+"$TS_SECRET"}; do
    gc secrets add-iam-policy-binding "$s" --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor >/dev/null
  done
  echo "setup done. Next: scripts/gcp-deploy.sh deploy"
}

rotate() {   # new random auth secret / ops token versions (the next deploy picks them up); the device cookies of the old secret stop counting
  for s in "$AUTH_SECRET" "$OPS_SECRET"; do openssl rand -base64 48 | tr -d '\n' | gc secrets versions add "$s" --data-file=- >/dev/null && echo "$s: new version"; done
}

stage() {   # the image's build context, from this repo only: gateway, in-process engine, libs, web build (no tests, no SAM)
  local ctx=".build/cloudrun"; rm -rf "$ctx"; mkdir -p "$ctx"
  [[ -z "$(git status --porcelain -- server engine src index.html public 2>/dev/null)" ]] || echo "warning: building with uncommitted changes" >&2
  cp -R engine "$ctx/engine"; find "$ctx/engine" \( -name '*.test.mjs' -o -name fixtures \) -prune -exec rm -rf {} +
  posthog
  VITE_HOWMUCH_NO_AR=1 VITE_POSTHOG_KEY="${POSTHOG_PROJECT_KEY:-}" VITE_POSTHOG_HOST="${POSTHOG_HOST:-}" npx vite build --logLevel warn   # no segmenter on Cloud Run: AR mode hidden
  cp -R server "$ctx/server"; find "$ctx/server" \( -name '*.test.mjs' -o -name '*.py' \) -delete
  mkdir -p "$ctx/src"; cp -R src/lib "$ctx/src/lib"; find "$ctx/src/lib" -name '*.test.*' -delete
  cp -R dist "$ctx/dist"; cp package.json deploy/cloudrun/Dockerfile "$ctx/"
  echo "$ctx"
}

deploy() {
  local host tag image envfile ctx
  host="$(public_host)"
  tag="$(git rev-parse --short HEAD 2>/dev/null || echo src)-$(date +%Y%m%d%H%M%S)"
  image="$REGION-docker.pkg.dev/$GCP_PROJECT/$AR_REPO/$SERVICE:$tag"
  ctx="$(stage | tail -1)"
  if [[ "${GCP_BUILD:-local}" == cloud ]]; then   # build inside GCP (Cloud Build): nothing is pushed from this machine
    gc services enable cloudbuild.googleapis.com >/dev/null
    gc builds submit "$ctx" --tag "$image" --quiet
  else
    gcloud auth configure-docker "$REGION-docker.pkg.dev" --quiet >/dev/null
    docker build --platform linux/amd64 -t "$image" "$ctx"
    docker push "$image"
  fi
  posthog
  tmpfile; envfile="$TMP"
  cat > "$envfile" <<EOF
HOWMUCH_EXPERIMENT: "on"
HOWMUCH_EXPERIMENT_START: "${HOWMUCH_EXPERIMENT_START:-}"
HOWMUCH_EXPERIMENT_END: "${HOWMUCH_EXPERIMENT_END:-}"
HOWMUCH_PUBLIC_HOST: "$host"
HOWMUCH_STATE_BUCKET: "$BUCKET"
HOWMUCH_STATE_PREFIX: "${HOWMUCH_STATE_PREFIX:-experiment}"
HOWMUCH_EXPERIMENT_PER_DAY: "${HOWMUCH_EXPERIMENT_PER_DAY:-12}"
HOWMUCH_EXPERIMENT_PER_TOTAL: "${HOWMUCH_EXPERIMENT_PER_TOTAL:-60}"
HOWMUCH_EXPERIMENT_PER_NETWORK: "${HOWMUCH_EXPERIMENT_PER_NETWORK:-30}"
HOWMUCH_EXPERIMENT_DAILY_SCANS: "${HOWMUCH_EXPERIMENT_DAILY_SCANS:-120}"
HOWMUCH_EXPERIMENT_TOTAL_SCANS: "${HOWMUCH_EXPERIMENT_TOTAL_SCANS:-700}"
HOWMUCH_EXPERIMENT_DAILY_USD: "${HOWMUCH_EXPERIMENT_DAILY_USD:-5}"
HOWMUCH_APP_ONLY: "0"
VLM_BASE_URL: "https://api.x.ai/v1"
VLM_MODEL: "$MODEL"
FAST_MODEL: "$MODEL"
FAST_CHECK_MODEL: "$MODEL"
LENS_CHECK_MODEL: "$MODEL"
SELLER_MODEL: "$MODEL"
DECIDE_VISION_MODEL: "$MODEL"
OBSERVE_MODEL: "$MODEL"
HOWMUCH_LIGHT_MODEL: "$MODEL"
MODEL_PRICES_JSON: '{"$MODEL":{"in":${GROK_PRICE_IN:-1.25},"out":${GROK_PRICE_OUT:-2.5}}}'
POSTHOG_PROJECT_KEY: "${POSTHOG_PROJECT_KEY:-}"
POSTHOG_HOST: "${POSTHOG_HOST:-}"
TURNSTILE_SITE_KEY: "${TURNSTILE_SITE_KEY:-}"
EOF
  local secrets="VLM_API_KEY=$XAI_SECRET:latest,SERPAPI_KEY=$SERP_SECRET:latest,HOWMUCH_AUTH_SECRET=$AUTH_SECRET:latest,HOWMUCH_OPS_TOKEN=$OPS_SECRET:latest"
  gc secrets describe howmuch-edge-secret >/dev/null 2>&1 && secrets="$secrets,HOWMUCH_EDGE_SECRET=howmuch-edge-secret:latest"   # the Worker on the public domain (deploy/cloudflare-worker.js)
  [[ -n "${TURNSTILE_SITE_KEY:-}" ]] && secrets="$secrets,TURNSTILE_SECRET=$TS_SECRET:latest"
  # One instance (exact in-memory counters), 2 vCPU / 2 GiB (CPU, MEMORY; 1 vCPU lagged with 5+ searches at once), CPU only while serving, no VPC connector (internet egress only).
  gc run deploy "$SERVICE" --image "$image" --region "$REGION" --service-account "$SA" --allow-unauthenticated --ingress all \
    --min-instances "${MIN_INSTANCES:-1}" --max-instances 1 --concurrency "${CONCURRENCY:-80}" --cpu "${CPU:-2}" --memory "${MEMORY:-2Gi}" --timeout 300 --cpu-boost --execution-environment gen2 \
    --env-vars-file "$envfile" --set-secrets "$secrets"
  echo "deployed: https://$host"
}

off() { gc run services update "$SERVICE" --region "$REGION" --update-env-vars HOWMUCH_EXPERIMENT=off; echo "experiment off: keyless scans stopped"; }

stats() {   # the ops token goes from Secret Manager into curl's header file, never onto the command line or the screen
  local hdr; tmpfile; hdr="$TMP"
  printf 'x-howmuch-ops: %s\n' "$(gc secrets versions access latest --secret "$OPS_SECRET")" > "$hdr"
  curl -fsS -H @"$hdr" "https://$(public_host)/api/experiment/stats"; echo
}
waitlist() {
  local dir; dir="$(mktemp -d)"; chmod 700 "$dir"; TMPS+=("$dir")
  gcloud storage cp "gs://$BUCKET/${HOWMUCH_STATE_PREFIX:-experiment}/waitlist.jsonl" "$dir/waitlist.jsonl" --project "$GCP_PROJECT" --quiet 2>/dev/null || { echo "no waitlist yet"; return 0; }
  chmod 600 "$dir/waitlist.jsonl"
  HOWMUCH_WAITLIST_FILE="$dir/waitlist.jsonl" node scripts/waitlist-export.mjs "$@"
}

case "${1:-deploy}" in
  setup) setup ;; rotate) rotate ;; deploy) deploy ;; off) off ;; stats) stats ;; waitlist) shift; waitlist "$@" ;;
  *) echo "usage: $0 setup|deploy|off|stats|waitlist [--csv]|rotate" >&2; exit 2 ;;
esac
