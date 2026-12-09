// Extension points of the research core. The public repository ships naive defaults; a hosted deployment can inject
// its own implementations (shared price cache, product index, usage metering) without touching the pipeline.
//
//   PriceCache : { find(name, env) -> result|null, put(result, env) }       (default: in-process, 100 entries)
//   Telemetry  : { record(event) }                                          (default: one JSON line per search in a local file)
//   Gate       : { admit(request) -> { ok, tier?, reason? } }               (default: always admit; hosted: quotas and budgets)
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const openGate = { async admit() { return { ok: true, tier: 'local' }; } };

/** Local telemetry: timings, token counts and outcome only. Never images, names, prices or any user data. */
export function fileTelemetry(file = process.env.HOWMUCH_METRICS_FILE || resolve('.howmuch', 'metrics.jsonl')) {
  return { async record(event) { try { await mkdir(dirname(file), { recursive: true }); await appendFile(file, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n'); } catch { /* telemetry must never break research */ } } };
}

/** Reduce a finished search to the numbers worth keeping. */
export function summarizeMetric(metric, result, totalMs) {
  const agents = (metric.agents || []).filter(Boolean);
  return { totalMs, nameMs: metric.nameMs, firstAgentMs: metric.firstAgentMs, cache: !!metric.cache,
    status: result?.status ?? 'error', mode: result?.pricingMode ?? null,
    agents: agents.length, searches: agents.reduce((n, a) => n + (a.searches || 0), 0),
    inputTokens: agents.reduce((n, a) => n + (a.inputTokens || 0), 0), outputTokens: agents.reduce((n, a) => n + (a.outputTokens || 0), 0),
    agentMs: agents.map(a => a.ms) };
}
