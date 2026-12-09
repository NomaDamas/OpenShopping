import test from 'node:test';
import assert from 'node:assert/strict';
import { createSegments, questionIntent, topCategory, WINDOW_MS, SEG_KEY } from './segments.js';

const memStorage = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };

test('question intents (ko / en / zh)', () => {
  assert.equal(questionIntent('이거 설탕 들어있어?'), 'ingredients'); assert.equal(questionIntent('any additives?'), 'ingredients'); assert.equal(questionIntent('含糖吗'), 'ingredients');
  assert.equal(questionIntent('가성비 좋은 거 골라줘'), 'price'); assert.equal(questionIntent('which is cheapest'), 'price'); assert.equal(questionIntent('哪个便宜'), 'price');
  assert.equal(questionIntent('어느 회사 제품이야?'), 'brand'); assert.equal(questionIntent('what brand is this'), 'brand');
  assert.equal(questionIntent('안녕'), '');
});

test('top category of an observe answer', () => {
  assert.equal(topCategory([{ category: 'food' }, { category: 'drinks' }, { category: 'food' }, { category: 'Not A Key' }]), 'food');
  assert.equal(topCategory([]), ''); assert.equal(topCategory(null), '');
});

test('person properties from events: top categories, place, offline ratio, shopper type, feature use', () => {
  const s = createSegments({ storage: memStorage(), now: () => 1e12 });
  assert.deepEqual(s.properties(), { uses_shelf: false, uses_voice: false, uses_compare: false }, 'no evidence → only the booleans');
  for (const c of ['food', 'food', 'food', 'drinks', 'drinks', 'other', 'other', 'other', 'other']) s.observe('research_completed', { category: c });
  s.observe('shelf_read', { category: 'food', store_type: 'mart' });
  s.observe('memory_read', { category: 'beauty', store_type: 'mart' });
  s.observe('question_asked', { text: '설탕 없는 거?', classification: 'pick' }); s.observe('question_asked', { text: '성분 알려줘', classification: 'other' }); s.observe('question_asked', { text: '제일 싼 거', classification: 'pick' });
  s.observe('feature_used', { feature: 'ask_voice' }); s.observe('decision_shown', { mode: 'compare', category: 'food' });
  s.observe('research_completed', { category: 'BAD KEY' });
  const p = s.properties();
  assert.equal(p.top_category_1, 'food'); assert.equal(p.top_category_2, 'drinks', '"other" only when nothing named is left');
  assert.equal(p.place_main, 'online', '10 online-only scans outweigh 2 mart reads'); assert.equal(p.offline_ratio, Math.round(1 / 11 * 100) / 100);
  assert.equal(p.shopper_type, 'ingredients'); assert.equal(p.uses_shelf, true); assert.equal(p.uses_voice, true); assert.equal(p.uses_compare, true);
});

test('store visits win the place when scans happen there; label tags count as offline scans', () => {
  const s = createSegments({ storage: memStorage(), now: () => 1e12 });
  s.observe('research_completed', { category: 'drinks' });
  for (let i = 0; i < 3; i++) s.observe('shelf_read', { category: 'drinks', store_type: 'convenience' });
  s.observe('label_read', { purpose: 'label', found: true, category: 'drinks' });
  const p = s.properties(); assert.equal(p.place_main, 'convenience'); assert.equal(p.offline_ratio, .8); assert.equal(p.top_category_1, 'drinks'); assert.equal(p.top_category_2, undefined);
});

test('90-day window, persisted between launches, unknown events ignored, clear', () => {
  const storage = memStorage(); let t = 1e12;
  const s = createSegments({ storage, now: () => t });
  s.observe('research_completed', { category: 'pet' }); assert.equal(s.observe('app_heartbeat', {}), false);
  assert.equal(createSegments({ storage, now: () => t }).properties().top_category_1, 'pet', 'read back from storage');
  t += WINDOW_MS + 1; s.observe('research_completed', { category: 'baby' });
  assert.equal(createSegments({ storage, now: () => t }).properties().top_category_1, 'baby'); assert.equal(createSegments({ storage, now: () => t }).properties().top_category_2, undefined);
  s.clear(); assert.equal(storage.getItem(SEG_KEY), null);
});
