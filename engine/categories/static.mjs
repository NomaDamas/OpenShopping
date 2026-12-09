// The category keys every engine knows without a database (seed, synonyms, label rules) and the registry that adds nothing:
// portable (Node and the in-app engine). The open registry that learns new keys is in ./index.mjs (SQLite, Node only).
export const CATEGORY_KEY = /^[a-z]{2,20}(_[a-z]{2,20})?$/;
export const SEED = [
  { key: 'food', ko: '식품', en: 'Food', zh: '食品' },
  { key: 'drinks', ko: '음료·주류', en: 'Drinks', zh: '饮料酒水' },
  { key: 'household', ko: '생활용품', en: 'Household', zh: '日用品' },
  { key: 'beauty', ko: '뷰티', en: 'Beauty', zh: '美妆个护' },
  { key: 'electronics', ko: '전자기기', en: 'Electronics', zh: '数码电子' },
  { key: 'appliances', ko: '가전', en: 'Appliances', zh: '家用电器' },
  { key: 'fashion', ko: '패션·잡화', en: 'Fashion', zh: '服饰鞋包' },
  { key: 'baby', ko: '유아·아동', en: 'Baby & kids', zh: '母婴' },
  { key: 'pet', ko: '반려동물', en: 'Pet', zh: '宠物' },
  { key: 'health', ko: '건강·의약외품', en: 'Health', zh: '健康' },
  { key: 'sports', ko: '스포츠·레저', en: 'Sports', zh: '运动户外' },
  { key: 'other', ko: '기타', en: 'Other', zh: '其他' },
];
export const STORE_TYPES = ['mart', 'convenience', 'electronics', 'market', 'online', 'other'];
export const STORE_TYPE_HINT = 'store_type: mart (big-box store / supermarket) | convenience (convenience store) | electronics (electronics store) | market (traditional market / street stall) | online (a screen showing an online shop) | other (e.g. pharmacy, department store); "" if you cannot tell';

// Words a model may use for a category that already exists.
export const SYNONYMS = {
  beverage: 'drinks', drink: 'drinks', alcohol: 'drinks', liquor: 'drinks',
  grocery: 'food', groceries: 'food', snack: 'food', snacks: 'food', produce: 'food',
  cosmetic: 'beauty', cosmetics: 'beauty', makeup: 'beauty', skincare: 'beauty', personal_care: 'beauty',
  clothing: 'fashion', clothes: 'fashion', apparel: 'fashion', shoes: 'fashion', footwear: 'fashion',
  electronic: 'electronics', gadget: 'electronics', gadgets: 'electronics', digital: 'electronics',
  appliance: 'appliances', home_appliances: 'appliances',
  pets: 'pet', pet_supplies: 'pet', kids: 'baby', infant: 'baby', baby_products: 'baby',
  medicine: 'health', pharmacy: 'health', supplements: 'health', vitamins: 'health', healthcare: 'health',
  fitness: 'sports', sport: 'sports', outdoor: 'sports',
  toiletries: 'household', cleaning: 'household', household_goods: 'household', daily_necessities: 'household',
  misc: 'other', miscellaneous: 'other', unknown: 'other', etc: 'other', general: 'other', none: 'other',
};
// Brands a model might mistake for a category (the product's own brand / model are checked too).
export const BRANDS = new Set(['apple', 'samsung', 'lg', 'sony', 'nike', 'adidas', 'puma', 'lego', 'nintendo', 'xiaomi', 'huawei', 'dyson', 'logitech', 'bose', 'jbl',
  'canon', 'nikon', 'philips', 'bosch', 'dell', 'lenovo', 'asus', 'acer', 'microsoft', 'google', 'amazon', 'coupang', 'ikea', 'uniqlo', 'zara', 'starbucks',
  'nestle', 'pepsi', 'coca', 'cola', 'cocacola', 'nongshim', 'ottogi', 'lotte', 'orion', 'binggrae', 'paldo', 'amorepacific', 'innisfree', 'oliveyoung',
  'chanel', 'dior', 'gucci', 'prada', 'loreal', 'nivea', 'pampers', 'huggies', 'gillette', 'oralb', 'colgate', 'dove', 'muji', 'daiso', 'emart', 'homeplus']);

export const lev = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
export const singular = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && /(ss|us)$/.test(w) ? w : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w;
export const tokens = v => String(v || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** "Office Supplies" / "office-supplies" -> "office_supplies"; '' when it is not 1–2 plain English words. */
export const normalizeKey = v => { const k = String(v || '').normalize('NFKD').toLowerCase().trim().replace(/[\s\-/&.]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, ''); return CATEGORY_KEY.test(k) ? k : ''; };
// Labels go into every later prompt and into PostHog: short words in their own script only (no markup, quotes, separators or
// sentences), so a label cannot carry instructions.
export const LABEL_RE = { en: /^[A-Za-z][A-Za-z &'-]{0,23}$/, ko: /^(?=.*\p{Script=Hangul})[\p{Script=Hangul}A-Za-z0-9 ·&-]{1,16}$/u, zh: /^(?=.*\p{Script=Han})[\p{Script=Han}A-Za-z0-9 ·&-]{1,16}$/u };
export const cleanLabel = (v, lang) => { const s = typeof v === 'string' ? v.normalize('NFC').replace(/\s+/g, ' ').trim() : ''; return LABEL_RE[lang]?.test(s) ? s : ''; };
export const OFFER_MAX = 40, CONFIRMATIONS = 2, MAX_PROPOSED = 300;

/** No database (tests, or the phone's in-app engine): the seed keys only, nothing is added or counted. */
export function staticCategories(list = SEED) {
  const keys = new Set(list.map(c => c.key)), prompt = () => list.map(c => `${c.key} (${c.ko}/${c.en})`).join(', ');
  const alias = k => { const syn = SYNONYMS[k] || SYNONYMS[k.split('_').map(singular).join('_')]; return keys.has(k) ? k : syn && keys.has(syn) ? syn : ''; };
  return { list: () => list, prompt, alias, check: () => ({ ok: false, reason: 'static' }), resolve: a => alias(normalizeKey(a?.category)) || 'other', get: () => null };
}
