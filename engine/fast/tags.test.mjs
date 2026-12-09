// Shelf price tags in the engine (tags.mjs + the lane in index.mjs), with fakes: the server reads the tags in parallel with Lens and
// never delays the name or the first price; the phone's tags correct Lens's name (size / count) before the searches; Lens's text
// query; the packaging's name starts the searches while Lens runs; the result's `tags` summary; the untrusted tag answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFastResearch } from './index.mjs';
import { readTags, createTagRun } from './tags.mjs';
import { researchBody, researchEvents, tagPhase } from '../../server/api-core.mjs';
import { isValidResearchInput, assertResearchEnvelope } from '../../server/research-contract.mjs';

const json = d => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const msg = text => ({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
const answer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
const IMG = 'data:image/jpeg;base64,' + Buffer.alloc(64).toString('base64');
const KEY = 'c'.repeat(64);
const NAME = '오뚜기 진라면 매운맛 120g';
const lensData = (title = NAME + ' 1개') => ({ visual_matches: [0, 1, 2, 3].map(i => ({ title, link: `https://s${i}.invalid/products/${i}`, source: 's' + i })) });
const TAGS = { tags: [
  { text: '오뚜기 진라면 순한맛 120g 5입 3,980원', price: 3980, box: { x: .05, y: .72, w: .25, h: .1 } },
  { text: '오뚜기 진라면 매운맛 120g 5입 판매가 3,980원', price: 3980, unitPrice: 663, box: { x: .36, y: .72, w: .25, h: .1 } },
  { text: '농심 신라면 120g 5입 4,150원', price: 4150, box: { x: .7, y: .72, w: .25, h: .1 } },
] };

/** The outside world with times: Lens (SerpApi), the tag-reading call, the quick searches. */
function world({ lensMs = 120, tagMs = 400, searchMs = 30, lens = lensData(), tagAnswer = TAGS } = {}) {
  const t0 = Date.now(), calls = { lens: [], tags: [], search: [], identify: [] };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://serpapi.com/image')) { await wait(lensMs / 2); return json({ image_id: 'img1' }); }
    if (u.startsWith('https://serpapi.com/search.json')) { calls.lens.push({ at: Date.now() - t0, params: Object.fromEntries(new URL(u).searchParams) }); await wait(lensMs / 2); return json(lens); }
    if (init.method === 'GET' || !init.body) return new Response('nf', { status: 404 });
    const b = JSON.parse(init.body), text = b.input[0].content[0].text;
    if (/shelf price tag/i.test(text)) { calls.tags.push({ at: Date.now() - t0, detail: b.input[0].content[1]?.detail }); await wait(tagMs); return json(msg(typeof tagAnswer === 'string' ? tagAnswer : JSON.stringify(tagAnswer))); }
    if (!b.tools) { calls.identify.push({ at: Date.now() - t0 }); return json(msg(JSON.stringify({ kind: 'product', level: 'type', type: '라면', confidence: .4 }))); }
    const q = text; calls.search.push({ at: Date.now() - t0, q });
    await wait(searchMs);
    const allowed = b.tools[0].filters?.allowed_domains, focus = !allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare';
    const urls = { compare: ['https://search.shopping.naver.com/catalog/11'], open: ['https://shopx.invalid/products/12'], malls: ['https://www.coupang.com/vp/products/13', 'https://www.11st.co.kr/products/14'] }[focus];
    const title = /5입|5개/.test(q) ? '오뚜기 진라면 매운맛 120g 5개' : '오뚜기 진라면 매운맛 120g';
    return json(answer(urls.map((x, i) => ({ title, price: 3450 + i * 10, url: x, seller: 's', quote: (3450 + i * 10).toLocaleString('en-US') + '원' })), urls));
  };
  return { fetchImpl, calls, t0 };
}
async function research(w, body, env = {}) {
  const core = await import(new URL('../../server/agent-research.mjs', import.meta.url).href);
  const { marketFor } = await import(new URL('../../server/markets.mjs', import.meta.url).href);
  const run = createFastResearch({ core: { ...core, marketFor }, fetchImpl: w.fetchImpl, env: { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm', FAST_WAIT_COMPARE_MS: '60', FAST_GRACE_MS: '60', FAST_THIN_WAIT_MS: '60', FAST_RETRY: 'off', FAST_VERIFY: 'off', ...env } });
  const events = [];
  const r = await run({ cutoutDataUrl: IMG, imageDataUrl: IMG, selection: { x: .36, y: .25, width: .25, height: .4 }, locale: 'ko-KR', region: 'KR', byok: { serpApiKey: KEY }, ...body }, { onPhase: e => events.push({ ...e, at: Date.now() - w.t0 }) });
  return { r, events, at: Date.now() - w.t0 };
}

test('web path: the server reads the tags in parallel with Lens; the name and the first price never wait for it', async t => {
  const w = world({ lensMs: 120, tagMs: 400 });
  const { r, events } = await research(w, { tagFrameDataUrl: IMG });
  const name = events.find(e => e.phase === 'researching' && e.candidate), price = events.find(e => e.phase === 'preliminary'), tags = events.find(e => e.phase === 'tags');
  assert.equal(w.calls.tags.length, 1, 'one tag-reading call'); assert.ok(w.calls.tags[0].at < 40, 'started at once: ' + w.calls.tags[0].at); assert.equal(w.calls.tags[0].detail, 'high');
  assert.ok(name.at >= 100 && name.at < 300, 'the name at Lens\'s answer, not after the tags: ' + name.at);
  assert.ok(Math.min(...w.calls.search.map(c => c.at)) < 300, 'the searches start with Lens\'s name');
  assert.ok(tags.at >= 380, 'the tags come when they are read: ' + tags.at);
  assert.ok(name.at < tags.at, 'name before tags');
  if (price) assert.ok(price.at < tags.at, 'the first price does not wait for the tags: ' + price.at + ' < ' + tags.at);
  t.diagnostic(`fakes (Lens 120 ms, tag reader 400 ms): tag call at ${w.calls.tags[0].at} ms, name at ${name.at} ms, first search at ${Math.min(...w.calls.search.map(c => c.at))} ms, first price at ${price?.at ?? '-'} ms, tags at ${tags.at} ms`);
  assert.equal(tags.source, 'server'); assert.equal(tags.tags.length, 3); assert.equal(tags.matched, 1, 'matched to Lens\'s name (매운맛)');
  assert.equal(r.tags.source, 'server'); assert.equal(r.tags.count, 3); assert.equal(r.tags.matched, 1); assert.ok(r.tags.ms >= 380);
  assert.ok(['complete', 'partial'].includes(r.status), r.status);
});

test('tags slower than the whole answer: never waited for beyond a moment after the first price; no tags is no store price', async () => {
  const w = world({ lensMs: 80, tagMs: 3000 });
  const t0 = Date.now(); const { r } = await research(w, { tagFrameDataUrl: IMG }, { TAG_LATE_MS: '50' });
  assert.ok(Date.now() - t0 < 2000, 'the answer did not wait for the tag reader: ' + (Date.now() - t0));
  assert.equal(r.tags.pending, true); assert.equal(r.tags.count, 0); assert.equal(r.tags.matched, -1);
});

test('the phone\'s tags: Lens says 1개, the matched tag prints 5입 -> the name and the searches use 5', async () => {
  const w = world({ lensMs: 100, lens: lensData(NAME + ' 1개') });
  const { r } = await research(w, { tags: TAGS.tags, tagMs: 240, printedLines: ['진라면', '매운맛'] });
  assert.equal(w.calls.tags.length, 0, 'no tag-reading call when the phone read them');
  assert.match(`${r.identity.brand} ${r.identity.model}`, /5개/, 'the tag\'s count wins: ' + r.identity.model);
  assert.ok(w.calls.search.length && w.calls.search.every(c => !/1개/.test(c.q)), 'no search for the single pack');
  assert.equal(r.lens.tag_corrected, true); assert.equal(r.tags.nameCorrected, true);
  assert.equal(r.tags.source, 'device'); assert.equal(r.tags.ms, 240); assert.equal(r.tags.matched, 1);
});

test('Lens\'s text query goes with the search (type=all) only when the app sent one', async () => {
  const w = world();
  await research(w, { lensQ: '오뚜기 진라면 매운맛 120g 5입' });
  assert.equal(w.calls.lens[0].params.q, '오뚜기 진라면 매운맛 120g 5입'); assert.equal(w.calls.lens[0].params.type, 'all');
  const w2 = world(); await research(w2, {});
  assert.equal(w2.calls.lens[0].params.q, undefined); assert.equal(w2.calls.lens[0].params.type, undefined);
  const w3 = world(); await research(w3, { lensQ: '<' }); assert.equal(w3.calls.lens[0].params.q, undefined, 'no letters: no query');
});

test('the packaging names the product: the searches start before Lens answers; Lens agrees -> they are kept', async t => {
  const w = world({ lensMs: 300, lens: lensData('오뚜기 진라면 매운맛') });
  const { r } = await research(w, { printedName: '진라면 매운맛', printedLines: ['진라면 매운맛', '120g'] });
  const first = Math.min(...w.calls.search.map(c => c.at));
  assert.ok(first < 100, 'searched at once with the print: ' + first);
  t.diagnostic(`fakes (Lens 300 ms): first search with the print at ${first} ms (before Lens), name at Lens`);
  assert.equal(r.lens.head_start, 'kept');
  assert.equal(w.calls.search.length, 3, 'one search per focus, none repeated after Lens: ' + w.calls.search.length);
  assert.equal(w.calls.identify.length, 0);
  // Lens names another size: corrected, searched again with Lens's name
  const w2 = world({ lensMs: 200, lens: lensData('오뚜기 진라면 매운맛 120g 5개') });
  const { r: r2 } = await research(w2, { printedName: '진라면 매운맛', printedLines: ['진라면 매운맛'] });
  assert.equal(r2.lens.head_start, 'corrected'); assert.ok(w2.calls.search.some(c => /5개/.test(c.q)));
});

test('the tag reader\'s answer is untrusted; a failure is no tags, never an error', async () => {
  const env = { VLM_BASE_URL: 'http://x', VLM_API_KEY: 'k', VLM_MODEL: 'm' };
  const bad = await readTags(IMG, { env, fetchImpl: async () => json(msg('I cannot see tags')) });
  assert.deepEqual(bad.tags, []);
  const http = await readTags(IMG, { env, fetchImpl: async () => new Response('x', { status: 500 }) }); assert.deepEqual(http.tags, []); assert.equal(http.error, 'http');
  const boom = await readTags(IMG, { env, fetchImpl: async () => { throw Error('net'); } }); assert.deepEqual(boom.tags, []);
  assert.deepEqual((await readTags('', { env, fetchImpl: async () => json({}) })).error, 'off');
  const run = createTagRun({ body: {}, read: () => Promise.reject(Error('x')) }); assert.deepEqual(await run.ready, []);
});

test('gateway contract: the request carries tags / the frame / the query; the tags phase and the result\'s tags are cleaned', () => {
  const base = { imageDataUrl: IMG, cutoutDataUrl: IMG, selection: { x: .1, y: .1, width: .3, height: .3 } };
  assert.equal(isValidResearchInput({ ...base, tags: TAGS.tags, tagMs: 200, lensQ: '진라면' }), true);
  assert.equal(isValidResearchInput({ ...base, tagFrameDataUrl: IMG }), true);
  assert.equal(isValidResearchInput({ ...base, tags: Array(13).fill(TAGS.tags[0]) }), false);
  assert.equal(isValidResearchInput({ ...base, tagFrameDataUrl: 'https://x' }), false);
  assert.equal(isValidResearchInput({ ...base, lensQ: 'x'.repeat(81) }), false);
  const b = researchBody({ ...base, tags: [...TAGS.tags, { text: 'bad' }], tagMs: 210.6, tagFrameDataUrl: IMG, lensQ: ' 진라면 ' });
  assert.equal(b.tags.length, 3); assert.equal(b.tagMs, 211); assert.equal(b.tagFrameDataUrl, undefined, 'the phone read them: no frame'); assert.equal(b.lensQ, '진라면');
  assert.equal(researchBody({ ...base, tagFrameDataUrl: IMG }).tagFrameDataUrl, IMG);
  const seen = []; const ev = researchEvents(e => seen.push(e));
  ev.event({ phase: 'tags', source: 'server', tags: [...TAGS.tags, { text: '<b>', price: 'x' }], matched: 9, ms: 401.2 });
  assert.equal(seen[0].phase, 'tags'); assert.equal(seen[0].tags.length, 3); assert.equal(seen[0].matched, -1, 'an index past the list is no match'); assert.equal(seen[0].ms, 401);
  assert.deepEqual(tagPhase({ source: 'evil', tags: 'x' }).tags, []);
  const t = new Date().toISOString();
  const env = assertResearchEnvelope({ status: 'no_result', candidates: [], offers: [], startedAt: t, completedAt: t, tools: ['x'], tags: { source: 'server', count: 3, ms: 400, list: TAGS.tags, matched: 1, by: 'text', nameCorrected: true, extra: 'drop' } });
  assert.equal(env.tags.matched, 1); assert.equal(env.tags.list.length, 3); assert.equal(env.tags.extra, undefined); assert.equal(env.tags.nameCorrected, true);
  assert.equal(assertResearchEnvelope({ status: 'no_result', candidates: [], offers: [], startedAt: t, completedAt: t, tools: ['x'], tags: { source: 'x' } }).tags, undefined);
});
