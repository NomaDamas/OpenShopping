// Cloudflare Worker on the public domain (route: <your domain>/*) in front of the Cloud Run service.
// Settings (Worker → Settings → Variables): ORIGIN_HOST = the service's run.app host (plain text),
// EDGE_SECRET = the same value as the GCP secret `howmuch-edge-secret` (type: Secret).
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    url.hostname = env.ORIGIN_HOST; url.protocol = 'https:'; url.port = '';
    const headers = new Headers(request.headers);
    headers.set('x-howmuch-edge', env.EDGE_SECRET);
    headers.set('x-howmuch-client-ip', request.headers.get('cf-connecting-ip') || '');
    const init = { method: request.method, headers, redirect: 'manual' };
    if (!['GET', 'HEAD'].includes(request.method)) init.body = request.body;
    return fetch(new Request(url, init));
  }
};
