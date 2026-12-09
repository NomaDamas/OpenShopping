// Google Lens (SerpApi engine=google_lens) as the identifier: owner decision 2026-12-09, "Lens는 필수".
//
// Measured on the 15 eval photos (core docs/STRATEGY.md §11, §14): Lens named the right product 14–15/15 in 3–4 s, one call,
// but its cheapest visual match is often an accessory, a used item or another variant. So Lens is trusted for the NAME only:
// the name is cleaned here (shop suffixes, bracket noise, a cut-off last word), taken from the knowledge graph or the title most
// of the top visual matches share, and never re-identified by the VLMs. Its priced matches are only candidate pages: the verify
// tier (index.mjs) opens them before any of their prices counts.
//
// The photo reaches Lens through SerpApi's upload API (POST https://serpapi.com/image: the image, at most 500 KB, and the key ->
// an image_id valid for 10 minutes; then the search with that image_id): no public image URL and no HowMuch host needed. The
// image is the app's Lens copy (`lensDataUrl`, a JPEG it compressed to 500 KB), else the cut-out or the label close-up, the first
// that fits (never the whole frame). Optional fallback, off by default: a short-lived public URL (`lensImageUrl`) that the core's web
// gateway serves through its `lensImageHost` interface. The SerpApi key is the shopper's own for one request
// (`byok.serpApiKey`, BYOK) or the server's (SERPAPI_KEY): shape-checked, never logged, stored or echoed.
// This file imports nothing of the engine: the filtering of candidates and the wiring live in index.mjs.

export const LENS_ENDPOINT = 'https://serpapi.com/search.json', LENS_UPLOAD = 'https://serpapi.com/image';
export const LENS_MS = 7000, LENS_MAX_BYTES = 500 * 1024;

const nfkc = v => String(v ?? '').normalize('NFKC');
const words = v => nfkc(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const letters = v => (nfkc(v).match(/\p{L}/gu) || []).length;

/** The shopper's own SerpApi key (BYOK), or ''. Shape and length only: the key is never logged, stored or echoed. */
export const userSerpKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(v.trim()) ? v.trim() : '';
/** The key for this request: the shopper's own first, else the server's. */
export const serpKeyFor = (body, env = {}) => userSerpKey(body?.byok?.serpApiKey) || (typeof env.SERPAPI_KEY === 'string' ? env.SERPAPI_KEY.trim() : '');
/** The optional public image URL (the core gateway's lensImageHost, off by default): https only, no credentials, bounded. */
export function lensImageUrl(body) {
  const v = body?.lensImageUrl;
  if (typeof v !== 'string' || v.length > 400) return '';
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && !u.hash ? u.href : ''; } catch { return ''; }
}

/** Google's interface language and country for the shopper's market. */
const LOCALE = { KR: ['ko', 'kr'], JP: ['ja', 'jp'], CN: ['zh-cn', 'cn'], TW: ['zh-tw', 'tw'], HK: ['zh-tw', 'hk'], US: ['en', 'us'], GB: ['en', 'uk'], CA: ['en', 'ca'], AU: ['en', 'au'], EU: ['de', 'de'] };
export const lensLocale = (market = {}) => { const r = String(market.region || 'KR').toUpperCase(), l = LOCALE[r]; return l ? { hl: l[0], country: l[1] } : { hl: 'en', country: /^[A-Z]{2}$/.test(r) ? r.toLowerCase() : 'us' }; };

const IMAGE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;
/** The bytes of a data URL that SerpApi's upload takes (JPEG / PNG / WebP, at most 500 KB), or null. */
export function lensBytes(dataUrl, max = LENS_MAX_BYTES) {
  const m = typeof dataUrl === 'string' && dataUrl.length <= max * 1.4 + 64 ? IMAGE.exec(dataUrl) : null;
  if (!m) return null;
  let bytes; try { bytes = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)); } catch { return null; }   // atob: Node and the in-app engine alike
  return bytes.length && bytes.length <= max ? { type: m[1].toLowerCase().replace('jpg', 'jpeg'), bytes } : null;
}
/** The image Lens looks at: the app's Lens copy, else the cut-out or the label close-up — the first that fits. Never the whole
 *  frame (it may show people and the shop around the product). */
export function lensImageFor(body) {
  for (const u of [body?.lensDataUrl, body?.imageContext?.cutoutDataUrl || body?.cutoutDataUrl, body?.labelDataUrl]) { const b = lensBytes(u); if (b) return b; }
  return null;
}
/** An image_id the phone already got from SerpApi's upload with the shopper's own key. */
export const lensImageId = body => typeof body?.lensImageId === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(body.lensImageId) ? body.lensImageId : '';

/** One Lens look: the image uploaded (or an image_id / a public URL), then the search. -> { data, ms, via } or
 *  { error: 'timeout' | 'upload' | 'http' | 'error', ms }. "No results" is an empty answer, not an error. Error details are
 *  never passed on: the requests carry the key. */
/** Lens's optional text query (`q`, with `type=all`): the words of the matched shelf tag, sent only when the app was sure of the
 *  match (src/lib/price-tag.js lensQueryFor). Letters / digits / a few marks, at most 80 characters, or ''. */
export const lensQueryOf = body => { const q = typeof body?.lensQ === 'string' ? nfkc(body.lensQ).replace(/[\u0000-\u001f\u007f<>"]+/g, ' ').replace(/\s+/g, ' ').trim() : ''; return q.length >= 2 && q.length <= 80 && (q.match(/\p{L}/gu) || []).length >= 2 ? q : ''; };
export async function lensLookup({ image = null, imageId = '', imageUrl = '', q = '' } = {}, { key, market, fetchImpl = fetch, signal, ms = LENS_MS, now = () => performance.now() } = {}) {
  const t0 = now(), { hl, country } = lensLocale(market);
  const limit = AbortSignal.timeout(ms), sig = signal ? AbortSignal.any([signal, limit]) : limit;
  let via = imageId ? 'image_id' : image ? 'upload' : 'url';   // an image the phone uploaded already is not uploaded again
  try {
    if (via === 'upload') {
      const form = new FormData();
      form.append('image', new Blob([image.bytes], { type: image.type }), 'product.' + image.type.split('/')[1]);
      form.append('api_key', key);
      const up = await fetchImpl(LENS_UPLOAD, { method: 'POST', body: form, headers: { accept: 'application/json' }, signal: sig });
      const u = await up.json().catch(() => null);
      if (!up.ok || typeof u?.image_id !== 'string' || !u.image_id) { if (!imageUrl) return { error: limit.aborted ? 'timeout' : 'upload', ms: now() - t0 }; via = 'url'; }
      else imageId = u.image_id;
    }
    const params = new URLSearchParams({ engine: 'google_lens', ...(imageId && via !== 'url' ? { image_id: imageId } : { url: imageUrl }), ...(q ? { q, type: 'all' } : {}), hl, country, api_key: key });
    const r = await fetchImpl(LENS_ENDPOINT + '?' + params, { headers: { accept: 'application/json' }, signal: sig });
    const d = await r.json().catch(() => null);
    if (d && typeof d.error === 'string' && /any results/i.test(d.error)) return { data: { visual_matches: [] }, ms: now() - t0, via };
    if (!r.ok || !d || typeof d !== 'object' || d.error) return { error: r.ok ? 'error' : 'http', ms: now() - t0 };
    return { data: d, ms: now() - t0, via };
  } catch { return { error: limit.aborted ? 'timeout' : 'error', ms: now() - t0 }; }
}

// ---- the name ----------------------------------------------------------------------------------------------------------------
// Shop and site names a title ends with (" : 다나와 가격비교", " | 쿠팡", " - Amazon.com").
const SHOP = /다나와|가격\s*비교|쿠팡|네이버|쇼핑|11번가|g\s*마켓|지마켓|옥션|신세계|롯데\s*(?:on|온|백화점|마트|하이마트|면세점|홈쇼핑|몰)|이마트|홈플러스|컬리|올리브영|무신사|오늘의집|에누리|위메프|티몬|인터파크|하이마트|전자랜드|아마존|楽天|価格\.com|ヨドバシ|ビックカメラ|京东|天猫|淘宝|스토어|\S*몰$|\S*샵$|공식|온라인|마켓$|브랜드관|\b(?:coupang|naver|11st|gmarket|auction|ssg|lotte\s*on|kurly|musinsa|29cm|enuri|amazon|ebay|walmart|best\s*buy|target|costco|aliexpress|temu|rakuten|yahoo|kakaku|yodobashi|biccamera|argos|currys|idealo|mediamarkt|fnac|jd\.com|tmall|taobao|store|shop|mall|official|online|market)\b|\.com\b|\.co\.kr\b|\.kr\b|\((?:KR|US|JP|UK|GB|CA|AU|DE|FR|CN)\)/i;   // "Apple (KR)": a country store; whole words only ("Small", "몰스킨" stay)
// Shop words inside a title: never part of the product's name.
const NOISE = /^(정품|국내\s*정품|정품\s*안심\s*거래|안심\s*거래|공식|공식\s*판매|공식\s*수입|무료\s*배송|무배|당일\s*(발송|출고|배송)|오늘\s*출발|빠른\s*배송|로켓\s*배송|최저가|가격\s*비교|새\s*상품|새상품|미개봉|신상|신상품|특가|핫딜|단독|best|베스트|추천|인기|hot|new|sale|할인|쿠폰|사은품|증정|행사|이벤트|한정|병행\s*수입|해외\s*직구|국내\s*배송|무료반품|무료\s*반품|\d+%\s*할인|\d+\s*%)$/i;
const NOISE_WORDS = /(?<![\p{L}\p{N}])(?:정품\s*안심\s*거래|국내\s*정품|정품|무료\s*배송|당일\s*발송|당일\s*출고|오늘\s*출발|빠른\s*배송|로켓\s*배송|최저가|가격\s*비교|새\s*상품|미개봉|공식\s*판매처?|공식\s*수입)(?![\p{L}\p{N}])/giu;
/** A shop listing's title reduced to the product's name: no shop suffix, no bracket noise, no shop words, no cut-off word. */
export function cleanLensTitle(t) {
  let s = nfkc(t).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  // A title cut off with "…": its last word may be cut too ("충전..." of "충전케이스"): dropped.
  if (/(?:…|\.{3,})\s*$/.test(s)) { const w = s.replace(/(?:…|\.{3,})\s*$/, '').trim().split(' '); s = w.length >= 3 ? w.slice(0, -1).join(' ') : w.join(' '); }
  // Trailing " : 다나와 가격비교", " | 쿠팡", " - 11번가" (repeatedly; a segment that is no shop name stays: "AirPods Pro - 2nd generation").
  for (let i = 0; i < 3; i++) {
    const m = /^(.*\S)\s*(?:\s[:|\-–—·]\s|\s?[|｜]\s?|\s::\s)\s*([^:|｜]{1,40})$/u.exec(s);
    if (!m || !SHOP.test(m[2]) || letters(m[1]) < 2) break;
    s = m[1].trim();
  }
  // A leading "쿠팡! | " / "[쿠팡] " shop name.
  s = s.replace(/^([^|｜:]{1,20})\s*[|｜:]\s+/u, (all, head) => SHOP.test(head) && letters(s) - letters(head) >= 2 ? '' : all);
  // Brackets: noise words go, anything else (a brand "[삼성전자]", a generation "(2세대)") stays without its brackets.
  s = s.replace(/[[【〔〈<「『]([^\]】〕〉>」』]{0,40})[\]】〕〉>」』]/gu, (all, inner) => inner.split(/[\s/,·+]+/).filter(Boolean).every(w => NOISE.test(w) || SHOP.test(w)) || !inner.trim() ? ' ' : ` ${inner} `);
  s = s.replace(/[(（]([^)）]{0,40})[)）]/gu, (all, inner) => inner.split(/[\s/,·+]+/).filter(Boolean).every(w => NOISE.test(w) || SHOP.test(w)) || !inner.trim() ? ' ' : all);
  s = s.replace(NOISE_WORDS, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—|:,·/]+|[\s\-–—|:,·/]+$/g, '').trim();
  return s.slice(0, 120);
}

/** Accessory words: a title naming one is the accessory, not the product. */
const PART_WORD = /케이스|파우치|커버|필름|스트랩|리필|충전기|어댑터|거치대|이어팁|\b(?:case|cover|strap|refill|charger|adapter|pouch|protector)\b/i;
const overlap = (a, b) => { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return 0; return [...A].filter(w => B.has(w)).length / Math.min(A.size, B.size); };
const numbersOf = t => words(t).filter(w => /\d/.test(w));
/** Two titles name the same thing: most words shared, and no number one has that the other contradicts. */
export const sameName = (a, b) => { const na = numbersOf(a), nb = numbersOf(b); if (na.some(x => !nb.includes(x)) && nb.some(x => !na.includes(x))) return false; return overlap(a, b) >= .6; };

const hostOf = u => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const PRODUCT_PATH = /\/(products?|goods|items?|detail|dp|gp\/product|prd|vp\/products|catalog|shop\/goods)\/|[?&](product_?id|prd_?no|goods_?no|item_?id|item_?no|pid|sku|nvmid|pcode)=/i;
const ARTICLE = /레시피|만드는\s*법|효능|칼로리|뉴스|블로그|위키|\b(recipes?|news|blog|wiki|how to|tutorial)\b/i;
const priceOf = m => { const v = Number(m?.price?.extracted_value); return Number.isFinite(v) && v > 0 ? v : null; };
/** A visual match that sells something: a price, or a product page. */
const shoppy = m => !!m && typeof m.link === 'string' && (priceOf(m) != null || PRODUCT_PATH.test(m.link)) && !ARTICLE.test(String(m.title || ''));
const matchesOf = data => (Array.isArray(data?.visual_matches) ? data.visual_matches : []).filter(m => m && typeof m.title === 'string' && typeof m.link === 'string');
const kgOf = data => [].concat(data?.knowledge_graph || []).find(k => k && typeof k.title === 'string' && k.title.trim()) || null;

/** Does Lens show a product? At least two shop pages (or one priced, with a knowledge-graph entry) among the top matches;
 *  recipes, articles and a picture of produce are not. */
export function productLike(data) {
  const top = matchesOf(data).slice(0, 20), shops = top.filter(shoppy);
  return shops.length >= 2 || (shops.length >= 1 && !!kgOf(data) && priceOf(shops[0]) != null);
}

/** The words of `t` that at least two of the titles share (in t's order); t itself when too little is shared. */
function sharedCore(t, titles) {
  if (titles.length < 3) return t;
  const count = new Map(); for (const x of titles) for (const w of new Set(words(x))) count.set(w, (count.get(w) || 0) + 1);
  const kept = t.split(' ').filter(tok => { const ws = words(tok); return ws.length && ws.every(w => (count.get(w) || 0) >= 2); }).join(' ');
  return words(kept).length >= 2 && letters(kept) >= 2 ? kept : t;
}
// Category keys of the core's registry, guessed from the name and the knowledge graph (the VLM is not asked).
const CATEGORY = [
  [/이어폰|헤드폰|헤드셋|스피커|키보드|마우스|노트북|태블릿|스마트폰|휴대폰|카메라|모니터|충전기|버즈|에어팟|갤럭시|아이폰|아이패드|맥북|스마트\s*워치|\b(ssd|hdd|usb|airpods|iphone|ipad|macbook|galaxy|earbuds?|headphones?|headset|speakers?|keyboard|mouse|laptop|tablet|phone|camera|monitor|watch|console|nintendo|playstation|xbox)\b/i, 'electronics'],
  [/청소기|냉장고|세탁기|건조기|에어컨|공기청정기|드라이어|전자레인지|밥솥|에어프라이어|선풍기|가습기|제습기|다이슨|\b(vacuum|refrigerator|washer|dryer|air purifier|microwave|rice cooker|air fryer|humidifier|dyson)\b/i, 'appliances'],
  [/로션|세럼|에센스|토너|선크림|립스틱|쿠션|파운데이션|향수|샴푸|컨디셔너|클렌징|마스크팩|\b(cream|lotion|serum|essence|toner|sunscreen|lipstick|cushion|foundation|perfume|shampoo|cleanser)\b/i, 'beauty'],
  [/운동화|스니커즈|신발|구두|부츠|샌들|티셔츠|셔츠|자켓|재킷|코트|패딩|청바지|가방|백팩|지갑|선글라스|나이키|아디다스|\b(sneakers?|shoes?|boots?|sandals?|t-?shirts?|shirts?|jackets?|coats?|pants|jeans|bags?|backpacks?|wallets?|sunglasses|nike|adidas)\b/i, 'fashion'],
  [/레고|장난감|완구|피규어|기저귀|분유|\b(lego|toys?|figures?|baby|diapers?)\b/i, 'baby'],
  [/생수|음료|주스|커피|맥주|와인|소주|위스키|탄산수|\b(water|juice|coffee|tea|beer|wine|whisky|soda|drinks?)\b/i, 'drinks'],
  [/과자|라면|스낵|초콜릿|시리얼|김치|햇반|\b(snacks?|ramen|noodles?|chocolate|cereal|cookies?|chips)\b/i, 'food'],
  [/비타민|영양제|유산균|오메가|프로틴|\b(vitamins?|supplements?|probiotics?|omega|protein)\b/i, 'health'],
  [/세제|휴지|물티슈|칫솔|치약|수세미|\b(detergent|tissues?|toothbrush|toothpaste)\b/i, 'household'],
  [/사료|고양이|강아지|\b(pet|dog food|cat food)\b/i, 'pet'],
  [/텀블러|요가|덤벨|자전거|캠핑|텐트|골프|\b(tumbler|yoga|dumbbells?|bicycle|camping|tent|golf)\b/i, 'sports'],
];
export const lensCategory = text => CATEGORY.find(([re]) => re.test(String(text || '')))?.[1] || '';

/** Lens's name for the product: { name, brand, model, brandAliases, modelAliases, subcategory, category, titles } or null.
 *  The name: the title most of the top visual matches agree on (shop suffixes and noise cleaned, only the words two titles
 *  share). The knowledge graph's entry is kept as another spelling when it names the same thing (it is often English while the
 *  shops list Korean names). Brand: the first word of the name; the first words other titles start with are its other spellings. */
export function lensName(data) {
  const titles = matchesOf(data).slice(0, 10).map(m => cleanLensTitle(m.title)).filter(t => letters(t) >= 2 && !ARTICLE.test(t));
  const kg = kgOf(data), kgTitle = kg ? cleanLensTitle(kg.title) : '';
  if (!titles.length && !kgTitle) return null;
  // The title closest to all the others: the same title seen again counts twice, a near one once (ties: the higher-ranked
  // match). A one-word title ("Apple" of a brand store) or one naming an accessory most titles do not is never the name.
  const score = i => titles.reduce((n, x, j) => n + (j === i ? 0 : x === titles[i] ? 2 : overlap(titles[i], x) >= .6 ? 1 : 0), 0);
  const partOf = t => (PART_WORD.exec(t) || [])[0], rare = t => { const w = partOf(t); return !!w && titles.filter(x => x.toLowerCase().includes(w.toLowerCase())).length * 2 <= titles.length; };
  const eligible = titles.map((t, i) => i).filter(i => words(titles[i]).length >= 2 && !rare(titles[i]));
  const pool = eligible.length ? eligible : titles.map((t, i) => i);
  const best = titles.length ? titles[pool.reduce((a, b) => score(b) > score(a) ? b : a)] : kgTitle;
  const name = sharedCore(best, titles).slice(0, 100);
  const toks = name.split(' '), brand = toks.length >= 2 ? toks[0] : '', model = brand ? toks.slice(1).join(' ') : name;
  // Titles of the same product in other words: half the words shared (the brand aside), no contradicting number.
  const rest = t => t.split(' ').slice(1).join(' ');
  const near = (a, b) => { const na = numbersOf(a), nb = numbersOf(b); return !(na.some(x => !nb.includes(x)) && nb.some(x => !na.includes(x))) && overlap(a, b) >= .5; };
  const close = titles.filter(t => near(t, name) || (brand && t.split(' ').length >= 3 && near(rest(t), model)));
  // Other spellings of the brand: the first word of a title that names the same model ("애플" for "Apple").
  const brandAliases = [...new Set(close.filter(t => t.split(' ').length >= 3 && near(rest(t), model)).map(t => t.split(' ')[0]))].filter(f => f !== brand && !/\d/.test(f) && letters(f) >= 2).slice(0, 4);
  const strip = t => { const w = t.split(' '); return [brand, ...brandAliases].includes(w[0]) && w.length >= 2 ? w.slice(1).join(' ') : t; };
  // The words most titles share (half of them at least): a shorter spelling that shop titles contain more often ("에어팟 프로
  // 2세대" when only some add "USB-C"); a model code read in a title ("MTJV3KH/A", "SM-R630N").
  const count = new Map(); for (const x of close) for (const w of new Set(words(x))) count.set(w, (count.get(w) || 0) + 1);
  const most = close.length >= 3 ? model.split(' ').filter(tok => { const ws = words(tok); return ws.length && ws.every(w => (count.get(w) || 0) * 2 >= close.length); }).join(' ') : '';
  const codes = [...new Set(close.flatMap(t => t.split(' ')).filter(w => /^[A-Za-z0-9][A-Za-z0-9-]{3,}[A-Za-z0-9](?:\/[A-Za-z]{1,2})?$/.test(w) && /\d/.test(w) && /[A-Za-z]/.test(w) && w.replace(/[^A-Za-z0-9]/g, '').length >= 5))];
  const others = [kgTitle, ...titles].filter(t => t && t !== name && sameName(t, name));
  const modelAliases = [...new Set([...(words(most).length >= 2 || /\d/.test(most) && words(most).length ? [most] : []), ...codes, ...others.map(strip)].filter(t => t && t !== model && t.length <= 100))].slice(0, 8);
  const subcategory = typeof kg?.subtitle === 'string' && kg.subtitle.trim().length <= 40 ? nfkc(kg.subtitle).trim() : '';
  return { name, brand, model, brandAliases, modelAliases, code: codes[0] || '', codes, subcategory, category: lensCategory([name, kgTitle, subcategory].join(' ')), titles };
}

// ---- the phone's print against Lens's numbers --------------------------------------------------------------------------------
// Sizes, capacities and generations that tell variants apart (40 vs 44 mm, 1 vs 2 TB, 2nd vs 3rd generation).
// Counts (5입 vs 1입, 10개 vs 20개): a multipack is another product with another price (owner design 2026-12-09: a shelf tag's
// count corrects Lens's title like a size does).
const ATTR_RE = /(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?)\s*(mm|cm|inch|인치|gb|tb|ml|kg|g|l|mah|세대|개입|입|개|팩)(?![\p{L}\p{N}])/giu;
const GEN_RE = /(?<![\p{L}\p{N}])(?:(\d{1,2})\s*(?:st|nd|rd|th)?\s*gen(?:eration)?|gen(?:eration)?\s*(\d{1,2})|제\s*(\d{1,2})\s*세대)(?![\p{L}\p{N}])/giu;
const unitOf = u => { const x = u.toLowerCase(); return x === '인치' ? 'inch' : x === '세대' ? 'gen' : ['개입', '입', '개', '팩'].includes(x) ? 'count' : x; };
/** -> [{ unit, value, start, end, digits }] (value 0 never counts: "0g" sugar is a claim, not a size). */
export function numberAttrs(text) {
  const s = nfkc(text), out = [];
  for (const m of s.matchAll(GEN_RE)) { const d = m[1] || m[2] || m[3]; out.push({ unit: 'gen', value: Number(d), start: m.index, end: m.index + m[0].length, digits: d }); }
  for (const m of s.matchAll(ATTR_RE)) { if (m[2] === 'G' && /^(2\.4|3|4|5|6)$/.test(m[1])) continue;   // 5G, 2.4G: a network
    if (out.some(o => m.index < o.end && m.index + m[0].length > o.start)) continue; out.push({ unit: unitOf(m[2]), value: Number(m[1]), start: m.index, end: m.index + m[0].length, digits: m[1] }); }
  return out.filter(o => o.value > 0).sort((a, b) => a.start - b.start);
}
// A number in a nutrition or dosage claim ("단백질 20g", "sugar 5g", "1회 30ml") is no size of the product.
const CLAIM = /(단백질|탄수화물|당류|당|지방|포화지방|트랜스지방|나트륨|콜레스테롤|식이섬유|카페인|열량|칼로리|1회|1일|섭취|제공량|protein|sugars?|carbs?|carbohydrates?|fat|fiber|sodium|caffeine|calories|per\s+serving|serving)\s*[:：]?\s*$/i;
const WEIGHT = new Set(['g', 'kg', 'ml', 'l']);
/** The printed lines contradict a number in Lens's name? One printed value for that unit → it replaces Lens's (text), unless a
 *  weight / volume more than 5× off (a claim the reader caught, not the pack: a quick look decides). Several printed values,
 *  none Lens's → unresolved (one quick look at the picture decides). -> { name, fixed: [...], unresolved: [...] } */
export function printedConflict(name, printedTexts = []) {
  const text = printedTexts.filter(t => typeof t === 'string').join(' \n ');
  const A = numberAttrs(name), P = numberAttrs(text).filter(p => !CLAIM.test(nfkc(text).slice(Math.max(0, p.start - 24), p.start)));
  let out = nfkc(name); const fixed = [], unresolved = [];
  for (const a of [...A].sort((x, y) => y.start - x.start)) {   // from the end: earlier offsets stay valid
    const pv = [...new Set(P.filter(p => p.unit === a.unit).map(p => p.value))];
    if (!pv.length || pv.includes(a.value)) continue;
    const far = WEIGHT.has(a.unit) && pv.length === 1 && Math.max(pv[0], a.value) / Math.min(pv[0], a.value) > 5;
    if (pv.length === 1 && !far) {
      const p = P.find(x => x.unit === a.unit), seg = out.slice(a.start, a.end), next = seg.replace(a.digits, p.digits), delta = next.length - seg.length;
      out = out.slice(0, a.start) + next + out.slice(a.end);
      for (const u of unresolved) { u.start += delta; u.end += delta; }   // recorded further right: shifted by the change
      fixed.push({ unit: a.unit, lens: a.value, printed: pv[0] });
    } else unresolved.push({ unit: a.unit, lens: a.value, printed: pv, start: a.start, end: a.end, digits: a.digits });
  }
  return { name: out, fixed, unresolved };
}
/** Puts `value` in place of the number of one unresolved conflict. */
export const applyValue = (name, c, value) => { const seg = name.slice(c.start, c.end); return name.slice(0, c.start) + seg.replace(c.digits, String(value)) + name.slice(c.end); };

/** Lens's priced visual matches as raw candidate offers: { url, title, price, quote, seller, condition }. Nothing is trusted
 *  here; index.mjs filters them (market, title, accessories) and the verify tier opens them before any counts. */
export function lensMatches(data) {
  return matchesOf(data).slice(0, 40).filter(m => priceOf(m) != null && /^https:\/\//i.test(m.link)).map(m => ({
    url: m.link, title: cleanLensTitle(m.title) || nfkc(m.title).slice(0, 200), price: priceOf(m), quote: nfkc(m.price?.value || '').replace(/[\r\n"<>]+/g, ' ').trim().slice(0, 60),
    currencyMark: nfkc(m.price?.currency || '').slice(0, 8), seller: nfkc(m.source || hostOf(m.link)).replace(/[\r\n"<>]+/g, ' ').trim().slice(0, 40),
    condition: /used|중고|리퍼|refurb|pre-?owned|中古/i.test([m.condition, m.title].join(' ')) ? 'used' : 'new', inStock: m.in_stock !== false }));
}
