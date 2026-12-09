// Platform adapter, in-app side (the phone's local engine, src/engine-local/): the same names as ./index.mjs without Node.
//   AsyncLocalStorage — no per-request analytics context in the app (analytics stay off there): run() just runs.
//   resolveHost       — no DNS in a web view. The address check is done where the request leaves the phone: the native bridge
//                       (iOS URLSession / Android HttpURLConnection) accepts only https to a public host name — no IP literal, no
//                       localhost / .local / .internal / .lan — and the engine's safeUrl() applies the same rule before any page
//                       read. A phone has no server network behind it to protect.
export class AsyncLocalStorage {
  run(_store, fn, ...args) { return fn(...args); }
  getStore() { return undefined; }
}
export const platform = 'web';
export const resolveHost = async () => [];   // nothing private to report: the caller's https / public-host-name rules decide
