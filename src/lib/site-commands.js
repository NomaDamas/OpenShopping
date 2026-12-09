// Voice / text control of search sites: "쿠팡 빼고 검색해줘", "코스트코도 검색해", "아마존만 검색해", "검색 사이트 보여줘", "검색 사이트 기본으로".
// A plain product question that merely names a shop ("쿠팡 가격 알려줘") is not a command.
const NAMES = [
  [/쿠팡|coupang/i, 'coupang.com'], [/다나와|danawa/i, 'danawa.com'], [/에누리|enuri/i, 'enuri.com'], [/11\s*번가|11st/i, '11st.co.kr'],
  [/g\s*마켓|지마켓|gmarket/i, 'gmarket.co.kr'], [/ssg|쓱|이마트|emart/i, 'ssg.com'], [/롯데\s*온|lotteon/i, 'lotteon.com'], [/올리브\s*영|olive\s*young/i, 'oliveyoung.co.kr'],
  [/네이버|naver/i, 'shopping.naver.com'], [/홈플러스|homeplus/i, 'homeplus.co.kr'], [/컬리|kurly/i, 'kurly.com'],
  [/월마트|walmart/i, 'walmart'], [/타겟|target/i, 'target'], [/코스트코|costco/i, 'costco'], [/베스트\s*바이|best\s*buy/i, 'bestbuy'], [/아마존|amazon/i, 'amazon'],
  [/라쿠텐|rakuten/i, 'rakuten.co.jp'], [/가격\s*닷컴|가카쿠|kakaku/i, 'kakaku.com'], [/요도바시|yodobashi/i, 'yodobashi.com'], [/빅\s*카메라|bic\s*camera/i, 'biccamera.com'],
  [/京东|징동|(?<![a-z])jd(?![a-z])/i, 'jd.com'], [/天猫|티몰|tmall/i, 'tmall.com'], [/淘宝|타오바오|taobao/i, 'taobao.com'], [/拼多多|핀둬둬|pinduoduo/i, 'pinduoduo.com'], [/苏宁|suning/i, 'suning.com'], [/什么值得买|smzdm/i, 'smzdm.com'],
  [/테스코|tesco/i, 'tesco.com'], [/아르고스|argos/i, 'argos.co.uk'], [/커리스|currys/i, 'currys.co.uk'], [/(?<![a-z])cvs(?![a-z])/i, 'cvs.com'], [/월그린|walgreens/i, 'walgreens.com'],
  [/테무|temu/i, 'temu.com'], [/알리\s*익스프레스|알리(?!바바)|aliexpress/i, 'aliexpress.com'], [/쉬인|shein/i, 'shein.com'], [/이베이|ebay/i, 'ebay.com'], [/아이허브|iherb/i, 'iherb.com'],
  [/무신사|musinsa/i, 'musinsa.com'], [/큐텐|qoo10/i, 'qoo10.com'], [/쇼피|shopee/i, 'shopee.com'], [/라자다|lazada/i, 'lazada.com'],
];
const DOMAIN_RE = /(?<![@\w.])((?:[a-z0-9-]+\.)+(?:com|net|co\.kr|kr|co\.jp|jp|co\.uk|uk|de|fr|ca|com\.au|au|sg|tw|hk))(?![\w.])/gi;

/** Resolve a shop token for this market: "amazon" → amazon.co.jp in Japan, "costco" → costco.ca in Canada. */
const resolve = (token, defaults) => token.includes('.') ? token : (defaults.find(d => d.startsWith(token + '.') || d.split('.')[0] === token) || token + '.com');

export function parseSiteCommand(q, defaults = []) {
  const s = String(q || '').trim();
  if (!s) return null;
  if (/(搜索网站|搜索的网站).*(显示|哪些|列表|看看)|(显示|看看).*(搜索网站)/.test(s)) return { action: 'show' };
  if (/(搜索网站).*(恢复|默认|重置)|恢复默认网站/.test(s)) return { action: 'reset' };
  if (/(검색\s*사이트|search\s*sites?)\s*.*(보여|뭐|어디|목록|알려|show|list|which)/i.test(s) || /(어디서|어느\s*사이트(에서)?)\s*.*(검색|찾|가격)/i.test(s)) return { action: 'show' };
  if (/(검색\s*사이트|search\s*sites?)\s*.*(기본|초기화|원래|reset|default)/i.test(s)) return { action: 'reset' };
  const found = [];
  const sClean = s.replace(/코스트코\s*코리아/i, () => { found.push('costco.co.kr'); return ' '; });
  for (const [re, token] of NAMES) if (re.test(sClean)) found.push(resolve(token, defaults));
  for (const m of s.matchAll(DOMAIN_RE)) found.push(m[1].toLowerCase().replace(/^www\./, ''));
  const sites = [...new Set(found)];
  const isExclude = /(빼|제외|말고|끄고|꺼\s*줘|exclude|without|skip|remove|except|don'?t\s+use|不要搜|别搜|不搜|排除|去掉)/i.test(s);
  const isOnly = /(만\s*(검색|찾|봐|보여|써|사용)|(?<![a-z])only(?![a-z])|只搜|只在|仅搜)/i.test(s);
  const isInclude = /(추가|포함|넣어|켜\s*줘|도\s*(검색|찾|봐|같이|넣)|(?<![a-z])(add|include|also)(?![a-z])|也搜|也在|加上|添加)/i.test(s);
  // Agentic fallback: require explicit search/site/store intent so normal product questions ("설탕 포함됐어?", "성분도 봐줘") never hijack askDecision().
  let names = [];
  if (!sites.length && isInclude) {
    const mKo = /^([가-힣a-zA-Z0-9][가-힣a-zA-Z0-9\s-]{1,24}?)(?:도\s*검색|(?:을|를)?\s*(?:검색\s*)?(?:사이트|쇼핑몰|스토어|몰)(?:에|로)?\s*(?:추가|포함|넣어)|에서\s*도?\s*검색)/.exec(s);
    const mEn = /(?:also\s+search|add\s+(?:store|site|shop)|include\s+(?:store|site|shop))\s+([a-zA-Z0-9][a-zA-Z0-9\s.-]{1,24}?)(?:\s+(?:to|in|for|site|store|search)|$)/i.exec(s);
    const raw = (mKo?.[1] || mEn?.[1] || '').trim();
    if (raw && !/^(검색|사이트|쇼핑몰|스토어|이것|저것|그것|이거|저거|그거|성분|가격|search|sites?|stores?|this|that|it|all|모두)$/i.test(raw)) names = [raw];
  }
  if (!sites.length && !names.length) return null;
  if (isExclude && sites.length) return { action: 'exclude', sites };
  if (isOnly && sites.length) return { action: 'only', sites };
  if (isInclude) return { action: 'include', sites, ...(names.length ? { names } : {}) };
  return null;
}

/** New site choices after a command, given the market's default list. */
export function applySiteCommand(cmd, prefs, defaults) {
  const inc = new Set(prefs.include || []), exc = new Set(prefs.exclude || []), names = new Set(prefs.names || []);
  if (cmd.action === 'reset') return { include: [], exclude: [] };
  if (cmd.action === 'exclude') for (const d of (cmd.sites || [])) { exc.add(d); inc.delete(d); }
  if (cmd.action === 'include') {
    for (const d of (cmd.sites || [])) { exc.delete(d); if (!defaults.includes(d)) inc.add(d); }
    for (const n of (cmd.names || [])) names.add(n);
  }
  if (cmd.action === 'only') { exc.clear(); inc.clear(); names.clear(); for (const d of defaults) if (!(cmd.sites || []).includes(d)) exc.add(d); for (const d of (cmd.sites || [])) if (!defaults.includes(d)) inc.add(d); }
  return { include: [...inc], exclude: [...exc], ...(names.size ? { names: [...names] } : {}) };
}
