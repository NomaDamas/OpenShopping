// "내 규칙" (my rules): standing preferences the shopper sets once — allergies / ingredients to avoid, vegan / vegetarian, skin
// type and cosmetic ingredients to avoid, a budget per item — and the verdict every card gets from them (docs/STRATEGY.md §8).
//
// Deterministic: the model only reads facts (the ingredients printed on the label, the category, the store tag); this code
// decides. What is not known gives no verdict on that rule (and the card offers to photograph the ingredients panel).
//   verdict  'caution'    a rule is broken (an avoided ingredient, not vegan, over budget) — with the reason
//            'overpriced' the store price is ≥ 15 % above the verified online lowest for the same product & option
//            'cheaper'    the store price is below it
//            'pass'       every rule that applies was checked and none is broken
// Pure (no storage, no i18n): tested in my-rules.test.mjs; the server validates the account copy with cleanRules.
import { optionView } from './options.js';

export const OVERPRICED = 0.15;
export const DIETS = ['vegetarian', 'vegan'];
export const SKIN_TYPES = ['dry', 'oily', 'combination', 'sensitive', 'normal'];
const MAX_TERMS = 24, MAX_TEXT = 24;

// ── ingredient catalog ──────────────────────────────────────────────────────────────────────────────────────────────────
// k: patterns for Korean / Chinese (matched on the text lower-cased with the spaces taken out: labels space words freely);
// e: patterns for Latin script (matched on the spaced text, whole words). Lookarounds keep out look-alikes (땅콩버터 is not
// dairy, 세틸알코올 is not drinking alcohol, 페녹시에탄올 is a preservative, coconut milk is not milk).
const NOT_DAIRY_BUTTER = '(?<!땅콩|코코아|카카오|시어|쉐어|아몬드|캐슈|해바라기|식물성|사과)';
const FOOD = {
  peanut: { label: { ko: '땅콩', en: 'Peanut', zh: '花生' }, k: ['땅콩', '낙화생', '花生'], e: ['peanuts?', 'groundnuts?', 'arachis(?: oil)?'] },
  walnut: { label: { ko: '호두', en: 'Walnut', zh: '核桃' }, k: ['호두', '核桃'], e: ['walnuts?'] },
  pine_nut: { label: { ko: '잣', en: 'Pine nut', zh: '松子' }, k: ['(?<![가-힣])잣(?!대)', '松子'], e: ['pine ?nuts?', 'pignoli'] },
  tree_nut: { label: { ko: '견과류', en: 'Tree nuts', zh: '坚果' }, k: ['견과', '호두', '(?<![가-힣])잣(?!대)', '아몬드', '캐슈', '피스타치오', '헤이즐넛', '마카다미아', '피칸', '브라질너트', '坚果', '核桃', '杏仁', '腰果', '开心果', '榛子', '夏威夷果', '碧根果', '松子'],
    e: ['tree ?nuts?', 'nuts?', 'walnuts?', 'almonds?', 'cashews?', 'pistachios?', 'hazelnuts?', 'macadamias?', 'pecans?', 'pine ?nuts?', 'brazil nuts?'] },
  milk: { label: { ko: '우유', en: 'Milk', zh: '牛奶' },
    k: ['우유', '유청', '(?<!함)유당', '카제인', NOT_DAIRY_BUTTER + '버터', '치즈', '유크림', '생크림', '휘핑크림', '(?<!성)분유', '(?<!자)연유(?!래)', '요구르트', '요거트', '락토스', '유단백', '유고형분', '유지방', '(?<!코코넛|아몬드|오트|귀리|두유|쌀|소이|캐슈|라이스)밀크',
      '牛奶', '牛乳', '乳清', '奶粉', '乳粉', '乳糖', '酪蛋白', '黄油', '奶酪', '芝士', '奶油', '炼乳', '酸奶'],
    e: ['(?<!coconut |almond |oat |soy |soya |rice |cashew |hemp |coconut-|almond-|oat-|soy-)milk(?! thistle)', 'whey', 'casein(?:ates?)?', 'lactose', 'lactalbumin',
      '(?<!peanut |cocoa |cacao |shea |nut |almond |apple |cashew |sunflower |seed )butter(?!nut)', 'cheeses?', '(?:heavy|whipp(?:ed|ing)|sour|dairy|fresh|double|single|clotted|ice|milk) cream', 'cream cheese', 'half[- ]and[- ]half', 'yogh?urts?', 'ghee', 'curds?', 'buttermilk'] },
  egg: { label: { ko: '달걀', en: 'Egg', zh: '鸡蛋' }, k: ['계란', '달걀', '난백', '난황', '전란', '알류', '메추리알', '鸡蛋', '蛋清', '蛋黄', '全蛋', '蛋粉'], e: ['eggs?', 'albumen', 'ovalbumin', 'mayonnaise'] },
  soy: { label: { ko: '대두', en: 'Soy', zh: '大豆' },
    k: ['대두', '(?<!땅|강낭|완두|병아리|렌틸|작두|홍|동부|까치|녹|팥)콩(?!고|코드)', '두유', '두부', '간장', '된장', '청국장', '(?<!함)유부', '大豆', '黄豆', '豆腐', '酱油', '豆浆'],
    e: ['soy(?:a|beans?)?', 'edamame', 'tofu', 'miso', 'tempeh'] },
  wheat: { label: { ko: '밀', en: 'Wheat', zh: '小麦' }, k: ['(?<![아카패비에꿀시메])밀(?![크랍감리폐봉착집도러레로라])', '소맥', '小麦', '面粉'], e: ['wheat', 'semolina', 'durum', 'spelt'] },
  gluten: { label: { ko: '글루텐', en: 'Gluten', zh: '麸质' },
    k: ['글루텐', '(?<![아카패비에꿀시메])밀(?![크랍감리폐봉착집도러레로라])', '소맥', '보리', '호밀', '맥아', '엿기름', '小麦', '面粉', '麸质', '面筋', '大麦', '黑麦', '麦芽'],
    e: ['gluten', 'wheat', 'semolina', 'durum', 'spelt', 'barley', 'rye', 'malt(?: extract)?', 'triticale', 'seitan'] },
  buckwheat: { label: { ko: '메밀', en: 'Buckwheat', zh: '荞麦' }, k: ['메밀', '荞麦'], e: ['buckwheat'] },
  crustacean: { label: { ko: '갑각류', en: 'Crustaceans', zh: '甲壳类' },
    k: ['갑각류', '새우', '(?<![가-힣])게(?![가-힣])', '(?<![가-힣])게(?=추출|엑기스|농축|분말|살|장|육|맛)', '꽃게', '대게', '홍게', '크랩', '랍스터', '바닷가재', '가재', '(?<!아)크릴', '虾', '蟹', '甲壳'],
    e: ['shrimps?', 'prawns?', 'crabs?', 'lobsters?', 'crayfish', 'krill', 'crustaceans?'] },
  shellfish: { label: { ko: '조개류', en: 'Molluscs', zh: '贝类' },
    k: ['조개', '(?<![동둥매구얼땅소])굴(?![뚝곡절레러려비착])', '홍합', '전복', '바지락', '가리비', '오징어', '문어', '낙지', '관자', '牡蛎', '蚝油', '(?<![宝贝])贝(?!贝)', '鱿鱼', '扇贝', '蛤'],
    e: ['oysters?', 'mussels?', 'clams?', 'scallops?', 'squids?', 'octopus', 'abalone', 'molluscs?', 'mollusks?', 'cuttlefish'] },
  fish: { label: { ko: '생선', en: 'Fish', zh: '鱼' },
    k: ['생선', '어류', '고등어', '멸치', '참치', '연어', '(?<![가-힣])대구(?![광시])', '명태', '가다랑어', '가쓰오', '어간장', '액젓', '어묵', '피쉬소스', '피시소스', '(?<![가-힣])어유', '정어리', '(?<!鱿|墨|章|鳄)鱼'],
    e: ['fish', 'anchov(?:y|ies)', 'tuna', 'salmon', 'cod', 'pollock', 'bonito', 'sardines?', 'mackerel', 'fish sauce'] },
  sesame: { label: { ko: '참깨', en: 'Sesame', zh: '芝麻' }, k: ['참깨', '(?<![들잠일어])깨(?![끗진지어우달])', '참기름', '흑임자', '芝麻', '麻油', '香油'], e: ['sesame', 'tahini'] },
  pork: { label: { ko: '돼지고기', en: 'Pork', zh: '猪肉' }, k: ['돼지', '돈육', '돈지', '(?<![가-힣])라드', '베이컨', '(?<![가-힣])햄(?![버스])', '猪'], e: ['pork', 'lard', 'bacon', 'ham'] },
  beef: { label: { ko: '쇠고기', en: 'Beef', zh: '牛肉' }, k: ['쇠고기', '소고기', '우육', '(?<![가-힣])우지', '사골', '牛肉'], e: ['beef', 'tallow', 'veal'] },
  chicken: { label: { ko: '닭고기', en: 'Chicken', zh: '鸡肉' }, k: ['닭', '계육', '치킨', '鸡(?!蛋)'], e: ['chicken'] },
  peach: { label: { ko: '복숭아', en: 'Peach', zh: '桃' }, k: ['복숭아', '(?<!核|胡|樱)桃'], e: ['peach(?:es)?'] },
  tomato: { label: { ko: '토마토', en: 'Tomato', zh: '番茄' }, k: ['토마토', '番茄', '西红柿'], e: ['tomato(?:es)?', 'ketchup'] },
  sulfite: { label: { ko: '아황산류', en: 'Sulfites', zh: '亚硫酸盐' }, k: ['아황산', '이산화황', '亚硫酸', '二氧化硫'], e: ['\\w*sulfites?', '\\w*sulphites?', 'sulfur dioxide', 'sulphur dioxide'] },
};
// What vegans / vegetarians leave out, besides the food groups above.
const EXTRA = {
  meat: { label: { ko: '고기', en: 'Meat', zh: '肉' }, k: ['(?<!콩|대체|식물성|비건|콩단백)고기', '육수', '육즙', '양고기', '오리고기', '훈제오리', '젤라틴', '콜라겐', '(?<![가-힣])어유', '(?<![가-힣])간유', '젓갈', '레닛', '明胶', '胶原', '(?<![果椰])肉(?![桂豆])', '骨汤'],
    e: ['meat', 'gelatine?', 'collagen', '(?<!vegetable |veggie )broth', 'rennet', 'isinglass', 'animal fat', 'fish oil', 'cod liver oil', 'suet', 'lamb', 'mutton', 'duck'] },
  insect: { label: { ko: '곤충 유래', en: 'Insect-derived', zh: '昆虫来源' }, k: ['카민', '코치닐', '쉘락', '셸락', '胭脂虫', '虫胶'], e: ['carmine', 'cochineal', 'shellac', 'e120'] },
  bee: { label: { ko: '꿀', en: 'Honey', zh: '蜂蜜' }, k: ['꿀', '로열젤리', '프로폴리스', '밀랍', '蜂蜜', '蜂蜡', '蜂王浆', '蜂胶'], e: ['honey', 'beeswax', 'royal jelly', 'propolis'] },
  wool: { label: { ko: '라놀린', en: 'Lanolin', zh: '羊毛脂' }, k: ['라놀린', '羊毛脂'], e: ['lanolin'] },
};
const VEGETARIAN_OUT = ['meat', 'fish', 'crustacean', 'shellfish', 'pork', 'beef', 'chicken', 'insect'];
const VEGAN_OUT = [...VEGETARIAN_OUT, 'milk', 'egg', 'bee', 'wool'];
// Cosmetics: what people with sensitive / dry skin commonly avoid.
const FATTY = '세틸|세테아릴|세토스테아릴|스테아릴|베헤닐|라우릴|미리스틸|벤질|페네틸|이소스테아릴|올레일|아라키딜|폴리비닐';
const SKIN = {
  fragrance: { label: { ko: '향료', en: 'Fragrance', zh: '香精' }, k: ['향료', '퍼퓸', '프래그런스', '香精', '香料'], e: ['fragrances?', 'parfum', 'perfume'] },
  alcohol: { label: { ko: '알코올', en: 'Alcohol', zh: '酒精' }, k: [`(?<!${FATTY})알코올`, `(?<!${FATTY})알콜`, '(?<!페녹시|에톡시)에탄올', '변성알코올', '酒精', '乙醇'],
    e: ['(?<!cetyl |cetearyl |cetostearyl |stearyl |behenyl |lauryl |myristyl |benzyl |phenethyl |isostearyl |oleyl |arachidyl |polyvinyl )alcohol(?: denat\\.?)?', 'ethanol', 'sd alcohol'] },
  paraben: { label: { ko: '파라벤', en: 'Parabens', zh: '尼泊金酯' }, k: ['파라벤', '尼泊金', '羟苯(?:甲|乙|丙|丁)酯', '对羟基苯甲酸'], e: ['\\w*parabens?'] },
  sulfate: { label: { ko: '황산계 계면활성제', en: 'Sulfates (SLS)', zh: '硫酸盐' }, k: ['라우릴황산', '라우레스황산', '라우릴설페이트', '라우레스설페이트', '月桂醇硫酸酯', '月桂醇聚醚硫酸酯', '十二烷基硫酸钠'],
    e: ['(?:sodium|ammonium) (?:lauryl|laureth) sulf?ph?ates?', '(?:lauryl|laureth) sulf?ph?ates?', 'sl(?:e)?s'] },
  silicone: { label: { ko: '실리콘', en: 'Silicones', zh: '硅油' }, k: ['실리콘', '디메치콘', '다이메티콘', '실록산', '硅油', '硅氧烷'], e: ['\\w*methicone', '\\w*siloxanes?', 'silicones?'] },
  mineral_oil: { label: { ko: '미네랄오일', en: 'Mineral oil', zh: '矿物油' }, k: ['미네랄오일', '유동파라핀', '페트롤라툼', '바세린', '矿物油', '矿油', '凡士林', '石蜡油'], e: ['mineral oil', 'paraffinum liquidum', 'petrolatum', 'liquid paraffin'] },
};
/** Chips offered in Settings, in this order (the first ones show before "More"). */
export const FOOD_KEYS = ['peanut', 'tree_nut', 'milk', 'egg', 'soy', 'wheat', 'gluten', 'crustacean', 'shellfish', 'fish', 'sesame', 'buckwheat', 'walnut', 'pine_nut', 'pork', 'beef', 'chicken', 'peach', 'tomato', 'sulfite'];
export const SKIN_KEYS = ['fragrance', 'alcohol', 'paraben', 'sulfate', 'silicone', 'mineral_oil'];
/** Ingredients a skin type commonly avoids: offered first (a hint only — the verdict uses what the shopper chose). */
export const SKIN_SUGGEST = { sensitive: ['fragrance', 'alcohol'], dry: ['alcohol', 'sulfate'], oily: ['mineral_oil', 'silicone'], combination: ['mineral_oil'], normal: [] };

const ALL = { ...FOOD, ...EXTRA, ...SKIN };
const CJK = /[　-鿿가-힯]/;
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bounded = list => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
for (const v of Object.values(ALL)) { v.kRe = new RegExp(v.k.join('|'), 'gu'); v.eRe = bounded(v.e); }

/** The display name of a catalog key in a language (a custom term is shown as typed). */
export const termLabel = (key, lang = 'en') => Object.hasOwn(ALL, key) ? ALL[key].label[lang] || ALL[key].label.en : String(key || '');
export const isFoodKey = k => Object.hasOwn(FOOD, k), isSkinKey = k => Object.hasOwn(SKIN, k);

// ── text → segments → hits ──────────────────────────────────────────────────────────────────────────────────────────────
const lower = s => String(s || '').normalize('NFKC').toLowerCase();
// "may contain" / "made in the same facility as": the term is a trace warning, not an ingredient
const MAY = /같은\s*(?:제조\s*)?시설|동일\s*(?:제조\s*)?(?:시설|공정|라인)|혼입|may\s+contain|traces?\s+of|(?:same|shared)\s+(?:facility|line|equipment)|(?:produced|made|manufactured|processed)\s+(?:in|on)\s+(?:a\s+)?(?:facility|equipment|line)|可能含有|同一生产线|共用生产|同一(?:工厂|车间)/i;
const NEG_BEFORE_K = /(?:(?:^|[^가-힣])무|无|不含|未添加|零)$/, NEG_AFTER_K = /^(?:프리|free|무첨가|불검출|미함유|무함유|미사용|불포함|제로|zero|0%|없음|不含|无添加|零添加)/;
const NEG_BEFORE_E = /(?:^|[^\p{L}])(?:no|free of|without|non|zero)[\s-]*$/u, NEG_AFTER_E = /^[\s-]*(?:free\b|0%)/;
/** Sentences of a text (a trace warning is its own sentence), each lower-cased twice: without spaces (Korean / Chinese) and spaced. */
// A trace warning written into the list without a full stop ("설탕, 탈지분유 (땅콩과 같은 제조시설에서 제조)", "sugar, milk, may
// contain nuts") starts at an opening bracket / note mark / "이 제품은…" before it, or (forward phrases) at the phrase itself.
const CLAUSE = /[(\[（【※*]|(?:이|본)\s*제품은|this\s+product|本品|本产品/giu, FORWARD = /may\s+contain|traces?\s+of|可能含有/i;
const seg = (s, source, may = false, fuzzy = false) => ({ compact: s.replace(/\s+/g, ''), spaced: s.replace(/[\s_]+/g, ' '), may, fuzzy, source });
export function segmentsOf(text, source = 'ingredients') {
  const out = [];
  for (const [i, s] of lower(text).split(/[.。!?！？;；\n]+/).map(x => x.trim()).filter(Boolean).entries()) {
    const m = source === 'name' ? null : MAY.exec(s);
    if (!m) { out.push(seg(s, source)); continue; }
    // an opening bracket counts only while still open at the warning ("밀가루(미국산), 탈지분유, …제조": the closed "(미국산)" is not it)
    const head = s.slice(0, m.index), closedAfter = i0 => /[)\]）】]/.test(head.slice(i0 + 1));
    let start = -1; for (const c of head.matchAll(CLAUSE)) if (!/^[(\[（【]$/.test(c[0]) || !closedAfter(c.index)) start = c.index;
    if (start < 0 && FORWARD.test(m[0])) start = m.index;
    if (start < 0 && i === 0) { const c = Math.max(head.lastIndexOf(','), head.lastIndexOf('，'), head.lastIndexOf('、')); if (c > 0) start = c + 1; }   // "…, 탈지분유, 대두와 같은 제조시설에서 제조": the warning is the last item
    if (start < 0 && i > 0) start = 0;   // a sentence of its own after the list: all of it is the warning
    if (start > 0) out.push(seg(s.slice(0, start), source), seg(s.slice(start), source, true));
    else out.push(seg(s, source, true, start < 0));   // where the warning starts is not clear: the whole sentence is a warning, and no diet passes on it
  }
  return out;
}
function hitsIn(re, text, latin) {
  const out = []; re.lastIndex = 0;
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 10), m.index), after = text.slice(m.index + m[0].length, m.index + m[0].length + 10);
    const neg = latin ? NEG_BEFORE_E.test(before) || NEG_AFTER_E.test(after) : NEG_BEFORE_K.test(before) || NEG_AFTER_K.test(after);
    if (!neg) out.push(m[0]);
  }
  return out;
}
/** The first mention of a catalog key (or, literal / not a key, the word as typed) in the segments:
 *  { status: 'fail' | 'may', word, source, fuzzy } or null. fuzzy: the trace warning's start could not be told apart. */
export function findTerm(term, segs, literal = false) {
  const entry = !literal && Object.hasOwn(ALL, term) ? ALL[term] : null;
  let may = null;
  for (const s of segs) {
    let words;
    if (entry) words = [...hitsIn(entry.kRe, s.compact, false), ...hitsIn(entry.eRe, s.spaced, true)];
    else {
      const q = lower(term).trim(); if (!q) return null;
      words = CJK.test(q) ? hitsIn(new RegExp(escapeRe(q.replace(/\s+/g, '')), 'gu'), s.compact, false) : hitsIn(bounded([escapeRe(q).replace(/\s+/g, '\\s+')]), s.spaced, true);
    }
    if (!words.length) continue;
    if (!s.may) return { status: 'fail', word: words[0], source: s.source };
    may = may || { status: 'may', word: words[0], source: s.source, fuzzy: Boolean(s.fuzzy) };
  }
  return may;
}
/** A shopper's word for an ingredient → the catalog key it names ("대두" → soy, "peanuts" → peanut), else ''. */
export function resolveTerm(word) {
  const w = lower(word).trim(); if (!w) return '';
  const compact = w.replace(/\s+/g, '');
  for (const [key, v] of Object.entries({ ...FOOD, ...SKIN })) {
    const labels = Object.values(v.label).map(lower);
    if (labels.includes(w) || labels.map(x => x.replace(/\s+/g, '')).includes(compact)) return key;
    v.kRe.lastIndex = 0; v.eRe.lastIndex = 0;
    const km = [...compact.matchAll(v.kRe)].find(m => m[0].length === compact.length), em = [...w.matchAll(v.eRe)].find(m => m[0].length === w.length);
    if (km || em) return key;
  }
  return '';
}

// ── the rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const cleanText = v => String(typeof v === 'string' ? v : '').normalize('NFC').replace(/[\u0000-\u001f\u007f<>{}[\]\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const uniq = list => [...new Set(list)];
/** Rules as stored (device and account): unknown keys dropped, custom terms cleaned, at most 24 per list. */
export function cleanRules(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const keys = (v, ok) => uniq((Array.isArray(v) ? v : []).filter(k => typeof k === 'string' && ok(k))).slice(0, MAX_TERMS);
  const texts = (v, taken) => uniq((Array.isArray(v) ? v : []).map(cleanText).filter(x => x && !taken.includes(resolveTerm(x)))).slice(0, MAX_TERMS);
  const avoid = keys(r.avoid, isFoodKey), skinAvoid = keys(r.skinAvoid, isSkinKey);
  const amount = Number(r.budget?.amount), currency = typeof r.budget?.currency === 'string' && /^[A-Z]{3}$/.test(r.budget.currency) ? r.budget.currency : '';
  return {
    avoid, avoidText: texts(r.avoidText, avoid),
    diet: DIETS.includes(r.diet) ? r.diet : '',
    skin: SKIN_TYPES.includes(r.skin) ? r.skin : '',
    skinAvoid, skinAvoidText: texts(r.skinAvoidText, skinAvoid),
    budget: amount > 0 && amount < 1e9 && currency ? { amount: Math.round(amount * 100) / 100, currency } : null,
  };
}
export const EMPTY_RULES = cleanRules({});
/** The kinds that are set: allergy / diet / skin / budget (analytics: never the terms themselves). */
export function ruleKinds(rules) {
  const r = cleanRules(rules), out = [];
  if (r.avoid.length || r.avoidText.length) out.push('allergy');
  if (r.diet) out.push('diet');
  if (r.skin || r.skinAvoid.length || r.skinAvoidText.length) out.push('skin');
  if (r.budget) out.push('budget');
  return out;
}
export const hasRules = rules => ruleKinds(rules).length > 0;
/** Two rule sets together (login: the device's and the account's): lists joined; the device's diet / skin / budget win. */
export function mergeRules(mine, theirs) {
  const a = cleanRules(mine), b = cleanRules(theirs);
  return cleanRules({ avoid: [...a.avoid, ...b.avoid], avoidText: [...a.avoidText, ...b.avoidText], diet: a.diet || b.diet, skin: a.skin || b.skin,
    skinAvoid: [...a.skinAvoid, ...b.skinAvoid], skinAvoidText: [...a.skinAvoidText, ...b.skinAvoidText], budget: a.budget || b.budget });
}

// ── facts of a card / row ───────────────────────────────────────────────────────────────────────────────────────────────
const INGEST = new Set(['food', 'drinks', 'health', 'baby']), COSMETIC = new Set(['beauty']);
const busyPhase = p => ['segmenting', 'identifying', 'loading'].includes(p);
/**
 * Facts of a research card (a job), in the shape evaluate() reads. currency: the money a tag without its own is in.
 * online: the verified lowest for the same product and option — the picked option's price, else the options' range, else the
 * lowest offer; none for a type estimate ("model unknown"), a market unit price, or while the search runs.
 */
export function jobFacts(o, { currency = '' } = {}) {
  if (!o || o.phase === 'person') return null;
  const r = o.result, id = r?.identity || {}, cand = r?.candidates?.[0] || {};
  const name = [[id.brand, id.model].filter(Boolean).join(' '), cand.name, o.candidate?.name, o.label].filter(Boolean).join(' / ');
  const store = Number(o.storePrice) > 0 ? { price: Number(o.storePrice), currency: o.storeCurrency || currency } : null;
  let online = null;
  if (r && !busyPhase(o.phase) && !o.error && r.status !== 'followup_required' && !['type_estimate', 'market_unit'].includes(r.pricingMode)) {
    const v = optionView(o);
    if (v?.choice) online = { price: Number(v.choice.price), currency: v.choice.currency };
    else if (v?.options?.length) online = { min: v.min, max: v.max, currency: v.currency };
    else {
      const lo = typeof r.lowest === 'string' ? r.offers?.find(x => x.id === r.lowest || x.url === r.lowest) : r.lowest && typeof r.lowest === 'object' ? r.lowest : null;
      const p = Number(lo?.comparePrice ?? lo?.price);
      // a used price is never set against a new tag
      if (p > 0 && lo?.condition !== 'used' && r.representative?.condition !== 'used') online = { price: p, currency: lo.compareCurrency ?? lo.currency ?? '' };
    }
  }
  // a criteria search (#94) brings what the shop's page says about the product (facts: "무설탕", "땅콩 함유"): read like the name
  // — it can show an avoided ingredient, never prove one absent (the full ingredient list stays the only "pass")
  const lo = r ? (typeof r.lowest === 'string' ? r.offers?.find(x => x.id === r.lowest || x.url === r.lowest) : null) : null;
  const evidence = [...new Set((lo?.facts || []).concat((r?.offers || []).filter(x => x !== lo && Array.isArray(x.facts) && x.facts.length).slice(0, 2).flatMap(x => x.facts)))].slice(0, 6).join('. ');
  return { name, category: id.category || cand.category || o.labelCategory || '', ingredients: o.ingredients || '', ingredientsCut: Boolean(o.ingredientsCut),
    needsIngredients: Boolean(o.needsIngredients), store, online, ...(evidence ? { evidence } : {}) };
}
/** Facts of a shelf / memory / compare row: its name, category, tag price, ingredients if read, online price if known. */
export function rowFacts(e, { currency = '' } = {}) {
  if (!e) return null;
  return { name: e.name || '', category: e.category || '', ingredients: e.ingredients || '', ingredientsCut: Boolean(e.ingredientsCut), needsIngredients: false,
    store: Number(e.storePrice) > 0 ? { price: Number(e.storePrice), currency: e.storeCurrency || currency } : null,
    online: Number(e.onlinePrice) > 0 && e.onlineCurrency ? { price: Number(e.onlinePrice), currency: e.onlineCurrency } : null };
}

// ── the verdict ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const round2 = n => Math.round(n * 100) / 100;
/** Store vs online: { kind: 'over' | 'cheaper' | 'fair', gap, online, pct, currency } or null (not the same money / not known). */
export function priceCheck(store, online) {
  if (!(store?.price > 0) || !online || !store.currency || store.currency !== online.currency) return null;
  const s = store.price, cur = store.currency, pctOf = o => Math.round((s - o) / o * 100);
  if (online.price > 0) {
    const o = online.price;
    if (s * 100 >= o * (100 + OVERPRICED * 100) - 1e-9) return { kind: 'over', gap: round2(s - o), online: o, pct: pctOf(o), currency: cur };
    if (s < o) return { kind: 'cheaper', gap: round2(o - s), online: o, pct: pctOf(o), currency: cur };
    return { kind: 'fair', gap: round2(s - o), online: o, pct: pctOf(o), currency: cur };
  }
  // options with different prices and none picked: only what holds for every option
  if (online.min > 0 && online.max > 0) {
    if (s * 100 >= online.max * (100 + OVERPRICED * 100) - 1e-9) return { kind: 'over', gap: round2(s - online.max), online: online.max, pct: pctOf(online.max), currency: cur };
    if (s < online.min) return { kind: 'cheaper', gap: round2(online.min - s), online: online.min, pct: pctOf(online.min), currency: cur };
  }
  return null;
}
/**
 * The verdict for one product. Returns null when there is nothing to say, else
 * { verdict: 'caution' | 'overpriced' | 'cheaper' | 'pass' | null, reason: { kind, … } | null, lines: [...], price, scanIngredients, kinds }
 * lines (one per rule, for the detail): { kind: 'allergy' | 'diet' | 'skin' | 'budget', status: 'fail' | 'may' | 'pass' | 'unknown',
 *   terms (keys / custom words), word (what was found), source ('ingredients' | 'name'), why ('none' | 'cut' | 'price') }.
 */
export function evaluate(rules, f) {
  if (!f) return null;
  const r = cleanRules(rules), cat = String(f.category || '');
  const ingr = String(f.ingredients || '').trim(), known = Boolean(ingr) && !f.ingredientsCut;
  const segs = [...(ingr ? segmentsOf(ingr, 'ingredients') : []), ...(f.name ? segmentsOf(f.name, 'name') : []), ...(f.evidence ? segmentsOf(f.evidence, 'evidence') : [])];
  const lines = [];
  // allergy / ingredients to avoid, skin: each avoided term is its own line when found; the rest share one line
  const custom = new Set([...r.avoidText, ...r.skinAvoidText]);
  // a cosmetic's name ("Hand Cream", "Milk Lotion") says nothing about food allergens: only its ingredients count
  const allergySegs = COSMETIC.has(cat) ? segs.filter(s => s.source !== 'name') : segs;
  const checkTerms = (kind, terms, within = segs) => {
    const found = [], clear = [];
    for (const term of terms) { const h = findTerm(term, within, custom.has(term)); if (h) found.push({ kind, status: h.status, terms: [term], word: h.word, source: h.source }); else clear.push(term); }
    lines.push(...found.sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1)));
    if (clear.length) lines.push({ kind, status: known ? 'pass' : 'unknown', terms: clear, why: known ? '' : ingr ? 'cut' : 'none' });
  };
  const allergyTerms = [...r.avoid, ...r.avoidText], skinTerms = [...r.skinAvoid, ...r.skinAvoidText];
  // a product with nothing to eat or put on the skin (electronics, clothes…) and no ingredients read: no ingredient rules
  const noIngredients = Boolean(cat) && !INGEST.has(cat) && !COSMETIC.has(cat) && !ingr;
  if (allergyTerms.length && !noIngredients) {
    if (INGEST.has(cat) || COSMETIC.has(cat) || ingr || f.needsIngredients) checkTerms('allergy', allergyTerms, allergySegs);
    else for (const term of allergyTerms) { const h = findTerm(term, segs, custom.has(term)); if (h?.status === 'fail') lines.push({ kind: 'allergy', status: 'fail', terms: [term], word: h.word, source: h.source }); }   // category unknown, nothing read: only what the name says
  }
  if (r.diet && !noIngredients && !COSMETIC.has(cat)) {
    const out = r.diet === 'vegan' ? VEGAN_OUT : VEGETARIAN_OUT, applies = INGEST.has(cat) || Boolean(ingr) || f.needsIngredients;
    let hit = null, unsure = false;
    for (const k of out) { const h = findTerm(k, segs); if (h?.status === 'fail') { hit = { ...h, key: k }; break; } if (h?.fuzzy) unsure = true; }   // a trace warning does not break a diet
    if (hit) lines.push({ kind: 'diet', status: 'fail', terms: [r.diet], word: hit.word, group: hit.key, source: hit.source });
    else if (applies) lines.push({ kind: 'diet', status: known && !unsure ? 'pass' : 'unknown', terms: [r.diet], why: !known ? (ingr ? 'cut' : 'none') : unsure ? 'unsure' : '' });
  }
  if (skinTerms.length && COSMETIC.has(cat)) checkTerms('skin', skinTerms);
  // budget: the store price, else the online price the card shows (the whole option range when none is picked)
  if (r.budget) {
    const b = r.budget, same = x => x && x.currency === b.currency;
    const p = same(f.store) ? f.store.price : same(f.online) ? (f.online.price > 0 ? f.online.price : null) : null;
    const range = !p && same(f.online) && f.online.min > 0 ? f.online : null;
    if (p > 0) lines.push({ kind: 'budget', status: p > b.amount ? 'fail' : 'pass', terms: [], price: p, gap: round2(p - b.amount), budget: b });
    else if (range && range.min > b.amount) lines.push({ kind: 'budget', status: 'fail', terms: [], price: range.min, gap: round2(range.min - b.amount), budget: b });
    else if (range && range.max <= b.amount) lines.push({ kind: 'budget', status: 'pass', terms: [], price: range.max, gap: round2(range.max - b.amount), budget: b });
    else lines.push({ kind: 'budget', status: 'unknown', terms: [], budget: b, why: 'price' });
  }
  const price = priceCheck(f.store, f.online);
  const broken = lines.find(l => l.status === 'fail') || lines.find(l => l.status === 'may');
  let verdict = null, reason = null;
  if (broken) { verdict = 'caution'; reason = broken; }
  else if (price?.kind === 'over') { verdict = 'overpriced'; reason = { ...price, kind: 'price', dir: 'over' }; }
  else if (price?.kind === 'cheaper') { verdict = 'cheaper'; reason = { ...price, kind: 'price', dir: 'cheaper' }; }
  else if (lines.length && lines.every(l => l.status === 'pass')) verdict = 'pass';
  const scanIngredients = !ingr && lines.some(l => l.status === 'unknown' && l.why === 'none' && l.kind !== 'budget');
  if (!verdict && !lines.length && !price) return null;
  return { verdict, reason, lines, price, scanIngredients, kinds: uniq(lines.map(l => l.kind)) };
}

// ── said or typed: "나 땅콩 알레르기 있어", "비건이야", "예산 3만원", "I'm allergic to peanuts", "我对花生过敏" ─────────────────────
// Parsed here, never sent to the agent. The whole sentence must be the command (a question that mentions an allergy is still a question).
const END = '[\\s.!?~。！？,]*$';
const ME_KO = '^(?:(?:나|저|난|전|내가|제가)(?:는|은)?\\s+)?';
const SPLIT = /\s*(?:,|，|、|\/|&|\band\b|\bor\b|그리고|및|和|跟|与|或)\s*|(?<=\S)(?:이랑|랑|하고|과|와)\s+/u;
const STOP = /^(?:이거|이것|저거|저것|그거|그것|this|that|it|these|those|这个|那个|이|그|저|뭐|무엇|something|anything)$/i;
const PARTICLE = /(?:이|가|은|는|을|를|도|에|에는|에도)$/;
const ALLERGY = '알(?:레르기|러지|레르지|러기)';
// words that name several catalog groups at once
const GROUPS = [[/^(?:shellfish|조개|패류)$/i, ['crustacean', 'shellfish']], [/^(?:seafood|sea food|해산물|해물|수산물|海鲜|海产品)$/i, ['crustacean', 'shellfish', 'fish']]];
const AMOUNT = /(\d+(?:[.,]\d+)*)\s*(만\s*원|만|천\s*원|천|원|달러|불|위안|엔|유로|k|usd|dollars?|bucks|won|krw|万|千|元|块|美元|韩元|日元|欧元)?/i;
const UNIT_CUR = [[/^(?:원|won|krw|韩元)$/i, 'KRW'], [/^(?:달러|불|usd|dollars?|bucks|美元)$/i, 'USD'], [/^(?:엔|日元)$/i, 'JPY'], [/^(?:유로|欧元)$/i, 'EUR'], [/^(?:위안)$/, 'CNY']];
/** The ingredient words of a phrase: catalog keys where they name one, else the words as typed (custom = allowed). */
function termsOf(phrase, { custom = true } = {}) {
  const out = [];
  for (let part of String(phrase || '').split(SPLIT)) {
    part = part.replace(/^(?:the|an?|to|of)\s+/i, '').replace(new RegExp('(?:\\s*' + ALLERGY + '|\\s*allerg(?:y|ies)|过敏)$', 'i'), '').trim();
    if (!part) continue;
    if (part.split(/\s+/).some(w => STOP.test(w) || STOP.test(w.replace(PARTICLE, '')))) return null;
    const group = GROUPS.find(([re]) => re.test(part.replace(PARTICLE, '')));
    if (group) { out.push(...group[1].map(key => ({ key }))); continue; }
    const bare = part.replace(PARTICLE, '').replace(/류$/, '');
    if (STOP.test(part) || STOP.test(bare)) return null;
    const key = resolveTerm(part) || resolveTerm(bare) || resolveTerm(part.replace(PARTICLE, ''));
    if (key) out.push({ key });
    else if (custom && bare.length >= 1 && bare.length <= 15 && !/[?？\d]/.test(bare) && bare.split(/\s+/).length <= 3) out.push({ text: part.replace(PARTICLE, '') });
    else return null;
  }
  return out.length && out.length <= 6 ? out : null;
}
function moneyOf(m, currency) {
  let n = Number(String(m[1]).replace(/,(?=\d{3}\b)/g, '').replace(',', '.')); const u = (m[2] || '').replace(/\s+/g, '').toLowerCase();
  if (!(n > 0)) return null;
  if (/^만/.test(u) || u === '万') n *= 10000; else if (/^천/.test(u) || u === '千' || u === 'k') n *= 1000;
  let cur = currency || 'KRW';
  if (/원$/.test(u)) cur = 'KRW'; else for (const [re, c] of UNIT_CUR) if (re.test(u)) cur = c;
  if (/^(?:元|块)$/.test(u) && !['CNY', 'TWD', 'HKD', 'MOP'].includes(cur)) cur = 'CNY';
  return { amount: Math.round(n * 100) / 100, currency: cur };
}
const DIET_KO = { vegan: '(?:비건|완전\\s*채식(?:주의자)?)', vegetarian: '(?:채식(?:주의자)?|베지테리언|락토\\s*오보)' };
const SKIN_WORD = { 건성: 'dry', 지성: 'oily', 복합성: 'combination', 민감성: 'sensitive', 중성: 'normal', dry: 'dry', oily: 'oily', combination: 'combination', sensitive: 'sensitive', normal: 'normal',
  干性: 'dry', 油性: 'oily', 混合性: 'combination', 敏感性: 'sensitive', 敏感: 'sensitive', 中性: 'normal' };
/**
 * A rules command, else null:
 *  { action: 'show' } | { action: 'clear' } | { action: 'add' | 'remove', terms: [{ key } | { text }] } | { action: 'diet', diet }
 *  | { action: 'skin', skin } | { action: 'budget', budget: { amount, currency } | null }
 * currency: the shopping country's money (a budget said without one).
 */
export function parseRulesCommand(text, { currency = '' } = {}) {
  const raw = String(text || '').normalize('NFKC').trim(), q = raw.replace(/[\s.!?~。！？]+$/u, '');
  if (!q || q.length > 80 || /[?？]\s*$/.test(raw)) return null;   // a question ("땅콩 알레르기 있어?") is not a setting
  let m;
  if (/^(?:내\s*)?규칙\s*(?:보여|열어|설정|확인)|^(?:show|open)\s+(?:me\s+)?my\s+rules$|^my\s+rules$|^(?:打开|显示|查看)?我的规则$/i.test(q)) return { action: 'show' };
  if (/^(?:내\s*)?규칙\s*(?:다\s*|모두\s*|전부\s*)?(?:지워|삭제|초기화|리셋)|^(?:clear|reset|delete)\s+(?:all\s+)?(?:of\s+)?my\s+rules$|^清除(?:我的)?(?:所有)?规则$/i.test(q)) return { action: 'clear' };
  // diet
  if (new RegExp(ME_KO + '(?:' + DIET_KO.vegan + '|' + DIET_KO.vegetarian + ')\\s*(?:아니야|아냐|아님|아니에요|그만(?:둘래|뒀어|했어)?|해제|끝)' + END).test(q) || /^i(?:'m| am)\s+(?:not|no longer)\s+(?:a\s+)?(?:vegan|vegetarian)(?:\s+any\s*more)?$/i.test(q) || /^我?(?:不再|不)吃素了?$|^我?不是(?:纯)?素食(?:者|主义者)?$/.test(q)) return { action: 'diet', diet: '' };
  if (new RegExp(ME_KO + DIET_KO.vegan + '\\s*(?:이야|이에요|예요|입니다|임|이거든(?:요)?|이야요|해|해요|중이야|으로\\s*먹어)?' + END).test(q) || /^(?:i(?:'m| am)\s+(?:a\s+)?vegan|i\s+(?:eat|am)\s+(?:plant[- ]based|vegan))$/i.test(q) || /^我?(?:是)?(?:吃)?纯素(?:食)?(?:者|主义者)?$/.test(q)) return { action: 'diet', diet: 'vegan' };
  if (new RegExp(ME_KO + DIET_KO.vegetarian + '\\s*(?:이야|야|이에요|예요|에요|입니다|임|이거든(?:요)?|해|해요|중이야)?' + END).test(q) || /^i(?:'m| am)\s+(?:a\s+)?vegetarian$/i.test(q) || /^我?(?:是)?(?:吃素|素食(?:者|主义者)?)$/.test(q)) return { action: 'diet', diet: 'vegetarian' };
  // skin type
  if ((m = new RegExp(ME_KO + '(건성|지성|복합성|민감성|중성)\\s*피부(?:야|예요|에요|입니다|임|이야)?' + END).exec(q)) || (m = /^(?:i\s+have|my\s+skin\s+is)\s+(dry|oily|combination|sensitive|normal)(?:\s+skin)?$/i.exec(q)) || (m = /^我?(?:是)?(干性|油性|混合性|敏感性?|中性)(?:皮肤|肌肤|肤质)$/.exec(q))) return { action: 'skin', skin: SKIN_WORD[m[1].toLowerCase()] };
  // budget
  if (/^(?:내\s*)?예산\s*(?:없애|지워|삭제|해제|없어)|^(?:remove|clear|no)\s+(?:my\s+)?budget$|^(?:取消|清除|没有)预算$/i.test(q)) return { action: 'budget', budget: null };
  if ((m = /^(?:내\s*)?(?:한\s*개당\s*|개당\s*)?예산\s*(?:은|이|을|는)?\s*(?:한\s*개당\s*|개당\s*)?(?:₩|\$|€|£|¥)?/.exec(q)) || (m = /^(?:my\s+)?budget\s*(?:is|of|:)?\s*(?:per\s+item\s*)?(?:is\s*)?(?:₩|\$|€|£|¥)?/i.exec(q)) || (m = /^(?:我的)?(?:每件)?预算\s*(?:是)?\s*(?:¥|￥|\$)?/.exec(q))) {
    const rest = q.slice(m[0].length), sym = /\$/.test(m[0]) ? 'USD' : /€/.test(m[0]) ? 'EUR' : /₩/.test(m[0]) ? 'KRW' : /£/.test(m[0]) ? 'GBP' : /[¥￥]/.test(m[0]) ? (currency === 'CNY' ? 'CNY' : 'JPY') : '';
    const a = AMOUNT.exec(rest);
    if (a && a.index === 0 && /^\s*$/u.test(rest.slice(a[0].length).replace(/(?:이야|이에요|예요|입니다|임|으로|로|까지|이하|per\s+item|each|a\s+piece|以内|以下)/gi, ''))) { const b = moneyOf(a, sym || currency); if (b) return { action: 'budget', budget: sym && !a[2] ? { ...b, currency: sym } : b }; }
    return null;
  }
  // allergy / can't eat: removal first
  if ((m = new RegExp(ME_KO + '(.+?)\\s*' + ALLERGY + '(?:는|가)?\\s*(?:없어|없음|없어요|없습니다|아니야|아냐|지워|삭제|빼)').exec(q)) || (m = /^i(?:'m| am)\s+not\s+allergic\s+to\s+(.+?)(?:\s+any\s*more)?$/i.exec(q)) || (m = /^remove\s+(?:my\s+)?(.+?)\s+(?:allergy|from\s+my\s+rules)$/i.exec(q)) || (m = /^我?(?:对)?(.+?)不过敏了?$/.exec(q))) {
    const terms = termsOf(m[1]); return terms ? { action: 'remove', terms } : null;
  }
  if ((m = new RegExp(ME_KO + '(.+?)\\s*' + ALLERGY + '(?:가|도)?\\s*(?:있어|있음|있어요|있습니다|있다|있거든(?:요)?|야|이야|예요|에요|임|있는데)?' + END).exec(q)) || (m = /^(?:i(?:'m| am)\s+)?allergic\s+to\s+(.+)$/i.exec(q)) || (m = /^i\s+have\s+(?:an?\s+)?(.+?)\s+allerg(?:y|ies)$/i.exec(q)) || (m = /^(?:我)?对(.+?)过敏$/.exec(q)) || (m = /^我(.+?)过敏$/.exec(q))) {
    const terms = termsOf(m[1]); return terms ? { action: 'add', terms } : null;
  }
  if ((m = new RegExp('^(?:나|저|난|전)(?:는|은)?\\s+(.+?)\\s*(?:을|를|은|는)?\\s*(?:못|안)\\s*먹어(?:요)?' + END).exec(q)) || (m = /^i\s+(?:can't|cannot|can not|don't|do not)\s+eat\s+(.+)$/i.exec(q)) || (m = /^我不(?:能)?吃(.+)$/.exec(q))) {
    const terms = termsOf(m[1]); return terms ? { action: 'add', terms } : null;
  }
  // ingredients to avoid, catalog words only ("향료 빼줘", "avoid fragrance and parabens", "避开香精")
  if ((m = /^(.+?)\s*(?:은|는|이|가|을|를)?\s*(?:안\s*맞아|피할래|피해\s*줘|피해줘|피하고\s*싶어|피해야\s*(?:돼|해)|빼\s*줘|빼줘|없는\s*걸로|싫어)(?:요)?$/.exec(q)) || (m = /^(?:i\s+)?avoid\s+(.+)$/i.exec(q)) || (m = /^(?:我)?(?:避开|不要|避免)(.+)$/.exec(q))) {
    const terms = termsOf(m[1], { custom: false }); return terms ? { action: 'add', terms } : null;
  }
  return null;
}
/** The rules after a command (show: unchanged). A food / skin key goes to its own list; a custom word to the food list. */
export function applyRulesCommand(rules, cmd) {
  const r = cleanRules(rules);
  if (!cmd) return r;
  switch (cmd.action) {
    case 'clear': return cleanRules({});
    case 'diet': return cleanRules({ ...r, diet: cmd.diet });
    case 'skin': return cleanRules({ ...r, skin: cmd.skin });
    case 'budget': return cleanRules({ ...r, budget: cmd.budget });
    case 'add': {
      const next = { ...r, avoid: [...r.avoid], avoidText: [...r.avoidText], skinAvoid: [...r.skinAvoid] };
      for (const x of cmd.terms || []) { if (x.key && isSkinKey(x.key)) next.skinAvoid.push(x.key); else if (x.key && isFoodKey(x.key)) next.avoid.push(x.key); else if (x.text) next.avoidText.push(x.text); }
      return cleanRules(next);
    }
    case 'remove': {
      const keys = new Set((cmd.terms || []).map(x => x.key).filter(Boolean)), texts = new Set((cmd.terms || []).map(x => lower(x.text || '').trim()).filter(Boolean));
      const keep = x => !texts.has(lower(x).trim()) && !keys.has(resolveTerm(x));
      return cleanRules({ ...r, avoid: r.avoid.filter(k => !keys.has(k)), avoidText: r.avoidText.filter(keep), skinAvoid: r.skinAvoid.filter(k => !keys.has(k)), skinAvoidText: r.skinAvoidText.filter(keep) });
    }
    default: return r;
  }
}
