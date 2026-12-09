// Product categories (docs/SEGMENTS-LOGIN.md §1): every researched product, shelf row, memory row and label read carries
// `category` (one top-level key) and `subcategory` (short free text in the reply language). The engine (engine/) keeps an open
// registry that the model may extend; the core only knows the seed list below and validates the shape of a key.
export const CATEGORY_KEY = /^[a-z]{2,20}(_[a-z]{2,20})?$/;
export const SEED_CATEGORIES = [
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

/** A key of the right shape (lowercase English, 1–2 words joined by "_"), else ''. Membership is the registry's business. */
export const cleanCategory = v => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return CATEGORY_KEY.test(s) ? s : ''; };
/** A seed key, else ''. For the core's own agents, which have no registry. */
export const seedCategory = v => { const k = cleanCategory(v); return SEED_CATEGORIES.some(c => c.key === k) ? k : ''; };
/** Free text, control characters stripped, at most 60 characters. */
export const cleanSubcategory = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
export const cleanStoreType = v => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return STORE_TYPES.includes(s) ? s : ''; };

/** "food (식품/Food), drinks (…)…" for a prompt. */
export const categoryList = (cats = SEED_CATEGORIES) => cats.map(c => `${c.key} (${c.ko}/${c.en})`).join(', ');
export const STORE_TYPE_HINT = 'store_type: mart (big-box store / supermarket) | convenience (convenience store) | electronics (electronics store) | market (traditional market / street stall) | online (a screen showing an online shop) | other (e.g. pharmacy, department store); "" if you cannot tell';
