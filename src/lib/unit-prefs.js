// Shopper's unit system, search sites and extra countries (browser only). The two countries (where the shopper is, where they
// live) come from the one resolver, src/lib/country.js; every request body is built here from it (unitBody).
import { useEffect, useState } from 'react';
import { getLang, t } from './i18n.js';
import { currencyForRegion, systemForRegion } from './units.js';
import { marketFor, MARKET_SITES } from '../../server/markets.mjs';
import { country } from './country.js';

const UNITS_KEY = 'howmuch-units', EXTRA_REGIONS_KEY = 'howmuch-extra-regions', OVERSEAS_KEY = 'howmuch-overseas', LOCAL_STORE_KEY = 'howmuch-local-store-beta', LOCAL_HINT_KEY = 'howmuch-local-hint';
const listeners = new Set();
const read = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage may be unavailable */ } listeners.forEach(fn => fn()); };
// A change of country, currency, residence or conversion relabels like a unit change (not every resolver update: a re-label
// also re-runs an open comparison).
let countryKey = '';
country.subscribe(() => { const c = country.state(), k = [c.current, c.currency, c.residence, c.convert, read(LOCAL_HINT_KEY, '')].join('|'); if (k !== countryKey) { countryKey = k; listeners.forEach(fn => fn()); } });

export { regionFromCoords, localHintFromCoords } from './country.js';   // moved to the country resolver (one location lookup for both)

/** The shopper's own choice of where they shop ('auto' = detected); kept by the country resolver. */
export const getRegionPref = () => country.state().manual || 'auto';
export const getUnitsPref = () => read(UNITS_KEY, 'auto');            // 'auto' | 'metric' | 'imperial'
export const getGpsRegion = () => country.state().detectedSource === 'gps' ? country.state().detected : '';
export const setRegionPref = v => country.choose(/^[A-Z]{2}$/.test(v) ? v : '');
export const setUnitsPref = v => write(UNITS_KEY, v === 'metric' || v === 'imperial' ? v : 'auto');
export const getOverseasPref = () => read(OVERSEAS_KEY, '0') === '1';
export const setOverseasPref = on => write(OVERSEAS_KEY, on ? '1' : '0');
export const getLocalStorePref = () => read(LOCAL_STORE_KEY, '0') === '1';
// Nearby-store Beta: the same coarse location the country resolver uses (one request, its one-line reason first); only a city
// name is kept and sent, never coordinates.
export const setLocalStorePref = on => { write(LOCAL_STORE_KEY, on ? '1' : '0'); if (on) void country.askLocation('scan'); else write(LOCAL_HINT_KEY, ''); };
export const getLocalHint = () => read(LOCAL_HINT_KEY, '');
export function getExtraRegions() {
  try { const a = JSON.parse(read(EXTRA_REGIONS_KEY, '[]')); return Array.isArray(a) ? a.filter(x => /^[A-Z]{2}$/.test(x)).slice(0, 3) : []; } catch { return []; }
}
export function setExtraRegions(list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).map(x => String(x || '').toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x)))].slice(0, 3);
  write(EXTRA_REGIONS_KEY, JSON.stringify(clean));
}
export function toggleExtraRegion(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return;
  const cur = getExtraRegions();
  setExtraRegions(cur.includes(c) ? cur.filter(x => x !== c) : [...cur, c]);
}
/** A country's name in the UI language (EU: the euro-area market). */
export const regionName = (r, lang = getLang()) => { if (r === 'EU') return t('region.EU'); try { return new Intl.DisplayNames([lang === 'ko' ? 'ko' : lang === 'zh' ? 'zh' : 'en'], { type: 'region' }).of(r) || r; } catch { return r; } };
/** The flag emoji for a two-letter code (EU has one too). */
export const flagOf = r => /^[A-Z]{2}$/.test(r) ? String.fromCodePoint(...[...r].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : '';

/** Location check (start / resume / "Auto" chosen); the resolver asks first and keeps only the country code. */
export const refreshGpsRegion = (force = false) => { void country.refresh({ force }); };
/** The detected country (location > time zone), '' when unknown. */
export const deviceRegion = () => country.state().detected;
/** Where the shopper is now (choice > location > time zone); '' only until the shopper picks one. */
export const effectiveRegion = () => country.state().current || country.state().residence;
/** Options for unitPrice()/formatPrice() and for every /api/decide and /api/observe request. */
export function unitOpts() {
  const c = country.state(), region = effectiveRegion(), up = getUnitsPref();
  return { region, currency: c.currency || currencyForRegion(region), system: up === 'auto' ? systemForRegion(region) : up, lang: getLang() === 'ko' ? 'ko' : 'en' };   // zh uses the symbol style ("¥12.50/500g")
}
// Search sites per country (Settings → 검색 사이트, or "쿠팡 빼고 검색해줘"): { include: [extra domains], exclude: [turned-off domains] }.
const SITES_KEY = 'howmuch-sites';
const readSites = () => { try { const v = JSON.parse(localStorage.getItem(SITES_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
/** The search market's key (e.g. DE → EU) and its default sites; no sites where there is no shop search. */
export const searchRegion = () => country.state().market || marketFor({ region: effectiveRegion() }).region;
export const defaultSites = (region = searchRegion()) => MARKET_SITES[region] || [];
export function getSitePrefs(region = searchRegion()) { const p = readSites()[region] || {}; return { include: Array.isArray(p.include) ? p.include : [], exclude: Array.isArray(p.exclude) ? p.exclude : [], names: Array.isArray(p.names) ? p.names : [] }; }
export function setSitePrefs(region, prefs) { const all = readSites(); all[region] = { include: [...new Set(prefs.include || [])].slice(0, 8), exclude: [...new Set(prefs.exclude || [])].slice(0, 20), names: [...new Set(prefs.names || [])].slice(0, 8) }; write(SITES_KEY, JSON.stringify(all)); }

/** The country context of EVERY request (research, label, shelf, decide, ask, sellers): where the shopper is (its market and
 *  currency), where they live, and whether prices are converted; plus units, search sites and the Settings extra countries. */
export const unitBody = () => {
  const localStoreBeta = getLocalStorePref(), locationHint = localStoreBeta ? getLocalHint() : '';
  const c = country.state(), o = unitOpts(), market = searchRegion();
  const extraRegions = getExtraRegions().filter(r => marketFor({ region: r }).region !== market), overseas = getOverseasPref();
  return { ...(o.region ? { region: o.region } : {}), ...(o.currency ? { currency: o.currency } : {}), unitSystem: o.system, sites: getSitePrefs(market),
    ...(extraRegions.length ? { extraRegions } : {}), ...(overseas ? { overseas: true } : {}),
    ...(c.residence ? { residence: c.residence, residenceCurrency: c.residenceCurrency } : {}), convert: Boolean(c.convert),
    ...(localStoreBeta ? { localStoreBeta: true, ...(locationHint ? { locationHint } : {}) } : {}) };   // nearby-store Beta: a city-level hint only, opt-in
};
export function useUnitPrefs() {
  const [v, setV] = useState(0);
  useEffect(() => { const fn = () => setV(n => n + 1); listeners.add(fn); return () => listeners.delete(fn); }, []);
  return v;
}
