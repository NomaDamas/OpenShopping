// Platform adapter, Node side (self-hosting: `npm run demo`, `npm run agent`). The engine's few platform needs go through this
// file; the phone's in-app engine (src/engine-local/) is bundled by Vite with ./web.mjs in its place (vite.config.js alias).
//   AsyncLocalStorage — per-request analytics context (device id, feature)
//   resolveHost       — the addresses a host name resolves to (the verify tier refuses a page whose host resolves to a private
//                       network: a search result or a redirect must not reach this server's own network)
import { AsyncLocalStorage } from 'node:async_hooks';
import { lookup } from 'node:dns/promises';

export { AsyncLocalStorage };
export const platform = 'node';
/** -> [{ address }] or throws when the name does not resolve. */
export const resolveHost = host => lookup(host, { all: true });
