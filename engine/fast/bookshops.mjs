// A book's sellers, read straight from the bookshops' own search pages: one plain GET per shop, no model, no search tool.
// Which shops, which pages and how a result row is read: all here.
//
// Why: for a book the seller search through the model's web search came back empty in about 4 of 6 runs (the bookshop search
// often hit its 40 s limit), while the bookshops' own search pages answer in 0.4–2 s with the title, the authors, the publisher
// and the sale price in the HTML. The first row whose title is the requested book (no other words in its title, publisher /
// author as given) is the shop's offer. At most one request per shop per lookup; answers are kept 10 minutes.
//
// Checked from a Korean connection, 2026-12-08 (recheck from the server's IP):
//  · YES24  /Product/Search — allowed for every agent by robots.txt; server-rendered. Without its region cookie
//           (yes24_glbola_redirect, set by the home page) every search redirects to the home page: the cookie is asked for once
//           (kept 6 h), so the first lookup of a process costs YES24 one more request.
//  · Kyobo  search.kyobobook.co.kr/search — allowed (robots: only /api/ is disallowed); server-rendered. Its search matches the
//           title only ("김영사 생각에 관한 생각" finds nothing): it is asked for the printed title, or the title YES24 matched.
//  · Aladin — NOT searched: its robots.txt disallows /search/ for every agent and everything for unnamed ones ("User-agent: *
//           Disallow: /"). The model's web search still covers it.
// robots.txt of each host is read (kept 24 h) and a path it disallows is never asked for.
import { UA, readCapped } from './verify.mjs';

export const BOOKSHOP_MS = 3000, BOOKSHOP_TOTAL_MS = 5000, BOOKSHOP_TTL = 10 * 60e3, ROBOTS_TTL = 24 * 3600e3, COOKIE_TTL = 6 * 3600e3, BOOKSHOP_BYTES = 2e6;
const words = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·' };
const codePoint = (e, m) => { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m; };   // "&#9999999;" stays as it is
const decode = s => { let t = String(s || ''); for (let i = 0; i < 2; i++) t = t.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? codePoint(e, m) : ENT[e.toLowerCase()] ?? m); return t; };
const text = s => decode(String(s || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const price = s => { const n = Number(String(s || '').replace(/[^\d]/g, '')); return Number.isFinite(n) && n >= 100 ? n : null; };
const SOLD_OUT = /품절|절판|판매\s*중지|판매\s*종료|출간\s*예정|예약\s*판매\s*종료/;

// ---- robots.txt ---------------------------------------------------------------------------------------------------------
/** Is `path` (with its query) allowed for an agent with no robots name of its own (the "*" group)? RFC 9309: the longest
 *  matching rule wins, Allow on a tie; "*" matches any run of characters, "$" the end. No "*" group: everything is allowed. */
export function robotsAllows(txt, path) {
  const rules = []; let agents = [], inRules = false;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(), m = /^([\w-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (inRules) { agents = []; inRules = false; } agents.push(v.toLowerCase()); continue; }
    if (k !== 'allow' && k !== 'disallow') continue;
    inRules = true;
    if (agents.includes('*') && v) rules.push({ allow: k === 'allow', v });
  }
  const re = v => { const end = v.endsWith('$'), body = (end ? v.slice(0, -1) : v).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'); return new RegExp('^' + body + (end ? '$' : '')); };
  let best = null;
  for (const r of rules) if (re(r.v).test(path) && (!best || r.v.length > best.v.length || (r.v.length === best.v.length && r.allow))) best = r;
  return !best || best.allow;
}

// ---- reading a result page ----------------------------------------------------------------------------------------------
/** YES24 search results: one row per <li data-goods-no>. Paper books only ([도서] / [외서]), never sold out / out of print. */
export function parseYes24(html) {
  const out = [];
  for (const part of String(html || '').split(/<li\b[^>]*\bdata-goods-no=/i).slice(1)) {
    const id = /^["']?(\d+)/.exec(part)?.[1], kind = /class="gd_res"[^>]*>\s*\[([^\]]*)\]/.exec(part)?.[1] || '';
    const name = /<a\b[^>]*class="gd_name"[^>]*>([\s\S]*?)<\/a>/.exec(part), row = /class="info_row info_price"[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1] || '';
    if (!id || !name || !/^(도서|외서)$/.test(kind.trim())) continue;
    const auth = /class="authPub info_auth"[^>]*>([\s\S]*?)<\/span>/.exec(part)?.[1] || '';
    const p = price(/<strong class="txt_num"[^>]*>\s*<em class="yes_b"[^>]*>([\d,]+)<\/em>/.exec(row)?.[1]);
    out.push({ title: text(name[1]), subtitle: text(/class="gd_nameE"[^>]*>([\s\S]*?)<\/span>/.exec(part)?.[1]),
      features: [...part.matchAll(/class="feature"[^>]*>([^<]*)</g)].map(m => text(m[1])).join(' '),
      author: text(/<a\b[^>]*>([\s\S]*?)<\/a>/.exec(auth)?.[1] || auth.replace(/\s(저|글|지음|역|옮김)[\s/].*$/, '')),
      publisher: text(/class="authPub info_pub"[^>]*>([\s\S]*?)<\/span>/.exec(part)?.[1]),
      price: p, soldOut: SOLD_OUT.test(text(row)) || !p, url: `https://www.yes24.com/product/goods/${id}` });
  }
  return out;
}
/** Kyobo search results: one row per <li class="prod_item">. data-cdtn-code 001 = on sale (002 sold out, 003 out of print,
 *  010 / 011 temporarily sold out, 004 not yet published). Paper books only ([국내도서] / [외국도서]). */
export function parseKyobo(html) {
  const out = [];
  for (const raw of String(html || '').split(/<li class="prod_item"\s*>/).slice(1)) {
    const part = raw.replace(/<!--[\s\S]*?-->/g, ' '), pid = /data-pid="(S\d+)"/.exec(part)?.[1], kind = /class="prod_category"[^>]*>\s*\[([^\]]*)\]/.exec(part)?.[1] || '';
    if (!pid || !/^(국내도서|외국도서)$/.test(kind.trim())) continue;
    const p = price(/<span class="price"\s*>\s*<span class="val"\s*>([\d,]+)<\/span>/.exec(part)?.[1]), state = /data-cdtn-code="(\d+)"/.exec(part)?.[1] || '';
    out.push({ title: text(/data-name="([^"]*)"/.exec(part)?.[1] || /id="cmdtName_[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(part)?.[1]), subtitle: '', features: '',
      author: text(/class="author(?: rep)?"[^>]*>([\s\S]*?)<\/a>/.exec(part)?.[1]), publisher: text(/class="prod_publish"[^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/.exec(part)?.[1]),
      price: p, soldOut: (state && state !== '001') || !p, url: `https://product.kyobobook.co.kr/detail/${pid}` });
  }
  return out;
}

// ---- is this row the requested book? ------------------------------------------------------------------------------------
const EDITION = new Set(['개정판', '개정증보판', '증보판', '전면개정판', '최신판', '신판', '양장', '양장본', '반양장', '무선', '보급판', '리커버', '특별판', '한정판', '특장판', '완전판', '에디션', 'edition', '도서', '책', '국내도서']);
/** The row's own title (without a bracketed note) has no word the request lacks ("생각에 관한 생각 프로젝트", "동물의 생각에 관한
 *  생각", "불편한 편의점 2", "트렌드 코리아 2025" are other books), and every other word of the request is the row's subtitle,
 *  author, publisher or an edition word (the app sends "김영사 생각에 관한 생각"). A publisher / author read off the cover must be
 *  the row's when the row names one. */
// Another format of the same title, named in a bracket note: "불편한 편의점(큰글자도서)" 29,000원 is not the 15,120원 book.
const OTHER_FORMAT = /큰\s*글[자씨]|대활자|점자|오디오|세트|전\s*\d+\s*권|합본|원서|영문판|영어판|미니북|포켓|핸드북|필사|워크북|만화|그래픽\s*노블|요약|해설|굿즈|키트/;
export function bookMatches(row, name, { author = '', publisher = '' } = {}) {
  const notes = [...String(row.title || '').matchAll(/[([{【]([^)\]}】]*)[)\]}】]/g)].map(m => m[1]).join(' ');
  const main = words(String(row.title || '').replace(/[([{【][^)\]}】]*[)\]}】]/g, ' ')), N = new Set(words(name));
  if (!main.length || !main.every(w => N.has(w))) return false;
  const format = OTHER_FORMAT.exec(notes); if (format && !OTHER_FORMAT.test(String(name))) return false;
  const known = new Set([...words(row.title), ...words(row.subtitle), ...words(row.author), ...words(row.publisher), ...words(row.features)]);
  if (![...N].every(w => known.has(w) || EDITION.has(w) || /^\d+판$/.test(w))) return false;
  const agree = (want, have) => { const a = words(want), b = new Set(words(have)); return !a.length || !b.size || a.some(w => b.has(w) || [...b].some(x => x.length >= 2 && w.length >= 2 && (x.includes(w) || w.includes(x)))); };
  return agree(publisher, row.publisher) && agree(author, row.author);
}
/** The first row (the shop's own relevance order) that is the requested book and can be bought: the shop's offer. A plain
 *  edition first: "사피엔스(양장 특별판)" 27,000원 came before "사피엔스" 24,120원 on Kyobo. */
export const firstMatch = (rows, name, hints) => { const ok = rows.filter(r => !r.soldOut && r.price && bookMatches(r, name, hints)); return ok.find(r => !/[([{【]/.test(r.title)) || ok[0] || null; };
const offerOf = (row, seller) => ({ url: row.url, title: [row.title, row.author, row.publisher].filter(Boolean).join(' | ').slice(0, 200), price: row.price, currency: 'KRW', condition: 'new',
  quote: row.price.toLocaleString('en-US') + '원', seller, source: 'bookshop' });

/** The shops, in the order their answers are asked for. */
export const BOOKSHOPS = [
  { host: 'yes24.com', seller: 'YES24', origin: 'https://www.yes24.com', path: q => `/Product/Search?domain=BOOK&query=${encodeURIComponent(q)}&statGbYn=Y`, parse: parseYes24, cookie: 'yes24_glbola_redirect' },
  // Title-only search: the printed title when known, else the title YES24 matched (else the name as sent).
  { host: 'kyobobook.co.kr', seller: '교보문고', origin: 'https://search.kyobobook.co.kr', path: q => `/search?keyword=${encodeURIComponent(q)}&gbCode=TOT&target=total`, parse: parseKyobo, titleOnly: true },
];

/** Search the bookshops for one book: `{ name, title?, author?, publisher? }` → `{ offers, hits, ms, tried }`. Every shop is
 *  asked in parallel (a title-only shop without a title waits for the first shop's match, within the same budget), each shop's
 *  offer is passed to `onShop([offer], host)` as soon as it is read. Korean bookshops only (callers check the market). */
export function createBookshopSearch({ fetchImpl = fetch, env = {}, now = Date.now, shops = BOOKSHOPS } = {}) {
  const cache = new Map(), robots = new Map(), cookies = new Map(), ms = Number(env.BOOKSHOP_MS || BOOKSHOP_MS), total = Number(env.BOOKSHOP_TOTAL_MS || Math.max(ms, BOOKSHOP_TOTAL_MS));
  // Each request: BOOKSHOP_MS (3 s) at most; the whole lookup: BOOKSHOP_TOTAL_MS (5 s). A request is shared by every lookup that
  // needs it (robots.txt, the cookie, a result page), so it is bound to its own timeout only, never to one caller's signal: a
  // caller that gives up (its research is done, its client left) stops waiting for it without cancelling it for the others.
  const get = (url, extra = {}) => fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8', ...extra } });
  const fresh = (m, k, ttl) => { const e = m.get(k); return e && now() - e.at < ttl ? e : null; };
  const remember = (m, k, v) => { if (m.size > 300) m.delete(m.keys().next().value); m.set(k, { at: now(), ...v }); };
  const once = new Map();   // requests in flight (robots.txt, a cookie, a result page): asked once, shared
  const shared = (k, f) => { if (!once.has(k)) once.set(k, f().finally(() => once.delete(k))); return once.get(k); };
  /** A shared request as seen by one caller: its answer, or `fallback` as soon as that caller's own signal ends. */
  const within = (p, signal, fallback = null) => !signal ? p : signal.aborted ? Promise.resolve(fallback) : Promise.race([p, new Promise(r => signal.addEventListener('abort', () => r(fallback), { once: true }))]);
  /** robots.txt of a host: 404 / 410 and other 4xx mean no rules (RFC 9309); an error, a timeout, a 5xx, a 429 or a redirect (not
   *  followed) mean everything is disallowed, asked again after a minute. */
  async function allowed(origin, path) {
    let e = fresh(robots, origin, robots.get(origin)?.ttl ?? ROBOTS_TTL);
    if (!e) e = await shared('robots|' + origin, async () => {
      const r = await get(origin + '/robots.txt').catch(() => null);
      const v = !r || r.status >= 500 || r.status === 429 || (r.status >= 300 && r.status < 400) ? { txt: null, ttl: 60e3 } : r.ok ? { txt: new TextDecoder().decode(await readCapped(r, 500e3)), ttl: ROBOTS_TTL } : { txt: '', ttl: ROBOTS_TTL };
      if (r && !r.ok) r.body?.cancel?.().catch(() => {});
      remember(robots, origin, v); return robots.get(origin);
    });
    return !!e && e.txt !== null && robotsAllows(e.txt, path);
  }
  async function cookieFor(shop) {
    const e = fresh(cookies, shop.host, COOKIE_TTL); if (e) return e.value;
    return shared('cookie|' + shop.host, async () => {
      if (!await allowed(shop.origin, '/')) return '';
      const r = await get(shop.origin + '/').catch(() => null); if (!r) return '';
      r.body?.cancel?.().catch(() => {});
      const all = r.headers.getSetCookie?.() || [r.headers.get('set-cookie') || ''], c = all.map(x => x.split(';')[0].trim()).find(x => x.startsWith(shop.cookie + '='));
      if (c) remember(cookies, shop.host, { value: c });
      return c || '';
    });
  }
  /** One shop's result rows for a query (kept 10 minutes; one request in flight per page), or null when the shop could not be
   *  read (not remembered). The same page serves the price lane and the sellers search that follows it. */
  function rowsFor(shop, query) {
    const key = shop.host + '|' + words(query).join(' '), hit = fresh(cache, key, BOOKSHOP_TTL);
    if (hit) return Promise.resolve(hit.rows);
    return shared('page|' + key, async () => {
      const path = shop.path(query);
      if (!await allowed(shop.origin, path)) return null;
      const cookie = shop.cookie ? await cookieFor(shop) : '';
      if (shop.cookie && !cookie) return null;
      const r = await get(shop.origin + path, cookie ? { cookie } : {});
      if (r.status >= 300 && r.status < 400) { r.body?.cancel?.().catch(() => {}); if (shop.cookie) cookies.delete(shop.host); return null; }   // sent to the home page: the cookie expired
      if (!r.ok || !/html/i.test(r.headers.get('content-type') || 'text/html')) { r.body?.cancel?.().catch(() => {}); return null; }
      const rows = shop.parse(new TextDecoder().decode(await readCapped(r, BOOKSHOP_BYTES))).slice(0, 40);
      remember(cache, key, { rows });
      return rows;
    }).catch(() => null);
  }
  /** One shop: its offer for the book (and the title it matched), or null. */
  const ask = async (shop, query, name, hints, signal) => { const rows = await within(rowsFor(shop, query), signal); if (!rows) return null; const row = firstMatch(rows, name, hints); return { offer: row ? offerOf(row, shop.seller) : null, title: row?.title || '' }; };
  return async function searchBookshops({ name = '', title = '', author = '', publisher = '' } = {}, { signal, onShop, exclude = [] } = {}) {
    const t0 = now(), limit = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(total)]), hints = { author, publisher }, offers = [];
    const list = shops.filter(s => !exclude.some(x => s.host === x || s.host.endsWith('.' + x)));
    if (!words(name).length || !list.length) return { offers, hits: 0, ms: 0, tried: 0 };
    let learned; const first = new Promise(r => { learned = r; });
    // robots.txt (and a cookie) of every shop at once: a shop that waits for another's answer then only asks for its page.
    for (const s of list) void (s.cookie ? cookieFor(s) : allowed(s.origin, '/')).catch(() => {});
    const run = async (shop, i) => {
      // A title-only shop: the printed title, else what the first shop matched (its title), else the name as sent.
      const q = !shop.titleOnly || title ? (shop.titleOnly ? title : name) : (await Promise.race([first, new Promise(r => limit.addEventListener('abort', () => r(''), { once: true }))])) || name;
      const v = limit.aborted ? null : await ask(shop, q, name, hints, limit).catch(() => null);
      if (i === 0) learned(v?.title || '');
      if (v?.offer && !signal?.aborted) { offers.push(v.offer); try { onShop?.([v.offer], shop.host); } catch { /* a listener must never break the search */ } }
    };
    if (!list[0] || list[0].titleOnly) learned('');
    await Promise.all(list.map((s, i) => run(s, i).finally(() => { if (i === 0) learned(''); })));
    return { offers, hits: offers.length, ms: now() - t0, tried: list.length };
  };
}
