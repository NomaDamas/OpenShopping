// The engine's four answers — research (Lens, fast lane, verify tier, the core's agents as fallback), decide, observe (label /
// shelf / memory reads) and sellers — wired for one deployment. Portable: Node (engine/agent/server.mjs, the self-hosted agent)
// and the phone (src/engine-local/, everything in-app) build it the same way; only the network functions differ.
//   fetchImpl — model calls (the AI provider's /responses); pageFetch — shop / bookshop pages (verify tier); lensFetch — SerpApi.
//   On a server all three are the process's fetch; in the app all three are the native bridge (howmuchNativeFetch).
// Every engine is built per request when the request brings the shopper's keys (engine/byok); the server's own env keys use one
// shared engine. A request without a model key and without server keys answers byok_required.
import { createFastResearch, createSellerFinder } from '../fast/index.mjs';
import { createBookshopSearch } from '../fast/bookshops.mjs';
import { createDecideEngine, createObserveEngine } from '../decide/index.mjs';
import { setFeature, observeFeature } from '../analytics/context.mjs';
import { perRequest } from '../byok/index.mjs';

const net = (...a) => globalThis.fetch(...a);

/** categories: a registry ({list, resolve, …}: engine/categories) or null (the seed keys only). */
export function createEngine({ core, env = {}, categories = null, fetchImpl = net, pageFetch = fetchImpl, lensFetch = fetchImpl, bookshops } = {}) {
  // one bookshop reader for every request (its 10-minute answers and robots.txt serve the price lane and the sellers search)
  const books = bookshops !== undefined ? bookshops : createBookshopSearch({ fetchImpl: pageFetch, env });
  const byKeys = (make, empty) => core.parseByok ? perRequest({ core, env, make, empty, fetchImpl }) : make(env, fetchImpl);
  const research = byKeys((e, f) => createFastResearch({ core, env: e, fetchImpl: f, pageFetch, lensFetch, bookshops: books, ...(categories ? { categories } : {}) }), r => !r || ['research_unavailable', 'no_result'].includes(r.status));
  const decide = byKeys((e, f) => createDecideEngine({ core, env: e, fetchImpl: f }), d => !d || d.mode === 'none');   // a refused key says so, not "could not pick"
  const read = byKeys((e, f) => createObserveEngine({ core, env: e, fetchImpl: f, ...(categories ? { categories } : {}) }), o => !o || (!o.items?.length && !o.hasLabel && !o.hasIngredients));
  const find = byKeys((e, f) => createSellerFinder({ env: e, fetchImpl: f, pageFetch, bookshops: books }), o => !o?.offers?.length);
  return {
    research,
    decide,
    observe: (body, o) => { setFeature(observeFeature(body?.mode)); return read(body, o); },
    sellers: (body, o) => find({ ...body, market: core.marketFor(body), sites: core.sitesFrom(body) }, o),
  };
}
