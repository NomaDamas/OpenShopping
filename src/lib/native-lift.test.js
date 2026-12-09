import test from 'node:test';
import assert from 'node:assert/strict';
import { lift, liftAvailable, plausible } from './native-lift.js';
const frame = { toDataURL: () => 'data:image/jpeg;base64,AAAA' }, poly = [{ x: .4, y: .4 }, { x: .6, y: .4 }, { x: .6, y: .6 }], good = { ok: true, x: .4, y: .4, width: .2, height: .2, polygon: poly, contours: [poly] };
const app = reply => { globalThis.webkit = { messageHandlers: { lift: { postMessage: async b => { app.sent = b; return typeof reply === 'function' ? reply(b) : reply; } } } }; };
test('without the app there is no native cut-out', () => { delete globalThis.webkit; assert.equal(liftAvailable(), false); });
test('a tap returns the object under the finger; a lump filling the picture is refused', async () => {
  app(good); assert.equal(liftAvailable(), true); assert.equal((await lift(frame, { point: { x: .5, y: .5 } })).selection.width, .2); assert.deepEqual(app.sent.point, { x: .5, y: .5 });
  app({ ...good, x: 0, y: 0, width: .8, height: .8 }); assert.equal((await lift(frame, { point: { x: .5, y: .5 } })).reason, 'merged');
});
test('following: a sudden jump in size, a refusal and a broken answer are not an outline', async () => {
  app({ ...good, width: .5, height: .5 }); assert.equal((await lift(frame, { prev: good })).reason, 'jumped');
  app({ ok: false, reason: 'none' }); assert.equal((await lift(frame, { prev: good })).reason, 'none');
  app({ ok: true, x: 0, y: 0, width: .1, height: .1, polygon: 'x' }); assert.equal((await lift(frame, { prev: good })).reason, 'failed');
  app(() => { throw Error('gone'); }); assert.equal((await lift(frame, {})).reason, 'failed'); delete globalThis.webkit;
});
test('plausible size limits', () => { assert.equal(plausible({ width: .2, height: .2 }), true); assert.equal(plausible({ width: .01, height: .01 }), false); });
