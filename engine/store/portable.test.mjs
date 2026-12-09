import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortableCache } from './portable.mjs';

const r = (o = {}) => ({ status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Apple', model: 'AirPods Pro 2' }, offers: [{ price: 1 }], ...o });
test('portable cache: complete exact answers per market, gated by printed text, aged, kept across a restart through storage', async () => {
  let t = 1000, saved = null;
  const storage = { load: async () => saved || [], save: async e => { saved = JSON.parse(JSON.stringify(e)); } };
  const c = createPortableCache({ storage, now: () => t, saveDelayMs: 0 });
  await c.put(r({ status: 'partial' }), {}, { market: 'KR|KRW', key: 'airpods apple pro 2' });
  await c.put(r(), {}, { market: 'KR|KRW', key: 'airpods apple pro 2' });
  await c.put(r(), {}, { market: 'KR|KRW', key: 'galaxy samsung', gated: true });
  assert.equal(c.size(), 2);
  t += 60000;
  const hit = await c.find('Apple AirPods Pro 2', {}, { market: 'KR|KRW', match: (k, p) => k === 'airpods apple pro 2' && /AirPods/.test(p) });
  assert.equal(hit.reuse.ageSec, 60); assert.equal(await c.find('x', {}, { market: 'US|USD', match: () => true }), null, 'another market');
  assert.equal(await c.find('Samsung Galaxy', {}, { market: 'KR|KRW', match: k => k === 'galaxy samsung' }), null, 'gated: not by the picture alone');
  assert.ok(await c.find('Samsung Galaxy', {}, { market: 'KR|KRW', strong: true, match: k => k === 'galaxy samsung' }));
  await new Promise(res => setTimeout(res, 10));
  const again = createPortableCache({ storage, now: () => t });
  assert.ok(await again.find('Apple AirPods Pro 2', {}, { market: 'KR|KRW', match: k => k === 'airpods apple pro 2' }), 'after a restart');
  t += 7 * 3600e3; assert.equal(await again.find('Apple AirPods Pro 2', {}, { market: 'KR|KRW', match: () => true }), null, 'older than 6 h: gone');
  assert.equal(await again.find('x', { HOWMUCH_CACHE_TTL_MS: '0' }, { market: 'KR|KRW', match: () => true }), null, 'a zero window turns reuse off');
});
