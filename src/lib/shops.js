// Seller names people recognise instead of web addresses ("coupang.com" → "쿠팡", "amazon.co.jp" → "Amazon").
// Unknown shops: the site's own name from its address ("shop.example.co.kr" → "Example").
const SHOPS = [
  [/(^|\.)coupang\.com$/, { ko: '쿠팡', en: 'Coupang' }], [/(^|\.)11st\.co\.kr$/, { ko: '11번가', en: '11st' }], [/(^|\.)gmarket\.co\.kr$/, { ko: 'G마켓', en: 'Gmarket' }],
  [/(^|\.)auction\.co\.kr$/, { ko: '옥션', en: 'Auction' }], [/(^|\.)ssg\.com$/, { ko: 'SSG.COM', en: 'SSG.COM' }], [/(^|\.)lotteon\.com$/, { ko: '롯데ON', en: 'Lotte ON' }],
  [/(^|\.)kurly\.com$/, { ko: '컬리', en: 'Kurly' }], [/(^|\.)homeplus\.co\.kr$/, { ko: '홈플러스', en: 'Homeplus' }], [/(^|\.)oliveyoung\.co\.kr$/, { ko: '올리브영', en: 'Olive Young' }],
  [/(^|\.)danawa\.com$/, { ko: '다나와', en: 'Danawa' }], [/(^|\.)enuri\.com$/, { ko: '에누리', en: 'Enuri' }], [/(^|\.)smartstore\.naver\.com$/, { ko: '네이버 스마트스토어', en: 'Naver Smartstore' }],
  [/(^|\.)naver\.com$/, { ko: '네이버쇼핑', en: 'Naver Shopping' }], [/(^|\.)e-himart\.co\.kr$/, { ko: '하이마트', en: 'Himart' }], [/(^|\.)emart\.com$/, { ko: '이마트', en: 'Emart' }],
  [/(^|\.)musinsa\.com$/, { ko: '무신사', en: 'Musinsa' }], [/(^|\.)lge\.co\.kr$/, { ko: 'LG전자', en: 'LG Electronics' }], [/(^|\.)samsung\.com$/, { ko: '삼성닷컴', en: 'Samsung' }],
  [/(^|\.)ohou\.se$/, { ko: '오늘의집', en: 'Ohouse' }], [/(^|\.)29cm\.co\.kr$/, { ko: '29CM', en: '29CM' }], [/(^|\.)wconcept\.co\.kr$/, { ko: 'W컨셉', en: 'W Concept' }],
  [/(^|\.)kream\.co\.kr$/, { ko: 'KREAM', en: 'KREAM' }], [/(^|\.)hmall\.com$/, { ko: '현대Hmall', en: 'Hyundai Hmall' }], [/(^|\.)gsshop\.com$/, { ko: 'GS샵', en: 'GS Shop' }],
  [/(^|\.)cjonstyle\.com$/, { ko: 'CJ온스타일', en: 'CJ OnStyle' }], [/(^|\.)interpark\.com$/, { ko: '인터파크', en: 'Interpark' }], [/(^|\.)tmon\.co\.kr$/, { ko: '티몬', en: 'TMON' }],
  [/(^|\.)wemakeprice\.com$/, { ko: '위메프', en: 'WeMakePrice' }], [/(^|\.)lotteimall\.com$/, { ko: '롯데아이몰', en: 'Lotte iMall' }], [/(^|\.)a-bly\.com$/, { ko: '에이블리', en: 'Ably' }],
  [/(^|\.)apple\.com$/, { ko: 'Apple', en: 'Apple' }], [/(^|\.)amazon\.[a-z.]+$/, { ko: 'Amazon', en: 'Amazon' }], [/(^|\.)walmart\.[a-z.]+$/, { ko: 'Walmart', en: 'Walmart' }],
  [/(^|\.)target\.com$/, { ko: 'Target', en: 'Target' }], [/(^|\.)bestbuy\.[a-z.]+$/, { ko: 'Best Buy', en: 'Best Buy' }], [/(^|\.)costco\.[a-z.]+$/, { ko: '코스트코', en: 'Costco' }],
  [/(^|\.)kroger\.com$/, { ko: 'Kroger', en: 'Kroger' }], [/(^|\.)cvs\.com$/, { ko: 'CVS', en: 'CVS' }], [/(^|\.)walgreens\.com$/, { ko: 'Walgreens', en: 'Walgreens' }],
  [/(^|\.)jd\.com$/, { ko: '징동 JD', en: 'JD.com', zh: '京东' }], [/(^|\.)tmall\.com$/, { ko: '티몰', en: 'Tmall', zh: '天猫' }], [/(^|\.)taobao\.com$/, { ko: '타오바오', en: 'Taobao', zh: '淘宝' }],
  [/(^|\.)pinduoduo\.com$/, { ko: '핀둬둬', en: 'Pinduoduo', zh: '拼多多' }], [/(^|\.)suning\.com$/, { ko: '쑤닝', en: 'Suning', zh: '苏宁' }], [/(^|\.)smzdm\.com$/, { ko: '什么值得买', en: 'SMZDM', zh: '什么值得买' }],
  [/(^|\.)rakuten\.co\.jp$/, { ko: '라쿠텐', en: 'Rakuten', zh: '乐天' }], [/(^|\.)yodobashi\.com$/, { ko: '요도바시', en: 'Yodobashi' }], [/(^|\.)biccamera\.com$/, { ko: '빅카메라', en: 'Bic Camera' }],
  [/(^|\.)kakaku\.com$/, { ko: '가카쿠닷컴', en: 'Kakaku.com' }], [/(^|\.)argos\.co\.uk$/, { ko: 'Argos', en: 'Argos' }], [/(^|\.)tesco\.com$/, { ko: 'Tesco', en: 'Tesco' }],
  [/(^|\.)currys\.co\.uk$/, { ko: 'Currys', en: 'Currys' }], [/(^|\.)mediamarkt\.[a-z.]+$/, { ko: 'MediaMarkt', en: 'MediaMarkt' }], [/(^|\.)idealo\.[a-z.]+$/, { ko: 'idealo', en: 'idealo' }],
];
const SUFFIX = /\.(co|or|ne|go|ac|com|net|org)\.[a-z]{2}$|\.[a-z]{2,}$/;
export function shopName(merchant, lang = 'en') {
  const host = String(merchant || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  for (const [re, n] of SHOPS) if (re.test(host)) return n[lang] || n.en;
  const core = host.replace(SUFFIX, '').split('.').pop() || host;
  return core ? core.charAt(0).toUpperCase() + core.slice(1) : host;
}
export const ordinal = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const COMPARE = /(^|\.)(danawa\.com|enuri\.com|naver\.com|kakaku\.com|idealo\.[a-z.]+|smzdm\.com|pricespy\.[a-z.]+|pricerunner\.com|geizhals\.de|manmanbuy\.com|redflagdeals\.com|staticice\.com\.au)$/;
/** The shop that sells it (the seller a comparison site shows, else the page's shop), and the comparison site it came through. */
export function sellerOf(offer, lang = 'en') {
  const host = String(offer?.merchant || '').toLowerCase().replace(/^www\./, '');
  const seller = String(offer?.seller || '').trim();
  const name = seller ? (/\./.test(seller) ? shopName(seller, lang) : seller) : shopName(host, lang);
  const via = COMPARE.test(host) && name !== shopName(host, lang) ? shopName(host, lang) : '';
  return { name, via };
}

export const isComparisonSite = merchant => COMPARE.test(String(merchant || '').toLowerCase().replace(/^www\./, ''));
