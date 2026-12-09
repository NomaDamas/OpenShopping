import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveDist } from './analyze.mjs';

test('the app build serves bundled webp images (the onboarding demo products) from assets/, also under /preview/', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-dist-')), prev = process.cwd();
  for (const d of ['dist', 'dist-preview']) { mkdirSync(join(dir, d, 'assets'), { recursive: true }); writeFileSync(join(dir, d, 'index.html'), '<!doctype html>'); writeFileSync(join(dir, d, 'assets', 'chips-AbC123.webp'), 'RIFF'); writeFileSync(join(dir, d, 'assets', 'notes.txt'), 'x'); }
  process.chdir(dir);
  try {
    const get = async path => { const out = { status: 0, headers: {}, body: '' }; await serveDist({ method: 'GET', headers: {} }, { writeHead: (s, h) => { out.status = s; out.headers = h || {}; }, end: b => { out.body = String(b ?? ''); }, setHeader() {} }, path); return out; };
    for (const base of ['', '/preview']) {
      const webp = await get(base + '/assets/chips-AbC123.webp'); assert.equal(webp.status, 200, base); assert.equal(webp.headers['content-type'], 'image/webp'); assert.equal(webp.body, 'RIFF');
      assert.equal((await get(base + '/assets/notes.txt')).status, 404, 'other types stay closed');
      assert.equal((await get(base + '/assets/../index.html.webp')).status, 404, 'no path tricks');
    }
  } finally { process.chdir(prev); }
});
