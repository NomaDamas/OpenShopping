import test from 'node:test';
import assert from 'node:assert/strict';
import { networkKey, signToken, verifyToken, createGate } from './index.mjs';
const secret = 'x'.repeat(32);
test('IPv6 collapses to its /64, IPv4 stays', () => {
  assert.equal(networkKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), networkKey('2001:db8:1:2::1'));
  assert.notEqual(networkKey('2001:db8:1:3::1'), networkKey('2001:db8:1:2::1'));
  assert.equal(networkKey('::ffff:10.0.0.7'), '10.0.0.7'); assert.equal(networkKey('garbage'), 'unknown');
});
test('tokens: valid, tampered, expired, wrong secret', () => {
  const t = signToken(secret, { tier: 'app', now: 1e12 });
  assert.deepEqual(Object.keys(verifyToken(secret, t, 1e12 + 1000)), ['device', 'tier']);
  assert.equal(verifyToken(secret, t.replace('.app.', '.web.'), 1e12 + 1000), null);
  assert.equal(verifyToken(secret, t, 1e12 + 8 * 86400e3), null);
  assert.equal(verifyToken('y'.repeat(32), t, 1e12 + 1000), null);
});
test('device limit, network limit, web gets light mode', () => {
  const gate = createGate({ secret, limits: { perDevice: { web: 2 }, perNetwork: { web: 3 } } });
  const a = signToken(secret, { tier: 'web' }), ip = '203.0.113.5';
  let adm = gate.admit({ token: a, ip }); assert.equal(adm.mode, 'light'); gate.commit(adm, { paid: true });
  adm = gate.admit({ token: a, ip }); gate.commit(adm, { paid: true });
  assert.equal(gate.admit({ token: a, ip }).reason, 'device_limit');
  const b = signToken(secret, { tier: 'web' }); gate.commit(gate.admit({ token: b, ip }), { paid: false });
  assert.equal(gate.admit({ token: signToken(secret, { tier: 'web' }), ip }).reason, 'network_limit');
});
test('web abuse cannot drain the app pool; an empty pool degrades to cache_only, not an error', () => {
  const gate = createGate({ secret, limits: { pool: { web: 2, app: 100 }, perNetwork: { web: 99 }, perDevice: { web: 99 } } });
  for (let i = 0; i < 2; i++) gate.commit(gate.admit({ token: signToken(secret, { tier: 'web' }), ip: '198.51.100.' + i }), { paid: true });
  assert.equal(gate.admit({ token: signToken(secret, { tier: 'web' }), ip: '198.51.100.9' }).mode, 'cache_only');
  assert.equal(gate.admit({ token: signToken(secret, { tier: 'app' }), ip: '198.51.100.9' }).mode, 'full');
});
test('cache hits do not spend the pool', () => {
  const gate = createGate({ secret, limits: { pool: { app: 5 } } });
  const t = signToken(secret, { tier: 'app' });
  for (let i = 0; i < 3; i++) gate.commit(gate.admit({ token: t, ip: '192.0.2.1' }), { paid: false });
  assert.equal(gate.poolLeft('app'), 5);
});
test('short secret refused', () => assert.throws(() => createGate({ secret: 'short' })));
