// Result and input contract for the agent-only research service. Three pricing modes:
//   exact_model   - lowest/highest/representative of one agreed model (identity required for model-sensitive goods)
//   type_estimate - rough average of >= 3 comparable listings; model unknown; carries a follow-up asking for the model
//   market_unit   - unit market price (per kg / piece) for goods where the shop does not matter
import { identityProof, modelMatches, needsModel } from './identity-market.mjs';
import { cleanCategory, cleanSubcategory } from './categories.mjs';
import { SUPPORTED_CURRENCIES } from './markets.mjs';
import { cleanCriteria, CRITERIA_KEYS } from '../src/lib/criteria.js';
import { cleanTags } from '../src/lib/price-tag.js';

const CURRENCIES = SUPPORTED_CURRENCIES;
const CONDITIONS = new Set(['new', 'used', 'unknown']);
const MODES = new Set(['exact_model', 'type_estimate', 'market_unit']);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value);

export function isValidResearchInput(body) {
  if (!body || typeof body !== 'object') return false;
  const image = body.image || body.imageDataUrl;
  if (typeof image !== 'string' || !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(image) || image.length > 12_000_000) return false;
  const s = body.selection;
  if (!s || !['x', 'y', 'width', 'height'].every((key) => isFiniteNumber(s[key]) && s[key] >= 0 && s[key] <= 1)) return false;
  if (s.width <= 0 || s.height <= 0 || s.x + s.width > 1 || s.y + s.height > 1) return false;
  if (s.polygon !== undefined && (!Array.isArray(s.polygon) || s.polygon.length < 3 || s.polygon.length > 256 || s.polygon.some((p) => !p || !isFiniteNumber(p.x) || !isFiniteNumber(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1))) return false;
  const cutout = body.cutout ?? body.cutoutDataUrl;
  if (cutout === undefined) return false;
  if (cutout !== undefined && (typeof cutout !== 'string' || !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(cutout) || cutout.length > 12_000_000)) return false;
  if(body.labelDataUrl!==undefined && (typeof body.labelDataUrl!=='string'||body.labelDataUrl.length>12_000_000||!/^data:image\/(png|jpeg|webp);base64,[a-z\d+/]+=*$/i.test(body.labelDataUrl)))return false;
  if(body.modelHint!==undefined && (typeof body.modelHint!=='string'||!body.modelHint.trim()||body.modelHint.length>240))return false;   // free product info typed by the shopper (name, price, size, notes)
  if(body.labelText!==undefined && (typeof body.labelText!=='string'||!body.labelText.trim()||body.labelText.length>160))return false;   // the product name as printed, from the app's label read (original script)
  if(body.region!==undefined && (typeof body.region!=='string'||!body.region.trim()||body.region.length>30))return false;
  if(body.printedLines!==undefined && (!Array.isArray(body.printedLines)||body.printedLines.length>16||body.printedLines.some(t=>typeof t!=='string'||t.length>80)))return false;   // the lines the phone read on the object (first search)
  if(body.printedName!==undefined && (typeof body.printedName!=='string'||body.printedName.length>80))return false;   // of those lines, the largest print: the product's name as the phone reads it
  // Shelf price tags (src/lib/price-tag.js): what the phone read (≤ 12), or the downscaled frame for the engine's tag reader; Lens's text query.
  if(body.tags!==undefined && (!Array.isArray(body.tags)||body.tags.length>12||body.tags.some(t=>!t||typeof t!=='object'||typeof t.text!=='string'||t.text.length>200)))return false;
  if(body.tagMs!==undefined && (typeof body.tagMs!=='number'||!Number.isFinite(body.tagMs)||body.tagMs<0))return false;
  if(body.tagFrameDataUrl!==undefined && (typeof body.tagFrameDataUrl!=='string'||body.tagFrameDataUrl.length>700000||!/^data:image\/(jpeg|png|webp);base64,/i.test(body.tagFrameDataUrl)))return false;
  if(body.lensQ!==undefined && (typeof body.lensQ!=='string'||body.lensQ.length>80))return false;
  if(body.extraRegions!==undefined && (!Array.isArray(body.extraRegions)||body.extraRegions.length>6||body.extraRegions.some(r=>typeof r!=='string'||!/^[A-Za-z]{2}$/.test(r.trim()))))return false;
  if(body.overseas!==undefined && typeof body.overseas!=='boolean')return false;
  // The shopper's two countries travel with every request (src/lib/country.js): where they live and whether prices are converted.
  if(body.residence!==undefined && (typeof body.residence!=='string'||!/^[A-Za-z]{2}$/.test(body.residence.trim())))return false;
  if(body.residenceCurrency!==undefined && (typeof body.residenceCurrency!=='string'||!/^[A-Z]{3}$/.test(body.residenceCurrency)))return false;
  if(body.convert!==undefined && typeof body.convert!=='boolean')return false;
  if(body.sites!==undefined && (!body.sites||typeof body.sites!=='object'||Array.isArray(body.sites)))return false;
  if(body.localStoreBeta!==undefined && typeof body.localStoreBeta!=='boolean')return false;
  if(body.locationHint!==undefined && (typeof body.locationHint!=='string'||!body.locationHint.trim()||body.locationHint.length>60))return false;
  if(body.question!==undefined && (typeof body.question!=='string'||body.question.length>240))return false;
  if(body.intent!==undefined && !['price','ingredients','used','recommend'].includes(body.intent))return false;
  // The shopper's criteria (#94): [{key, value?}] — known keys only, at most 6.
  if(body.criteria!==undefined && (!Array.isArray(body.criteria)||body.criteria.length>6||body.criteria.some(c=>!c||typeof c!=='object'||!CRITERIA_KEYS.includes(c.key)||(c.value!==undefined&&!['string','number'].includes(typeof c.value))||String(c.value??'').length>40)))return false;
  return true;
}

export function isValidResearchResult(result) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.candidates) || !Array.isArray(result.offers) || !Array.isArray(result.tools)) return false;
  if (typeof result.startedAt !== 'string' || Number.isNaN(Date.parse(result.startedAt)) || typeof result.completedAt !== 'string' || Number.isNaN(Date.parse(result.completedAt))) return false;
  if (result.tools.length === 0 || result.tools.some((tool) => typeof tool !== 'string' || tool.length === 0)) return false;
  if (result.candidates.some((c) => !c || typeof c.name !== 'string' || c.name.length === 0 || !isFiniteNumber(c.confidence) || c.confidence < 0 || c.confidence > 1)) return false;
  if (result.pricingMode !== undefined && !MODES.has(result.pricingMode)) return false;
  if (result.followup !== undefined && (typeof result.followup?.prompt !== 'string' || !result.followup.prompt.trim() || result.followup.reason !== 'exact_model_not_visible')) return false;
  if (result.status === 'followup_required' && (result.offers.length || result.lowest || result.estimate)) return false;

  // every listing shown must be a real https page with evidence and a fresh timestamp
  const bad = (o) => {
    if (!o || (o.seller !== undefined && (typeof o.seller !== 'string' || o.seller.length > 40)) || (o.id !== undefined && typeof o.id !== 'string') || typeof o.title !== 'string' || !o.title || !isHttpUrl(o.url) || typeof o.merchant !== 'string' || !isFiniteNumber(o.price) || o.price <= 0 || !CURRENCIES.has(o.currency) || !CONDITIONS.has(o.condition)) return true;
    if (typeof o.checkedAt !== 'string' || !Number.isFinite(Date.parse(o.checkedAt)) || Date.parse(o.checkedAt) > Date.now() + 300000 || Date.parse(o.checkedAt) < Date.now() - 7 * 86400000) return true;
    if (!Array.isArray(o.evidence) || !o.evidence.length || o.evidence.some((e) => typeof e !== 'string' || !e.trim()) || !isFiniteNumber(o.confidence) || o.confidence < 0 || o.confidence > 1) return true;
    try { const u = new URL(o.url); return u.protocol !== 'https:' || !!u.username || !!u.password || u.hostname.toLowerCase() !== o.merchant.toLowerCase(); } catch { return true; }
  };
  if (result.offers.some(bad)) return false;

  const mode = result.pricingMode;
  if (mode === 'type_estimate' || mode === 'market_unit') {
    const e = result.estimate;
    // No model is claimed: an identity may only say what kind of product it is (category / subcategory).
    if (!e || result.lowest !== undefined || result.highest !== undefined || result.representative !== undefined || (result.identity !== undefined && !kindOnly(result.identity))) return false;
    if (![e.mean, e.median, e.min, e.max].every((n) => isFiniteNumber(n) && n > 0) || !(e.min <= e.median && e.median <= e.max) || !CURRENCIES.has(e.currency)) return false;
    if (e.sampleCount !== result.offers.length || result.offers.length < 3 || result.offers.some((o) => o.currency !== e.currency)) return false;
    if (mode === 'market_unit' && (typeof e.unit !== 'string' || !e.unit || typeof e.region !== 'string' || !e.region || result.status !== 'complete')) return false;
    if (mode === 'type_estimate' && (result.status !== 'partial' || !result.followup)) return false;
    return true;
  }
  if (result.estimate !== undefined) return false;

  if (result.offers.length && (mode === 'exact_model' || needsModel(result.candidates[0]))) {
    const i = result.identity || {};
    const proof = identityProof({ ...i, visibleModelEvidence: i.modelEvidence });
    const selected = result.candidates[0], canon = (v) => typeof v === 'string' ? v.trim().normalize('NFKC').toLowerCase() : '';
    if (!proof || !selected || canon(selected.brand) !== canon(proof.brand) || canon(selected.model) !== canon(proof.model) || !result.offers.every((o) => modelMatches(o, proof))) return false;
  }
  const resolve = (selected) => result.offers.find((o) => typeof selected === 'string' ? o.id === selected || o.url === selected : o.url === selected?.url && o.price === selected?.price && o.currency === selected?.currency);
  const eligible = (o) => o && o.availability === 'in_stock' && o.condition !== 'unknown';
  const lo = resolve(result.lowest), hi = resolve(result.highest);
  if ((result.lowest !== undefined && !eligible(lo)) || (result.highest !== undefined && !eligible(hi))) return false;
  const r = result.representative;
  if (r !== undefined) {
    if (!lo || !hi || ![r.min, r.max, r.median].every(isFiniteNumber) || !(r.min > 0 && r.min <= r.median && r.median <= r.max) || !CURRENCIES.has(r.currency)) return false;
    const matches = (o, n) => (o.compareCurrency ?? o.currency) === r.currency && Math.abs((o.comparePrice ?? (o.price + (r.basis === 'delivered' ? o.shipping ?? 0 : 0))) - n) < .01;
    if (!matches(lo, r.min) || !matches(hi, r.max)) return false;
  }
  if (result.status === 'complete' && (mode !== 'exact_model' || !lo)) return false;
  return true;
}

/** An engine that opened the shop's page may say which option it priced (`option`), or that the page lists options (size, colour,
 *  count) and none or several fit the product (`optionUnsure` + up to 6 `options`): the app can ask the shopper later. Passed on
 *  as is, cleaned. */
export function offerOptions(o) {
  const text = (v, n) => typeof v === 'string' ? v.replace(/[\r\n<>"]+/g, ' ').trim().slice(0, n) : '';
  const options = o?.optionUnsure === true && Array.isArray(o.options) ? o.options.map(x => ({ name: text(x?.name, 60), price: Number(x?.price) })).filter(x => x.name && Number.isFinite(x.price) && x.price > 0).slice(0, 6) : [];
  return { ...(text(o?.option, 60) ? { option: text(o.option, 60) } : {}), ...(o?.verified === true ? { verified: true } : {}), ...(options.length ? { optionUnsure: true, options } : {}) };
}

/** What a listing shows about the shopper's criteria (#94), as reported by an agent: star rating, review count, delivery text /
 *  days, pack size as printed, and up to 4 exact phrases from the page ("무설탕", "국내산"). Facts only; the ranking is code
 *  (src/lib/criteria.js). Missing or odd values are left out, never guessed. */
export function criteriaEvidence(o) {
  const text = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>"]+/g, ' ').trim().slice(0, n) : '';
  const numOf = v => v === null || v === undefined || v === '' ? NaN : Number(String(v).replace(/[,\s]/g, ''));
  const r = numOf(o?.rating), n = numOf(o?.reviewCount), d = numOf(o?.deliveryDays);
  const facts = Array.isArray(o?.facts) ? [...new Set(o.facts.map(f => text(f, 60)).filter(Boolean))].slice(0, 4) : [];
  return {
    ...(Number.isFinite(r) && r > 0 && r <= 5 ? { rating: Math.round(r * 10) / 10 } : {}),
    ...(Number.isFinite(n) && n >= 0 && n < 1e8 ? { reviewCount: Math.round(n) } : {}),
    ...(text(o?.delivery, 40) ? { delivery: text(o.delivery, 40) } : {}),
    ...(Number.isFinite(d) && d >= 0 && d <= 60 ? { deliveryDays: Math.round(d) } : {}),
    ...(text(o?.sizeText, 40) ? { sizeText: text(o.sizeText, 40) } : {}),
    ...(facts.length ? { facts } : {}),
  };
}
/** Other products that fit the criteria better (the alternatives specialist): https product pages with a quoted price. */
export function cleanAlternatives(list, checkedAt = new Date().toISOString()) {
  const text = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>"]+/g, ' ').trim().slice(0, n) : '';
  const out = [], seen = new Set();
  for (const a of Array.isArray(list) ? list : []) {
    let u; try { u = new URL(a?.url); } catch { continue; }
    if (u.protocol !== 'https:' || u.username || u.password) continue;
    const price = Number(a?.price), title = text(a?.title, 200) || text(a?.name, 200);
    if (!title || !Number.isFinite(price) || price <= 0 || !CURRENCIES.has(a?.currency) || seen.has(u.href)) continue;
    seen.add(u.href);
    out.push({ name: text(a?.name, 80) || title.slice(0, 80), title, url: u.href, merchant: u.hostname, price, currency: a.currency, ...(Number.isFinite(a?.shipping) && a.shipping >= 0 ? { shipping: a.shipping } : {}),
      condition: a?.condition === 'used' ? 'used' : 'new', availability: 'in_stock', checkedAt: typeof a?.checkedAt === 'string' && Number.isFinite(Date.parse(a.checkedAt)) ? a.checkedAt : checkedAt, quote: text(a?.quote, 160), ...criteriaEvidence(a), ...offerOptions(a) });
    if (out.length >= 6) break;
  }
  return out;
}

const KIND_FIELDS = new Set(['category', 'subcategory']);
const kindOnly = (i) => !!i && typeof i === 'object' && Object.keys(i).every((k) => KIND_FIELDS.has(k));
/** identity.category: a category key (lowercase English, 1–2 words) or dropped; identity.subcategory: short free text or dropped. */
export function cleanIdentityKind(identity) {
  if (!identity || typeof identity !== 'object') return identity;
  const { category, subcategory, ...rest } = identity, c = cleanCategory(category), s = cleanSubcategory(subcategory);
  const out = { ...rest, ...(c ? { category: c } : {}), ...(s ? { subcategory: s } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** A reused answer's age (same product verified within the last hours): when it was checked and how old it was when sent. */
export function cleanReuse(v) {
  const at = typeof v?.checkedAt === 'string' ? Date.parse(v.checkedAt) : NaN, age = typeof v?.ageSec === 'number' ? v.ageSec : NaN;
  return Number.isFinite(at) && Number.isInteger(age) && age >= 0 && age <= 7 * 86400 ? { checkedAt: new Date(at).toISOString(), ageSec: age } : undefined;
}
function cleanTagSummary(t) {
  if (!t || typeof t !== 'object' || !['device', 'server'].includes(t.source)) return null;
  const list = cleanTags(t.list), n = k => Number.isFinite(t[k]) && t[k] >= 0 ? Math.round(Math.min(t[k], 120000)) : 0;
  return { source: t.source, count: Math.min(n('count'), 40), ms: n('ms'), list, matched: Number.isInteger(t.matched) && t.matched >= 0 && t.matched < list.length ? t.matched : -1, by: ['text', 'position'].includes(t.by) ? t.by : '', pending: t.pending === true, nameCorrected: t.nameCorrected === true };
}
export function assertResearchEnvelope(body) {
  if (!body || !['completed', 'complete', 'partial', 'no_result', 'followup_required', 'research_unavailable', 'error'].includes(body.status)) throw new Error('research_agent_invalid_contract');
  const result = { ...(body.result || body), status: body.status };
  if (result.identity !== undefined) { const i = cleanIdentityKind(result.identity); if (i === undefined) delete result.identity; else result.identity = i; }
  if (result.reuse !== undefined) { const r = cleanReuse(result.reuse); if (r) result.reuse = r; else delete result.reuse; }
  if (!isValidResearchResult(result)) throw new Error('research_agent_invalid_contract');
  // Criteria evidence (#94) on the listings, the alternatives and the criteria answered: cleaned, never trusted as given.
  result.offers = result.offers.map(o => { const { rating, reviewCount, delivery, deliveryDays, sizeText, facts, ...rest } = o; return { ...rest, ...criteriaEvidence(o) }; });
  if (result.alternatives !== undefined) { const alts = cleanAlternatives(result.alternatives); if (alts.length) result.alternatives = alts; else delete result.alternatives; }
  if (result.criteria !== undefined) { const c = cleanCriteria(result.criteria); if (c.length) result.criteria = c; else delete result.criteria; }
  if (result.usedNotFound !== undefined && result.usedNotFound !== true) delete result.usedNotFound;
  // The shelf tags of this scan (engine/fast/tags.mjs): clean copies only, never trusted as given.
  if (result.tags !== undefined) { const t = cleanTagSummary(result.tags); if (t) result.tags = t; else delete result.tags; }
  return { ...result, status: body.status, ...(Array.isArray(body.queries) ? { queries: body.queries } : {}) };
}
