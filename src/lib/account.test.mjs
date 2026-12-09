import test from 'node:test';
import assert from 'node:assert/strict';
import { personProperties, cleanJobOther } from './account.js';

test('person properties: consent gates job / age / inferred; a deselected answer is unset; the provider age band wins', () => {
  const inferred = { top_category_1: 'food', uses_shelf: true };
  assert.deepEqual(personProperties({ profile: { job: 'student', age_band: '20s', marketing_consent: false }, account: null, inferred }).set, { login_provider: 'none', marketing_consent: false });
  const on = personProperties({ profile: { job: 'student', age_band: '20s', marketing_consent: true }, account: { provider: 'naver', age_band: '30s', age_from_provider: true }, inferred });
  assert.deepEqual(on.set, { login_provider: 'naver', marketing_consent: true, job: 'student', age_band: '30s', top_category_1: 'food', uses_shelf: true }); assert.deepEqual(on.unset, ['job_other', 'gender']);
  const cleared = personProperties({ profile: { job: '', age_band: '', marketing_consent: true }, account: { provider: 'google', age_band: '40s', age_from_provider: false }, inferred: {} });
  assert.deepEqual(cleared.unset, ['job', 'job_other', 'age_band', 'gender'], 'deselected answers leave the person (an old account age band does not linger)');
});

test('Other job: free text, cleaned, only with consent and only while the job is "other"', () => {
  assert.equal(cleanJobOther(' Florist  me@shop.io 010-1234-5678 www.x.com '), 'Florist'); assert.equal(cleanJobOther('x'.repeat(60)).length, 40); assert.equal(cleanJobOther('tutor 12345'), 'tutor 12345');
  const p = { job: 'other', job_other: 'Florist', age_band: '', marketing_consent: true };
  assert.equal(personProperties({ profile: p, account: null }).set.job_other, 'Florist');
  assert.equal(personProperties({ profile: { ...p, marketing_consent: false }, account: null }).set.job_other, undefined);
  assert.ok(personProperties({ profile: { ...p, marketing_consent: false }, account: null }).unset.includes('job_other'));
  assert.equal(personProperties({ profile: { ...p, job: 'student' }, account: null }).set.job_other, undefined);
});

test('gender: only with consent; a cleared gender or consent off removes it from the person', () => {
  const p = { job: '', age_band: '20s', gender: 'female', marketing_consent: true };
  assert.equal(personProperties({ profile: p, account: null }).set.gender, 'female');
  const off = personProperties({ profile: { ...p, marketing_consent: false }, account: null }); assert.equal(off.set.gender, undefined); assert.ok(off.unset.includes('gender'));
  assert.ok(personProperties({ profile: { ...p, gender: '' }, account: null }).unset.includes('gender'));
  assert.equal(personProperties({ profile: { ...p, gender: 'robot' }, account: null }).set.gender, undefined);
});

test('shop_region (where they shop) is app config: sent with or without marketing consent, never unset as a marketing property', () => {
  const none = personProperties({ profile: {}, account: null, shopRegion: 'GB' });
  assert.equal(none.set.shop_region, 'GB'); assert.ok(!none.unset.includes('shop_region'));
  const yes = personProperties({ profile: { marketing_consent: true, job: 'student' }, account: null, shopRegion: 'KR' });
  assert.equal(yes.set.shop_region, 'KR'); assert.equal(yes.set.job, 'student');
  assert.equal(personProperties({ profile: {}, account: null, shopRegion: 'auto' }).set.shop_region, undefined, 'only a country code');
  assert.equal(personProperties({ profile: {}, account: null }).set.shop_region, undefined);
});
