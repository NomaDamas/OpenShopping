// Cloud Run keeps nothing on disk between instances (docs/EXPERIMENT_GCP.md), so the experiment's small files — counters
// (experiment.json), measured spend (spend.jsonl) and the waitlist (waitlist.jsonl) — are copied to a Cloud Storage bucket and
// restored when an instance starts. One object per file under <prefix>/, overwritten whole (each is at most a few hundred KB);
// max-instances=1 means one writer. Uploads: after a request that changed a file, every minute, and on SIGTERM (scale to zero).
// The waitlist is uploaded before its request is answered. Credentials: the service account's token from the metadata server,
// reached by its IP (never by name, so the SSRF guard's name block stays absolute) with the Metadata-Flavor header.
import http from 'node:http';
import { readFileSync, writeFileSync, statSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

export const STATE_FILES = ['experiment.json', 'spend.jsonl', 'waitlist.jsonl'];
const API = 'https://storage.googleapis.com';

/** The service account's access token (cached until a minute before it expires). */
export function metadataToken({ request = http.request, now = Date.now } = {}) {
  let cached = null;
  return () => {
    if (cached && cached.until > now()) return Promise.resolve(cached.token);
    return new Promise((resolve, reject) => {
      const req = request({ host: '169.254.169.254', port: 80, path: '/computeMetadata/v1/instance/service-accounts/default/token', headers: { 'Metadata-Flavor': 'Google', host: 'metadata.google.internal' }, timeout: 5000 }, res => {
        let body = ''; res.setEncoding('utf8'); res.on('data', c => body += c); res.on('end', () => {
          try { const d = JSON.parse(body); if (res.statusCode !== 200 || !d.access_token) throw Error('metadata_' + res.statusCode); cached = { token: d.access_token, until: now() + Math.max(0, (Number(d.expires_in) || 300) - 60) * 1000 }; resolve(cached.token); }
          catch (e) { reject(e); }
        });
      });
      req.on('timeout', () => req.destroy(Error('metadata_timeout'))); req.on('error', reject); req.end();
    });
  };
}

export function createGcsState({ bucket, prefix = 'experiment', dir, files = STATE_FILES, token = metadataToken(), fetchImpl = (...a) => globalThis.fetch(...a), log = console } = {}) {
  if (!bucket || !/^[a-z0-9][a-z0-9._-]{1,220}$/.test(bucket)) throw Error('gcs_bucket_invalid');
  const name = f => encodeURIComponent(prefix.replace(/^\/+|\/+$/g, '') + '/' + f);
  const seen = new Map();   // file -> "size:mtime" last uploaded or restored
  const sig = f => { try { const s = statSync(join(dir, f)); return s.ino + ':' + s.size + ':' + s.mtimeMs; } catch { return ''; } };
  let flushing = null, next = null;
  async function restore() {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const auth = { authorization: 'Bearer ' + await token() };
    for (const f of files) {
      const r = await fetchImpl(`${API}/storage/v1/b/${bucket}/o/${name(f)}?alt=media`, { headers: auth, signal: AbortSignal.timeout(20000) });
      if (r.status === 404) continue;
      if (!r.ok) throw Error('gcs_restore_' + r.status);   // never start with empty counters when the bucket has some
      writeFileSync(join(dir, f), Buffer.from(await r.arrayBuffer()), { mode: 0o600 }); chmodSync(join(dir, f), 0o600);
      seen.set(f, sig(f));
    }
  }
  async function upload() {
    for (const f of files) {
      const now = sig(f); if (!now || seen.get(f) === now) continue;
      let bytes; try { bytes = readFileSync(join(dir, f)); } catch { continue; }
      const r = await fetchImpl(`${API}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${name(f)}`, { method: 'POST', headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/octet-stream' }, body: bytes, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw Error('gcs_upload_' + r.status);
      seen.set(f, now);
    }
  }
  /** Uploads what changed since the last upload. A call made while an upload runs resolves only after a run that started after
   *  it (callers asking meanwhile share that one follow-up run), so `await flush()` always covers the caller's own change. */
  function flush() {
    if (flushing) return (next ||= flushing.then(() => { next = null; return flush(); }));
    flushing = upload().catch(e => { log.error('state upload failed:', String(e?.message || e).slice(0, 80)); return false; })
      .finally(() => { flushing = null; });
    return flushing;
  }
  const dirty = () => files.some(f => { const s = sig(f); return s && seen.get(f) !== s; });
  return { restore, flush, dirty, objectName: f => decodeURIComponent(name(f)) };
}
