// Product options (capacity, size, colour, count) a shop's page lists for one product. The engine says which one it priced
// (`option`), or that it could not tell (`optionUnsure` + up to 6 `options: [{name, price}]`, cleaned by offerOptions in
// server/research-contract.mjs). Owner's decision (2026-12-08): when a product has options, let the shopper choose; pick
// automatically when we can.
//
//  - Automatic first: what the card already knows (label size "256GB", the label text, the identified name) picks the one
//    option that fits — only when exactly one does.
//  - Otherwise the card shows the options' price range; when the prices differ by 10 % or more the detail offers chips.
//  - A short command naming one option ("256기가", "블랙", "2개입") picks it while that card is open.
// Pure helpers (tested in options.test.mjs); the card / detail / compare read them through optionView().

/** Prices this far apart (max / min − 1) are worth asking about; closer ones just show the range. */
export const SPREAD_MIN = 0.10;

/** The options of an offer the engine was unsure about (≥ 2 with a name and a price), else []. */
export function optionsOf(offer) {
  if (offer?.optionUnsure !== true || !Array.isArray(offer.options)) return [];
  const list = offer.options.filter(x => typeof x?.name === 'string' && x.name.trim() && Number(x.price) > 0).map(x => ({ name: x.name.trim(), price: Number(x.price) }));
  return list.length >= 2 ? list.slice(0, 6) : [];
}

/** (max − min) / min of the options' prices; 0 for fewer than two. */
export function optionSpread(options) {
  const p = (options || []).map(x => Number(x.price)).filter(x => x > 0);
  if (p.length < 2) return 0;
  const lo = Math.min(...p), hi = Math.max(...p);
  return (hi - lo) / lo;
}

/** Same option name, ignoring case, spaces and punctuation ("256 GB" = "256gb"). */
export const normOption = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
export const sameOption = (a, b) => Boolean(normOption(a)) && normOption(a) === normOption(b);

// ── Features: what an option name / a label says about capacity, volume, weight, count, length, size letter, colour ──────
const UNIT = [
  [/^(?:테라바이트|테라|tb)$/, 'cap', 'tb', 1], [/^(?:기가바이트|기가|gb)$/, 'cap', 'gb', 1], [/^(?:메가|mb)$/, 'cap', 'mb', 1],
  [/^(?:밀리리터|미리리터|미리|ml|㎖|毫升)$/, 'vol', 'ml', 1], [/^(?:리터|l|ℓ|升)$/, 'vol', 'ml', 1000],
  [/^(?:킬로그램|킬로|키로|kg|㎏|公斤|千克)$/, 'wt', 'g', 1000], [/^(?:그램|g|克)$/, 'wt', 'g', 1],
  [/^(?:개입|개|입|ea|pcs?|pieces?|pack|packs|팩|봉|병|캔|매|롤|box|박스|count|ct|个装|个|件|包|瓶|罐|片|枚|入|袋|盒)$/, 'cnt', '', 1],
  [/^(?:인치|inch|in|")$/, 'len', 'in', 1], [/^(?:cm|센티|厘米)$/, 'len', 'cm', 1], [/^(?:mm|밀리)$/, 'len', 'mm', 1],
];
// "1,000ml" is a thousand (a group separator), "1,5L" one and a half (a decimal comma).
const QTY = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)\s*(테라바이트|테라|기가바이트|기가|메가|밀리리터|미리리터|미리|리터|킬로그램|킬로|키로|그램|개입|개|입|팩|봉|병|캔|매|롤|박스|인치|센티|밀리|tb|gb|mb|ml|㎖|ℓ|kg|㎏|pcs?|pieces?|packs?|count|ct|ea|box|inch|in|cm|mm|毫升|升|公斤|千克|克|个装|个|件|包|瓶|罐|片|枚|入|袋|盒|l|g|")(?![a-z])/gi;
const number = s => /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? Number(s.replace(/,/g, '')) : Number(s.replace(',', '.'));
const TIMES = /[x×*]\s*(\d{1,3})(?![\d.,]|\s*(?:g|ml|l|kg|gb|tb)\b)/gi;   // "500ml x 2" → 2 pieces
const WORD_NUM = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6 };
// "두 개입", "세 팩" — a whole word ("한입" is bite-sized, "신선한 팩" is not one pack, "한 개별포장" is not one piece).
const WORD_QTY = /(?<![가-힣])(한|하나|두|둘|세|셋|네|넷|다섯|여섯)\s*(개입|개(?![가-힣])|팩|병|캔|봉)/g;
// Colour words, never inside another word: Bluetooth / 블루투스, Whitening / 화이트닝, 업그레이드 / 그레이프, 브레드 / 스프레드.
// (No "cream": hand cream, BB cream, 아이스크림 are products, not colours.)
const COLORS = [
  ['black', /\bblack\b|블랙|검정|검은|까만|黑色/g], ['white', /\bwhite\b|화이트(?!닝)|흰색|하얀|白色/g], ['silver', /\bsilver\b|실버|은색|银色/g],
  ['gray', /\bgr[ae]y\b|(?<!업)그레이(?![드프트])|회색|灰色/g], ['blue', /\bblue\b|블루(?!투스|베리|레이)|파랑|파란|蓝色/g], ['red', /\bred\b|(?<![브프슈])레드|빨강|빨간|红色/g],
  ['pink', /\bpink\b|핑크|분홍|粉色/g], ['green', /\bgreen\b|그린(?!티)|초록|녹색|绿色/g], ['gold', /\bgold\b|골드|금색|金色/g],
  ['purple', /\bpurple\b|퍼플|보라|紫色/g], ['navy', /\bnavy\b|네이비|남색|藏青/g], ['beige', /\bbeige\b|베이지|米色/g],
  ['brown', /\bbrown\b|브라운|갈색|棕色|咖啡色/g], ['yellow', /\byellow\b|옐로|노랑|노란|黄色/g], ['orange', /\borange\b|오렌지(?!주스)|주황|橙色/g],
  ['ivory', /\bivory\b|아이보리/g], ['mint', /\bmint\b|민트/g], ['lavender', /\blavender\b|라벤더/g],
  ['charcoal', /\bcharcoal\b|차콜/g], ['khaki', /\bkhaki\b|카키/g], ['midnight', /\bmidnight\b|미드나이트/g], ['starlight', /\bstarlight\b|스타라이트/g], ['graphite', /\bgraphite\b|그라파이트/g],
];
// Size letters standing alone ("S", "XL", "M / 95") — not "L-Carnitine" or "S-Pen". "Free" only as the whole option ("FREE", "프리사이즈"),
// never "Sugar free" / "BPA free".
const SIZE_WORD = /(^|[\s/(),·:])(xxs|xs|s|m|l|xl|xxl|xxxl|[2-5]xl)(?=$|[\s/(),·])/gi;
const FREE_SIZE = /^\s*(?:free(?:\s*size)?|프리(?:\s*사이즈)?|均码)\s*$/i;

/** Features found in a text and what is left of it once they are taken out. */
function scan(text) {
  let s = String(text || '').normalize('NFKC');
  const out = new Set();
  if (FREE_SIZE.test(s)) return { features: ['size:free'], rest: '' };
  s = s.replace(WORD_QTY, (m, w, u) => WORD_NUM[w] + u);
  s = s.replace(QTY, (m, num, unit, at, all) => {
    const u = UNIT.find(([re]) => re.test(unit.toLowerCase()));
    if (!u) return m;
    const [, kind, base, mul] = u, n = number(num) * mul;
    if (kind === 'wt' && /^[345]G$/.test(m.trim()) && !/[a-z]/i.test(all[at - 1] || ' ')) return ' ';   // "5G" is the network
    out.add(kind + ':' + (Math.round(n * 1000) / 1000) + base);
    return ' ';
  });
  s = s.replace(TIMES, (m, n) => { out.add('cnt:' + Number(n)); return ' '; });
  let low = s.toLowerCase();
  for (const [name, re] of COLORS) low = low.replace(re, () => { out.add('color:' + name); return ' '; });
  low = low.replace(SIZE_WORD, (m, pre, size) => { out.add('size:' + size); return pre + ' '; });
  return { features: [...out], rest: low };
}

/** "256GB 블랙" → ['cap:256gb', 'color:black'];  "500ml x 2" → ['vol:500ml', 'cnt:2'];  "1,000ml" → ['vol:1000ml']. */
export const featuresOf = text => scan(text).features;
const kindOf = f => f.slice(0, f.indexOf(':'));

/** The one option that fits what is known about the product (label size, label text, identified name), else null.
 *  An option fits when it shares something with the text and says nothing against it (another capacity, another colour…). */
export function matchOption(options, texts) {
  const list = options || [];
  const ctx = new Set(featuresOf((Array.isArray(texts) ? texts : [texts]).filter(Boolean).join(' · ')));
  if (!ctx.size || list.length < 2) return null;
  const kinds = new Set([...ctx].map(kindOf));
  const hits = list.filter(op => {
    let shared = 0;
    for (const f of featuresOf(op.name)) { if (ctx.has(f)) shared++; else if (kinds.has(kindOf(f))) return false; }
    return shared > 0;
  });
  return hits.length === 1 ? hits[0] : null;
}

// ── Spoken / typed: a short command naming one option ─────────────────────────────────────────────────────────────────
const FILLER = /(?:\s*(?:선택\s*해\s*줘|선택해|선택|골라\s*줘|골라|할게요|할게|해\s*줘|해요|주세요|줘|으로|로|이요|요|옵션|option|please|选择|选|要|吧))$/i;
const QUESTION = /[?？]|얼마|뭐|무엇|어때|어떤|어느|왜|비교|how|what|which|why|compare|多少|什么|哪|比较/i;
// What may be left beside the option's own words: "파란색", "블랙 컬러", "256 용량", "2개입 짜리".
const LEFTOVER_OK = /^(?:색|색상|컬러|color|colour|사이즈|size|용량|짜리|것|거|颜色|色)$/i;
const onlyOption = rest => rest.split(/[\s\p{P}\p{S}]+/u).filter(Boolean).every(w => LEFTOVER_OK.test(w));

/** The option a short command names ("256기가", "블랙으로", "2개입 선택"), else null. Only the option's own words (and fillers such as
 *  "으로 해줘", "색") may be in it: "100g당 가격", "is 256GB worth it", "2개입 추천해줘", "블랙 재고 있어" are questions for the agent. */
export function parseOptionCommand(text, options) {
  const raw = String(text || '').normalize('NFKC').trim().replace(/[.!。！,，~]+$/, '');
  const list = options || [];
  if (!raw || list.length < 2 || QUESTION.test(raw)) return null;
  const tries = [raw.replace(/^(?:옵션|option|选项)\s*[:：]?\s*/i, '')];
  for (let i = 0; i < 4; i++) { const next = tries.at(-1).replace(FILLER, '').trim(); if (!next || next === tries.at(-1)) break; tries.push(next); }
  for (const q of tries) {
    if (q.replace(/\s+/g, '').length > 16) continue;
    const exact = list.filter(op => sameOption(op.name, q));
    if (exact.length === 1) return exact[0];
    const { features: f, rest } = scan(q);
    if (f.length && onlyOption(rest)) {
      const hits = list.filter(op => { const of = new Set(featuresOf(op.name)); return f.every(x => of.has(x)); });
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) return null;   // "256기가" with 256GB black and 256GB white: not one option
    }
    const nq = normOption(q);
    if (nq.length >= 2) { const sub = list.filter(op => normOption(op.name).includes(nq)); if (sub.length === 1) return sub[0]; }
  }
  return null;
}

// ── What a card shows ──────────────────────────────────────────────────────────────────────────────────────────────────
/** An option's price in the currency the card shows (an offer converted for comparison converts its options alike). */
export function optionPrice(offer, opt) {
  const p = Number(opt?.price);
  const cc = offer?.compareCurrency, cp = Number(offer?.comparePrice), op = Number(offer?.price);
  if (cc && cc !== offer.currency && cp > 0 && op > 0) return { price: Math.round(p * cp / op * 100) / 100, currency: cc };
  return { price: p, currency: offer?.currency || '' };
}
/** A choice as kept on the card: the option, its price (as shown), the shop's page, and how it was chosen. */
export const choiceOf = (offer, opt, source) => ({ name: opt.name, ...optionPrice(offer, opt), url: offer?.url || '', source });

/** What the text the card knows about the product says: label size, label text, identified name. */
export const contextOf = o => {
  const id = o?.result?.identity;
  return [o?.sizeText, o?.label, id ? [id.brand, id.model].filter(Boolean).join(' ') : '', o?.candidate?.name].filter(Boolean);
};

/**
 * Options for a card (a job: { result, sellers, sizeText, label, optionPick }), or null when there is nothing to choose.
 * The lowest offer's options come first; else the cheapest listed offer (search results or the shops' own pages) with options.
 * { offer, options, min, max, currency, spread, chips, choice, fixed }
 *   choice: the shopper's pick (o.optionPick, tap / voice), else the one option that fits what the card knows, else an earlier
 *           automatic / remembered pick still listed (source 'auto');
 *   chips: prices differ ≥ 10 % (the detail offers them); fixed: the option the engine itself priced (shown as a note).
 */
export function optionView(o) {
  const r = o?.result;
  if (!r || o.phase === 'person' || r.pricingMode === 'market_unit' || r.pricingMode === 'type_estimate' || r.status === 'followup_required') return null;
  const offers = [...(Array.isArray(r.offers) ? r.offers : []), ...(Array.isArray(o.sellers) ? o.sellers : [])].filter(x => Number(x?.price) > 0);
  const lowest = typeof r.lowest === 'string' ? offers.find(x => x.id === r.lowest || x.url === r.lowest) : r.lowest && typeof r.lowest === 'object' ? r.lowest : null;
  const offer = optionsOf(lowest).length ? lowest : offers.filter(x => optionsOf(x).length).sort((a, b) => (a.comparePrice ?? a.price) - (b.comparePrice ?? b.price))[0] || null;
  const fixed = typeof lowest?.option === 'string' ? lowest.option : '';
  if (!offer) return o.optionPick ? { offer: null, options: [], choice: o.optionPick, chips: false, fixed } : fixed ? { offer: null, options: [], choice: null, chips: false, fixed } : null;
  const options = optionsOf(offer), shown = options.map(x => optionPrice(offer, x));
  const min = Math.min(...shown.map(x => x.price)), max = Math.max(...shown.map(x => x.price)), spread = optionSpread(options);
  // The shopper's own pick (tap / voice) stays; an automatic one gives way to what the card learns later (a label size read
  // after a remembered pick). A pick follows the current options' offer when it lists the same option (a cheaper shop came in).
  const pick = o.optionPick, same = pick ? options.find(x => sameOption(x.name, pick.name)) : null;
  const auto = !pick || pick.source === 'auto' ? matchOption(options, contextOf(o)) : null;
  const choice = auto ? choiceOf(offer, auto, 'auto') : same ? choiceOf(offer, same, pick.source) : pick && pick.source !== 'auto' ? pick : null;
  return { offer, options, min, max, currency: shown[0].currency, spread, chips: spread >= SPREAD_MIN, choice, fixed: '' };
}

/** The price a card is compared by when it has options: the pick, else the low end of the options' range. */
export function optionComparePrice(view) {
  if (!view) return null;
  if (view.choice) return { price: view.choice.price, currency: view.choice.currency, url: view.choice.url };
  if (view.options?.length) return { price: view.min, currency: view.currency, url: view.offer?.url || '' };
  return null;
}

// ── Remembered picks: the option chosen for a product comes back when it is scanned again (this device, a day) ─────────
const PICKS_KEY = 'howmuch-option-picks', PICK_TTL = 24 * 3600 * 1000, PICKS_MAX = 50;
const readPicks = () => { try { return JSON.parse(localStorage.getItem(PICKS_KEY) || '{}') || {}; } catch { return {}; } };
export function rememberPick(key, name) {
  if (!key || !name) return;
  try {
    const now = Date.now(), all = { ...readPicks(), [key]: { name, at: now } };
    const kept = Object.entries(all).filter(([, v]) => now - (v?.at || 0) < PICK_TTL).sort((a, b) => b[1].at - a[1].at).slice(0, PICKS_MAX);
    localStorage.setItem(PICKS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* storage may be unavailable */ }
}
export function rememberedPick(key) {
  if (!key) return '';
  const v = readPicks()[key];
  return v && Date.now() - (v.at || 0) < PICK_TTL ? String(v.name || '') : '';
}
