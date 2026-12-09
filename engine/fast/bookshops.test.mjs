import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseYes24, parseKyobo, bookMatches, firstMatch, robotsAllows, createBookshopSearch, BOOKSHOPS } from './bookshops.mjs';

const fixture = f => readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8');
const html = body => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

test('YES24 rows: title, author, publisher, sale price, product URL; eBook and out-of-print rows are not offers', () => {
  const rows = parseYes24(fixture('yes24-search.html'));
  assert.deepEqual(rows.map(r => [r.title, r.author, r.publisher, r.price, r.soldOut]), [
    ['생각에 관한 생각 프로젝트', '마이클 루이스', '김영사', 16650, false],
    ['생각에 관한 생각', '대니얼 카너먼', '김영사', 26820, false],
    ['생각에 관한 생각', '대니얼 카너먼', '김영사', 22000, true],
  ], 'the [eBook] row is skipped, the 절판 row is marked');
  assert.equal(rows[1].url, 'https://www.yes24.com/product/goods/59580017');
  assert.equal(rows[1].subtitle, '우리의 행동을 지배하는 생각의 반란'); assert.match(rows[1].features, /양장/);
  const m = firstMatch(rows, '김영사 생각에 관한 생각');
  assert.deepEqual([m.title, m.price], ['생각에 관한 생각', 26820], 'not the "…프로젝트" book, not the out-of-print copy');
});

test('Kyobo rows: on sale (cdtn 001) paper books only; a plain edition before a special one', () => {
  const rows = parseKyobo(fixture('kyobo-search.html'));
  assert.deepEqual(rows.map(r => [r.title, r.price, r.soldOut]), [['사피엔스(양장 특별판)', 27000, false], ['사피엔스', 22000, true], ['사피엔스', 24120, false]]);
  assert.equal(rows[0].author, '유발 하라리'); assert.equal(rows[0].publisher, '김영사');
  const m = firstMatch(rows, '김영사 사피엔스');
  assert.deepEqual([m.price, m.url], [24120, 'https://product.kyobobook.co.kr/detail/S000000000004'], 'the plain on-sale edition, not the special one or the out-of-print one');
  assert.equal(firstMatch(rows.filter(r => r.title !== '사피엔스'), '사피엔스').price, 27000, 'a special edition when it is the only one');
});

test('title match: other books sharing words are not the book; publisher / author words of the row are fine', () => {
  const row = (title, author = '', publisher = '', subtitle = '') => ({ title, author, publisher, subtitle, features: '' });
  assert.ok(bookMatches(row('생각에 관한 생각', '대니얼 카너먼', '김영사'), '김영사 생각에 관한 생각'));
  assert.ok(bookMatches(row('생각에 관한 생각', '대니얼 카너먼', '김영사'), '생각에 관한 생각 대니얼 카너먼 양장'));
  for (const [t, n] of [['동물의 생각에 관한 생각', '생각에 관한 생각'], ['생각에 관한 생각 프로젝트', '김영사 생각에 관한 생각'], ['불편한 편의점 2', '불편한 편의점'], ['트렌드 코리아 2025', '트렌드 코리아 2026'], ['사피엔스', '사피엔스 그래픽노블']]) assert.ok(!bookMatches(row(t, 'x', '김영사'), n), `${t} ≠ ${n}`);
  assert.ok(!bookMatches(row('데미안', '헤르만 헤세', '문학동네'), '민음사 데미안'), 'another publisher\'s edition');
  assert.ok(!bookMatches(row('불편한 편의점(큰글자도서)', '김호연', '나무옆의자'), '불편한 편의점'), 'large print is another product');
  assert.ok(bookMatches(row('불편한 편의점(벚꽃 에디션)', '김호연', '나무옆의자'), '불편한 편의점'), 'a cover edition is the book');
  assert.ok(bookMatches(row('불편한 편의점(큰글자도서)', '김호연', '나무옆의자'), '불편한 편의점 큰글자도서'), 'unless asked for');
  assert.ok(!bookMatches(row('데미안', '헤르만 헤세', '문학동네'), '데미안', { publisher: '민음사' }), 'the publisher read off the cover decides');
  assert.ok(bookMatches(row('생각에 관한 생각', '대니얼 카너먼', '김영사'), '생각에 관한 생각', { author: '다니엘 카너먼', publisher: '김영사' }), 'an author spelled differently still shares a name');
});

test('robots.txt: the "*" group decides, the longest rule wins; the search paths used are allowed, Aladin\'s would not be', () => {
  // Excerpts of the live files (2026-12-08).
  const yes24 = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /member/\nDisallow: /goods/\nDisallow: /Product/Base/\nDisallow: /searchCenter/searchResult.aspx\nDisallow: /searchcorner/\n\nUser-agent: AhrefsBot\nDisallow: /\n';
  const kyobo = 'User-agent: *\nDisallow: /api/\nAllow: /\n';
  const aladin = 'User-agent: Claude-User\nUser-agent: Perplexity-User\nAllow: /\nDisallow: /search/\nCrawl-delay: 3\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /\n';
  const [y, k] = BOOKSHOPS, q = '생각에 관한 생각';
  assert.ok(robotsAllows(yes24, y.path(q))); assert.ok(robotsAllows(yes24, '/'));
  assert.ok(!robotsAllows(yes24, '/goods/1')); assert.ok(!robotsAllows(yes24, '/a.pdf')); assert.ok(robotsAllows(yes24, '/a.pdf?x=1'));
  assert.ok(robotsAllows(kyobo, k.path(q))); assert.ok(!robotsAllows(kyobo, '/api/search'));
  assert.ok(!robotsAllows(aladin, '/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=x'), 'Aladin: disallowed for "*" (and /search/ for every named agent)');
  assert.ok(robotsAllows('User-agent: *\nDisallow: /p\nAllow: /p/ok\n', '/p/ok/1')); assert.ok(robotsAllows('', '/anything'));
});

/** A fake network: robots.txt, YES24's home (its cookie), both search pages. Records every request. */
function shopNet({ robots = {}, slow = 0, yes24 = fixture('yes24-search.html'), kyobo = fixture('kyobo-search.html'), cookie = true } = {}) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url); asked.push({ url, cookie: init.headers?.cookie || '' });
    if (slow) await new Promise((r, j) => { const t = setTimeout(r, slow); init.signal?.addEventListener('abort', () => { clearTimeout(t); j(init.signal.reason); }); });
    if (u.pathname === '/robots.txt') return new Response(robots[u.hostname] ?? 'User-agent: *\nDisallow: /api/\n', { status: 200 });
    if (u.hostname === 'www.yes24.com' && u.pathname === '/') return new Response(null, { status: 302, headers: cookie ? { location: '/Main/default.aspx', 'set-cookie': 'yes24_glbola_redirect=validationcheck=true|nation_id=south; path=/; secure' } : { location: '/Main/default.aspx' } });
    if (u.hostname === 'www.yes24.com') return init.headers?.cookie?.startsWith('yes24_glbola_redirect=') ? html(yes24) : new Response(null, { status: 302, headers: { location: '/Main/default.aspx' } });
    if (u.hostname === 'search.kyobobook.co.kr') return html(kyobo);
    return new Response('', { status: 404 });
  };
  return { asked, fetchImpl };
}

test('bookshop search: robots.txt and YES24\'s cookie once, then one request per shop; Kyobo asked for the title YES24 matched; 10-minute cache', async () => {
  let t = 1000; const net = shopNet(), search = createBookshopSearch({ fetchImpl: net.fetchImpl, now: () => t });
  const got = [];
  const r = await search({ name: '김영사 생각에 관한 생각' }, { onShop: (list, host) => got.push(host + ':' + list[0].price) });
  assert.deepEqual(r.offers.map(o => [o.seller, o.price, o.title]), [['YES24', 26820, '생각에 관한 생각 | 대니얼 카너먼 | 김영사']], 'the Kyobo fixture lists another book');
  assert.deepEqual(got, ['yes24.com:26820']);
  assert.equal(r.offers[0].source, 'bookshop'); assert.equal(r.offers[0].quote, '26,820원'); assert.equal(r.offers[0].url, 'https://www.yes24.com/product/goods/59580017');
  const paths = net.asked.map(a => new URL(a.url).host + new URL(a.url).pathname);
  assert.deepEqual(paths.filter(p => p.startsWith('www.yes24')), ['www.yes24.com/robots.txt', 'www.yes24.com/', 'www.yes24.com/Product/Search']);
  assert.deepEqual(paths.filter(p => p.startsWith('search.kyobo')), ['search.kyobobook.co.kr/robots.txt', 'search.kyobobook.co.kr/search']);
  const kyoboQuery = new URL(net.asked.find(a => a.url.includes('kyobobook.co.kr/search')).url).searchParams.get('keyword');
  assert.equal(kyoboQuery, '생각에 관한 생각', 'Kyobo searches titles only: the title YES24 matched, not "김영사 …"');
  assert.match(net.asked.find(a => a.url.includes('/Product/Search')).cookie, /^yes24_glbola_redirect=/);

  net.asked.length = 0; t += 60e3;
  await search({ name: '김영사 생각에 관한 생각' });
  assert.equal(net.asked.length, 0, 'the same book within 10 minutes: no request');
  t += 10 * 60e3;
  await search({ name: '김영사 생각에 관한 생각' });
  assert.deepEqual(net.asked.map(a => new URL(a.url).pathname), ['/Product/Search', '/search'], 'warm: exactly one request per shop');
});

test('bookshop search: a disallowed path is never asked for; a printed title goes to Kyobo at once; a turned-off shop stays off', async () => {
  const net = shopNet({ robots: { 'www.yes24.com': 'User-agent: *\nDisallow: /Product/Search\n' } }), search = createBookshopSearch({ fetchImpl: net.fetchImpl });
  const r = await search({ name: '김영사 사피엔스', title: '사피엔스' });
  assert.ok(!net.asked.some(a => a.url.includes('/Product/Search')), 'robots.txt disallows it: not fetched');
  assert.deepEqual(r.offers.map(o => [o.seller, o.price]), [['교보문고', 24120]]);
  assert.equal(new URL(net.asked.find(a => a.url.includes('kyobobook.co.kr/search')).url).searchParams.get('keyword'), '사피엔스');
  const net2 = shopNet(), s2 = createBookshopSearch({ fetchImpl: net2.fetchImpl });
  await s2({ name: '사피엔스', title: '사피엔스' }, { exclude: ['kyobobook.co.kr'] });
  assert.ok(!net2.asked.some(a => a.url.includes('kyobobook')), 'the shopper turned Kyobo off');
  const net3 = shopNet({ cookie: false }), s3 = createBookshopSearch({ fetchImpl: net3.fetchImpl });
  assert.equal((await s3({ name: '김영사 생각에 관한 생각' })).offers.length, 0);
  assert.ok(!net3.asked.some(a => a.url.includes('/Product/Search')), 'no region cookie: YES24 would only redirect, not asked');
});

test('bookshop search: shops that never answer cost at most the budget; an unreachable robots.txt disallows for a minute', async () => {
  let t = 1000; const net = shopNet({ slow: 10000 }), search = createBookshopSearch({ fetchImpl: net.fetchImpl, now: () => t, env: { BOOKSHOP_MS: '150', BOOKSHOP_TOTAL_MS: '400' } });
  const t0 = Date.now(), r = await search({ name: '김영사 생각에 관한 생각' });
  assert.ok(Date.now() - t0 < 900, 'took ' + (Date.now() - t0)); assert.equal(r.offers.length, 0);
  assert.equal(net.asked.filter(a => a.url.endsWith('/robots.txt')).length, 2, 'robots.txt of each shop asked once (the early look and the search share it)');
  net.asked.length = 0; await search({ name: '김영사 생각에 관한 생각' });
  assert.equal(net.asked.length, 0, 'robots.txt did not answer: nothing is asked for a minute');
  t += 61e3; await search({ name: '김영사 생각에 관한 생각' });
  assert.ok(net.asked.some(a => a.url.endsWith('/robots.txt')), 'then robots.txt is asked again');
});

test('review: a lookup that gives up does not cancel the shared request for another; robots.txt 302 / 429 disallow; a bad entity breaks nothing', async () => {
  const net = shopNet({ slow: 150 }), search = createBookshopSearch({ fetchImpl: net.fetchImpl });
  const quit = new AbortController(), t0 = Date.now();
  const a = search({ name: '김영사 생각에 관한 생각' }, { signal: quit.signal }), b = search({ name: '김영사 생각에 관한 생각' });
  setTimeout(() => quit.abort(), 50);
  const ra = await a; assert.ok(Date.now() - t0 < 400, 'the lookup that gave up returns at once'); assert.equal(ra.offers.length, 0);
  const rb = await b; assert.deepEqual(rb.offers.map(o => o.price), [26820], 'the other lookup still gets the shared pages');
  assert.equal(net.asked.filter(x => x.url.includes('/Product/Search')).length, 1, 'still one request for the page');
  for (const status of [302, 429]) {
    const asked = [], s = createBookshopSearch({ fetchImpl: async (url, init) => { asked.push(url); return url.endsWith('/robots.txt') ? new Response(null, { status, headers: { location: '/x' } }) : shopNet().fetchImpl(url, init); } });
    assert.equal((await s({ name: '사피엔스', title: '사피엔스' })).offers.length, 0, `robots.txt ${status}`);
    assert.ok(!asked.some(u => /\/search\?|\/Product\/Search/.test(u)), `robots.txt ${status}: no search page asked for`);
  }
  const bad = fixture('yes24-search.html').replace('생각에 관한 생각 프로젝트', '생각에 관한 생각 프로젝트 &#9999999; &#x110000;');
  const rows = parseYes24(bad); assert.equal(rows.length, 3); assert.match(rows[0].title, /&#9999999;/);
});
