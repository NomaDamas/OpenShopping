// What the web gateway (server/analyze.mjs) does with a request and with the engine's answer, without HTTP: the request body
// the engine gets, the progress events the app may see, the sellers' rows. Portable (no Node imports), so the phone's in-app
// engine (src/engine-local/) shapes its answers with exactly the same rules as the server.
import { assertResearchEnvelope, offerOptions } from './research-contract.mjs';
import { sanitizeDecision } from './decide.mjs';
import { SUPPORTED_CURRENCIES } from './markets.mjs';
import { lensDataUrlOf, lensImageIdOf } from './lens-image.mjs';
import { parseByok, byokCodeOf, byokError } from '../src/lib/byok-core.js';
import { userGoogleKey } from './image-lookup.mjs';
import { cleanCriteria } from '../src/lib/criteria.js';
import { cleanTags } from '../src/lib/price-tag.js';

/** The shopper's keys (BYOK), re-checked: the clean copy or null. */
export const cleanByok = (raw, { allowCustom = false } = {}) => { const p = parseByok(raw, { allowCustom }); return p.ok && p.byok ? p.byok : null; };

// Progress steps are display text only: whitelist the kinds, strip control characters and cap the length.
const STEP_KINDS = new Set(['image', 'cache', 'identified', 'search', 'shops', 'open', 'cite', 'agentDone', 'compare']);
export const safeStep = s => s && STEP_KINDS.has(s.kind) ? { kind: s.kind, ...(typeof s.text === 'string' && s.text.trim() ? { text: s.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) } : {}), ...(Number.isInteger(s.n) ? { n: Math.max(0, Math.min(999, s.n)) } : {}), ...(Number.isInteger(s.agent) && s.agent >= 0 && s.agent < 9 ? { agent: s.agent } : {}) } : null;

/** The research request as the engine receives it (the gateway's input → the agent body). `jobId`: any unique id. */
const uuid = () => globalThis.crypto?.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
export function researchBody(input, { jobId = uuid(), allowCustom = false } = {}) {
  const image = input.imageDataUrl || input.image, cutout = input.cutoutDataUrl || input.cutout, byok = cleanByok(input.byok, { allowCustom });
  return {
    runtime: 'howmuch-research-v1', task: 'multimodal-research-agent', jobId,
    imageContext: { fullFrameDataUrl: image, cutoutDataUrl: cutout, selection: input.selection },
    ...(input.labelDataUrl && {labelDataUrl:input.labelDataUrl}), ...(input.modelHint && {modelHint:input.modelHint}), ...(input.labelText && {labelText:input.labelText}), ...(Array.isArray(input.printedLines) && input.printedLines.length && {printedLines:input.printedLines.slice(0,16)}), ...(typeof input.printedName==='string' && input.printedName.trim() && {printedName:input.printedName.trim().slice(0,80)}), ...(input.imageSearch===true && {imageSearch:true}), ...(input.imageSearch===true && userGoogleKey(input.googleKey) && {googleKey:userGoogleKey(input.googleKey)}), ...(input.region && {region:input.region}), ...(Array.isArray(input.extraRegions)&&input.extraRegions.length && {extraRegions:input.extraRegions}), ...(input.overseas===true && {overseas:true}), ...(input.sites && {sites:input.sites}), ...(typeof input.currency==='string' && /^[A-Z]{3}$/.test(input.currency) && {currency:input.currency}), ...(typeof input.residence==='string' && /^[A-Za-z]{2}$/.test(input.residence.trim()) && {residence:input.residence.trim().toUpperCase()}), ...(typeof input.residenceCurrency==='string' && /^[A-Z]{3}$/.test(input.residenceCurrency) && {residenceCurrency:input.residenceCurrency}), ...(typeof input.convert==='boolean' && {convert:input.convert}), ...(input.localStoreBeta===true && {localStoreBeta:true}), ...(input.localStoreBeta===true && typeof input.locationHint==='string' && input.locationHint.trim() && {locationHint:input.locationHint.trim().slice(0,60)}), ...(typeof input.question==='string' && input.question.trim() && {question:input.question.trim().slice(0,240)}), ...(['price','ingredients','used','recommend'].includes(input.intent) && {intent:input.intent}), ...(Array.isArray(input.criteria) && input.criteria.length && {criteria:cleanCriteria(input.criteria)}),
    // Google Lens (server/lens-image.mjs): the shopper's own keys (BYOK, parsed above: model key + SerpApi key) for this request only (never logged or stored), the app's
    // Lens copy of the photo (<= 500 KB), an image_id the phone uploaded itself, and the optional public URL (set by run() only).
    // Shelf price tags (src/lib/price-tag.js): the ones the phone read (with how long it took), or the downscaled full frame for the
    // engine's one tag-reading call; Lens's text query when the app was sure which tag is this product's.
    ...(Array.isArray(input.tags) && { tags: cleanTags(input.tags), ...(Number.isFinite(input.tagMs) && input.tagMs >= 0 && { tagMs: Math.round(Math.min(input.tagMs, 60000)) }) }),
    ...(!Array.isArray(input.tags) && typeof input.tagFrameDataUrl === 'string' && input.tagFrameDataUrl.length <= 700000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(input.tagFrameDataUrl) && { tagFrameDataUrl: input.tagFrameDataUrl }),
    ...(typeof input.lensQ === 'string' && input.lensQ.trim() && { lensQ: input.lensQ.trim().slice(0, 80) }),
    ...(byok && { byok }), ...(lensDataUrlOf(input.lensDataUrl) && { lensDataUrl: input.lensDataUrl }), ...(lensImageIdOf(input.lensImageId) && { lensImageId: input.lensImageId }), ...(typeof input.lensImageUrl === 'string' && input.lensImageUrl.startsWith('https://') && { lensImageUrl: input.lensImageUrl }),
    imageDataUrl: image, cutoutDataUrl: cutout, selection: input.selection, locale: input.locale || 'en-US',
    tools: ['agent_web_search']
  };
}

/** A `tags` phase (or a result's `tags`) as the app may see it: clean tags, the matched index (or -1), counts and the reading time. */
export function tagPhase(e = {}) {
  const tags = cleanTags(e.tags ?? e.list), i = Number.isInteger(e.matched) && e.matched >= 0 && e.matched < tags.length ? e.matched : -1;
  return { phase: 'tags', source: ['device', 'server'].includes(e.source) ? e.source : 'server', tags, matched: i, ms: Number.isFinite(e.ms) && e.ms >= 0 ? Math.round(Math.min(e.ms, 120000)) : 0 };
}
/** The engine's research events (one parsed object each) → what the app may see. `onPhase` gets the filtered phases; `event()`
 *  throws for an error event; `result()` is the checked final answer (or null). */
export function researchEvents(onPhase) {
  let result, researching = false;
  const validated = raw => assertResearchEnvelope(raw);
  return {
    event(event) {
      if (event.error) throw byokCodeOf({ code: event.error }) ? byokError(event.error) : Error('research_failed');
      if (event.result && event.phase === undefined) { result = validated(event.result); return; }   // a phase may carry an answer too (reused): never the final one
      if (event.phase === 'preliminary') { if (Number.isFinite(event.price) && event.price > 0 && event.price < 1e10 && Number.isInteger(event.count)) onPhase?.({ phase: 'preliminary', price: event.price, count: Math.min(event.count, 99), currency: SUPPORTED_CURRENCIES.has(event.currency) ? event.currency : 'KRW' }); return; }
      if (event.phase === 'progress') { const st = safeStep(event.step); if (st) onPhase?.({ phase: 'progress', step: st }); return; }
      // The shelf tags the engine read in the frame (no text reader on this device): clean copies only, for the card.
      if (event.phase === 'tags') { if (!result) onPhase?.(tagPhase(event)); return; }
      // The same product verified within the last hours: shown at once with its age while the research refreshes it.
      if (event.phase === 'reused') { if (!result && event.result) { let r = null; try { r = validated(event.result); } catch { /* not shown */ } if (r?.reuse && r.status === 'complete') onPhase?.({ phase: 'reused', result: r }); } return; }
      // The first 'researching' event starts the phase; later ones may carry the early object name and must pass through too.
      if (event.phase === 'researching' && !result && (!researching || event.candidate)) {
        researching = true;
        const candidate = event.candidate;
        const safe = candidate && typeof candidate.name === 'string' && !candidate.name.startsWith('data:') ? { name: candidate.name.slice(0, 240), ...(Number.isFinite(candidate.confidence) ? { confidence: candidate.confidence } : {}) } : undefined;
        onPhase?.({ phase: 'researching', ...(safe ? { candidate: safe } : {}) });
      }
    },
    result: () => result ?? null,
    validated,
  };
}

/** The decide engine's events → what the app may see (same rules as researchEvents). */
export function decideEvents(input, onPhase) {
  let result = null;
  return {
    event(ev) {
      if (ev.error) throw byokCodeOf({ code: ev.error }) ? byokError(ev.error) : Error('decide_failed');
      if (ev.result) { result = sanitizeDecision(ev.result, input.question, input.currency); return; }
      if (ev.phase === 'picked' && ev.decision) { onPhase?.({ phase: 'picked', decision: sanitizeDecision(ev.decision, input.question, input.currency) }); return; }
      if (['scanning', 'enriching', 'comparing'].includes(ev.phase)) onPhase?.({ phase: ev.phase });
    },
    result: () => result,
  };
}

export const SELLERS_MAX = 12;   // shops listed per product (two search agents, up to 6 each)
/** Same shape as research offers: https product page, its host as merchant, a quoted price in the market currency. `start`: the
 *  first id number (a streamed answer sends several batches). At most `limit` valid shops (invalid ones do not use a slot). */
export function sanitizeSellerOffers(list, currency, start = 0, limit = SELLERS_MAX) {
  const now = new Date().toISOString(), out = [];
  for (const o of Array.isArray(list) ? list.slice(0, 100) : []) {
    if (out.length >= limit) break;
    let u; try { u = new URL(String(o?.url || '')); } catch { continue; }
    const price = Number(o?.price), title = typeof o?.title === 'string' ? o.title.replace(/[\r\n<>]+/g, ' ').trim().slice(0, 200) : '';
    if (u.protocol !== 'https:' || u.username || u.password || !title || !(price > 0) || !Number.isFinite(price)) continue;
    const seller = typeof o?.seller === 'string' ? o.seller.replace(/[\r\n<>"]+/g, ' ').trim().slice(0, 40) : '';
    out.push({ id: 'seller-' + (start + out.length), title, url: u.href, merchant: u.hostname, ...(seller ? { seller } : {}), price, currency, condition: /중고|리퍼|refurb|\bused\b/i.test(title) ? 'used' : 'new', availability: 'in_stock', checkedAt: now,
      evidence: ['Shop product page found by the seller agent', 'Quote: ' + String(o?.quote || '').slice(0, 160), ...(o?.verified === true ? ["Price checked on the shop's own page"] : [])], confidence: .55, model: '', sku: '', ...offerOptions(o) });
  }
  return out;
}
/** A sellers answer streamed in batches: one row per page (a repeat, also within one batch, uses no slot), ids follow the rows
 *  sent, at most SELLERS_MAX. `emit(rows)` gets each clean batch. */
export function sellerBatches(currency, emit) {
  const sent = new Set(); let n = 0;
  return list => {
    const clean = [];
    for (const o of sanitizeSellerOffers(list, currency, 0, 100)) { if (n + clean.length >= SELLERS_MAX) break; if (sent.has(o.url)) continue; sent.add(o.url); clean.push({ ...o, id: 'seller-' + (n + clean.length) }); }
    n += clean.length; if (clean.length) emit(clean);
    return n;
  };
}
/** The sellers request as the engine receives it, or null (no name). `uo`: unitOptsFrom(input). */
export function sellersAsk(input, uo) {
  const name = typeof input?.name === 'string' ? input.name.replace(/[\r\n"<>]+/g, ' ').trim().slice(0, 120) : '';
  if (!name) return null;
  const word = v => typeof v === 'string' ? v.replace(/[\r\n"<>]+/g, ' ').trim().slice(0, 40) : '';
  return { name, price: Number(input.price) > 0 ? Number(input.price) : undefined, category: word(input.category), subcategory: word(input.subcategory), region: uo.region, currency: uo.currency, locale: input.locale, sites: input.sites, ...(input.byok && { byok: input.byok }) };   // category: a book's sellers are searched at the bookshops
}
