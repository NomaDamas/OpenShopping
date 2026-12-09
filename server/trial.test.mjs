import test from 'node:test';
import assert from 'node:assert/strict';
import { trialBudget, TRIAL_ROUTES } from './analyze.mjs';

test('open trial: per-address and daily budget, resets each UTC day, closes after HOWMUCH_TRIAL_UNTIL', () => {
  let t = Date.parse('2026-12-09T10:00:00Z');
  const b = trialBudget({ HOWMUCH_TRIAL_PER_ADDRESS: '2', HOWMUCH_TRIAL_DAILY: '3', HOWMUCH_TRIAL_UNTIL: '2026-12-12T15:00:00Z' }, () => t);
  assert.equal(b.take('a'), ''); assert.equal(b.take('a'), ''); assert.equal(b.take('a'), 'address_limit');
  assert.equal(b.take('b'), ''); assert.equal(b.take('c'), 'daily_limit');
  t = Date.parse('2026-12-10T00:00:01Z'); assert.equal(b.take('a'), '', 'a new day');
  t = Date.parse('2026-12-12T15:00:01Z'); assert.equal(b.take('z'), 'trial_over');
  assert.ok(TRIAL_ROUTES.has('/api/research') && TRIAL_ROUTES.has('/api/sellers') && !TRIAL_ROUTES.has('/api/observe'));
});
test('open trial: defaults 15 per address, 500 a day, no end', () => {
  const b = trialBudget({}, () => Date.parse('2026-12-09T10:00:00Z'));
  for (let i = 0; i < 15; i++) assert.equal(b.take('x'), '');
  assert.equal(b.take('x'), 'address_limit');
});
