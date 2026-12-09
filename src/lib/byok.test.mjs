import test from 'node:test';
import assert from 'node:assert/strict';
import { loadKeys, saveKeys, clearKeys, withByok, needKeys, noteByokError, keysState, googleKeyOf, __resetKeys } from './byok.js';
import { pickVault } from './key-vault.js';

const KEY = 'sk-test-THISISASECRET0123456789', SERP = 'serpSECRET0123456789abcdef0123456789ab', GKEY = 'AIza' + 'S'.repeat(35);
/** The Android shell's bridge (HowMuchKeys): get / set / clear of one JSON string. */
const bridge = () => { let box = ''; return { get: () => box, set: v => { box = v; return true; }, clear: () => { box = ''; }, peek: () => box }; };
const memStorage = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), dump: () => JSON.stringify([...m]) }; };

test('vault choice: iPhone Keychain handler, Android Keystore bridge, else WebCrypto + IndexedDB, else none', () => {
  assert.equal(pickVault({ webkit: { messageHandlers: { howmuchKeys: { postMessage: async () => '' } } } }).kind, 'keychain');
  assert.equal(pickVault({ HowMuchKeys: bridge() }).kind, 'keystore');
  assert.equal(pickVault({ indexedDB: {}, crypto: { subtle: {} } }).kind, 'web');
  assert.equal(pickVault({}), null);
});

test('app keys: loaded from the vault, attached only to model requests, an old plain-text Google key moves into the vault', async () => {
  const g = { HowMuchKeys: bridge() }, ls = memStorage(); const prev = globalThis.localStorage; globalThis.localStorage = ls;
  try {
    __resetKeys(); ls.setItem('howmuch-google-key', GKEY);
    await loadKeys({ g, fetchImpl: async () => new Response(JSON.stringify({ required: true }), { status: 200 }) }); await new Promise(r => setTimeout(r, 10));
    assert.equal(ls.getItem('howmuch-google-key'), null, 'no plain-text key left in localStorage'); assert.equal(googleKeyOf(), GKEY);
    assert.ok(JSON.parse(g.HowMuchKeys.peek()).googleKey === GKEY);
    assert.equal(keysState().required, true); assert.equal(needKeys(), true);
    assert.deepEqual(withByok({ a: 1 }), { a: 1 }, 'no model / SerpApi key: nothing attached');
    // a malformed SerpApi key is refused on its own; the model key is saved
    const first = await saveKeys({ provider: 'openai', apiKey: KEY, model: '', serpApiKey: 'not a key' });
    assert.deepEqual(first.rejected, ['serp']); assert.equal(first.keys.apiKey, KEY); assert.equal(keysState().status.serp.status, 'malformed');
    assert.ok(!('serpApiKey' in withByok({}).byok));
    const bad = await saveKeys({ provider: 'openai', apiKey: 'has space in it 0123456789', model: '', serpApiKey: SERP });
    assert.deepEqual(bad.rejected, ['model']); assert.equal(bad.keys.apiKey, KEY, 'the saved model key stays');
    assert.equal(needKeys(), false);
    assert.deepEqual(withByok({ a: 1 }).byok, { provider: 'openai', apiKey: KEY, model: 'gpt-6.1-terra', serpApiKey: SERP });
    assert.ok(!('googleKey' in withByok({}).byok), 'the Google key goes only with Google search');
    assert.equal(JSON.parse(g.HowMuchKeys.peek()).apiKey, KEY, 'saved in the vault');
    assert.ok(!ls.dump().includes(KEY) && !ls.dump().includes(SERP), 'never in localStorage');
    noteByokError('byok_invalid'); assert.equal(keysState().status.model.status, 'invalid');
    assert.ok(!(ls.getItem('howmuch-byok-status') || '').includes(KEY), 'the status kept in localStorage holds no key');
    await clearKeys(); assert.equal(keysState().keys.googleKey, GKEY); assert.equal(keysState().hasModel, false); assert.equal(needKeys(), true);
  } finally { globalThis.localStorage = prev; __resetKeys(); }
});
