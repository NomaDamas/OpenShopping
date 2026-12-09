// The self-hosted research agent: the engine (engine/agent/engine.mjs) behind the core's agent HTTP interface
// (server/agent-runtime.mjs createAgentServer: /agent/research, /agent/decide, /agent/observe, /agent/sellers, plus SAM's
// /agent/segment and /agent/track), with a persistent same-product price cache (6 h), the cost ledger and the open category
// registry in one SQLite file. `npm run agent` / `npm run demo` start it (server/agent-runtime.mjs). Analytics are off unless
// POSTHOG_PROJECT_KEY and POSTHOG_HOST are set.
import { openStore } from '../store/index.mjs';
import { installServerAnalytics, instrumentServer } from '../analytics/index.mjs';
import { createCategoryRegistry } from '../categories/index.mjs';
import { createEngine } from './engine.mjs';

/** categories: the open product-category registry (same SQLite file as the store); new categories go to PostHog as category_added. */
export async function createHostedAgent({ core, store, tier = 'web', analytics = null, categories = createCategoryRegistry({ db: store.db, analytics }), env = process.env }) {
  const telemetry = { record: e => store.ledger.record({ tier, mode: e.cache ? 'cache' : 'full', cache: e.cache, status: e.status, totalMs: e.totalMs, inputTokens: e.inputTokens, outputTokens: e.outputTokens, searches: e.searches }) };
  const e = createEngine({ core, env, categories });
  return core.createAgentServer(e.research, { telemetry, cache: store.cache, decide: e.decide, observe: e.observe, sellers: e.sellers });
}

/** The agent `npm run agent` starts: HOWMUCH_ENGINE_DB (default .howmuch/engine.sqlite) for the cache, ledger and categories. */
export async function createLocalAgent({ env = process.env, createAgentServer } = {}) {
  const { core } = await import('../core.mjs');
  createAgentServer ??= (await import('../../server/agent-runtime.mjs')).createAgentServer;   // passed in by agent-runtime itself (no import cycle)
  const store = openStore(env.HOWMUCH_ENGINE_DB || '.howmuch/engine.sqlite');
  const analytics = installServerAnalytics({ env });   // llm_call / api_error to PostHog (POSTHOG_PROJECT_KEY, POSTHOG_HOST); a no-op without them
  return instrumentServer(await createHostedAgent({ core: { ...core, createAgentServer }, store, analytics, env }), analytics);
}
