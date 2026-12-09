import test from 'node:test';
import assert from 'node:assert/strict';
import { createCountry, tzCountry, residenceFrom, currentFrom, statedRegion, alpha2, convertWith, parseCountryCommand, countryFromCoords, KEYS, CHECK_MS, FIRST_SCAN_WAIT_MS } from './country.js';
import { dualText, amountsIn, homeOf, setConverter, homeCompare, isDirectImport, currencyName, toParticle } from './price-card.js';
import { setLang } from './i18n.js';

const memory = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const TOKYO = { latitude: 35.68, longitude: 139.69 }, SEOUL = { latitude: 37.57, longitude: 126.98 }, BANGKOK = { latitude: 13.75, longitude: 100.5 };
const FX = { rates: { JPY: 160, KRW: 1500, THB: 38, USD: 1.08 }, date: '2026-12-07' };
const denied = () => Object.assign(Error('denied'), { code: 1 });
/** A resolver with a fake clock, time zone, position, permission and shell; counts location requests and events. */
function setup({ tz = 'Asia/Tokyo', pos = TOKYO, perm = 'prompt', platform = 'web', native = null, languages = ['ko-KR'], storage = memory() } = {}) {
  const env = { t: 1_000_000, tz, pos, perm, asked: 0, events: [] };
  const c = createCountry({ storage, now: () => env.t, timeZone: () => env.tz, permission: async () => env.perm, platform: () => platform, native: async () => native, languages: () => languages,
    geolocate: async () => { env.asked++; if (env.pos instanceof Error) throw env.pos; if (typeof env.pos === 'function') return env.pos(); env.perm = 'granted'; return env.pos; },
    loadFx: async () => FX, onEvent: (name, props) => env.events.push([name, props]) });
  return { c, env, storage };
}

test('time-zone ids, never offsets: Seoul and Tokyo are both +9 but different countries', () => {
  assert.equal(tzCountry('Asia/Seoul'), 'KR'); assert.equal(tzCountry('Asia/Tokyo'), 'JP');
  for (const z of ['Etc/GMT-9', 'UTC', '+09:00', '', 'Asia/Unknown']) assert.equal(tzCountry(z), '', 'no guess for ' + z);
  assert.equal(tzCountry('America/Indiana/Indianapolis'), 'US'); assert.equal(tzCountry('Australia/Sydney'), 'AU');
  assert.equal(countryFromCoords(48.85, 2.35, 'FR'), 'FR', 'the euro-area box is refined by the time zone');
  assert.deepEqual(currentFrom({ manual: 'JP', gps: 'KR', tz: 'KR' }), { code: 'JP', source: 'manual' });
  assert.deepEqual(currentFrom({ gps: 'TH', tz: 'KR' }), { code: 'TH', source: 'gps' }, 'location beats a time zone left at home (data-only eSIM)');
  assert.deepEqual(currentFrom({ tz: 'JP' }), { code: 'JP', source: 'tz' });
});

test('residence: storefront > device region (iOS); device > SIM, a travel eSIM ignored (Android); the language never sets it', () => {
  assert.deepEqual(residenceFrom({ platform: 'ios', storefront: 'KOR', region: 'JP' }), { code: 'KR', source: 'storefront' });
  assert.deepEqual(residenceFrom({ platform: 'ios', storefront: '', region: 'KR' }), { code: 'KR', source: 'device' });
  assert.deepEqual(residenceFrom({ platform: 'android', device: 'KR', sim: 'HK', network: 'JP' }), { code: 'KR', source: 'device' });
  assert.deepEqual(residenceFrom({ platform: 'android', device: '', sim: 'KR', network: 'KR' }), { code: 'KR', source: 'sim' });
  assert.equal(residenceFrom({ platform: 'android', device: '', sim: 'HK', network: 'JP', languages: ['ko'], timeZoneCountry: 'JP' }).code, undefined, 'travel eSIM (HK SIM on a Japanese network) is not a home');
  assert.deepEqual(residenceFrom({ languages: ['en-KR', 'ko-KR'], timeZoneCountry: 'KR' }), { ask: false, guess: 'KR' }, 'language + time zone agree: still no residence (= the shopping country), nothing asked');
  assert.deepEqual(residenceFrom({ languages: ['en-US'], timeZoneCountry: 'KR' }), { ask: true, guess: 'US' }, 'an en-US phone in Seoul is asked, not assumed American');
  assert.deepEqual(residenceFrom({ platform: 'ios', languages: ['en-US'], timeZoneCountry: 'KR' }), { ask: true, guess: 'US' }, 'an older iOS shell that says nothing: the web rule, no residence');
  assert.deepEqual(residenceFrom({ languages: ['ko'], timeZoneCountry: 'KR' }), { ask: false, guess: '' }, 'the language alone ("ko") never decides');
  assert.equal(statedRegion('zh-Hant-TW'), 'TW'); assert.equal(statedRegion('ko'), ''); assert.equal(alpha2('JPN'), 'JP');
});

test('Narita first install: Japan is where the shopper is, never where they live', async () => {
  const web = setup({ perm: 'granted' });
  let s = await web.c.start();
  assert.equal(s.current, 'JP'); assert.equal(s.currentSource, 'gps');
  assert.equal(s.residenceSet, false, 'GPS never sets the residence'); assert.equal(s.residence, 'JP', 'unset: the residence is the shopping country'); assert.equal(s.abroad, false);
  assert.deepEqual(s.residenceAsk, { guess: 'KR' }, 'asked once (ko-KR phone in Japan)');
  s = web.c.setResidence('KR', 'asked'); assert.equal(s.residence, 'KR'); assert.equal(s.residenceSet, true); assert.equal(s.residenceAsk, null); assert.equal(s.abroad, true);
  const ios = setup({ perm: 'granted', platform: 'ios', native: { storefront: 'KOR', region: 'JP' } });
  s = await ios.c.start(); assert.equal(s.residence, 'KR'); assert.equal(s.residenceSource, 'storefront'); assert.equal(s.current, 'JP');
  assert.deepEqual(ios.env.events.find(e => e[0] === 'country_detected'), ['country_detected', { current: 'JP', source: 'gps', residence: 'KR', residence_source: 'storefront' }]);
});

test('roaming IP is never used: a Korean SIM in Japan is placed by time zone + location only', async () => {
  const fetches = [], orig = globalThis.fetch; globalThis.fetch = async u => { fetches.push(String(u)); return new Response('{"country":"KR"}'); };
  try {
    const { c } = setup({ perm: 'granted', platform: 'ios', native: { storefront: 'KOR' } });
    const s = await c.start(); assert.equal(s.current, 'JP'); assert.deepEqual(fetches, [], 'no IP / geo-IP lookup');
  } finally { globalThis.fetch = orig; }
});

test('a choice is kept until the detected country changes, then asked once', async () => {
  const { c, env } = setup({ perm: 'granted', platform: 'ios', native: { storefront: 'KOR' } });
  await c.start();
  let s = c.choose('JP'); assert.equal(s.current, 'JP'); assert.equal(s.currentSource, 'manual'); assert.equal(s.askKeep, false);
  env.t += CHECK_MS + 1; env.tz = 'Asia/Seoul'; env.pos = SEOUL;   // flew home
  s = await c.refresh(); assert.equal(s.current, 'JP', 'still the choice'); assert.equal(s.askKeep, true, '"아직 일본 가격으로 볼까요?"');
  s = c.answerKeep(true); assert.equal(s.askKeep, false); assert.equal(s.current, 'JP');
  s = await c.refresh({ force: true }); assert.equal(s.askKeep, false, 'asked once for this place');
  s = c.answerKeep(false); assert.equal(s.current, 'KR'); assert.equal(s.currentSource, 'gps'); assert.equal(s.manual, '');
});

test('everything declined or unknown → the shopper picks the country (no guess)', async () => {
  const { c } = setup({ tz: 'UTC', perm: 'prompt', languages: ['en'] });
  let s = await c.start();
  assert.equal(s.current, ''); assert.equal(s.ask?.kind, 'location', 'first the one-line reason'); assert.equal(s.picker, false);
  s = await c.answerLocation(false);
  assert.equal(s.picker, true, 'blocking picker');
  s = c.choose('TH'); assert.equal(s.picker, false); assert.equal(s.current, 'TH');
  const d = setup({ tz: 'UTC', pos: { latitude: -1.29, longitude: 36.82 }, perm: 'granted' });   // Nairobi: outside the offline boxes
  s = await d.c.start(); assert.equal(s.current, ''); assert.equal(s.picker, true);
  const e = setup({ tz: 'Asia/Tokyo', pos: denied() });
  await e.c.start(); s = await e.c.answerLocation(true); assert.equal(s.current, 'JP', 'declined at the OS prompt: the time zone'); assert.equal(s.currentSource, 'tz'); assert.equal(e.storage.getItem(KEYS.geo), 'no');
});

test('onboarding skip: ask now; declined → time zone, and asked once more at the first scan', async () => {
  const { c, env } = setup({ perm: 'prompt' });
  await c.start();
  let s = await c.askLocation('onboarding'); assert.deepEqual(s.ask, { kind: 'location', reason: 'onboarding' });
  s = await c.answerLocation(false); assert.equal(s.current, 'JP'); assert.equal(s.currentSource, 'tz'); assert.equal(env.asked, 0);
  s = await c.beforeSearch(); assert.deepEqual(s.ask, { kind: 'location', reason: 'scan' }, '"현지 가격을 정확히 찾으려고요"');
  await c.answerLocation(false); s = await c.beforeSearch(); assert.equal(s.ask, null, 'only once');
});

test('first scan: immediate with a choice / location; with only the time zone and location allowed, waits at most ~1.5 s', async () => {
  const slow = setup({ perm: 'granted', tz: 'Asia/Seoul' });
  slow.env.pos = () => new Promise(r => setTimeout(() => r(TOKYO), 4000));
  const t0 = Date.now(); let s = await slow.c.beforeSearch(); const ms = Date.now() - t0;
  assert.ok(ms >= FIRST_SCAN_WAIT_MS - 50 && ms < FIRST_SCAN_WAIT_MS + 400, 'waited ' + ms + ' ms'); assert.equal(s.current, 'KR', 'search goes on with the time zone');
  const fast = setup({ perm: 'granted', tz: 'Asia/Seoul', pos: TOKYO });   // data-only eSIM: the time zone still says Seoul
  s = await fast.c.beforeSearch(); assert.equal(s.current, 'JP'); assert.equal(s.currentSource, 'gps');
  const chosen = setup({ perm: 'granted' }); chosen.c.choose('JP');
  const t1 = Date.now(); await chosen.c.beforeSearch(); assert.ok(Date.now() - t1 < 50); assert.equal(chosen.env.asked, 0);
});

test('conversion: asked once per trip country, reset back home; never automatic, also where only tags are read', async () => {
  const { c, env } = setup({ perm: 'granted', platform: 'ios', native: { storefront: 'KOR' } });
  let s = await c.start();
  assert.equal(s.abroad, true); assert.equal(s.askConvert, true); assert.equal(s.convert, false); assert.equal(s.currency, 'JPY'); assert.equal(s.residenceCurrency, 'KRW');
  s = c.answerConvert(true); assert.equal(s.convert, true); assert.equal(s.askConvert, false);
  await c.loadFx(); assert.deepEqual(c.toHome(1480, 'JPY'), { value: 1480 * 1500 / 160, currency: 'KRW' }); assert.equal(c.toHome(1480, 'KRW'), null);
  env.t += CHECK_MS + 1; env.pos = { latitude: 40.71, longitude: -74.0 }; env.tz = 'America/New_York';
  s = await c.refresh(); assert.equal(s.current, 'US'); assert.equal(s.askConvert, true, 'a new trip country asks again'); assert.equal(s.convert, false);
  s = c.answerConvert(false); assert.equal(s.convert, false); assert.equal(s.askConvert, false);
  env.t += CHECK_MS + 1; env.pos = SEOUL; env.tz = 'Asia/Seoul';
  s = await c.refresh(); assert.equal(s.abroad, false); assert.equal(s.askConvert, false); assert.equal(c.toHome(1, 'JPY'), null);
  env.t += CHECK_MS + 1; env.pos = TOKYO; env.tz = 'Asia/Tokyo';
  s = await c.refresh(); assert.equal(s.askConvert, true, 'back in Japan on a later trip: asked again');
  assert.deepEqual(env.events.filter(e => e[0] === 'travel_conversion').map(e => e[1].answer), ['yes', 'no']);
  // Bangkok: no shop search → tag reading in baht only; the card's question (or Settings) adds the won line
  env.t += CHECK_MS + 1; env.pos = BANGKOK; env.tz = 'Asia/Bangkok';
  s = await c.refresh(); assert.equal(s.current, 'TH'); assert.equal(s.supported, false); assert.equal(s.market, ''); assert.equal(s.currency, 'THB');
  assert.equal(s.convert, false, 'one currency by default'); assert.equal(s.askConvert, true); assert.equal(c.toHome(120, 'THB'), null);
  s = c.answerConvert(true); assert.equal(s.convert, true); assert.deepEqual(c.toHome(120, 'THB'), { value: 120 * 1500 / 38, currency: 'KRW' });
  // a trip inside the euro area keeps the same money: nothing to convert
  const eu = setup({ perm: 'granted', tz: 'Europe/Berlin', pos: { latitude: 52.52, longitude: 13.4 }, platform: 'ios', native: { storefront: 'FRA' } });
  s = await eu.c.start(); assert.equal(s.current, 'DE'); assert.equal(s.residence, 'FR'); assert.equal(s.abroad, true); assert.equal(s.askConvert, false); assert.equal(s.convert, false);
});

test('conversion formatter: amounts read in code, ranges, and the ECB table', () => {
  assert.deepEqual(amountsIn('¥1,480', 'JPY'), [1480]); assert.deepEqual(amountsIn('1,480円 ~ ¥2,000', 'JPY'), [1480, 2000]); assert.deepEqual(amountsIn('฿120.50', 'THB'), [120.5]);
  assert.equal(convertWith(FX, 160, 'JPY', 'EUR'), 1); assert.equal(convertWith(FX, 1, 'EUR', 'KRW'), 1500); assert.equal(convertWith(FX, 1, 'JPY', 'XXX'), null);
  setConverter((v, cur) => cur === 'JPY' ? { value: convertWith(FX, v, 'JPY', 'KRW'), currency: 'KRW' } : null);
  try {
    assert.equal(dualText('¥1,440', 'JPY'), '¥1,440 ≈ ₩13,500'); assert.equal(dualText('¥1,000 ~ ¥2,000', 'JPY'), '¥1,000 ~ ¥2,000 ≈ ₩9,375 ~ ₩18,750');
    assert.equal(dualText('₩5,000', 'JPY'), '₩5,000', 'a home-currency text stays as it is'); assert.equal(dualText('¥1,440 ≈ ₩13,500', 'JPY'), '¥1,440 ≈ ₩13,500', 'never twice');
    assert.equal(homeOf(1440, 'JPY'), '≈ ₩13,500'); assert.equal(homeOf(1440, 'USD'), '');
  } finally { setConverter(null); }
  assert.equal(dualText('¥1,440', 'JPY'), '¥1,440', 'off: unchanged');
  setLang('ko'); assert.equal(currencyName('KRW'), '원화'); assert.equal(toParticle('원화'), '로'); setLang('en'); assert.equal(currencyName('KRW'), 'won');
});

test('home comparison: same product only, direct import labelled, verdict at 10 % or more', () => {
  const off = (id, price, extra = {}) => ({ id, title: 'Nintendo Switch OLED', url: `https://s${id}.co.kr/p`, merchant: `s${id}.co.kr`, price, currency: 'KRW', comparePrice: price, compareCurrency: 'KRW', availability: 'in_stock', condition: 'new', ...extra });
  const local = { pricingMode: 'exact_model', identity: { brand: 'Nintendo', model: 'Switch OLED' }, lowest: 'a', offers: [{ id: 'a', url: 'https://a.jp/p', price: 37980, currency: 'JPY', comparePrice: 37980, compareCurrency: 'JPY' }] };
  const home = (offers, mode = 'exact_model') => ({ pricingMode: mode, identity: { brand: 'Nintendo', model: 'Switch OLED' }, offers });
  const conv = (v, f, t) => convertWith(FX, v, f, t), opts = { residence: 'KR', residenceCurrency: 'KRW', convert: conv };
  // item-only basis (not every listing showed shipping): a listing's own known shipping is added, so "shipping included" is true
  let v = homeCompare(local, home([off('1', 415000), off('2', 309000, { title: '닌텐도 스위치 OLED 해외직구', shipping: 12000 })]), opts);
  assert.equal(v.direct.price, 321000);
  // delivered basis: comparePrice already holds it
  v = homeCompare(local, { ...home([off('1', 415000, { shipping: 0 }), off('2', 309000, { title: '닌텐도 스위치 OLED 해외직구', shipping: 12000, comparePrice: 321000 })]), representative: { basis: 'delivered' } }, opts);
  assert.equal(v.status, 'found'); assert.equal(v.best.price, 415000); assert.equal(v.bestIsDirect, false);
  assert.equal(v.direct.price, 321000, 'direct import kept, delivered price'); assert.equal(v.direct.shippingKnown, true);
  assert.deepEqual(v.verdict, { kind: 'here', pct: 14 }, 'here ≈ ₩356,063 vs ₩415,000');
  v = homeCompare(local, home([off('1', 370000)]), opts); assert.equal(v.verdict, null, 'under 10 %: no verdict');
  v = homeCompare(local, home([off('1', 300000)]), opts); assert.deepEqual(v.verdict, { kind: 'home', pct: 16 });
  assert.equal(homeCompare(local, home([off('1', 300000)], 'type_estimate'), opts).status, 'none', 'not clearly the same product');
  assert.equal(homeCompare(local, home([off('1', 300000)]), { ...opts, sameProduct: () => false }).status, 'none');
  v = homeCompare(local, home([off('1', 99, { currency: 'USD', comparePrice: 330000, merchant: 'amazon.com', url: 'https://amazon.com/p' })]), opts);
  assert.equal(v.bestIsDirect, true, 'only an overseas listing: shown, labelled');
  assert.ok(isDirectImport({ title: 'x', merchant: 'www.aliexpress.com', currency: 'KRW' }, 'KRW'));
});

test('voice / text: "원화로 보여줘" converts, "한국이랑 비교해줘" compares — in ko / en / zh', () => {
  const r = { residence: 'KR', residenceCurrency: 'KRW' };
  for (const q of ['원화로 보여줘', '원화로도 보여줘', 'show prices in won', '换成韩元']) assert.deepEqual(parseCountryCommand(q, r), { action: 'convert' }, q);
  for (const q of ['한국이랑 비교해줘', '한국 가격은?', 'compare with Korea', 'Korea price', '和韩国比一下', '韩国价格']) assert.deepEqual(parseCountryCommand(q, r), { action: 'compareHome' }, q);
  for (const q of ['이거 얼마야', '1000원 보여줘', 'Korean food price', '쿠팡 빼고 검색해줘']) assert.equal(parseCountryCommand(q, r), null, q);
});

test('later scans do not wait or re-ask: one location try per 30 minutes', async () => {
  const { c, env } = setup({ perm: 'granted', tz: 'UTC', pos: { latitude: -1.29, longitude: 36.82 } });   // outside the offline boxes
  await c.beforeSearch(); assert.equal(env.asked, 1);
  const t0 = Date.now(); await c.beforeSearch(); await c.beforeSearch();
  assert.equal(env.asked, 1, 'no new location request'); assert.ok(Date.now() - t0 < 100, 'no wait');
  env.t += CHECK_MS + 1; await c.beforeSearch(); assert.equal(env.asked, 2);
});

test('review fixes: no fix → picker; refused / day-old location never outranks the time zone; euro-box refined for non-euro countries', async () => {
  const off = setup({ perm: 'granted', tz: 'UTC', pos: Object.assign(Error('timeout'), { code: 3 }) });
  let s = await off.c.start(); assert.equal(s.current, ''); assert.equal(s.picker, true, 'location allowed but no fix, nothing else known');
  const { c, env } = setup({ perm: 'granted', tz: 'Asia/Seoul', pos: SEOUL });
  await c.start(); assert.equal(c.state().currentSource, 'gps');
  env.tz = 'Asia/Tokyo'; env.perm = 'denied'; env.t += CHECK_MS + 1;
  s = await c.refresh(); assert.equal(s.current, 'JP', 'location revoked: the time zone again'); assert.equal(s.currentSource, 'tz');
  const old = setup({ perm: 'prompt', tz: 'Asia/Tokyo' }); old.storage.setItem(KEYS.gps, JSON.stringify({ code: 'KR', at: old.env.t }));
  old.env.t += 25 * 3600 * 1000; s = await old.c.refresh(); assert.equal(s.current, 'JP', 'a day-old location is not used');
  assert.equal(countryFromCoords(47.37, 8.54, 'CH'), 'CH'); assert.equal(countryFromCoords(41.01, 28.98, 'TR'), 'TR');
  const ch = setup({ perm: 'granted' }); ch.c.choose('JP'); await ch.c.askLocation('scan');
  assert.equal(ch.c.choose('KR').ask, null, 'choosing clears a pending location question');
});

test('review fixes: converted money is never ambiguous; US shops are domestic for a US resident', () => {
  setConverter((v, cur) => cur === 'JPY' ? { value: convertWith({ rates: { JPY: 160, CNY: 8 } }, v, 'JPY', 'CNY'), currency: 'CNY' } : null);
  try { assert.equal(dualText('¥1,600', 'JPY'), '¥1,600 ≈ CN¥80.00'); } finally { setConverter(null); }
  const amz = { title: 'x', merchant: 'www.amazon.com', currency: 'USD' };
  assert.equal(isDirectImport(amz, 'USD', 'US'), false); assert.equal(isDirectImport(amz, 'KRW', 'KR'), true);
});

test('owner 2026-12-08: an en-US phone in Seoul (old iOS shell, no storefront) — one currency, ₩ only, never "$ ≈ ₩"', async () => {
  const { c } = setup({ tz: 'Asia/Seoul', pos: SEOUL, perm: 'granted', platform: 'ios', native: null, languages: ['en-US'] });
  let s = await c.start();
  assert.equal(s.current, 'KR'); assert.equal(s.currency, 'KRW');
  assert.equal(s.residenceSet, false); assert.equal(s.residence, 'KR', 'the language region (US) is not the residence: it is the shopping country');
  assert.equal(s.residenceSource, 'current'); assert.equal(s.abroad, false); assert.equal(s.convert, false); assert.equal(s.askConvert, false, 'a guess never asks about conversion');
  assert.deepEqual(s.residenceAsk, { guess: 'US' }, 'asked once where they live (nothing preselected in the UI)');
  await c.loadFx(); assert.equal(c.toHome(13500, 'KRW'), null); assert.equal(c.toHome(10, 'USD'), null);
  assert.equal(c.answerConvert(true).convert, false, 'the card / voice shortcut does nothing without a trusted residence');
  s = c.setSecond(true); assert.equal(s.second, true); assert.equal(s.convert, false, 'the Settings toggle without a residence: still one currency');
});

test('a residence stored from a guess by an earlier version is dropped; native and chosen ones are kept', async () => {
  for (const old of [{ code: 'US', source: 'locale' }, { code: 'US', source: 'asked' }]) {
    const st = memory(); st.setItem(KEYS.residence, JSON.stringify(old)); st.setItem(KEYS.residenceAsked, '1'); st.setItem(KEYS.trip, JSON.stringify({ country: 'KR', answer: 'yes' }));
    const { c } = setup({ tz: 'Asia/Seoul', pos: SEOUL, perm: 'granted', languages: ['en-US'], storage: st });
    assert.equal(c.state().residenceSet, false, 'not trusted before start either');
    const s = await c.start();
    assert.equal(s.residence, 'KR'); assert.equal(s.residenceSet, false); assert.equal(s.convert, false); assert.equal(st.getItem(KEYS.residence), null, old.source + ' dropped');
    assert.deepEqual(s.residenceAsk, { guess: 'US' }, 'asked again, once');
  }
  for (const kept of [{ code: 'US', source: 'storefront' }, { code: 'US', source: 'manual' }, { code: 'US', source: 'asked', confirmed: true }]) {
    const st = memory(); st.setItem(KEYS.residence, JSON.stringify(kept));
    const { c } = setup({ tz: 'Asia/Seoul', pos: SEOUL, perm: 'granted', storage: st });
    const s = await c.start(); assert.equal(s.residence, 'US', kept.source + ' kept'); assert.equal(s.residenceSet, true); assert.equal(s.abroad, true);
  }
});

test('native storefront: used as the residence; the second currency only when the shopper turns it on', async () => {
  const { c, env, storage } = setup({ tz: 'Asia/Tokyo', pos: TOKYO, perm: 'granted', platform: 'ios', native: { storefront: 'KOR', region: 'US' }, languages: ['en-US'] });
  let s = await c.start(); await c.loadFx();
  assert.equal(s.residence, 'KR'); assert.equal(s.residenceSource, 'storefront'); assert.equal(s.residenceSet, true); assert.equal(s.abroad, true);
  assert.equal(s.convert, false, 'default: yen only'); assert.equal(s.secondPref, false); assert.equal(c.toHome(1480, 'JPY'), null);
  setConverter((v, cur) => c.toHome(v, cur));   // as the app does (main.jsx): every price text (card, label, shelf, answers) goes through it
  try {
    assert.equal(dualText('¥1,480', 'JPY'), '¥1,480', 'one currency on every price text by default');
    s = c.setSecond(true); assert.equal(s.convert, true); assert.equal(s.askConvert, false, 'turned on in Settings: no question');
    assert.equal(dualText('¥1,480', 'JPY'), '¥1,480 ≈ ₩13,875', 'the second line once turned on');
  } finally { setConverter(null); }
  assert.deepEqual(c.toHome(1480, 'JPY'), { value: 1480 * 1500 / 160, currency: 'KRW' });
  s = c.setSecond(false); assert.equal(s.convert, false); assert.equal(c.toHome(1480, 'JPY'), null);
  s = c.answerConvert(true); assert.equal(s.convert, true, 'the card\'s yes: on for this trip'); assert.equal(s.second, true); assert.equal(s.secondPref, false);
  s = c.setSecond(false); assert.equal(s.convert, false, 'Settings off also turns the trip\'s yes off'); assert.equal(s.askConvert, false);
  env.t += CHECK_MS + 1; env.pos = SEOUL; env.tz = 'Asia/Seoul';
  s = await c.refresh(); assert.equal(s.abroad, false); assert.equal(s.convert, false);
  s = c.setSecond(true); assert.equal(s.convert, false, 'at home: nothing to show'); 
  s = c.clearResidence(); assert.equal(s.residenceSet, false); assert.equal(s.residence, 'KR');
  // review: "same as the shopping country" is a choice — the storefront does not fill it in again on the next start
  const again = setup({ tz: 'Asia/Tokyo', pos: TOKYO, perm: 'granted', platform: 'ios', native: { storefront: 'KOR' }, storage });
  s = await again.c.start(); assert.equal(s.residenceSet, false); assert.equal(s.residence, 'JP'); assert.equal(s.residenceAsk, null); assert.equal(s.abroad, false);
  s = again.c.setResidence('KR'); assert.equal(s.residenceSet, true); assert.equal(s.abroad, true);
});

test('review: a trip\'s yes does not leak once the residence becomes the shopping country; an unknown time zone asks nothing', async () => {
  const { c } = setup({ tz: 'Asia/Tokyo', pos: TOKYO, perm: 'granted', platform: 'ios', native: { storefront: 'KOR' } });
  await c.start(); assert.equal(c.answerConvert(true).second, true);
  const s = c.setResidence('JP'); assert.equal(s.abroad, false); assert.equal(s.second, false, 'the switch is not left on'); assert.equal(s.convert, false);
  assert.deepEqual(residenceFrom({ languages: ['en-US'], timeZoneCountry: '' }), { ask: false, guess: 'US' });
});

test('merge #92: the nearby-store Beta reuses the one location lookup and keeps a city name only while it is on', async () => {
  const off = setup({ perm: 'granted' }); await off.c.start();
  assert.equal(off.storage.getItem('howmuch-local-hint'), null, 'Beta off: no city kept');
  const on = setup({ perm: 'granted' }); on.storage.setItem('howmuch-local-store-beta', '1'); await on.c.start();
  assert.equal(on.storage.getItem('howmuch-local-hint'), 'Tokyo'); assert.equal(on.env.asked, 1, 'one location request for both');
  assert.doesNotMatch([...on.storage.m.values()].join(' '), /35\.68|139\.69/, 'no coordinates stored');
});
