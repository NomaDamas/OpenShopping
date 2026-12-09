import test from 'node:test';
import assert from 'node:assert/strict';
import { hedged, hedgeMsFrom } from './hedge.mjs';

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
/** A controllable request: resolve / reject it by hand; records whether its signal was aborted. */
function fakeAsk() {
  const calls = [];
  const ask = signal => new Promise((resolve, reject) => {
    const c = { signal, resolve, reject, aborted: false };
    signal.addEventListener('abort', () => { c.aborted = true; reject(signal.reason); });
    calls.push(c);
  });
  return { ask, calls };
}

test('first answers before HEDGE_MS → only one request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, calls } = fakeAsk();
  const p = hedged(ask, { ms: 3500 });
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1200); calls[0].resolve('one');
  assert.equal(await p, 'one');
  t.mock.timers.tick(10000); await flush();
  assert.equal(calls.length, 1, 'no second request after the answer');
});

test('slow first → a second request at HEDGE_MS; the first answer wins and the other is aborted', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, calls } = fakeAsk();
  const p = hedged(ask, { ms: 3500 });
  t.mock.timers.tick(3499); await flush(); assert.equal(calls.length, 1, 'not yet');
  t.mock.timers.tick(1); await flush(); assert.equal(calls.length, 2, 'second sent at HEDGE_MS');
  calls[1].resolve('second');
  assert.equal(await p, 'second');
  assert.equal(calls[0].aborted, true, 'the loser is aborted'); assert.equal(calls[1].aborted, false);
  t.mock.timers.tick(10000); await flush(); assert.equal(calls.length, 2, 'never more than two');
});

test('first fails → the second is sent at once (no waiting for HEDGE_MS)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, calls } = fakeAsk();
  const p = hedged(ask, { ms: 3500 });
  t.mock.timers.tick(300); calls[0].reject(Error('http_500')); await flush();
  assert.equal(calls.length, 2, 'second sent immediately after the failure');
  calls[1].resolve('ok'); assert.equal(await p, 'ok');
});

test('all fail → AggregateError; max 1 = a single request; caller abort aborts everything', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  { const { ask, calls } = fakeAsk(); const p = hedged(ask, { ms: 3500 });
    calls[0].reject(Error('a')); await flush(); calls[1].reject(Error('b'));
    await assert.rejects(p, e => e instanceof AggregateError && e.errors.length === 2); }
  { const { ask, calls } = fakeAsk(); const p = hedged(ask, { ms: 3500, max: 1 });
    t.mock.timers.tick(10000); await flush(); assert.equal(calls.length, 1);
    calls[0].reject(Error('x')); await assert.rejects(p, AggregateError); }
  { const { ask, calls } = fakeAsk(); const caller = new AbortController(); const p = hedged(ask, { ms: 3500, signal: caller.signal });
    t.mock.timers.tick(3500); await flush(); assert.equal(calls.length, 2);
    caller.abort(Error('gone')); await assert.rejects(p, /gone/);
    assert.ok(calls.every(c => c.aborted), 'both requests aborted with the caller'); }
  { const caller = new AbortController(); caller.abort(Error('early')); let n = 0;
    await assert.rejects(hedged(() => { n++; return Promise.resolve(1); }, { signal: caller.signal }), /early/); assert.equal(n, 0); }
});

test('up to max requests, each HEDGE_MS after the previous; a synchronous throw counts as a failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, calls } = fakeAsk();
  const p = hedged(ask, { ms: 1000, max: 3 });
  t.mock.timers.tick(1000); await flush(); t.mock.timers.tick(1000); await flush();
  assert.equal(calls.length, 3); calls[0].resolve('first'); assert.equal(await p, 'first');
  assert.ok(calls[1].aborted && calls[2].aborted);
  let n = 0; const v = await hedged(() => { if (!n++) throw Error('sync'); return 'later'; }, { ms: 5000 });
  assert.equal(v, 'later'); assert.equal(n, 2);
});

test('HEDGE_MS from env', () => {
  assert.equal(hedgeMsFrom({}), 3500); assert.equal(hedgeMsFrom({ HEDGE_MS: '2000' }), 2000); assert.equal(hedgeMsFrom({ HEDGE_MS: '0' }), 0);
  assert.equal(hedgeMsFrom({ HEDGE_MS: 'soon' }), 3500); assert.equal(hedgeMsFrom({ HEDGE_MS: '-5' }), 3500); assert.equal(hedgeMsFrom(undefined), 3500);
});

test('review fixes: blank / null / boolean HEDGE_MS → default, huge values clamped; a failed request is not aborted afterwards', async () => {
  const { hedged, hedgeMsFrom } = await import('./hedge.mjs');
  for (const v of [' ', null, true, undefined, '', 'abc', '-1']) assert.equal(hedgeMsFrom({ HEDGE_MS: v }), 3500, String(v));
  assert.equal(hedgeMsFrom({ HEDGE_MS: '3000000000' }), 2147483647); assert.equal(hedgeMsFrom({ HEDGE_MS: '0' }), 0);
  const aborted = []; let n = 0;
  const out = await hedged(s => { const k = ++n; s.addEventListener('abort', () => aborted.push(k)); return k === 1 ? Promise.reject(Error('500')) : Promise.resolve('ok'); }, { ms: 10 });
  assert.equal(out, 'ok'); assert.deepEqual(aborted, [], 'the failed first request is not reported as lost');
});
