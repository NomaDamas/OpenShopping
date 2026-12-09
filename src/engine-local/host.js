// One app request answered by the local API (./api.js) as an HTTP-like exchange: a head (status, content type), then the body as
// text lines (ndjson events when streamed, one JSON document otherwise). The worker (./worker.js) and the in-page engine
// (src/lib/engine-client.js, inline mode) both use it, so the app reads a local answer exactly like a server's.
const STREAMED = new Set(['/api/research', '/api/jobs', '/api/decide', '/api/sellers']);

/** req: { route, body (JSON text), stream }. out: { signal, head(status, type), line(text) }. */
export async function serveRequest(api, { route, body = '', stream = false }, { signal, head, line }) {
  let input = {};
  if (body) { try { input = JSON.parse(body); } catch { head(400, 'application/json'); line(JSON.stringify({ error: 'malformed_json' })); return; } }
  let headed = false;
  const emit = ev => { if (signal?.aborted) return; if (!headed) { headed = true; head(200, 'application/x-ndjson'); } line(JSON.stringify(ev) + '\n'); };
  let res;
  try { res = await api.handle(route, input, { stream: stream && STREAMED.has(route), signal, emit }); }
  catch { res = { status: 502, body: { error: 'upstream_unavailable' } }; }
  if (headed) return;
  if (res.body !== undefined) { head(res.status, 'application/json'); line(JSON.stringify(res.body)); }
  else head(res.status || 200, 'application/x-ndjson');
}
