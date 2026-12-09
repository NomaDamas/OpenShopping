// Two countries everywhere (owner decisions, 2026-12-08). This is the one resolver every request and every price uses.
//
// CURRENT country — where the shopper is: their own choice (Settings / onboarding) > coarse location (GPS) > the IANA
//   time-zone id mapped to a country (Asia/Tokyo → JP; never the UTC offset: Seoul and Tokyo are both +9). Never the IP
//   address (a roaming SIM shows the home IP). A choice is kept until the detected country changes, then asked once
//   ("아직 일본 가격으로 볼까요?"). Shops are searched and prices shown in the current country's currency.
// RESIDENCE — where the shopper lives, only from a trustworthy signal: the shells' native signal (iOS: App Store storefront >
//   device region; Android: device region > SIM country, ignored when it looks like a travel eSIM) or the shopper's own
//   choice (Settings, or the one-line question, nothing preselected). Never the phone language (an en-US phone in Seoul is not
//   American), never GPS (a first install at Narita must not make Japan home). Without such a signal the residence IS the
//   shopping country: nothing is converted and nothing "home" shows, until the shopper sets it in Settings. A residence stored
//   by an earlier version from a guess (the language rule, or the question with the guess preselected) is dropped.
// ONE CURRENCY by default: prices show only the shopping country's money. The smaller second line (≈ the residence's money,
//   computed here from the ECB table (/api/fx), never by a language model) shows only when the shopper turns on Settings →
//   "다른 통화로도 보기", or answers yes to "원화로도 볼까요?" on a result card — a shortcut that turns the same setting on for
//   that trip, asked once per trip country and only when the residence is trusted (never on a guess). Same in tag-reading mode
//   (countries without online shop search: no online search, tags read in the local money).
// Coordinates never leave the phone and are never stored: only the country code is kept.
import { apiFetch } from './engine-client.js';
import { useSyncExternalStore } from 'react';
import { marketFor } from '../../server/markets.mjs';
import { currencyForRegion } from './units.js';
import { countryName, currencyName } from './price-card.js';

export const KEYS = { manual: 'howmuch-region', manualBasis: 'howmuch-region-basis', gps: 'howmuch-country-gps', geo: 'howmuch-geo', residence: 'howmuch-residence',
  residenceAsked: 'howmuch-residence-asked', trip: 'howmuch-trip', scanAsked: 'howmuch-geo-scan-asked', seen: 'howmuch-country-seen', fx: 'howmuch-fx', second: 'howmuch-second-currency' };
export const CHECK_MS = 30 * 60 * 1000, FIRST_SCAN_WAIT_MS = 1500, FX_MS = 6 * 3600 * 1000, GPS_MAX_AGE_MS = 24 * 3600 * 1000;

// ── countries ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Where online shop search works today (curated markets in server/markets.mjs; in the euro area only the countries whose
 *  shops are searched: amazon.de / .fr, idealo.de / .fr, geizhals.de, fnac, carrefour.fr…). Anything else: tags + conversion. */
export const SUPPORTED = new Set(['KR', 'US', 'JP', 'CN', 'GB', 'CA', 'AU', 'DE', 'FR', 'EU']);
/** The country list of the chip / onboarding / Settings (supported first, then frequent destinations). */
export const COUNTRY_LIST = ['KR', 'JP', 'US', 'CN', 'GB', 'FR', 'DE', 'CA', 'AU', 'TW', 'HK', 'SG', 'TH', 'VN', 'MY', 'ID', 'PH', 'IN', 'IT', 'ES', 'NL', 'AT', 'CH', 'NZ', 'MX', 'BR', 'AE', 'TR'];
export const isCountry = c => /^[A-Z]{2}$/.test(String(c || ''));
export const flagOf = c => isCountry(c) ? String.fromCodePoint(...[...c].map(ch => 0x1F1E6 + ch.charCodeAt(0) - 65)) : '';
export const supported = c => SUPPORTED.has(c);
/** Currencies in the ECB daily table (the conversion's only source): no promise of a conversion for others (TWD, VND, AED, MOP…). */
export const FX_CURRENCIES = new Set(['EUR', 'USD', 'JPY', 'BGN', 'CZK', 'DKK', 'GBP', 'HUF', 'PLN', 'RON', 'SEK', 'CHF', 'ISK', 'NOK', 'TRY', 'AUD', 'BRL', 'CAD', 'CNY', 'HKD', 'IDR', 'ILS', 'INR', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'ZAR']);
/** The search market of a country (DE / FR → EU). */
export const marketOf = c => isCountry(c) ? marketFor({ region: c }).region : '';

// Time zone → country, only for zones of one country (IANA zone.tab). Anything else is unknown: no guess.
const ZONES = {
  KR: 'Asia/Seoul ROK', JP: 'Asia/Tokyo Japan', CN: 'Asia/Shanghai Asia/Chongqing Asia/Chungking Asia/Harbin Asia/Urumqi PRC', HK: 'Asia/Hong_Kong Hongkong', MO: 'Asia/Macau Asia/Macao',
  TW: 'Asia/Taipei ROC', SG: 'Asia/Singapore Singapore', TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh Asia/Saigon', MY: 'Asia/Kuala_Lumpur Asia/Kuching',
  ID: 'Asia/Jakarta Asia/Makassar Asia/Jayapura Asia/Pontianak', PH: 'Asia/Manila', IN: 'Asia/Kolkata Asia/Calcutta', AE: 'Asia/Dubai',
  NP: 'Asia/Kathmandu Asia/Katmandu', BD: 'Asia/Dhaka Asia/Dacca', MM: 'Asia/Yangon Asia/Rangoon', MN: 'Asia/Ulaanbaatar Asia/Ulan_Bator', PK: 'Asia/Karachi', BT: 'Asia/Thimphu', LA: 'Asia/Vientiane', KP: 'Asia/Pyongyang', KZ: 'Asia/Almaty Asia/Qostanay', TR: 'Europe/Istanbul Asia/Istanbul Turkey',
  GB: 'Europe/London GB GB-Eire', IE: 'Europe/Dublin Eire', FR: 'Europe/Paris', DE: 'Europe/Berlin Europe/Busingen', IT: 'Europe/Rome', ES: 'Europe/Madrid Africa/Ceuta Atlantic/Canary',
  NL: 'Europe/Amsterdam', BE: 'Europe/Brussels', AT: 'Europe/Vienna', PT: 'Europe/Lisbon Atlantic/Madeira Atlantic/Azores Portugal', FI: 'Europe/Helsinki', GR: 'Europe/Athens',
  SK: 'Europe/Bratislava', SI: 'Europe/Ljubljana', LU: 'Europe/Luxembourg', LV: 'Europe/Riga', LT: 'Europe/Vilnius', EE: 'Europe/Tallinn', MT: 'Europe/Malta', CY: 'Asia/Nicosia Asia/Famagusta Europe/Nicosia', HR: 'Europe/Zagreb',
  CH: 'Europe/Zurich', SE: 'Europe/Stockholm', NO: 'Europe/Oslo', DK: 'Europe/Copenhagen', PL: 'Europe/Warsaw Poland', CZ: 'Europe/Prague',
  US: 'America/New_York America/Chicago America/Denver America/Phoenix America/Los_Angeles America/Anchorage America/Detroit America/Boise America/Juneau America/Sitka America/Nome America/Adak America/Menominee America/Metlakatla America/Yakutat Pacific/Honolulu Navajo',
  CA: 'America/Toronto America/Montreal America/Vancouver America/Edmonton America/Winnipeg America/Halifax America/St_Johns America/Regina America/Moncton America/Glace_Bay America/Goose_Bay America/Whitehorse America/Dawson America/Dawson_Creek America/Fort_Nelson America/Iqaluit America/Rankin_Inlet America/Resolute America/Cambridge_Bay America/Inuvik America/Swift_Current America/Creston',
  MX: 'America/Mexico_City America/Cancun America/Merida America/Monterrey America/Matamoros America/Chihuahua America/Ojinaga America/Mazatlan America/Hermosillo America/Tijuana America/Bahia_Banderas',
  BR: 'America/Sao_Paulo America/Bahia America/Fortaleza America/Recife America/Belem America/Manaus America/Cuiaba America/Campo_Grande America/Porto_Velho America/Boa_Vista America/Rio_Branco America/Maceio America/Araguaina America/Santarem America/Noronha',
  NZ: 'Pacific/Auckland Pacific/Chatham NZ',
};
const TZ_COUNTRY = new Map(Object.entries(ZONES).flatMap(([c, zs]) => zs.split(' ').map(z => [z, c])));
const TZ_PREFIX = [['America/Indiana/', 'US'], ['America/Kentucky/', 'US'], ['America/North_Dakota/', 'US'], ['US/', 'US'], ['Canada/', 'CA'], ['Australia/', 'AU'], ['Brazil/', 'BR'], ['Mexico/', 'MX']];
/** The country of an IANA time-zone id, or '' (UTC, Etc/GMT+9 and other shared or offset-only zones are never guessed). */
export function tzCountry(tz = '') { const z = String(tz || ''); return TZ_COUNTRY.get(z) || TZ_PREFIX.find(([p]) => z.startsWith(p))?.[1] || ''; }
// Countries inside the offline boxes' "EU" area (euro and not): the time zone names the country when it is one of them.
const EUROPE_TZ = new Set(['FR', 'DE', 'IT', 'ES', 'NL', 'BE', 'AT', 'IE', 'PT', 'FI', 'GR', 'SK', 'SI', 'LU', 'LV', 'LT', 'EE', 'MT', 'CY', 'HR', 'CH', 'SE', 'NO', 'DK', 'PL', 'CZ', 'TR', 'GB']);

/** Coarse offline bounding boxes for location → ISO-2 country (from #91; no geocoding service, nothing leaves the phone). */
const COUNTRY_BOXES = [
  ['HK', 22.1, 22.6, 113.8, 114.5], ['SG', 1.15, 1.48, 103.6, 104.1], ['TW', 21.8, 25.4, 119.3, 122.1],
  ['KR', 33.1, 38.7, 124.5, 129.6], ['JP', 24.0, 45.6, 129.6, 145.9], ['JP', 24.0, 33.1, 122.9, 132.0],
  ['VN', 8.4, 23.4, 102.1, 109.5], ['TH', 5.6, 20.5, 97.3, 105.7], ['CN', 18.0, 53.6, 73.5, 135.1],
  ['EU', 51.3, 55.4, -10.6, -5.9], ['GB', 49.9, 60.9, -5.9, 1.8], ['EU', 36.0, 70.1, -9.5, 31.6],
  ['AU', -43.7, -10.6, 113.2, 153.7],
  ['CA', 41.7, 83.1, -141.0, -52.6],
];
const US_BOXES = [[24.5, 49.0, -125.0, -66.9], [18.9, 22.3, -160.3, -154.8], [51.2, 71.4, -179.2, -129.9]];
export function regionFromCoords(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
  if ((lat >= 43.0 && lat <= 46.5 && lon >= -80.5 && lon <= -72.0) || (lat >= 49.0 && lat <= 83.1 && lon >= -141.0 && lon <= -52.6)) return 'CA';
  for (const [minLat, maxLat, minLon, maxLon] of US_BOXES) if (lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon) return 'US';
  for (const [code, minLat, maxLat, minLon, maxLon] of COUNTRY_BOXES) if (lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon) return code;
  return '';
}
/** Country from a location, refined by the time zone inside the euro area (the boxes only know "EU"). */
// The coarse boxes overlap neighbours (the China box covers New Delhi and Macau, the US box northern Mexico, the Canada box
// upstate New York): inside them a neighbour's time zone names the country.
const NEIGHBOURS = { EU: EUROPE_TZ, CN: new Set(['IN', 'MO', 'NP', 'BD', 'MM', 'MN', 'PK', 'BT', 'LA', 'KP', 'KZ', 'VN']), US: new Set(['MX', 'CA']), CA: new Set(['US']) };
// Nearby-store Beta (#92): the closest big city within ~65 km, from the same coarse location; never an address or coordinates.
const CITY_CENTERS = [
  ['Seoul', 37.5665, 126.9780], ['Busan', 35.1796, 129.0756], ['Incheon', 37.4563, 126.7052], ['Daegu', 35.8714, 128.6014], ['Daejeon', 36.3504, 127.3845], ['Gwangju', 35.1595, 126.8526], ['Jeju', 33.4996, 126.5312],
  ['Tokyo', 35.6762, 139.6503], ['Osaka', 34.6937, 135.5023], ['Fukuoka', 33.5902, 130.4017], ['Sapporo', 43.0618, 141.3545],
  ['San Francisco', 37.7749, -122.4194], ['Los Angeles', 34.0522, -118.2437], ['New York', 40.7128, -74.0060], ['Seattle', 47.6062, -122.3321], ['Chicago', 41.8781, -87.6298],
  ['London', 51.5074, -0.1278], ['Paris', 48.8566, 2.3522], ['Berlin', 52.5200, 13.4050], ['Singapore', 1.3521, 103.8198], ['Taipei', 25.0330, 121.5654], ['Hong Kong', 22.3193, 114.1694], ['Toronto', 43.6532, -79.3832], ['Sydney', -33.8688, 151.2093],
];
export function localHintFromCoords(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
  let best = '', bestD = 0.6; const cosLat = Math.cos(lat * Math.PI / 180);
  for (const [name, cLat, cLon] of CITY_CENTERS) { const d = Math.hypot(lat - cLat, (lon - cLon) * cosLat); if (d < bestD) { bestD = d; best = name; } }
  return best;   // farther than ~65 km from a listed city: no hint (the search says "in <market>")
}
export const countryFromCoords = (lat, lon, tzc = '') => { const c = regionFromCoords(lat, lon); return NEIGHBOURS[c]?.has(tzc) ? tzc : c; };

// App Store storefronts are ISO 3166-1 alpha-3.
const ALPHA3 = { KOR: 'KR', JPN: 'JP', USA: 'US', CHN: 'CN', TWN: 'TW', HKG: 'HK', MAC: 'MO', SGP: 'SG', THA: 'TH', VNM: 'VN', MYS: 'MY', IDN: 'ID', PHL: 'PH', IND: 'IN', GBR: 'GB', FRA: 'FR', DEU: 'DE',
  ITA: 'IT', ESP: 'ES', NLD: 'NL', BEL: 'BE', AUT: 'AT', IRL: 'IE', PRT: 'PT', FIN: 'FI', GRC: 'GR', CHE: 'CH', SWE: 'SE', NOR: 'NO', DNK: 'DK', POL: 'PL', CZE: 'CZ', CAN: 'CA', AUS: 'AU',
  NZL: 'NZ', MEX: 'MX', BRA: 'BR', ARE: 'AE', TUR: 'TR' };
export const alpha2 = c => { const s = String(c || '').toUpperCase(); return isCountry(s) ? s : ALPHA3[s] || ''; };
/** The region subtag a language tag states itself ("en-KR" → KR); "ko" alone says nothing about where someone lives. */
export const statedRegion = tag => { const m = /^[a-z]{2,3}(?:[-_][A-Za-z]{4})?[-_]([A-Za-z]{2})(?:$|[-_])/.exec(String(tag || '')); return m ? m[1].toUpperCase() : ''; };

/** The residence sources that are trusted: the shells' native signals, and the shopper's own choice (stored `confirmed`). */
export const NATIVE_SOURCES = new Set(['storefront', 'device', 'sim']);
export const trustedResidence = r => Boolean(r && isCountry(r.code) && (NATIVE_SOURCES.has(r.source) || r.source === 'manual' || r.confirmed === true));
/**
 * Residence from what the device says: { code, source } from a native signal, else { ask, guess } — never a code.
 * ios: App Store storefront > device region. android: device region > SIM country, but not a SIM that disagrees with the
 * network (a travel eSIM). web, or a shell that said nothing (an older build): no residence. The language tags' region is
 * only a hint that the shopper may be away from home: when it differs from a known time zone's country, ask once (nothing
 * preselected); otherwise nothing is asked (the residence is the shopping country).
 */
export function residenceFrom({ platform = 'web', storefront = '', region = '', device = '', sim = '', network = '', languages = [], timeZoneCountry = '' } = {}) {
  if (platform === 'ios') {
    if (alpha2(storefront)) return { code: alpha2(storefront), source: 'storefront' };
    if (alpha2(region)) return { code: alpha2(region), source: 'device' };
  }
  if (platform === 'android') {
    if (alpha2(device)) return { code: alpha2(device), source: 'device' };
    const s = alpha2(sim), n = alpha2(network);
    if (s && n && s === n) return { code: s, source: 'sim' };   // a travel eSIM shows another country than the network
  }
  const stated = (languages || []).map(statedRegion).find(Boolean) || '';
  return { ask: Boolean(stated && timeZoneCountry && stated !== timeZoneCountry), guess: stated };   // an unknown time zone (UTC…) disagrees with nothing
}

/** Current country from what is known, in order: choice > location > time zone. */
export function currentFrom({ manual = '', gps = '', tz = '' } = {}) {
  if (isCountry(manual)) return { code: manual, source: 'manual' };
  if (isCountry(gps)) return { code: gps, source: 'gps' };
  if (isCountry(tz)) return { code: tz, source: 'tz' };
  return { code: '', source: '' };
}

// ── voice / text: "원화로 보여줘" (conversion on), "한국이랑 비교해줘" / "한국 가격은?" (search the residence country) ──
const ALIASES = { KR: ['한국', '대한민국', '우리나라', 'korea', 'south korea', '韩国', '韓國'], US: ['미국', 'america', 'usa', 'the us', '美国'], JP: ['일본', 'japan', '日本'], CN: ['중국', 'china', '中国'] };
const MONEY_ALIASES = { KRW: ['원화', '한국 돈', 'won', 'krw', '韩元', '韩币'], USD: ['달러', '미국 돈', 'dollars?', 'usd', '美元'], JPY: ['엔화', '엔', 'yen', 'jpy', '日元'], CNY: ['위안화', '위안', 'yuan', 'rmb', 'cny', '人民币'], EUR: ['유로', 'euros?', 'eur', '欧元'] };
const alt = xs => [...new Set(xs.filter(Boolean).map(x => String(x).toLowerCase()))].sort((a, b) => b.length - a.length).map(x => x.replace(/[.*+^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')).join('|');
/** { action: 'convert' } | { action: 'compareHome' } | null, for the shopper's residence (names in en / ko / zh). */
export function parseCountryCommand(q, { residence = '', residenceCurrency = '' } = {}) {
  const s = String(q || '').trim().toLowerCase();
  if (!s || !residence) return null;
  const names = alt([...(ALIASES[residence] || []), ...['ko', 'en', 'zh'].map(l => countryName(residence, l))]);
  const money = alt([...(MONEY_ALIASES[residenceCurrency] || []), ...['ko', 'en', 'zh'].map(l => residenceCurrency && currencyName(residenceCurrency, l)), 'my currency', 'home currency', '본국 돈', '本国货币']);
  if (money && (new RegExp(`(${money})\\s*(으로|로)?\\s*(도\\s*)?(보여|바꿔|표시|환산|계산|볼래|봐)`).test(s) || new RegExp(`\\b(show|display|convert|see)\\b.*\\b(in|to|into)\\s+(${money})`).test(s)
    || new RegExp(`(换成|显示|换算成?|用)\\s*(${money})`).test(s))) return { action: 'convert' };
  if (names && (new RegExp(`(${names})\\s*(이랑|랑|하고|과|와)?\\s*(비교|가격|값|최저가|얼마|에서는)`).test(s) || new RegExp(`\\bcompare\\b.*\\b(${names})`).test(s) || new RegExp(`(${names})\\s*(price|prices)\\b|price\\s+in\\s+(${names})`).test(s)
    || new RegExp(`(和|与|跟)\\s*(${names})\\s*(比|对比)|(${names})\\s*(价格|多少钱|卖多少)`).test(s))) return { action: 'compareHome' };
  return null;
}

// ── exchange ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Convert with an ECB table (rates per euro). Null when a rate is missing. */
export function convertWith(fx, value, from, to) {
  if (!(value > 0) || !from || !to) return null;
  if (from === to) return value;
  const r = c => c === 'EUR' ? 1 : fx?.rates?.[c];
  return r(from) && r(to) ? value * r(to) / r(from) : null;
}

// ── the resolver ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const safeStorage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
export const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
export const coarsePosition = () => new Promise((resolve, reject) => {
  const g = typeof navigator !== 'undefined' ? navigator.geolocation : null;
  if (!g?.getCurrentPosition) { reject(Object.assign(Error('geolocation_unavailable'), { code: 2 })); return; }
  g.getCurrentPosition(p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }), reject, { enableHighAccuracy: false, maximumAge: CHECK_MS, timeout: 10000 });
});
export const geoPermission = async () => { try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'prompt'; } };
const shellPlatform = () => typeof navigator === 'undefined' || !/HowMuchApp/.test(navigator.userAgent) ? 'web' : /Android/i.test(navigator.userAgent) ? 'android' : 'ios';
/** What the app shell knows (iOS: storefront + region via the howmuchCountry message handler; Android: HowMuchCountry). */
export async function nativeCountry() {
  try {
    const h = globalThis.webkit?.messageHandlers?.howmuchCountry;
    if (h) return await Promise.race([h.postMessage({ op: 'country' }), new Promise(r => setTimeout(() => r(null), 1500))]);
    const a = globalThis.HowMuchCountry;
    if (a?.get) return JSON.parse(a.get());
  } catch { /* the shell may not have it (older build): the web rule decides */ }
  return null;
}
export const fetchFx = async () => { const r = await apiFetch('/api/fx'); if (!r.ok) throw Error('fx_unavailable'); const d = await r.json(); if (!d?.rates || !d.date) throw Error('fx_unavailable'); return { rates: d.rates, date: d.date }; };

/**
 * The resolver. Everything it touches is injectable (time, storage, time zone, position, permission, shell, exchange rates),
 * so the tests run it in node. onEvent(name, props) reports country_detected / travel_conversion.
 */
export function createCountry({ storage = safeStorage(), now = Date.now, timeZone = deviceTimeZone, geolocate = coarsePosition, permission = geoPermission,
  native = nativeCountry, languages = () => (typeof navigator === 'undefined' ? [] : [...(navigator.languages || []), navigator.language].filter(Boolean)), platform = shellPlatform,
  loadFx = fetchFx, onEvent } = {}) {
  const get = k => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const put = (k, v) => { try { if (v == null) storage?.removeItem(k); else storage?.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* storage may be unavailable */ } };
  const json = k => { try { return JSON.parse(get(k) || 'null'); } catch { return null; } };
  const listeners = new Set();
  let ask = null, residenceAsk = null, perm = 'prompt', foundNothing = false, lastTry = -Infinity, fxTry = -Infinity, fx = json(KEYS.fx), fxLoading = null, locating = null, snap = null, started = false;

  const manual = () => { const m = get(KEYS.manual); return isCountry(m) ? m : ''; };
  // a location older than a day that could not be refreshed no longer outranks the time zone
  const gps = () => { const g = json(KEYS.gps); return g && isCountry(g.code) && now() - g.at < GPS_MAX_AGE_MS ? g : null; };
  const tzc = () => tzCountry(timeZone());
  const detected = () => currentFrom({ gps: gps()?.code, tz: tzc() });
  const residence = () => { const r = json(KEYS.residence); return trustedResidence(r) ? r : null; };   // a guess never counts
  const sameChosen = () => json(KEYS.residence)?.source === 'same';   // Settings: "same as the shopping country", chosen (not re-filled by a native signal)
  const secondOn = () => get(KEYS.second) === '1';
  const trip = () => json(KEYS.trip) || {};

  function compute() {
    const cur = currentFrom({ manual: manual(), gps: gps()?.code, tz: tzc() }), det = detected(), res = residence();
    // no trusted residence: the residence is the shopping country itself (nothing converted, nothing "home")
    const current = cur.code, residenceSet = Boolean(res), home = res?.code || current;
    const currency = current ? currencyForRegion(current) : (home ? currencyForRegion(home) : ''), residenceCurrency = home ? currencyForRegion(home) : '';
    const abroad = Boolean(residenceSet && current && current !== home), otherMoney = Boolean(abroad && currency && residenceCurrency && currency !== residenceCurrency && FX_CURRENCIES.has(currency) && FX_CURRENCIES.has(residenceCurrency));
    const isSupported = Boolean(current && supported(current));
    const tr = trip(), answered = abroad && tr.country === current ? tr.answer || '' : '', second = secondOn() || answered === 'yes';
    const basis = get(KEYS.manualBasis) || '';
    const geo = get(KEYS.geo) || '';
    return {
      current, currentSource: cur.source, detected: det.code, detectedSource: det.source, manual: manual(),
      residence: home, residenceSource: res?.source || (home ? 'current' : ''), residenceSet, residenceAsk,
      market: current && isSupported ? marketOf(current) : '', currency, residenceCurrency, supported: isSupported, abroad,
      // one currency by default: the second line only with Settings → "다른 통화로도 보기" on, or yes to the card's question
      // (asked once per trip country, only with a trusted residence — never on a guess); tag-reading mode alike
      second, secondPref: secondOn(), convert: otherMoney && second, askConvert: otherMoney && !second && !answered,
      // a choice kept until the detected country changes, then asked once
      askKeep: Boolean(manual() && det.code && basis && det.code !== basis && det.code !== manual()),
      ask, picker: !current && !ask && (geo === 'no' || perm === 'denied' || perm === 'unavailable' || foundNothing),   // nothing known: the shopper picks, no guess
      locationGranted: perm === 'granted', fxDate: fx?.date || '',
    };
  }
  function emit() {
    snap = compute();
    // country_detected: once per (current, residence) pair
    const pair = snap.current + '|' + snap.residence;
    if (snap.current && snap.residence && get(KEYS.seen) !== pair) { put(KEYS.seen, pair); try { onEvent?.('country_detected', { current: snap.current, source: snap.currentSource, residence: snap.residence, residence_source: snap.residenceSource }); } catch { /* best effort */ } }
    if (snap.current && snap.residenceSet && snap.current === snap.residence && get(KEYS.trip)) put(KEYS.trip, null);   // home again: the next trip asks again
    if ((snap.convert || snap.askConvert) && (!fx || now() - (fx.at || 0) >= FX_MS) && now() - fxTry >= CHECK_MS / 6) void fxNow();   // stale table: refresh (a failure waits 5 min)
    listeners.forEach(fn => fn());
    return snap;
  }
  async function fxNow() {
    if (fx && now() - (fx.at || 0) < FX_MS) return fx;
    if (!fxLoading) { fxTry = now(); fxLoading = Promise.resolve().then(loadFx).then(d => { fx = { ...d, at: now() }; put(KEYS.fx, fx); emit(); return fx; }).catch(() => fx).finally(() => { fxLoading = null; }); }
    return fxLoading;
  }
  /** Coarse location → country. At most every 30 minutes unless forced; only the code is kept. */
  async function locate(force = false) {
    const g = gps();
    if (!force && g && now() - g.at < CHECK_MS && now() >= g.at) return g.code;
    if (!force && now() - lastTry < CHECK_MS && now() >= lastTry) return g?.code || '';   // tried recently (found nothing / failed): no new request
    if (!locating) locating = (async () => {
      lastTry = now();
      try {
        const p = await geolocate(), code = countryFromCoords(p.latitude, p.longitude, tzc());
        perm = 'granted';
        put(KEYS.gps, code ? { code, at: now() } : null); foundNothing = !code;
        if (get('howmuch-local-store-beta') === '1') put('howmuch-local-hint', localHintFromCoords(p.latitude, p.longitude) || null);   // nearby-store Beta only
        return code;
      } catch (e) {
        if (e?.code === 1) { perm = 'denied'; put(KEYS.geo, 'no'); put(KEYS.gps, null); put('howmuch-local-hint', null); }   // refused: an old location must not outrank the time zone
        else if (!gps()) { foundNothing = true; if (perm !== 'granted') perm = 'unavailable'; }   // no fix (indoors, offline): the picker if nothing else is known
        return '';
      } finally { locating = null; }
    })().then(c => { emit(); return c; });
    return locating;
  }
  // allowed: the browser says so, or the shopper said yes and nothing refused since (WebViews often answer "prompt" every time)
  const allowed = () => perm === 'granted' || (get(KEYS.geo) === 'yes' && perm !== 'denied');
  async function readPermission() { perm = await Promise.resolve().then(permission).catch(() => 'prompt'); return perm; }

  const api = {
    state: () => snap || (snap = compute()),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    /** App start: residence (once), then a location check when allowed. */
    async start() {
      started = true;
      // a residence an earlier version stored from a guess (the language rule, the question with the guess preselected): dropped
      if (get(KEYS.residence) && !residence() && !sameChosen()) { put(KEYS.residence, null); put(KEYS.residenceAsked, null); put(KEYS.trip, null); }
      if (!residence() && !sameChosen()) {
        const info = await Promise.resolve().then(native).catch(() => null) || {};
        const r = residenceFrom({ platform: platform(), ...info, languages: languages(), timeZoneCountry: tzc() });
        if (r.code) put(KEYS.residence, { code: r.code, source: r.source });
        else if (r.ask && !get(KEYS.residenceAsked)) residenceAsk = { guess: r.guess };
      }
      if (manual() && !get(KEYS.manualBasis)) put(KEYS.manualBasis, detected().code || '');   // a choice made before this version
      await api.refresh();
      const s = compute();   // nothing known yet (no choice, no usable time zone): ask for the location now, then the picker
      if (!s.current && perm === 'prompt' && get(KEYS.geo) !== 'no' && !ask) ask = { kind: 'location', reason: 'scan' };
      return emit();
    },
    /** Start / resume: location again when allowed (at most every 30 min). */
    async refresh({ force = false } = {}) {
      await readPermission();
      if (perm === 'denied') put(KEYS.gps, null);
      if (allowed()) await locate(force);
      return emit();
    },
    /** One-line reason first, then the OS prompt (answerLocation). Already allowed: located at once; refused: nothing to ask. */
    async askLocation(reason = 'onboarding') {
      await readPermission();
      if (allowed()) { await locate(true); return emit(); }
      if (perm === 'denied') return emit();
      ask = { kind: 'location', reason };
      return emit();
    },
    async answerLocation(yes) {
      ask = null;
      put(KEYS.geo, yes ? 'yes' : 'no');
      if (yes) await locate(true);
      return emit();
    },
    /** First scan: go at once when the country is known from a choice or location; with only the time zone and location allowed,
     *  wait for coarse GPS at most ~1.5 s (data-only eSIMs often leave the time zone at home); otherwise ask once, without waiting. */
    async beforeSearch() {
      const s = api.state();
      if (s.currentSource === 'manual' || s.currentSource === 'gps') return s;
      await readPermission();
      if (allowed()) { await Promise.race([locate(false), new Promise(r => setTimeout(r, FIRST_SCAN_WAIT_MS))]); return emit(); }
      if (perm !== 'denied' && !get(KEYS.scanAsked)) { put(KEYS.scanAsked, '1'); ask = { kind: 'location', reason: 'scan' }; }
      return emit();
    },
    /** The shopper's own choice (chip, Settings, onboarding, the blocking picker). '' / 'auto' = follow detection. */
    choose(code) {
      const c = String(code || '').toUpperCase();
      if (!isCountry(c)) { put(KEYS.manual, null); put(KEYS.manualBasis, null); foundNothing = false; if (!detected().code) void api.refresh({ force: true }); return emit(); }   // back to Auto: look again
      ask = null;   // chosen: no location question left on screen
      put(KEYS.manual, c); put(KEYS.manualBasis, detected().code || c);
      return emit();
    },
    /** "아직 일본 가격으로 볼까요?" — yes keeps the choice for the new place, no follows the detected country. */
    answerKeep(yes) { if (yes) put(KEYS.manualBasis, detected().code); else { put(KEYS.manual, null); put(KEYS.manualBasis, null); } return emit(); },
    /** The shopper's own choice (Settings, or the one-line question): trusted. */
    setResidence(code, source = 'manual') { const c = alpha2(code); if (!c) return emit(); put(KEYS.residence, { code: c, source, confirmed: true }); put(KEYS.residenceAsked, '1'); residenceAsk = null; return emit(); },
    /** Settings → "사는 나라: 쇼핑하는 나라와 같음": no residence, so nothing is converted. */
    clearResidence() { put(KEYS.residence, { code: '', source: 'same', confirmed: true }); put(KEYS.residenceAsked, '1'); put(KEYS.trip, null); residenceAsk = null; return emit(); },
    /** Settings → "다른 통화로도 보기" (default off). Off also turns off a trip's yes. */
    setSecond(on) {
      put(KEYS.second, on ? '1' : '0');
      const s = api.state(); if (!on && s.current && trip().country === s.current) put(KEYS.trip, { country: s.current, answer: 'no' });
      if (on) void fxNow();
      return emit();
    },
    dismissResidence() { put(KEYS.residenceAsked, '1'); residenceAsk = null; return emit(); },
    /** "원화로도 볼까요?" — answer: 'yes' | 'no'; via: card | voice. Per trip country; yes = the Settings line on for this trip.
     *  Only with a trusted residence in another currency (never on a guess). */
    answerConvert(yes, via = 'card') {
      const s = api.state(); if (!s.current || !s.abroad) return s;
      put(KEYS.trip, { country: s.current, answer: yes ? 'yes' : 'no' });
      try { onEvent?.('travel_conversion', { answer: via === 'voice' ? 'voice' : yes ? 'yes' : 'no' }); } catch { /* best effort */ }
      return emit();
    },
    fx: () => fx, loadFx: fxNow,
    /** value in `from` → the residence currency, for display: only when conversion is on. */
    toHome(value, from) { const s = api.state(); if (!s.convert || !from || from === s.residenceCurrency) return null; const v = convertWith(fx, value, from, s.residenceCurrency); return v ? { value: v, currency: s.residenceCurrency } : null; },
    started: () => started,
  };
  return api;
}

// The app's resolver; analytics are attached by the app (main.jsx) so this module has no side effects in tests.
let eventHandler = null;
export const onCountryEvent = fn => { eventHandler = fn; };
export const country = createCountry({ onEvent: (name, props) => eventHandler?.(name, props) });
export function useCountry() { return useSyncExternalStore(country.subscribe, country.state); }
