// Inferred person properties (docs/SEGMENTS-LOGIN.md §2): computed on the device from the app's own analytics events, never
// asked. Sent as PostHog person properties ($set) only with marketing consent and "Send usage data" on, at most every 5 minutes.
// Stored locally (howmuch-segments): a rolling 90-day log of small facts — categories seen, store types read, scans (online /
// offline), question intents, features used. Nothing else.

export const SEG_KEY = 'howmuch-segments';
export const WINDOW_MS = 90 * 24 * 3600e3, SEND_EVERY_MS = 5 * 60e3;
const MAX = 600;
export const PLACES = ['mart', 'convenience', 'electronics', 'market', 'online', 'other'];
const STORE_TYPES = new Set(PLACES);
const CAT_RE = /^[a-z][a-z_]{1,40}$/;

/** price | ingredients | brand | '' — what a question is about. */
export function questionIntent(text) {
  const q = String(text || '').toLowerCase();
  if (/성분|원재료|첨가물|설탕|당류|무설탕|제로|나트륨|칼로리|열량|알레르기|비건|유기농|방부제|색소|ingredient|sugar|additive|sodium|calorie|allerg|vegan|organic|preservative|nutrition|成分|配料|糖|添加剂|热量|钠/.test(q)) return 'ingredients';
  if (/브랜드|어느\s*회사|어디\s*(꺼|거|제품)|정품|제조사|메이커|brand|maker|manufacturer|genuine|authentic|品牌|厂家|正品/.test(q)) return 'brand';
  if (/가격|얼마|싸|저렴|가성비|할인|최저가|비싸|단가|price|cheap|cost|deal|value|discount|expensive|how much|价格|便宜|多少钱|划算|折扣/.test(q)) return 'price';
  return '';
}
/** The most frequent valid category of an observe answer's items (or its own category). */
const NOT_CATEGORIES = new Set(['person', 'commodity', 'product']);   // research sentinels, not taxonomy keys
const validCat = c => typeof c === 'string' && CAT_RE.test(c) && !NOT_CATEGORIES.has(c) ? c : '';
/** The most frequent subcategory (free text) of an observe answer's items. */
export function topSubcategory(list = []) {
  const n = new Map();
  for (const it of Array.isArray(list) ? list : []) { const c = typeof it?.subcategory === 'string' ? it.subcategory.trim().slice(0, 60) : ''; if (c) n.set(c, (n.get(c) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
export function topCategory(list = []) {
  const n = new Map();
  for (const it of Array.isArray(list) ? list : []) { const c = validCat(it?.category); if (c) n.set(c, (n.get(c) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

export function createSegments({ storage = (() => { try { return globalThis.localStorage || null; } catch { return null; } })(), now = Date.now } = {}) {
  let log = null;
  const load = () => { if (log) return log; try { log = JSON.parse(storage?.getItem(SEG_KEY) || 'null'); } catch { log = null; } if (!Array.isArray(log?.e)) log = { e: [], uses: {} }; log.uses ||= {}; return log; };
  const save = () => { try { storage?.setItem(SEG_KEY, JSON.stringify(log)); } catch { /* storage full or off */ } };
  function add(kind, value) {
    const l = load(), t = now(); l.e.push([t, kind, value]);
    const cut = t - WINDOW_MS; if (l.e.length > MAX || (l.e[0] && l.e[0][0] < cut)) l.e = l.e.filter(x => x[0] >= cut).slice(-MAX);
  }
  /** Feed one analytics event (name + properties). Returns true when it changed anything. */
  function observe(event, p = {}) {
    const before = JSON.stringify(load());
    const cat = validCat(p.category), store = STORE_TYPES.has(p.store_type) ? p.store_type : '';
    switch (event) {
      case 'research_completed': if (cat) add('c', cat); add('s', 0); break;   // a scan with an online price
      case 'shelf_read': if (cat) add('c', cat); if (store) add('p', store); add('s', 1); log.uses.shelf = true; break;
      case 'memory_read': if (cat) add('c', cat); if (store) add('p', store); break;
      case 'label_read': if (cat) add('c', cat); if (p.purpose === 'ingredients') add('i', 'ingredients'); else if (p.found) add('s', 1); break;   // a price tag read in a store
      case 'decision_shown': if (cat) add('c', cat); if (p.mode === 'compare') log.uses.compare = true; break;
      case 'question_asked': { const i = questionIntent(p.text); if (i) add('i', i); if (p.classification === 'compare') log.uses.compare = true; break; }
      case 'feature_used':
        if (p.feature === 'ingredients_scan') add('i', 'ingredients');
        else if (p.feature === 'shelf_mode') log.uses.shelf = true;
        else if (p.feature === 'compare_ask') log.uses.compare = true;
        else if (p.feature === 'ask_voice') log.uses.voice = true;
        break;
      case 'voice_session': log.uses.voice = true; break;
      default: return false;
    }
    const changed = JSON.stringify(log) !== before; if (changed) save(); return changed;
  }
  /** The person properties now. Properties without evidence are left out. */
  function properties() {
    const l = load(), cut = now() - WINDOW_MS, e = l.e.filter(x => x[0] >= cut), count = kind => { const m = new Map(); for (const [, k, v] of e) if (k === kind) m.set(v, (m.get(v) || 0) + 1); return m; };
    const rank = m => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(x => x[0]);
    const out = {};
    const cats = rank(count('c')), named = cats.filter(c => c !== 'other'), order = named.length ? [...named, ...cats.filter(c => c === 'other')] : cats;
    if (order[0]) out.top_category_1 = order[0]; if (order[1]) out.top_category_2 = order[1];
    const scans = count('s'), online = scans.get(0) || 0, offline = scans.get(1) || 0;
    if (online + offline) out.offline_ratio = Math.round(offline / (online + offline) * 100) / 100;
    const places = count('p'); if (online) places.set('online', (places.get('online') || 0) + online);   // "online only": cards used without any store price / shelf read
    const place = rank(places)[0]; if (place) out.place_main = place;
    const intent = rank(count('i'))[0]; if (intent) out.shopper_type = intent;
    out.uses_shelf = Boolean(l.uses.shelf); out.uses_voice = Boolean(l.uses.voice); out.uses_compare = Boolean(l.uses.compare);
    return out;
  }
  const clear = () => { log = { e: [], uses: {} }; try { storage?.removeItem(SEG_KEY); } catch { /* ignore */ } };
  return { observe, properties, clear };
}
export const INFERRED_KEYS = ['top_category_1', 'top_category_2', 'place_main', 'offline_ratio', 'shopper_type', 'uses_shelf', 'uses_voice', 'uses_compare'];
