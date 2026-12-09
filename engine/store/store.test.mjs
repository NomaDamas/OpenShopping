import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, productKey } from './index.mjs';
test('counters persist across calls and add atomically', () => { const s = openStore(); s.counters.add('a'); s.counters.add('a', 4); assert.equal(s.counters.get('a'), 5); assert.equal(s.counters.get('none'), 0); });
const KR = { market: 'KR|KRW' };
test('cache: stores only verified exact answers per market, matches by words, carries its age, expires after 6 h', () => {
  let t = 1000; const s = openStore(':memory:', { now: () => t });
  const r = { status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Sony', model: 'WH-1000XM5' }, lowest: 1 };
  s.cache.put({ ...r, pricingMode: 'type_estimate' }, {}, KR); assert.equal(s.cache.find(['Sony WH-1000XM5 headphones'], {}, KR), null, 'never a type-level estimate');
  s.cache.put({ ...r, status: 'partial' }, {}, KR); assert.equal(s.cache.find(['Sony WH-1000XM5'], {}, KR), null);
  s.cache.put(r, {}, KR); t += 720e3;
  const hit = s.cache.find(['Sony WH-1000XM5 headphones'], {}, KR); assert.equal(hit.lowest, 1); assert.equal(hit.reuse.ageSec, 720); assert.equal(hit.reuse.checkedAt, new Date(1000).toISOString());
  assert.equal(s.cache.find(['Sony'], {}, KR), null);
  assert.equal(s.cache.find(['Sony WH-1000XM5'], {}, { market: 'JP|JPY' }), null, 'never in another country');
  s.cache.put({ ...hit }, {}, { market: 'JP|JPY' }); assert.equal(s.cache.find(['Sony WH-1000XM5'], {}, { market: 'JP|JPY' }), null, 'a reused answer is not stored again as new');
  assert.equal(s.cache.find(['Sony WH-1000XM5'], {}, { ...KR, match: () => false }), null, 'the core\'s rule decides');
  t += 6 * 3600e3; assert.equal(s.cache.find(['Sony WH-1000XM5'], {}, KR), null, 'older than 6 h');
});
test('cache: the most specific product wins; other markets are not read', () => {
  const s = openStore(), put = (model, market = KR) => s.cache.put({ status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Nintendo', model } }, {}, market);
  put('Switch'); put('Switch OLED'); put('Switch OLED', { market: 'JP|JPY' });
  const loose = (key, probe) => key.split(' ').every(w => probe.toLowerCase().includes(w));
  assert.equal(s.cache.find('Nintendo Switch OLED', {}, { ...KR, match: loose }).identity.model, 'Switch OLED');
  const seen = []; s.cache.find('x', {}, { ...KR, match: k => { seen.push(k); return false; } }); assert.deepEqual(seen.sort(), ['nintendo oled switch', 'nintendo switch']);
});
test('cache: an answer a label or typed name decided is found only by printed or typed text', () => {
  const s = openStore(); s.cache.put({ status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Ray-Ban', model: 'RB2140' } }, {}, { ...KR, gated: true });
  assert.equal(s.cache.find(['Ray-Ban RB2140'], {}, KR), null); assert.ok(s.cache.find(['Ray-Ban RB2140'], {}, { ...KR, strong: true }));
});
test('cache survives reopening the file; rows of the old format are ignored', async () => {
  const { mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const f = join(mkdtempSync(join(tmpdir(), 'hh-')), 'a.sqlite'); let s = openStore(f);
  s.cache.put({ status: 'complete', pricingMode: 'exact_model', identity: { brand: 'Samsung', model: '990 PRO' } }, {}, KR);
  s.db.prepare('INSERT INTO cache(k,body,at) VALUES(?,?,?)').run('990 pro samsung', JSON.stringify({ status: 'complete' }), Date.now()); s.close();
  s = openStore(f); assert.ok(s.cache.find(['Samsung 990 PRO SSD'], {}, KR)); assert.equal(s.cache.find(['Samsung 990 PRO SSD'], {}, { market: '' }), null); s.close();
});
test('observations validate and accumulate per product', () => {
  const s = openStore(); s.observations.add({ brand: 'Sony', model: 'WH-1000XM5', store: 'Mart A', shelfPrice: 450000, onlinePrice: 399000 });
  assert.equal(s.observations.forProduct(productKey('Sony', 'WH-1000XM5')).length, 1);
  assert.throws(() => s.observations.add({ brand: 'Sony', model: 'WH-1000XM5', shelfPrice: -1 }));
});
test('ledger summarises cost drivers', () => { const s = openStore(); s.ledger.record({ totalMs: 20000, inputTokens: 100, outputTokens: 10, searches: 3 }); s.ledger.record({ cache: true, totalMs: 100 }); const x = s.ledger.summary(); assert.equal(x.searches, 2); assert.equal(x.cache_hits, 1); });
