// The demand experiment on Cloud Run (docs/EXPERIMENT_GCP.md): one container, one instance (max-instances=1, so the counters
// in memory are exact), no route to the owner's machines. One process: the public gateway (server/analyze.mjs) on $PORT, serving
// the web build and the API, and the engine (engine/, the same in-process agent `npm run agent` starts) on 127.0.0.1 behind it.
// No SAM here: the gateway answers taps and strokes with the box around the point (boxSegment). Every outbound request goes
// through the SSRF guard (server/ssrf-guard.mjs), installed before the engine loads.
// Writable: /tmp only (HOWMUCH_DATA_DIR=/tmp/howmuch). The experiment's files are restored from / saved to the state bucket
// (server/gcs-state.mjs, HOWMUCH_STATE_BUCKET). Secrets come from Secret Manager as env (never in the image):
// VLM_API_KEY (xAI), SERPAPI_KEY, HOWMUCH_AUTH_SECRET, HOWMUCH_OPS_TOKEN (+ optional TURNSTILE_SECRET).
import http from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
import { installSsrfGuard } from './ssrf-guard.mjs';

const env = process.env;

/** The client's address on Cloud Run: Google's front end appends it as the LAST X-Forwarded-For entry (anything before it was
 *  sent by the client). Written to cf-connecting-ip — the header the gateway reads — so a client-sent one never counts. */
/** The edge in front (a Cloudflare Worker on the public domain): it proves itself with HOWMUCH_EDGE_SECRET in x-howmuch-edge and
 *  passes the visitor's address (Cloudflare's cf-connecting-ip) in x-howmuch-client-ip. Only then is that address believed and the
 *  request treated as coming to the public host; anything else (e.g. the bare run.app address) keeps Google's own client address.
 *  The two headers never reach the gateway. */
export function fromEdge(req, secret) {
  const got = String(req.headers['x-howmuch-edge'] || ''), ip = String(req.headers['x-howmuch-client-ip'] || '');
  delete req.headers['x-howmuch-edge']; delete req.headers['x-howmuch-client-ip'];
  if (!secret || got.length !== secret.length) return null;
  let diff = 0; for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0 ? (ip || 'unknown') : null;
}

export function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return xff.at(-1) || req.socket.remoteAddress || '';
}

/** Cloud Run gives the CPU only while a request is open: work queued for "a moment later" (the analytics batch, the counters'
 *  copy to the bucket) may never run once the answer is out. So the answer's end waits for that work first, at most `ms`. */
export function holdEnd(res, work, ms = 1500) {
  const end = res.end.bind(res);
  res.end = (...args) => {
    let jobs = []; try { jobs = work().filter(Boolean); } catch { jobs = []; }
    if (!jobs.length) return end(...args);
    Promise.race([Promise.allSettled(jobs), new Promise(ok => setTimeout(ok, ms))]).finally(() => end(...args));
    return res;
  };
  return res;
}

async function main() {
  const DATA = env.HOWMUCH_DATA_DIR ||= '/tmp/howmuch';
  mkdirSync(DATA, { recursive: true, mode: 0o700 });
  const AGENT_PORT = Number(env.AGENT_PORT || 18791), ENGINE = 'http://127.0.0.1:' + AGENT_PORT;
  Object.assign(env, {
    HOWMUCH_SPEND_FILE: env.HOWMUCH_SPEND_FILE || join(DATA, 'spend.jsonl'),
    HOWMUCH_AUTH_DB: env.HOWMUCH_AUTH_DB || join(DATA, 'auth.sqlite'), HOWMUCH_METRICS_FILE: env.HOWMUCH_METRICS_FILE || join(DATA, 'metrics.jsonl'),
    HOWMUCH_PAIRING_FILE: env.HOWMUCH_PAIRING_FILE || join(DATA, 'pairing.json'), HOWMUCH_ENGINE_DB: env.HOWMUCH_ENGINE_DB || join(DATA, 'engine.sqlite'),
    RESEARCH_AGENT_ENDPOINT: env.RESEARCH_AGENT_ENDPOINT || ENGINE + '/agent/research',
    HOWMUCH_SSRF_ALLOW: [ENGINE, env.HOWMUCH_SSRF_ALLOW].filter(Boolean).join(','),
    HOWMUCH_APP_ONLY: env.HOWMUCH_APP_ONLY || '0',
  });
  installSsrfGuard();
  { const { compatFetch } = await import('../engine/platform/provider-compat.mjs'); globalThis.fetch = compatFetch(globalThis.fetch); }   // xAI refuses OpenAI-only options
  let state = null;
  if (env.HOWMUCH_STATE_BUCKET) {
    const { createGcsState } = await import('./gcs-state.mjs');
    state = createGcsState({ bucket: env.HOWMUCH_STATE_BUCKET, prefix: env.HOWMUCH_STATE_PREFIX || 'experiment', dir: DATA });
    await state.restore();   // fails the start (Cloud Run retries) rather than run with empty counters
  } else console.warn('HOWMUCH_STATE_BUCKET is not set: counters and the waitlist live only as long as this instance');

  // The engine, in this process on loopback (the gateway calls it as it calls `npm run agent`).
  const { createAgentServer } = await import('./agent-runtime.mjs'), { createLocalAgent } = await import('../engine/agent/server.mjs');
  const agent = await createLocalAgent({ env, createAgentServer });
  await new Promise((ok, fail) => { agent.once('error', fail); agent.listen(AGENT_PORT, '127.0.0.1', ok); });

  const { gateway, publicHandler } = await import('./analyze.mjs');
  const { createExperiment } = await import('./experiment.mjs'), { createWaitlist } = await import('./waitlist.mjs');
  const publicHost = env.HOWMUCH_PUBLIC_HOST; if (!publicHost) throw Error('HOWMUCH_PUBLIC_HOST is required (the address people open)');
  const waitlist = createWaitlist({ dir: DATA }); if (state) waitlist.saved = () => state.flush();
  const api = gateway({ publicHost, agentOrigin: '', experiment: createExperiment({ dir: DATA }), waitlist });
  const handle = publicHandler({ api, publicHost, appOnly: false });
  const server = http.createServer((req, res) => {
    const edgeIp = fromEdge(req, env.HOWMUCH_EDGE_SECRET || '');
    if (edgeIp) { req.headers['cf-connecting-ip'] = edgeIp; req.headers.host = publicHost; }   // through the Worker on the public domain
    else req.headers['cf-connecting-ip'] = clientIp(req);
    holdEnd(res, () => [globalThis.__howmuchAnalyticsFlush?.(), state?.dirty() ? state.flush() : null]);   // while this request still has the CPU
    if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    return handle(req, res);
  });
  server.requestTimeout = 300000; server.headersTimeout = 30000;
  server.listen(Number(env.PORT || 8080), '0.0.0.0', () => console.log('HowMuch experiment on :' + (env.PORT || 8080) + ' for https://' + publicHost));
  if (state) setInterval(() => { if (state.dirty()) void state.flush(); }, 60000).unref();
  const stop = async () => { server.close(); agent.close(); try { await state?.flush(); } finally { process.exit(0); } };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(e => { console.error('start failed:', String(e?.message || e).slice(0, 200)); process.exit(1); });
