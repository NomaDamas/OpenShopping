import test from 'node:test';
import assert from 'node:assert/strict';
import { agentResearch, researchCache, reuseMatches, reuseKey, consensusIdentity, parseAgentOutput, runAgent, buildAgentPrompt, summarizeListings, quickName } from './agent-research.mjs';
import { assertResearchEnvelope } from './research-contract.mjs';

const img = 'data:image/png;base64,AAAA';
const body = { imageContext: { cutoutDataUrl: img, fullFrameDataUrl: img } };
const ident = (o = {}) => ({ brand: 'Nintendo', model: 'Switch OLED', brandAliases: ['닌텐도'], modelAliases: ['스위치 OLED'], category: 'game console', confidence: .95, evidence: [], ...o });
const out = (o = {}) => ({ kind: 'product', level: 'exact', identity: ident(), type: { name: '게임기', attributes: [] }, commodity: { name: '', unit: '', region: '' }, offers: [], notes: '', ...o });
const agent = (o = {}) => async () => out(o);
const offer = (url, price, title = '닌텐도 스위치 OLED 화이트') => ({ url, title, price, currency: 'KRW', condition: 'new', quote: price + '원' });
const run = (fns, extra = {}) => { let n = 0; return agentResearch(body, { agents: fns.length, graceMs: 30, runAgent: () => fns[n++](), ...extra }); };

test('parses the three levels and drops malformed offers', () => {
  const r = parseAgentOutput('x {"kind":"product","level":"commodity","commodity":{"name":"대파","unit":"단","region":"서울"},"offers":[{"url":"https://a.kr/p/1","title":"t","price":3000},{"url":"u","title":"bad","price":-1}]} y');
  assert.equal(r.level, 'commodity'); assert.equal(r.commodity.unit, '단'); assert.equal(r.offers.length, 1);
  assert.equal(parseAgentOutput('{"level":"zzz","commodity":{"unit":"lightyear"}}').commodity.unit, '');
});
test('prompt describes all tiers, forbids site: operators, treats pages as untrusted, and carries the typed model', () => {
  const p = buildAgentPrompt('focus', 'AirPods Pro 2');
  for (const re of [/"exact"/, /"type"/, /"commodity"/, /never site: operators/, /untrusted/, /AirPods Pro 2/, /Do NOT look for a model/]) assert.match(p, re);
});
test('differently worded identities for one product cluster and merge aliases', () => {
  const id = consensusIdentity([{ identity: ident({ model: 'Nintendo Switch (OLED model) White' }) }, { identity: ident({ model: 'Nintendo Switch – OLED Model White set', modelAliases: ['닌텐도 스위치 OLED 화이트'] }) }, { identity: ident({ model: 'Switch Lite' }) }]);
  assert.equal(id.votes, 2); assert.ok(id.modelAliases.includes('닌텐도 스위치 OLED 화이트')); assert.ok(!id.modelAliases.some(a => /lite/i.test(a)));
});

test('tier 1: agents that agree on a known model give a contract-valid exact price, outliers dropped', async () => {
  const r = await run([agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://www.b.co.kr/p/2', 452000)] }), agent({ offers: [offer('https://c.co.kr/p/3', 312000)] })]);
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assertResearchEnvelope(r); assert.equal(r.offers.find(o => o.id === r.lowest).price, 446310); assert.ok(r.offers.every(o => o.price > 400000));
});
test('tier 1 falls back to a rough estimate instead of claiming an uncorroborated model price', async () => {
  const r = await run([agent({ offers: [offer('https://a.co.kr/p/1', 446310), offer('https://b.co.kr/p/2', 300000), offer('https://c.co.kr/p/3', 520000)] }), agent({ offers: [] }), agent({ offers: [] })]);
  assert.equal(r.pricingMode, 'type_estimate'); assert.equal(r.status, 'partial'); assertResearchEnvelope(r);
});
test('tier 2: unknown model -> average of comparable listings, range, and a request for the model name', async () => {
  const L = (n, p) => offer(`https://shop${n}.co.kr/p/${n}`, p, '무선 이어버드 ' + n);
  const unknown = o => agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: '무선 이어버드', attributes: [] }, offers: o });
  const r = await run([unknown([L(1, 100000), L(2, 120000), L(3, 140000)]), unknown([L(4, 160000), L(5, 99000)]), unknown([L(6, 900000)])]);
  assert.equal(r.pricingMode, 'type_estimate'); assert.equal(r.status, 'partial'); assertResearchEnvelope(r);
  assert.equal(r.candidates[0].name, '무선 이어버드'); assert.equal(r.followup.reason, 'exact_model_not_visible');
  assert.equal(r.estimate.sampleCount, r.offers.length); assert.ok(r.offers.every(o => o.price < 500000), 'outlier 900000 trimmed');
  assert.equal(r.estimate.mean, Math.round(r.offers.reduce((a, o) => a + o.price, 0) / r.offers.length));
  assert.ok(r.estimate.min <= r.estimate.median && r.estimate.median <= r.estimate.max);
});
test('tier 2 with too few listings asks for the model instead of guessing', async () => {
  const unknown = agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: '무선 이어버드', attributes: [] }, offers: [offer('https://a.co.kr/p/1', 100000, '이어버드')] });
  const r = await run([unknown, unknown]);
  assert.equal(r.status, 'followup_required'); assert.deepEqual(r.offers, []); assertResearchEnvelope(r);
});
test('tier 3: food gets a unit market price directly, no model needed', async () => {
  const food = o => agent({ level: 'commodity', identity: ident({ brand: '', model: '', confidence: .2 }), type: { name: '대파', attributes: [] }, commodity: { name: '대파', unit: 'kg', region: '전국' }, offers: o });
  const L = (n, p) => offer(`https://mart${n}.co.kr/p/${n}`, p, '대파 1kg');
  const r = await run([food([L(1, 4500), L(2, 5200)]), food([L(3, 4800), L(4, 5000)]), food([L(5, 15000)])]);
  assert.equal(r.pricingMode, 'market_unit'); assert.equal(r.status, 'complete'); assertResearchEnvelope(r);
  assert.equal(r.estimate.unit, 'kg'); assert.equal(r.estimate.region, '전국'); assert.equal(r.candidates[0].name, '대파');
  assert.match(r.estimate.observedAt, /^\d{4}-\d{2}-\d{2}$/); assert.ok(r.offers.every(o => o.unit === 'kg' && o.price < 10000));
});
test('uncited-looking junk links are dropped (cart/login/search pages, http, private hosts)', async () => {
  const bad = ['http://a.co.kr/p/1', 'https://10.0.0.1/p/1', 'https://www.google.com/search?q=x', 'https://a.co.kr/cart', 'https://b.co.kr/'];
  const r = await run([agent({ level: 'type', offers: bad.map((u, i) => offer(u, 100000 + i, '이어버드')) })]);
  assert.equal(r.offers.length, 0);
});
test('a person returns no search; all agents failing is research_unavailable', async () => {
  const p = await run([agent({ kind: 'person' }), agent({ kind: 'person' })]);
  assert.equal(p.candidates[0].category, 'person');
  const f = await run([async () => { throw Error('x'); }, async () => { throw Error('y'); }]);
  assert.equal(f.status, 'research_unavailable'); assertResearchEnvelope(f);
});
test('two agreeing agents settle early and the slow third is cancelled', async () => {
  let cancelled = false; const t = Date.now(); let n = 0;
  const fns = [agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://b.co.kr/p/2', 450000)] }),
    () => new Promise((_, rej) => { /* signal passed below */ })];
  const r = await agentResearch(body, { agents: 3, graceMs: 60000, runAgent: (f, i, o) => { const k = n++; return k < 2 ? fns[k]() : new Promise((_, rej) => o.signal.addEventListener('abort', () => { cancelled = true; rej(Error('aborted')); }, { once: true })); } });
  assert.equal(r.status, 'complete'); assert.ok(Date.now() - t < 2000); assert.equal(cancelled, true);
});
test('the typed model name reaches the agents', async () => {
  let hint; await run([async () => out()], { runAgent: (f, i, o) => { hint = o.modelHint; return Promise.resolve(out()); } }).catch(() => {});
  const r = await agentResearch({ ...body, modelHint: 'AirPods Pro 2' }, { agents: 1, graceMs: 5, runAgent: (f, i, o) => { hint = o.modelHint; return Promise.resolve(out()); } });
  assert.equal(hint, 'AirPods Pro 2'); assert.ok(r);
});
test('the label read (name as printed, original script) reaches the agents and their prompt', async () => {
  let got; const r = await agentResearch({ ...body, labelText: '김영사 생각에 관한 생각' }, { agents: 1, graceMs: 5, runAgent: (f, i, o) => { got = o.labelText; return Promise.resolve(out()); } });
  assert.equal(got, '김영사 생각에 관한 생각'); assert.ok(r);
  const p = buildAgentPrompt('f', '', 'English', 3, '', undefined, false, '김영사 생각에 관한 생각');
  assert.match(p, /printed on it is "김영사 생각에 관한 생각"/); assert.match(p, /never translated or romanized/);
  assert.ok(!buildAgentPrompt('f', '', 'English').includes('its label was read'));
  await agentResearch({ ...body, modelHint: '사피엔스', labelText: '김영사 생각에 관한 생각' }, { agents: 1, graceMs: 5, runAgent: (f, i, o) => { got = o.labelText; return Promise.resolve(out()); } });
  assert.equal(got, '', 'a typed name replaces the label');
});
test('summarizeListings trims outliers and needs enough samples', async () => {
  const rows = [100, 110, 120, 130, 5000].map((p, i) => ({ title: 't', url: 'https://a.kr/' + i, merchant: 'a.kr', price: p, currency: 'KRW', evidence: ['e'] }));
  const s = await summarizeListings(rows); assert.equal(s.rows.length, 4); assert.equal(s.mean, 115);
  assert.equal(await summarizeListings(rows.slice(0, 2)), null);
});
test('runAgent sends both images with the hosted web_search tool', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = { url, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: '{"kind":"product","level":"exact","identity":{"brand":"B","model":"M"},"offers":[]}' }] }] }) }; };
  const r = await runAgent('f', [img, img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl });
  assert.equal(sent.url, 'https://p.example/v1/responses'); assert.deepEqual(sent.body.tools, [{ type: 'web_search', search_context_size: 'low' }]);
  assert.equal(sent.body.input[0].content.filter(c => c.type === 'input_image').length, 2); assert.equal(r.identity.brand, 'B');
});

test('the chosen language reaches the agents and the follow-up text', async () => {
  assert.match(buildAgentPrompt('f', '', 'Korean'), /in Korean/); assert.match(buildAgentPrompt('f', '', 'English'), /in English/);
  let lang; const unknown = o => agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: 'earbuds', attributes: [] }, offers: o });
  const r = await agentResearch({ ...body, locale: 'ko-KR' }, { agents: 1, graceMs: 5, runAgent: (f, i, o) => { lang = o.language; return unknown([offer('https://a.co.kr/p/1', 100000, 'x')])(); } });
  assert.equal(lang, 'Korean'); assert.match(r.followup.prompt, /모델명/);
  const en = await agentResearch({ ...body, locale: 'en-US' }, { agents: 1, graceMs: 5, runAgent: (f, i, o) => { lang = o.language; return unknown([offer('https://a.co.kr/p/1', 100000, 'x')])(); } });
  assert.equal(lang, 'English'); assert.match(en.followup.prompt, /model name/i);
});

test('speed defaults: low search context and a small search budget are sent with every agent call', async () => {
  let sent; const fetchImpl = async (u, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ output: [] }) }; };
  await runAgent('f', [img, img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl });
  assert.equal(sent.tools[0].search_context_size, 'low'); assert.match(sent.input[0].content[0].text, /at most 3 searches/);
  await runAgent('f', [img, img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm', HOWMUCH_AGENT_CONTEXT: 'high', HOWMUCH_AGENT_BUDGET: '5', HOWMUCH_AGENT_EFFORT: 'low' }, fetchImpl });
  assert.equal(sent.tools[0].search_context_size, 'high'); assert.match(sent.input[0].content[0].text, /at most 5 searches/); assert.deepEqual(sent.reasoning, { effort: 'low' });
});
test('the object name is announced right away, before the slow price research finishes', async () => {
  const events = []; let release;
  const slow = () => new Promise(res => { release = res; });
  const p = agentResearch(body, { agents: 1, graceMs: 5, onPhase: e => events.push(e), quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }), runAgent: slow });
  await new Promise(r => setTimeout(r, 30));
  assert.ok(events.some(e => e.candidate?.name === 'Nintendo Switch OLED'), 'name shown while research is still running');
  release(out({ offers: [offer('https://a.co.kr/p/1', 446310)] })); await p;
});
test('quickName reads the picture without web search and understands a person', async () => {
  let sent; const mk = text => async (u, init) => { sent = { u, body: JSON.parse(init.body) }; return { ok: true, json: async () => ({ choices: [{ message: { content: text } }] }) }; };
  const env = { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' };
  assert.deepEqual(await quickName([img], { env, fetchImpl: mk('{"kind":"product","name":"AirPods Pro"}') }), { kind: 'product', name: 'AirPods Pro' });
  assert.ok(sent.u.endsWith('/chat/completions')); assert.ok(!sent.body.tools, 'no search tool in the fast call');
  assert.deepEqual(await quickName([img], { env, fetchImpl: mk('{"kind":"person"}') }), { kind: 'person' });
  assert.equal(await quickName([img], { env, fetchImpl: async () => ({ ok: false }) }), null);
  assert.equal(await quickName([img], { env: {} }), null);
});

const sse = events => { const text = events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''); const bytes = new TextEncoder().encode(text);
  // split mid-event on purpose: a real network chunk boundary can fall anywhere
  const half = Math.floor(bytes.length / 2); return { ok: true, headers: { get: () => 'text/event-stream' }, body: new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, half)); c.enqueue(bytes.slice(half)); c.close(); } }) }; };
test('streaming: the agent\'s real searches, pages and sources are reported while it works, then the final answer is parsed', async () => {
  const final = { output: [{ type: 'message', content: [{ type: 'output_text', text: '{"kind":"product","level":"exact","identity":{"brand":"Nintendo","model":"Switch OLED"},"offers":[]}' }] }] };
  const fetchImpl = async (u, init) => { assert.equal(JSON.parse(init.body).stream, true);
    return sse([{ type: 'response.output_item.added', item: { type: 'web_search_call', action: { type: 'search', query: 'Switch OLED 최저가' } } },
      { type: 'response.output_item.done', item: { type: 'web_search_call', action: { type: 'search', query: 'Switch OLED 최저가' } } },
      { type: 'response.output_item.added', item: { type: 'web_search_call', action: { type: 'open_page', url: 'https://www.enuri.com/x/1' } } },
      { type: 'response.output_text.annotation.added', annotation: { url: 'https://prod.danawa.com/info/?pcode=1' } },
      { type: 'response.completed', response: final }]); };
  const steps = []; const r = await runAgent('f', [img, img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl, onStep: s => steps.push(s) });
  assert.deepEqual(steps, [{ kind: 'search', text: 'Switch OLED 최저가' }, { kind: 'open', text: 'enuri.com' }, { kind: 'cite', text: 'prod.danawa.com' }], 'deduplicated, hostnames only');
  assert.equal(r.identity.brand, 'Nintendo');
});
test('without a step listener (or with streaming off) the plain JSON response is used', async () => {
  let sent; const fetchImpl = async (u, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ output: [] }) }; };
  await runAgent('f', [img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl }); assert.equal(sent.stream, undefined);
  await runAgent('f', [img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm', HOWMUCH_AGENT_STREAM: '0' }, fetchImpl, onStep() {} }); assert.equal(sent.stream, undefined);
  await assert.rejects(runAgent('f', [img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'm' }, fetchImpl: async () => sse([{ type: 'response.created' }]), onStep() {} }), /agent_stream_incomplete/);
});
test('research reports progress: object identified, each agent finishing, the comparison', async () => {
  const phases = [];
  const runs = [agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://b.co.kr/p/2', 450000)] })]; let n = 0;
  await agentResearch(body, { agents: 2, graceMs: 20, onPhase: e => phases.push(e), quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }),
    runAgent: (f, i, o) => { o.onStep({ kind: 'search', text: 'q' + n }); return runs[n++](); } });
  const steps = phases.filter(e => e.phase === 'progress').map(e => e.step);
  assert.ok(steps.some(s => s.kind === 'identified' && s.text === 'Nintendo Switch OLED'));
  assert.equal(steps.filter(s => s.kind === 'search').length, 2); assert.equal(steps.filter(s => s.kind === 'agentDone').length >= 2, true);
  assert.ok(steps.some(s => s.kind === 'compare' && s.n === 2)); assert.ok(steps.filter(s => s.kind === 'search').every(s => Number.isInteger(s.agent)));
});

test('preliminary price: the first agent\'s rough median is reported before the final answer', async () => {
  const phases = []; let n = 0;
  const fns = [agent({ offers: [offer('https://a.co.kr/p/1', 440000), offer('https://a.co.kr/p/2', 450000), offer('https://a.co.kr/p/3', 460000)] }), async () => { await new Promise(r => setTimeout(r, 60)); return out({ offers: [offer('https://b.co.kr/p/9', 455000)] }); }];
  await agentResearch(body, { agents: 2, graceMs: 200, onPhase: e => phases.push(e), quickName: async () => null, runAgent: () => fns[n++]() });
  const p = phases.find(e => e.phase === 'preliminary'); assert.ok(p, 'preliminary event'); assert.equal(p.price, 450000); assert.equal(p.count, 3);
});

const KR = { market: 'KR|KRW' };
const seedSwitch = (env, extra = {}) => agentResearch({ ...body, ...extra }, { env, agents: 2, graceMs: 30, quickName: async () => null, runAgent: (() => { let n = 0; const f = [agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://b.co.kr/p/2', 450000)] })]; return () => f[n++](); })() });
test('reuse: the same product verified recently shows at once with its age, and the research refreshes it', async () => {
  researchCache.clear(); const env = { HOWMUCH_CACHE_TTL_MS: '60000' };
  const first = await seedSwitch(env); assert.equal(first.status, 'complete');
  // The refresh finds a new price: the reused answer is shown first, the refreshed one is the answer.
  const phases = []; let n = 0; const f = [agent({ offers: [offer('https://a.co.kr/p/1', 429000)] }), agent({ offers: [offer('https://b.co.kr/p/2', 431000)] })];
  const fresh = await agentResearch(body, { env, agents: 2, graceMs: 30, onPhase: e => phases.push(e), quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED white' }), runAgent: async () => { await new Promise(r => setTimeout(r, 20)); return f[n++](); } });
  const shown = phases.find(e => e.phase === 'reused');
  assert.ok(shown, 'the reused answer is streamed'); assert.equal(shown.result.offers.find(o => o.id === shown.result.lowest).price, 446310);
  assert.ok(shown.result.reuse.ageSec >= 0 && !Number.isNaN(Date.parse(shown.result.reuse.checkedAt))); assertResearchEnvelope(shown.result);
  assert.ok(phases.some(e => e.step?.kind === 'cache'));
  assert.equal(n, 2, 'the research ran again'); assert.equal(fresh.reuse, undefined); assert.equal(fresh.offers.find(o => o.id === fresh.lowest).price, 429000, 'the refresh replaces it');
  // The refresh finds nothing usable: the reused answer stands, with its age, and is not stored again as new.
  const stale = await agentResearch(body, { env, agents: 2, graceMs: 30, quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }), runAgent: async () => { await new Promise(r => setTimeout(r, 20)); return out({ offers: [] }); } });
  assert.equal(stale.status, 'complete'); assert.ok(stale.reuse, 'labelled as reused'); assert.equal(stale.offers.find(o => o.id === stale.lowest).price, 429000);
  // Another model is never reused.
  const miss = await agentResearch(body, { env, agents: 2, graceMs: 30, quickName: async () => ({ kind: 'product', name: 'Nintendo Switch Lite' }), runAgent: (() => { let k = 0; const g = [agent({ offers: [] }), agent({ offers: [] })]; return () => g[k++](); })() });
  assert.notEqual(miss.status, 'complete'); researchCache.clear();
});

test('reuse: never in another country, never a type-level estimate, never older than the window, never for another typed name', async () => {
  researchCache.clear(); const env = { HOWMUCH_CACHE_TTL_MS: '60000' };
  await seedSwitch(env);
  assert.ok(researchCache.find(['Nintendo Switch OLED'], env, KR));
  assert.equal(researchCache.find(['Nintendo Switch OLED'], env, { market: 'JP|JPY' }), null, 'another country');
  assert.equal(researchCache.find(['Nintendo Switch OLED'], env, { market: 'KR|USD' }), null, 'another currency');
  // A JP search of the same product finds nothing and streams no reused answer.
  const phases = []; await agentResearch({ ...body, region: 'JP' }, { env, agents: 2, graceMs: 30, onPhase: e => phases.push(e), quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }), runAgent: (() => { let k = 0; const g = [agent({ offers: [] }), agent({ offers: [] })]; return () => g[k++](); })() });
  assert.ok(!phases.some(e => e.phase === 'reused'));
  // A type-level estimate is never stored (so never shown as an exact price).
  researchCache.clear();
  const toy = agent({ level: 'type', identity: ident({ model: '', confidence: .3 }), offers: [offer('https://a.co.kr/p/1', 30000, '게임기'), offer('https://b.co.kr/p/2', 32000, '게임기'), offer('https://c.co.kr/p/3', 35000, '게임기')] });
  const est = await run([toy, toy], { env }); assert.equal(est.pricingMode, 'type_estimate');
  researchCache.put({ ...est, identity: { brand: 'Nintendo', model: 'Switch OLED' } }, env, KR);
  assert.equal(researchCache.find(['Nintendo Switch OLED'], env, KR), null, 'type estimates are never stored');
  // Older than the window: gone.
  await seedSwitch(env); assert.ok(researchCache.find(['Nintendo Switch OLED'], env, KR));
  assert.equal(researchCache.find(['Nintendo Switch OLED'], { HOWMUCH_CACHE_TTL_MS: '0' }, KR), null, 'window 0: off');
  const realNow = Date.now; Date.now = () => realNow() + 61000;
  try { assert.equal(researchCache.find(['Nintendo Switch OLED'], env, KR), null, 'expired'); } finally { Date.now = realNow; }
  // A typed name that names another product: only that name is looked up, so the picture's name never brings the cached one.
  await seedSwitch(env);
  const typed = []; await agentResearch({ ...body, modelHint: 'Nintendo Switch Lite' }, { env, agents: 2, graceMs: 30, onPhase: e => typed.push(e), quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }), runAgent: (() => { let k = 0; const g = [agent({ offers: [] }), agent({ offers: [] })]; return () => g[k++](); })() });
  assert.ok(!typed.some(e => e.phase === 'reused'), 'a different typed name never reuses');
  const same = []; await agentResearch({ ...body, modelHint: 'nintendo switch oled' }, { env, agents: 2, graceMs: 30, onPhase: e => same.push(e), quickName: async () => null, runAgent: (() => { let k = 0; const g = [agent({ offers: [] }), agent({ offers: [] })]; return () => g[k++](); })() });
  assert.ok(same.some(e => e.phase === 'reused'), 'the same typed name does');
  researchCache.clear();
});

test('reuse: the phone\'s printed lines find it before any model answers; sibling models and other sizes never match', async () => {
  researchCache.clear(); const env = { HOWMUCH_CACHE_TTL_MS: '60000' };
  const seeded = await seedSwitch(env), first0 = () => structuredClone(seeded);
  const phases = []; let named = false;
  const p = agentResearch({ ...body, printedLines: ['Nintendo', 'Switch OLED', '닌텐도 정품'] }, { env, agents: 2, graceMs: 30, onPhase: e => phases.push(e), quickName: () => new Promise(r => setTimeout(() => { named = true; r(null); }, 40)),
    runAgent: async () => { await new Promise(r => setTimeout(r, 60)); return out({ offers: [] }); } });
  await new Promise(r => setTimeout(r, 5));
  assert.ok(phases.some(e => e.phase === 'reused') && !named, 'shown before the picture is named');
  assert.ok((await p).reuse);
  // Matching rules. A name must name the product and nothing more; printed lines may carry other text, but no sibling or other size.
  assert.equal(reuseMatches('nintendo oled switch', ['Nintendo Switch OLED white']), true);
  assert.equal(reuseMatches('nintendo switch', ['Nintendo Switch OLED']), false, 'a name naming more is another product');
  assert.equal(reuseMatches('15 apple iphone pro', ['Apple iPhone 15 Pro Max']), false, 'Pro Max is not the Pro');
  assert.equal(reuseMatches('15 apple iphone pro', { lines: ['Apple', 'iPhone 15 Pro Max'] }), false);
  assert.equal(reuseMatches('15 apple iphone', { lines: ['iPhone 15 Plus', 'Apple'] }), false);
  assert.equal(reuseMatches('990 pro samsung', { lines: ['SAMSUNG', '990 PRO', '2TB'] }), false, 'a size the key does not name');
  assert.equal(reuseMatches('1tb 990 pro samsung', { lines: ['SAMSUNG', '990 PRO', 'NVMe M.2 SSD', '1TB'] }), true);
  assert.equal(reuseMatches('1tb 990 pro samsung', { lines: ['Samsung 990 PRO 2 TB'] }), false);
  assert.equal(reuseMatches('galaxy s24 samsung', { lines: ['Samsung Galaxy S24 5G'] }), true, '5G is no size');
  assert.equal(reuseMatches('nintendo oled switch', { lines: ['Nintendo', '정품 인증', '게임기', '어댑터 포함', '본체 1대', 'Switch OLED'] }), false, 'words far apart on the label (maybe a neighbour\'s) do not count');
  assert.equal(reuseMatches('nintendo oled switch', { lines: ['Nintendo', 'Switch OLED'] }), true);
  assert.equal(reuseMatches('switch', ['Nintendo Switch']), false, 'a one-word key never matches');
  // A size is one word however it is spaced or written; a decimal stays one number.
  const key = model => reuseKey({ identity: { brand: 'Coca-Cola', model } });
  assert.equal(reuseMatches(key('Zero 500 ml'), ['Coca-Cola Zero 500ml']), true); assert.equal(reuseMatches(key('Zero 500ml'), ['Coca-Cola Zero 500 ml']), true);
  assert.equal(reuseMatches(key('Zero 1.5 L'), { lines: ['코카콜라', 'Coca-Cola Zero', '1.5L', '당류 0g'] }), true, '0g is a nutrition claim, not a size');
  assert.equal(reuseMatches(key('Zero 1.5 L'), { lines: ['Coca-Cola Zero', '500ml'] }), false);
  assert.equal(reuseMatches(key('Zero 1.5L'), ['Coca-Cola Zero 5L']), false);
  // The most specific cached product wins.
  researchCache.clear(); const KRW = { market: 'KR|KRW' };
  researchCache.put({ ...first0(), identity: { brand: 'Nintendo', model: 'Switch' } }, env, KRW); researchCache.put({ ...first0(), identity: { brand: 'Nintendo', model: 'Switch OLED' } }, env, KRW);
  assert.equal(researchCache.find({ lines: ['Nintendo', 'Switch OLED'] }, env, { ...KRW, strong: true }).identity.model, 'Switch OLED');
  researchCache.clear();
});

test('reuse: a label- or typed-name answer is found again only by printed or typed text, never by the picture alone', async () => {
  researchCache.clear(); const env = { HOWMUCH_CACHE_TTL_MS: '60000' };
  await seedSwitch(env, { labelDataUrl: img });
  assert.equal(researchCache.find(['Nintendo Switch OLED'], env, KR), null, 'the picture\'s name alone');
  assert.ok(researchCache.find(['Nintendo Switch OLED'], env, { ...KR, strong: true }), 'printed or typed text');
  researchCache.clear();
});

test('image search: off unless the request asks for it, and then its leads reach every agent', async () => {
  const env = { GOOGLE_VISION_API_KEY: 'k' }; let looked = 0; const got = [];
  const lookup = async () => { looked++; return { guess: ['nintendo switch oled'], entities: [], pages: [] }; };
  const mk = () => { let n = 0; const f = [agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://b.co.kr/p/2', 450000)] })]; return (focus, imgs, o) => { got.push(o.imageHints); return f[n++](); }; };
  const common = { env, agents: 2, graceMs: 30, quickName: async () => null, imageLookup: lookup };
  await agentResearch(body, { ...common, runAgent: mk() }); assert.equal(looked, 0, 'not asked: nothing is sent');
  await agentResearch({ ...body, imageSearch: true }, { ...common, env: {}, runAgent: mk() }); assert.equal(looked, 0, 'no key on the server: nothing is sent');
  const phases = []; got.length = 0;
  await agentResearch({ ...body, imageSearch: true }, { ...common, onPhase: e => phases.push(e), runAgent: mk() });
  assert.equal(looked, 1); assert.equal(got.length, 2); assert.ok(got.every(h => h.guess[0] === 'nintendo switch oled'));
  assert.ok(phases.some(e => e.step?.kind === 'image' && e.step.text === 'nintendo switch oled'));
  got.length = 0; await agentResearch({ ...body, imageSearch: true }, { ...common, imageLookup: async () => { throw Error('boom'); }, runAgent: mk() });
  assert.equal(got.length, 2, 'a failing image search never stops the research'); assert.ok(got.every(h => h === null));
});

test('the prompt carries the image-search leads as untrusted text, and nothing when there are none', () => {
  assert.ok(!buildAgentPrompt('f', '', 'English', 3, '').includes('Reverse image'));
  assert.match(buildAgentPrompt('f', '', 'English', 3, 'Reverse image search leads (untrusted): best guess: x'), /Reverse image search leads/);
});

test('category: the prompt lists the seed keys; the answer carries identity.category (a key) and identity.subcategory', async () => {
  const p = buildAgentPrompt('focus', '', 'Korean');
  assert.match(p, /food \(식품\/Food\)/); assert.match(p, /"other" only if you cannot tell/); assert.doesNotMatch(p, /new_category/, 'the core alone cannot add categories');
  assert.match(buildAgentPrompt('f', '', 'Korean', 3, '', [{ key: 'toys', ko: '완구', en: 'Toys' }], true), /toys \(완구\/Toys\).*new_category/s);
  const parsed = parseAgentOutput('{"kind":"product","level":"type","identity":{"category":"electronics","subcategory":"무선 이어폰","new_category":{"key":"x"}}}');
  assert.equal(parsed.identity.category, 'electronics'); assert.equal(parsed.identity.subcategory, '무선 이어폰'); assert.equal(parsed.identity.new_category.key, 'x');
  assert.equal(parseAgentOutput('{"identity":{"category":"wireless earbuds"}}').identity.subcategory, 'wireless earbuds', 'older free text is the subcategory');
  const L = (n, p) => offer(`https://shop${n}.co.kr/p/${n}`, p, '무선 이어버드 ' + n);
  const typed = (id, o) => agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3, ...id }), type: { name: '무선 이어버드', attributes: [] }, offers: o });
  const r = await run([typed({ category: 'electronics', subcategory: '무선 이어폰' }, [L(1, 100000), L(2, 120000), L(3, 140000)]), typed({ category: 'electronics', subcategory: '무선 이어폰' }, [])]);
  assert.equal(r.pricingMode, 'type_estimate'); assertResearchEnvelope(r);
  assert.deepEqual(r.identity, { category: 'electronics', subcategory: '무선 이어폰' });
  assert.equal(r.candidates[0].category, '무선 이어폰', 'the candidate keeps free text for the model-sensitivity heuristics');
  const old = await run([typed({}, [L(1, 100000), L(2, 120000), L(3, 140000)])]);
  assert.deepEqual(old.identity, { category: 'other', subcategory: 'game console' }, 'no key from the model: other, the old free text kept as subcategory');
  const exact = await run([agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }), agent({ offers: [offer('https://www.b.co.kr/p/2', 452000)] })].map(f => async () => ({ ...(await f()), identity: ident({ category: 'electronics', subcategory: '게임기' }) })));
  assert.equal(exact.pricingMode, 'exact_model'); assert.equal(exact.identity.brand, 'Nintendo'); assert.equal(exact.identity.category, 'electronics'); assertResearchEnvelope(exact);
  const p2 = await run([agent({ kind: 'person' }), agent({ kind: 'person' })]); assert.equal(p2.identity, undefined, 'a person gets no category');
});
test('category: a hosted resolver decides the key once per answer and sees a proposed new category', async () => {
  const calls = [];
  const resolveCategory = (a, who) => { calls.push([a, who]); return 'toys'; };
  const L = (n, p) => offer(`https://shop${n}.co.kr/p/${n}`, p, '블록 ' + n);
  const toy = o => agent({ level: 'type', identity: ident({ brand: 'LEGO', model: '', confidence: .3, category: 'other', subcategory: '블록 장난감', new_category: { key: 'toys', ko: '완구', en: 'Toys', zh: '玩具' } }), type: { name: '블록', attributes: [] }, offers: o });
  let prompt = '';
  const r = await run([toy([L(1, 30000), L(2, 32000), L(3, 35000)]), toy([])], { resolveCategory, categories: () => [{ key: 'food', ko: '식품', en: 'Food' }, { key: 'toys', ko: '완구', en: 'Toys' }],
    runAgent: async (f, i, o) => { prompt = buildAgentPrompt(f, '', o.language, 3, '', o.categories, o.openCategories); return toy([L(1, 30000), L(2, 32000), L(3, 35000)])(); } });
  assert.equal(calls.length, 1); assert.equal(calls[0][0].new_category.key, 'toys'); assert.equal(calls[0][1].brand, 'LEGO');
  assert.equal(r.identity.category, 'toys'); assert.match(prompt, /toys \(완구\/Toys\)/); assert.match(prompt, /new_category/);
});

test('apparel/eyewear: requires label or modelHint for exact_model, survives 4 visual evidences, and never poisons cache', async () => {
  researchCache.clear();
  const specs = { brand: 'Ray-Ban', model: 'RB2140', brandAliases: ['레이밴'], modelAliases: ['웨이페어러 RB2140'], category: 'eyewear', subcategory: 'sunglasses', confidence: .95, evidence: ['Ray-Ban logo on temple', 'RB2140 printed inside arm'] };
  const mk = (id = specs) => [
    agent({ identity: id, type: { name: '선글라스', attributes: [] }, offers: [offer('https://a.co.kr/p/1', 189000, 'Ray-Ban RB2140 웨이페어러'), offer('https://b.co.kr/p/2', 195000, 'Ray-Ban RB2140'), offer('https://c.co.kr/p/3', 201000, 'Ray-Ban RB2140')] }),
    agent({ identity: id, type: { name: '선글라스', attributes: [] }, offers: [offer('https://d.co.kr/p/4', 192000, 'Ray-Ban RB2140 선글라스')] }),
  ];
  const withoutLabel = await run(mk());
  assert.equal(withoutLabel.pricingMode, 'type_estimate', 'eyewear without label or modelHint stays rough estimate');
  let n = 0; const f1 = mk();
  const withLabel = await agentResearch({ ...body, labelDataUrl: img }, { agents: 2, graceMs: 30, quickName: async () => null, runAgent: () => f1[n++]() });
  assert.equal(withLabel.status, 'complete'); assert.equal(withLabel.pricingMode, 'exact_model'); assertResearchEnvelope(withLabel);
  assert.equal(withLabel.offers.find(o => o.id === withLabel.lowest).price, 189000);
  assert.equal(researchCache.find(['Ray-Ban RB2140'], { HOWMUCH_CACHE_TTL_MS: '60000' }, { market: 'KR|KRW' }), null, 'a label-gated result is never found by the picture\'s name alone');
  // Even when agents already filled 4 visual evidence strings without the model code, modelHint is kept at index 0.
  const fourEv = { ...specs, evidence: ['black frame', 'wayfarer shape', 'dark green lenses', 'silver rivets'] };
  n = 0; const f2 = mk(fourEv);
  const withHint = await agentResearch({ ...body, modelHint: 'Ray-Ban RB2140' }, { agents: 2, graceMs: 30, quickName: async () => null, runAgent: () => f2[n++]() });
  assert.equal(withHint.status, 'complete'); assert.equal(withHint.pricingMode, 'exact_model'); assertResearchEnvelope(withHint);
  researchCache.clear();
});

test('sites.exclude drops matching domains, subdomains, trailing-dot hosts, and bypasses cache', async () => {
  researchCache.clear(); const env = { HOWMUCH_CACHE_TTL_MS: '60000' };
  // Seed cache with coupang included
  let n = 0;
  const seed = [agent({ offers: [offer('https://www.coupang.com/vp/products/1', 440000)] }), agent({ offers: [offer('https://b.co.kr/p/2', 445000)] })];
  await agentResearch(body, { env, agents: 2, graceMs: 30, quickName: async () => null, runAgent: () => seed[n++]() });
  const phases = []; n = 0;
  const fns = [
    agent({ offers: [offer('https://www.coupang.com/vp/products/1', 399000), offer('https://m.coupang.com./vp/products/2', 401000), offer('https://a.co.kr/p/1', 446310)] }),
    async () => { await new Promise(r => setTimeout(r, 40)); return out({ offers: [offer('https://www.b.co.kr/p/2', 452000)] }); },
  ];
  const r = await agentResearch({ ...body, sites: { exclude: ['coupang.com'] } }, { env, agents: 2, graceMs: 200, quickName: async () => ({ kind: 'product', name: 'Nintendo Switch OLED' }), onPhase: e => phases.push(e), runAgent: () => fns[n++]() });
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assert.ok(r.offers.every(o => !o.url.includes('coupang.com')), 'excluded domain never appears in final offers');
  assert.equal(r.offers.find(o => o.id === r.lowest).price, 446310);
  const prelim = phases.find(e => e.phase === 'preliminary');
  assert.equal(prelim?.price, 446310, 'preliminary price ignores excluded domains');
  researchCache.clear();
});

test('sold-out listings are excluded from lowest price and exact corroboration, while 품절임박 stays in stock', async () => {
  researchCache.clear();
  const parsed = parseAgentOutput('{"kind":"product","level":"exact","identity":{"brand":"Nintendo","model":"Switch OLED"},"offers":[{"url":"https://a.co.kr/p/1","title":"닌텐도 스위치 OLED","price":290000,"availability":"OUT_OF_STOCK"}]}');
  assert.equal(parsed.offers[0].availability, 'sold_out');
  const r = await run([
    agent({ offers: [{ ...offer('https://sold.co.kr/p/1', 290000), availability: 'sold_out' }, offer('https://sold2.co.kr/p/2', 295000, '닌텐도 스위치 OLED [품절]'), offer('https://a.co.kr/p/1', 446310, '닌텐도 스위치 OLED 품절임박')] }),
    agent({ offers: [offer('https://b.co.kr/p/2', 452000)] }),
  ]);
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assert.equal(r.offers.find(o => o.id === r.lowest).price, 446310, 'sold-out cheap listings do not win lowest; 품절임박 kept');
  assert.ok(r.offers.every(o => o.availability === 'in_stock'));
  // When Agent 2's only corroborating offer is sold_out (or quote says 품절), exact_model must NOT be corroborated.
  const uncorroborated = await run([
    agent({ offers: [offer('https://a.co.kr/p/1', 446310)] }),
    agent({ offers: [{ ...offer('https://b.co.kr/p/2', 450000), quote: '현재 일시품절' }] }),
  ]);
  assert.notEqual(uncorroborated.pricingMode, 'exact_model');
  researchCache.clear();
});

test('global markets: market-neutral prompt, cross-country extraRegions, overseas toggle, and agentic store names', async () => {
  const { marketFor, extraMarketsFrom, marketFoci, sitesFrom } = await import('./markets.mjs');
  const jp = marketFor({ region: 'JP' });
  const p = buildAgentPrompt('focus', '', 'English', 3, '', undefined, false, '', [], jp);
  assert.match(p, /Japan/); assert.match(p, /JPY/); assert.doesNotMatch(p, /Prefer Korean shops/);
  const sg = marketFor({ region: 'SG' });
  assert.equal(sg.region, 'SG'); assert.equal(sg.currency, 'SGD');
  const extras = extraMarketsFrom({ region: 'KR', extraRegions: ['KR', 'JP', 'US'] }, marketFor({ region: 'KR' }));
  assert.deepEqual(extras.map(m => m.region), ['JP', 'US']);
  const sites = sitesFrom({ sites: { include: ['temu.com'], names: ['오늘의집', 'IKEA'] } });
  const foci = marketFoci(marketFor({ region: 'KR' }), sites, { extraMarkets: extras, overseas: true });
  assert.equal(foci.length, 6, '3 core + everything the shopper turned on (2 countries + overseas): the owner keeps up to 3 extra countries');
  assert.equal(marketFoci(marketFor({ region: 'KR' }), sites, { extraMarkets: extras, overseas: true, specialists: ['used', 'recommend'] }).length, 6, 'automatic specialists only fill what is left of 3 + 2');
  assert.equal(marketFoci(marketFor({ region: 'KR' }), sites, { specialists: ['used', 'recommend', 'ingredients'] }).length, 5, 'automatic specialists alone: at most 2');
  assert.ok(foci.some(f => /Cross-country check in Japan/.test(f)));
  assert.ok(foci.every(f => f.includes('오늘의집') && f.includes('IKEA')));
  const overFoci = marketFoci(marketFor({ region: 'KR' }), sites, { overseas: true });
  assert.ok(overFoci.some(f => /Temu, AliExpress, Shein/.test(f)));
});

test('delivered price: shipping fee is parsed and included so free shipping beats low item + high shipping', async () => {
  researchCache.clear();
  const parsed = parseAgentOutput('{"kind":"product","level":"exact","identity":{"brand":"Nintendo","model":"Switch OLED"},"offers":[{"url":"https://a.co.kr/p/1","title":"닌텐도 스위치 OLED","price":12000,"shipping":3500},{"url":"https://b.co.kr/p/2","title":"닌텐도 스위치 OLED","price":14500,"shipping":0}]}');
  assert.equal(parsed.offers[0].shipping, 3500); assert.equal(parsed.offers[1].shipping, 0);
  const r = await run([
    agent({ offers: [{ ...offer('https://a.co.kr/p/1', 12000), shipping: 3500 }, { ...offer('https://b.co.kr/p/2', 14500), shipping: 0 }] }),
    agent({ offers: [{ ...offer('https://c.co.kr/p/3', 14800), shipping: 0 }] }),
  ]);
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assert.equal(r.representative.basis, 'delivered');
  assert.equal(r.offers.find(o => o.id === r.lowest).url, 'https://b.co.kr/p/2', '14500 free shipping beats 12000 + 3500');
  researchCache.clear();
});

test('agentic site commands avoid product-question false positives and GPS handles major border cities', async () => {
  const { parseSiteCommand, applySiteCommand } = await import('../src/lib/site-commands.js');
  const { regionFromCoords } = await import('../src/lib/unit-prefs.js');
  assert.deepEqual(parseSiteCommand('테무도 검색해줘', ['coupang.com']), { action: 'include', sites: ['temu.com'] });
  assert.deepEqual(parseSiteCommand('코스트코 코리아도 검색해줘', ['coupang.com']), { action: 'include', sites: ['costco.co.kr'] });
  const custom = parseSiteCommand('오늘의집도 검색해줘', ['coupang.com']);
  assert.deepEqual(custom, { action: 'include', sites: [], names: ['오늘의집'] });
  assert.deepEqual(applySiteCommand(custom, { include: [], exclude: [] }, ['coupang.com']).names, ['오늘의집']);
  for (const q of ['설탕 포함됐어?', '성분도 봐줘', '이것도 찾아줘', 'does this include sugar', 'add this to compare']) {
    assert.equal(parseSiteCommand(q, ['coupang.com']), null, 'normal question must not hijack ask: ' + q);
  }
  assert.equal(regionFromCoords(37.5665, 126.9780), 'KR');
  assert.equal(regionFromCoords(35.6762, 139.6503), 'JP');
  assert.equal(regionFromCoords(33.5902, 130.4017), 'JP'); // Fukuoka
  assert.equal(regionFromCoords(43.6532, -79.3832), 'CA'); // Toronto
  assert.equal(regionFromCoords(53.3498, -6.2603), 'EU');  // Dublin
  assert.equal(regionFromCoords(21.3069, -157.8583), 'US'); // Hawaii
  assert.equal(regionFromCoords(37.7749, -122.4194), 'US');
  // shipping boolean must not coerce to 0/1
  const parsed = parseAgentOutput('{"kind":"product","level":"exact","identity":{"brand":"Nintendo","model":"Switch OLED"},"offers":[{"url":"https://a.co.kr/p/1","title":"닌텐도 스위치 OLED","price":12000,"shipping":false}]}');
  assert.equal(parsed.offers[0].shipping, undefined);
});

test('unified 3-core + dynamic specialists: spawns light-model specialist on intent/question and caps total at 5', async () => {
  researchCache.clear();
  const { detectSpecialists } = await import('./markets.mjs');
  assert.deepEqual(detectSpecialists({ question: '무설탕 성분 좋은 거 추천해줘' }), ['ingredients', 'recommend']);
  assert.deepEqual(detectSpecialists({ question: '당근 중고 시세 얼마야?' }), ['used']);
  const calls = [];
  const r = await agentResearch({ ...body, question: '성분 좋은 거 추천해줘', localStoreBeta: true, locationHint: 'Seoul' }, {
    graceMs: 80, quickName: async () => null,
    runAgent: async (focus, imgs, opts) => {
      calls.push({ focus, light: Boolean(opts.useLightModel), timeoutMs: opts.timeoutMs });
      return out({ offers: [offer(`https://shop${calls.length}.co.kr/p/${calls.length}`, 446000 + calls.length * 1000)] });
    },
  });
  assert.equal(r.status, 'complete');
  assert.equal(calls.length, 5, '3 core + max 2 specialists cap');
  assert.deepEqual(calls.map(c => c.light), [false, false, false, true, true], 'core 3 use main model, specialists use light model');
  assert.ok(calls.slice(3).every(c => c.timeoutMs === 20000));
  researchCache.clear();
});

test('3-layer verification gates: citation grounding, open_page priority, accessory cut, and GPS localStoreBeta', async () => {
  researchCache.clear();
  // Gate 1 (citation grounding) + Gate 2 (pageVerified priority) + Gate 3 (accessory cut)
  const r = await run([
    agent({
      citedUrls: ['https://verified1.co.kr/p/1', 'https://snippet.co.kr/p/2'],
      openedUrls: ['https://verified1.co.kr/p/1'],
      offers: [
        offer('https://hallucinated.co.kr/p/9', 410000),                                      // dropped by Gate 1 (uncited)
        offer('https://verified1.co.kr/p/acc', 12000, '닌텐도 스위치 OLED 보호 케이스'),      // dropped by Gate 3 (accessory)
        offer('https://snippet.co.kr/p/2', 430000),                                           // snippet-only
        offer('https://verified1.co.kr/p/1', 446000),                                         // page-verified
      ],
    }),
    agent({
      citedUrls: ['https://verified2.co.kr/p/3', 'https://snippet2.co.kr/p/4'],
      openedUrls: ['https://verified2.co.kr/p/3'],
      offers: [
        offer('https://snippet2.co.kr/p/4', 432000),                                          // snippet-only
        offer('https://verified2.co.kr/p/3', 450000),                                         // page-verified
      ],
    }),
  ]);
  assert.equal(r.status, 'complete'); assert.equal(r.pricingMode, 'exact_model');
  assert.ok(r.offers.every(o => !o.url.includes('hallucinated.co.kr')), 'Gate 1 drops uncited URL');
  assert.ok(r.offers.every(o => !o.title.includes('케이스')), 'Gate 3 drops accessory listing');
  assert.equal(r.offers.find(o => o.id === r.lowest).url, 'https://verified1.co.kr/p/1', 'Gate 2 prefers page-verified offers over snippet-only');

  // Aside patterns: human-like pivot prompt, 1x TimeoutError retry, light model for quickName, GPS localStoreBeta default off
  const p = buildAgentPrompt('focus', '', 'Korean', 3);
  assert.match(p, /human shopper/i); assert.match(p, /do NOT settle for that snippet/i);
  let tries = 0;
  const fetchImpl = async () => {
    tries++;
    if (tries === 1) { const e = Error('timed out'); e.name = 'TimeoutError'; throw e; }
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: '{"kind":"product","level":"exact","identity":{"brand":"B","model":"M"},"offers":[]}' }] }] }) };
  };
  const retried = await runAgent('f', [img, img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'main-m', HOWMUCH_LIGHT_MODEL: 'light-m' }, fetchImpl });
  assert.equal(tries, 2); assert.equal(retried.identity.brand, 'B');
  let qModel = '';
  await quickName([img], { env: { VLM_API_KEY: 'k', VLM_BASE_URL: 'https://p.example/v1', VLM_MODEL: 'main-m', HOWMUCH_LIGHT_MODEL: 'light-m' }, fetchImpl: async (u, init) => { qModel = JSON.parse(init.body).model; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"kind":"product","name":"Test"}' } }] }) }; } });
  assert.equal(qModel, 'light-m');
  const { marketFoci, marketFor } = await import('./markets.mjs');
  const { localHintFromCoords, getLocalStorePref } = await import('../src/lib/unit-prefs.js');
  assert.equal(getLocalStorePref(), false);
  assert.equal(localHintFromCoords(37.5665, 126.9780), 'Seoul');
  const onFoci = marketFoci(marketFor({ region: 'KR' }), {}, { localStoreBeta: true, locationHint: 'Seoul' });
  assert.ok(onFoci.some(f => f.includes('Seoul') && /nearby offline retail/i.test(f)));
  // Blocker #1 regression: scanning an actual accessory in Tier 2 (type_estimate) keeps matching accessory listings.
  const accEst = await run([
    agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: '아이폰 케이스', attributes: [] }, offers: [offer('https://a.co.kr/p/1', 15000, '아이폰 투명 케이스'), offer('https://b.co.kr/p/2', 18000, '아이폰 실리콘 케이스'), offer('https://c.co.kr/p/3', 20000, '아이폰 맥세이프 케이스')] }),
  ]);
  assert.equal(accEst.pricingMode, 'type_estimate'); assert.equal(accEst.offers.length, 3);
  // Minor #4 regression: used intent retains used offers and surfaces specialist notes.
  const usedRes = await agentResearch({ ...body, question: '당근 중고 시세 얼마야?' }, {
    agents: 2, graceMs: 60, quickName: async () => null,
    runAgent: (() => {
      let n = 0;
      const f = [
        agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: '이어폰', attributes: [] }, notes: '중고 시세 약 18만원대', offers: [{ ...offer('https://u1.co.kr/p/1', 175000, '이어폰 중고'), condition: 'used' }, { ...offer('https://u2.co.kr/p/2', 185000, '이어폰 중고'), condition: 'used' }] }),
        agent({ level: 'type', identity: ident({ brand: '', model: '', confidence: .3 }), type: { name: '이어폰', attributes: [] }, offers: [{ ...offer('https://u3.co.kr/p/3', 190000, '이어폰 중고'), condition: 'used' }] }),
      ];
      return () => (f[n++] || (async () => null))();   // HOWMUCH_AGENTS caps the core agents; the used-price specialist still runs (no answer here)
    })(),
  });
  assert.equal(usedRes.pricingMode, 'type_estimate'); assert.equal(usedRes.offers.length, 3);
  assert.ok(usedRes.notes?.some(n => n.includes('18만원')));
  researchCache.clear();
});

test('merge review: a flagship listing that names its case is kept; a cheap case is dropped; a quick specialist never cuts the core agents off', async () => {
  researchCache.clear();
  const fns = [
    agent({ offers: [offer('https://a.co.kr/p/1', 446310, 'Nintendo Switch OLED White with Carrying Case'), offer('https://c.co.kr/p/9', 19000, '닌텐도 스위치 OLED 케이스')] }),
    agent({ offers: [offer('https://b.co.kr/p/2', 452000, '닌텐도 스위치 OLED 화이트 충전기 포함')] }),
  ];
  let n = 0;
  const r = await agentResearch(body, { agents: 2, graceMs: 30, quickName: async () => null, runAgent: () => fns[n++]() });
  assert.equal(r.pricingMode, 'exact_model'); assert.ok(r.offers.some(o => o.price === 446310), 'the main product naming its case is kept');
  assert.ok(!r.offers.some(o => o.price === 19000), 'the cheap case is dropped'); assert.ok(r.offers.every(o => o.verifiedAgents === undefined));
  // overseas specialist answers at once; the slower core agents still count (no grace period started by it)
  researchCache.clear(); n = 0;
  const slow = o => async () => { await new Promise(res => setTimeout(res, 80)); return out(o); };
  const fs2 = [slow({ offers: [offer('https://a.co.kr/p/1', 446310)] }), slow({ offers: [offer('https://b.co.kr/p/2', 452000)] }), slow({ offers: [] }), agent({ offers: [] })];
  const r2 = await agentResearch({ ...body, overseas: true }, { graceMs: 30, quickName: async () => null, runAgent: () => fs2[n++]() });
  assert.equal(r2.pricingMode, 'exact_model', 'core agents answered after the specialist');
  researchCache.clear();
});

test('criteria (#94): no criteria → 3 agents, no extra prompt; criteria → every prompt asks for evidence, capped specialists, evidence carried, alternatives grounded', async () => {
  researchCache.clear();
  // no criteria: exactly the 3 core agents and the plain prompt (no cost added)
  const plain = [];
  await agentResearch(body, { graceMs: 30, quickName: async () => null, runAgent: async (focus, imgs, opts) => { plain.push(opts); return out({ offers: [offer(`https://p${plain.length}.co.kr/p/1`, 446000)] }); } });
  assert.equal(plain.length, 3); assert.ok(plain.every(o => o.criteria === undefined));
  assert.doesNotMatch(buildAgentPrompt('focus', ''), /shopper's conditions|reviewCount/);
  const p = buildAgentPrompt('focus', '', 'Korean', 3, '', undefined, false, '', [], { name: 'South Korea', currency: 'KRW', region: 'KR' }, [{ key: 'rating' }, { key: 'ingredient', value: 'no_sugar' }]);
  assert.match(p, /shopper's conditions: well reviewed .*; no sugar/); assert.match(p, /"reviewCount"/); assert.match(p, /never guess/);
  // code-only criteria (가성비): no specialist
  const value = [];
  await agentResearch({ ...body, criteria: [{ key: 'value' }] }, { graceMs: 30, quickName: async () => null, runAgent: async (f, i, o) => { value.push(o); return out({ offers: [offer(`https://v${value.length}.co.kr/p/1`, 446000)] }); } });
  assert.equal(value.length, 3, 'a code-only criterion adds no agent');
  researchCache.clear();
  // rating + no sugar: 3 core + ingredients + recommend specialists, every agent told the criteria
  const calls = [];
  const r = await agentResearch({ ...body, criteria: [{ key: 'rating' }, { key: 'ingredient', value: 'no_sugar' }] }, {
    graceMs: 60, quickName: async () => null,
    runAgent: async (focus, imgs, opts) => {
      calls.push({ focus, opts }); const k = calls.length;
      if (k === 5) return out({ offers: [], alternatives: [{ name: '다른 무설탕 콜라', url: 'https://alt.co.kr/p/1', title: '다른 무설탕 콜라 500ml', price: 1200, currency: 'KRW', facts: ['무설탕'], rating: 4.7, reviewCount: 800 }, { name: 'fake', url: 'https://uncited.co.kr/p/2', title: 'fake', price: 900, currency: 'KRW' }], citedUrls: ['https://alt.co.kr/p/1'] });
      return out({ offers: [{ ...offer(`https://shop${k}.co.kr/p/1`, 446000 + k * 1000), rating: 4 + k / 10, reviewCount: '1,200', delivery: '내일 도착', facts: ['무설탕', ''] }] });
    },
  });
  assert.equal(calls.length, 5);
  assert.ok(calls.every(c => c.opts.criteria?.length === 2), 'every agent gets the criteria');
  assert.match(calls[3].focus, /official page .* no sugar/); assert.match(calls[4].focus, /Alternatives specialist/);
  assert.equal(r.status, 'complete'); assertResearchEnvelope(r);
  assert.deepEqual(r.criteria, [{ key: 'rating' }, { key: 'ingredient', value: 'no_sugar' }]);
  const lo = r.offers.find(o => o.id === r.lowest);
  assert.equal(lo.reviewCount, 1200); assert.equal(lo.delivery, '내일 도착'); assert.deepEqual(lo.facts, ['무설탕']); assert.ok(lo.rating > 4);
  assert.deepEqual(r.alternatives.map(a => a.url), ['https://alt.co.kr/p/1'], 'an alternative whose page was never cited is dropped');
  assert.equal(r.alternatives[0].rating, 4.7);
  // a criteria answer is never cached as the plain answer
  assert.equal(researchCache.find('Nintendo Switch OLED'), null);
  researchCache.clear();
});

test('criteria (#94): a used price on an exact model never silently falls back to the new price', async () => {
  researchCache.clear();
  const used = (url, price) => ({ ...offer(url, price, '닌텐도 스위치 OLED 중고'), condition: 'used' });
  const fns = n => { let i = 0; return async (focus) => { i++; return n(i, focus); }; };
  // the used specialist found two used listings that agree: the used price, said to be used
  const r = await agentResearch({ ...body, criteria: [{ key: 'condition', value: 'used' }] }, { graceMs: 30, quickName: async () => null,
    runAgent: fns((i) => out({ offers: i <= 3 ? [offer(`https://new${i}.co.kr/p/1`, 446000)] : [used('https://u1.co.kr/p/1', 300000), used('https://u2.co.kr/p/2', 310000)] })) });
  assert.equal(r.pricingMode, 'exact_model'); assert.equal(r.representative.condition, 'used'); assert.equal(r.offers.find(o => o.id === r.lowest).price, 300000);
  assert.equal(r.usedNotFound, undefined);
  // no used listing anywhere: the new price, flagged usedNotFound (the app says it is the new price)
  const r2 = await agentResearch({ ...body, criteria: [{ key: 'condition', value: 'used' }] }, { graceMs: 30, quickName: async () => null,
    runAgent: fns((i) => out({ offers: i <= 3 ? [offer(`https://new${i}.co.kr/p/1`, 446000)] : [] })) });
  assert.equal(r2.representative.condition, 'new'); assert.equal(r2.usedNotFound, true); assertResearchEnvelope(r2);
  // a single uncorroborated used listing is not a used price either
  const r3 = await agentResearch({ ...body, question: '중고 시세 얼마야' }, { graceMs: 30, quickName: async () => null,
    runAgent: fns((i) => out({ offers: i <= 3 ? [offer(`https://new${i}.co.kr/p/1`, 446000)] : [used('https://u1.co.kr/p/1', 300000)] })) });
  assert.equal(r3.representative.condition, 'new'); assert.equal(r3.usedNotFound, true);
  researchCache.clear();
});

test('criteria (review): printed words from two agents are merged; a new listing never corroborates a used one; usedNotFound only under a price', async () => {
  researchCache.clear();
  const used = (url, price) => ({ ...offer(url, price, '닌텐도 스위치 OLED 중고'), condition: 'used' });
  const r = await agentResearch({ ...body, criteria: [{ key: 'ingredient', value: 'no_sugar' }] }, { graceMs: 30, quickName: async () => null,
    runAgent: (() => { let i = 0; return async () => { i++; return out({ offers: [{ ...offer('https://same.co.kr/p/1', 446000), facts: [i === 1 ? '로켓배송' : '무설탕'] }, offer(`https://o${i}.co.kr/p/1`, 447000)] }); }; })() });
  assert.deepEqual(r.offers.find(o => o.url === 'https://same.co.kr/p/1').facts, ['로켓배송', '무설탕']);
  // one used listing within 20 % of new ones: not a used price
  const r2 = await agentResearch({ ...body, criteria: [{ key: 'condition', value: 'used' }] }, { graceMs: 30, quickName: async () => null,
    runAgent: (() => { let i = 0; return async () => { i++; return out({ offers: i <= 3 ? [offer(`https://new${i}.co.kr/p/1`, 446000)] : [used('https://u1.co.kr/p/1', 400000)] }); }; })() });
  assert.equal(r2.representative.condition, 'new'); assert.equal(r2.usedNotFound, true);
  // nothing priced at all: no "this is the new price" flag
  const r3 = await agentResearch({ ...body, criteria: [{ key: 'condition', value: 'used' }] }, { graceMs: 30, quickName: async () => null, runAgent: async () => out({ offers: [] }) });
  assert.equal(r3.usedNotFound, undefined);
  researchCache.clear();
});
