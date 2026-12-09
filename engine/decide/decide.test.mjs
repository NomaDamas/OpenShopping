import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecideEngine } from './index.mjs';
import * as core from '../../server/decide.mjs';

test('decide engine compares dragged cards with their own data only (no online lookup)', async () => {
  let searched = 0;
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.tools?.[0]?.type === 'web_search') searched++;
    if (body.tools?.[0]?.type === 'web_search') {
      return {
        ok: true,
        json: async () => ({
          output: [
            { type: 'web_search_call', action: { sources: [{ url: 'https://www.coupang.com/vp/products/1' }] } },
            { type: 'message', content: [{ text: JSON.stringify({ offers: [{ title: '테스트 치약 120g x 3', price: 6900, url: 'https://www.coupang.com/vp/products/1', quote: '6,900원' }] }) }] },
          ],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify({ winner: 'right', verdict: 'B가 더 저렴해요.', extraRow: { label: '핵심 차이', left: '단품', right: '3개입', better: 'right' } }) }] }] }),
    };
  };

  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const phases = [];
  const res = await decide({
    compareIds: ['a', 'b'],
    question: 'g당 가격 비교해줘',
    locale: 'ko-KR',
    history: [
      { id: 'a', name: '치약 A', storePrice: 4800, sizeText: '120g', onlinePrice: 4200, onlinePriceText: '₩4,200' },
      { id: 'b', name: '테스트 치약', storePrice: 7200 },
    ],
  }, { onPhase: e => phases.push(e) });

  assert.equal(res.mode, 'compare');
  assert.ok(phases.some(p => p.phase === 'comparing'));
  assert.equal(searched, 0, 'a comparison never searches online');
  assert.equal(res.compare.right.onlinePriceText, '—', 'an item without an online price stays without one');
  assert.equal(res.compare.left.onlinePriceText, '₩4,200', 'a researched price is kept');
});

test('decide engine streams immediate shelf pick and enriches online price + unit size', async () => {
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.tools?.[0]?.type === 'web_search') {
      return {
        ok: true,
        json: async () => ({
          output: [
            { type: 'web_search_call', action: { sources: [{ url: 'https://www.danawa.com/p/123' }] } },
            { type: 'message', content: [{ text: JSON.stringify({ offers: [{ title: '2080 잇몸 치약 120g x 3', price: 5900, url: 'https://www.danawa.com/p/123', quote: '5,900원' }] }) }] },
          ],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        output: [{
          type: 'message',
          content: [{
            text: JSON.stringify({
              mode: 'pick',
              scannedCount: 9,
              headline: '잇몸용 중 가장 저렴한 2080을 추천해요.',
              pick: { name: '2080 잇몸 치약', storePrice: 7200, storePriceText: '7,200원', sizeText: '', reason: '잇몸 표시 제품 중 최저가예요.', box: { x: 0.2, y: 0.3, width: 0.22, height: 0.14 } },
              alternatives: [],
            }),
          }],
        }],
      }),
    };
  };

  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra', DECIDE_COPIES: '1' }, fetchImpl });
  const events = [];
  const res = await decide({ frameDataUrl: 'data:image/jpeg;base64,/9j/4AAQ', question: '잇몸 치약 가성비?', locale: 'ko-KR' }, { onPhase: e => events.push(e) });

  assert.ok(events.some(e => e.phase === 'picked' && e.decision?.enriching === true));
  assert.equal(res.mode, 'pick');
  assert.equal(res.enriching, false);
  assert.equal(res.pick.onlinePrice, 5900);
  assert.equal(res.pick.sizeText, '120g x 3');
  assert.equal(res.pick.unitLabel, '10g당 200원');
  assert.deepEqual(res.pick.box, { x: 0.2, y: 0.3, width: 0.22, height: 0.14 });
});

test('decide engine holds pendingWinner when shelf sizes are unreadable and promotes true unit-price winner in stage 2', async () => {
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.tools?.[0]?.type === 'web_search') {
      const q = body.input[0].content[0].text;
      const isB = q.includes('치약 B');
      return {
        ok: true,
        json: async () => ({
          output: [
            { type: 'web_search_call', action: { sources: [{ url: `https://www.danawa.com/p/${isB ? 2 : 1}` }] } },
            { type: 'message', content: [{ text: JSON.stringify({ offers: [{ title: isB ? '치약 B 150g x 3' : '치약 A 90g', price: isB ? 4500 : 3000, url: `https://www.danawa.com/p/${isB ? 2 : 1}`, quote: isB ? '4,500원' : '3,000원' }] }) }] },
          ],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        output: [{
          type: 'message',
          content: [{
            text: JSON.stringify({
              mode: 'pick',
              scannedCount: 5,
              headline: 'A가 저렴해 보여요.',
              pick: { name: '치약 A', storePrice: 3000, storePriceText: '3,000원', sizeText: '', reason: '단품가 최저', box: { x: 0.1, y: 0.2, width: 0.2, height: 0.2 } },
              alternatives: [{ name: '치약 B', storePrice: 4500, storePriceText: '4,500원', sizeText: '', reason: '묶음', box: { x: 0.4, y: 0.2, width: 0.2, height: 0.2 } }],
            }),
          }],
        }],
      }),
    };
  };

  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra', DECIDE_COPIES: '1' }, fetchImpl });
  const events = [];
  const res = await decide({ frameDataUrl: 'data:image/jpeg;base64,/9j/4AAQ', question: '가성비 최고 뭐야?', locale: 'ko-KR' }, { onPhase: e => events.push(e) });
  assert.ok(events.some(e => e.phase === 'picked' && e.decision?.pendingWinner === true));
  assert.equal(res.pendingWinner, false);
  assert.equal(res.pick.name, '치약 B');
});

test('decide engine fast-paths voice compare using thumbColor without full shelf vision call', async () => {
  let visionCalls = 0;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.input?.[0]?.content?.some(c => c.type === 'input_image')) visionCalls++;
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify({ winner: 'left', verdict: '초록 치약이 더 싸요.' }) }] }] }) };
  };
  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const res = await decide({
    frameDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    question: '아까 본 초록색 거랑 비교해줘',
    activeHistoryId: '3',
    locale: 'ko-KR',
    history: [
      { id: '1', name: '초록 치약', thumbColor: '초록', storePrice: 2900, sizeText: '120g', onlinePrice: 2500, onlinePriceText: '₩2,500' },
      { id: '2', name: '파랑 치약', thumbColor: '파랑', storePrice: 4000, sizeText: '120g', onlinePrice: 3500, onlinePriceText: '₩3,500' },
      { id: '3', name: '빨강 치약', thumbColor: '빨강', storePrice: 5200, sizeText: '100g', onlinePrice: 4900, onlinePriceText: '₩4,900' },
    ],
  });
  assert.equal(visionCalls, 0);
  assert.equal(res.mode, 'compare');
  assert.equal(res.compare.left.name, '초록 치약');
  assert.equal(res.compare.right.name, '빨강 치약');
});

test('3 fresh items dragged with no question: price verdict in actual pack terms, sticker origin row filled by the quality check', async () => {
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.tools?.[0]?.type === 'web_search') return { ok: true, json: async () => ({ output: [] }) };
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify({ winner: 0, verdict: '한돈이 국내산이라 품질이 확실해요.', tradeoff: '수입 삼겹살은 싸지만 원산지 국가가 불확실해요.', extraRows: [{ label: '원산지', values: ['국내산', '수입산', '국내산'], bestIndex: -1 }, { label: '등급·품질', values: ['미확인', '미확인', '1+'], bestIndex: 2 }] }) }] }] }) };
  };
  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const res = await decide({ compareIds: ['a', 'b', 'c'], question: '', locale: 'ko-KR', history: [
    { id: 'a', name: '한돈 삼겹살', storePrice: 15900, sizeText: '600g', origin: '국내산', onlinePrice: 16000 },
    { id: 'b', name: '수입 삼겹살', storePrice: 11900, sizeText: '500g', onlinePrice: 12000 },
    { id: 'c', name: '한돈 목살', storePrice: 14900, sizeText: '500g', onlinePrice: 15000 },
  ] }, {});
  assert.match(res.compare.verdict, /^수입 삼겹살 500g이 같은 양의 .+보다 .+원 싸요\.$/);   // deterministic, actual pack size
  assert.match(res.compare.tradeoff, /원산지 국가가 불확실/);                                // quality trade-off appended
  const origin = res.compare.rows.find(r => r.label === '원산지');
  assert.deepEqual(origin.values, ['국내산', '수입산', '국내산']);                           // sticker value kept, gaps filled
  assert.equal(res.compare.rows.filter(r => r.label === '원산지').length, 1);
  assert.equal(res.compare.rows.find(r => r.label === '등급·품질').bestIndex, 2);
});

test('observe: memory / shelf / label answers carry category (through the registry), subcategory and store_type; the prompts show the registry', async () => {
  const { createObserveEngine } = await import('./index.mjs');
  const { createCategoryRegistry } = await import('../categories/index.mjs');
  const registry = createCategoryRegistry();
  const office = { key: 'office_supplies', ko: '사무용품', en: 'Office supplies', zh: '办公用品' };
  for (const voter of ['a', 'b']) registry.resolve({ category: 'other', new_category: office }, { voter });   // confirmed by two devices: offered
  const prompts = [];
  let reply;
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body); prompts.push(body.input[0].content[0].text);
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ text: reply }] }] }) };
  };
  const observe = createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k' }, fetchImpl, categories: registry });
  const frameDataUrl = 'data:image/jpeg;base64,AAAA';

  reply = JSON.stringify({ aisle: '음료', store_type: 'convenience', items: [{ name: '코카콜라 500ml', category: 'drinks', subcategory: '탄산음료', storePrice: 2000, sizeText: '500ml' }, { name: '포스트잇 노트', category: 'other', subcategory: '메모지', new_category: office }, { name: '?', category: 'Pepsi' }] });
  const mem = await observe({ frameDataUrl, locale: 'ko' });
  assert.match(prompts.at(-1), /food \(식품\/Food\)/); assert.match(prompts.at(-1), /new_category/); assert.match(prompts.at(-1), /store_type: mart/);
  assert.equal(mem.store_type, 'convenience');
  assert.deepEqual(mem.items.map(i => [i.category, i.subcategory]), [['drinks', '탄산음료'], ['office_supplies', '메모지'], ['other', '']]);
  assert.equal(registry.get('drinks').uses, 1, 'the winning answer is resolved once');
  assert.equal(prompts.length, 1, 'one model request per read (a fast answer is never sent twice)');

  reply = 'aisle|사무용품|no|mart\n포스트잇|3M|3000|76x76mm||||0.4,0.1,0.2,0.3|office_supplies|메모지\n지우개|모나미|500|||||0.1,0.1,0.2,0.3|stationery=문구/Stationery/文具|지우개\n';
  const shelf = await observe({ frameDataUrl, mode: 'shelf', locale: 'ko' });
  assert.match(prompts.at(-1), /office_supplies \(사무용품\/Office supplies\)/, 'a category added earlier is offered to the model');
  assert.match(prompts.at(-1), /people yes or no\|store type/);
  assert.equal(shelf.store_type, 'mart');
  assert.deepEqual(shelf.items.map(i => [i.name, i.category, i.subcategory]), [['포스트잇', 'office_supplies', '메모지'], ['지우개', 'stationery', '지우개']]);
  assert.equal(registry.get('stationery').status, 'pending', 'a new key waits for a second independent use before it is offered');

  reply = JSON.stringify({ hasLabel: true, modelHint: '페리오 토탈7', category: 'beauty', subcategory: '치약', ingredientsNeeded: true });
  const label = await observe({ frameDataUrl, mode: 'label', locale: 'ko' });
  assert.match(prompts.at(-1), /"category":"","subcategory":""/);
  assert.equal(label.category, 'beauty'); assert.equal(label.subcategory, '치약');
  reply = JSON.stringify({ hasLabel: false, guidance: '라벨을 가까이 비춰 주세요' });
  const blurry = await observe({ frameDataUrl, mode: 'label', locale: 'ko' });
  assert.equal(blurry.category, '', 'nothing read: no category (and no use counted for other)');
  assert.equal(registry.get('other').uses, 1);
});

test('observe review fixes: a blurry label never gets "other"; a category in another script → other; one new key per read; brand from the key refused; shelf labels need exactly ko/en/zh', async () => {
  const { createObserveEngine, shelfLines } = await import('./index.mjs');
  const { createCategoryRegistry } = await import('../categories/index.mjs');
  const registry = createCategoryRegistry(); let reply;
  const fetchImpl = async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ text: reply }] }] }) });
  const observe = createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k' }, fetchImpl, categories: registry });
  const frameDataUrl = 'data:image/jpeg;base64,AAAA';
  reply = JSON.stringify({ hasLabel: false, category: 'other', new_category: { key: 'toys', ko: '완구', en: 'Toys', zh: '玩具' }, guidance: '가까이' });
  assert.equal((await observe({ frameDataUrl, mode: 'label', locale: 'ko' })).category, ''); assert.equal(registry.get('other').uses, 0); assert.equal(registry.get('toys'), null);
  reply = JSON.stringify({ hasLabel: true, modelHint: 'Dreame L10s Ultra', key: 'dreame l10s ultra', category: 'other', new_category: { key: 'dreame', ko: '드리미', en: 'Dreame', zh: '追觅' } });
  assert.equal((await observe({ frameDataUrl, mode: 'label', locale: 'ko' })).category, 'other', 'the brand (first word of the key) is not a category'); assert.equal(registry.get('dreame'), null);
  reply = JSON.stringify({ aisle: '음료', items: [{ name: '포카리스웨트', category: '음료' }, { name: 'A', category: 'other', new_category: { key: 'toys', ko: '완구', en: 'Toys', zh: '玩具' } }, { name: 'B', category: 'other', new_category: { key: 'gardening', ko: '원예', en: 'Gardening', zh: '园艺' } }] });
  const mem = await observe({ frameDataUrl, locale: 'ko' });
  assert.deepEqual(mem.items.map(i => i.category), ['other', 'toys', 'other'], 'Korean category → other; the second new key of one read waits');
  const read = shelfLines('aisle|캠핑|no|mart\n텐트|X|50000|||||0.1,0.1,0.2,0.3|outdoor_gear=캠핑/등산/Outdoor/户外|텐트\n');
  assert.equal(read.items[0].new_category, undefined, 'four label parts: no proposal with shifted languages');
});

test('observe label / memory reads: one request; a second only after HEDGE_MS, and the slow one is aborted', async () => {
  const { createObserveEngine } = await import('./index.mjs');
  const calls = []; const answer = JSON.stringify({ hasLabel: true, modelHint: '페리오 토탈7', category: 'beauty', subcategory: '치약' });
  const ok = () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ text: answer }] }] }) });
  // the first request hangs until it is aborted; the second answers at once
  const fetchImpl = (url, init) => { const c = { aborted: false }; calls.push(c);
    if (calls.length > 1) return Promise.resolve(ok());
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => { c.aborted = true; reject(init.signal.reason); })); };
  const observe = createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', HEDGE_MS: '30' }, fetchImpl });
  const t0 = Date.now(); const label = await observe({ frameDataUrl: 'data:image/jpeg;base64,AAAA', mode: 'label', locale: 'ko' });
  assert.equal(label.modelHint, '페리오 토탈7'); assert.equal(calls.length, 2); assert.ok(Date.now() - t0 >= 25, 'second sent after HEDGE_MS');
  assert.equal(calls[0].aborted, true, 'the slow request is cancelled');
  // a failed first request → the second goes out at once (HEDGE_MS far away)
  const calls2 = []; const failing = async () => { calls2.push(1); return calls2.length === 1 ? { ok: false, status: 500 } : ok(); };
  const observe2 = createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', HEDGE_MS: '60000' }, fetchImpl: failing });
  assert.equal((await observe2({ frameDataUrl: 'data:image/jpeg;base64,AAAA', mode: 'label', locale: 'ko' })).modelHint, '페리오 토탈7'); assert.equal(calls2.length, 2);
});

test('intent choose: "which one should I read?" with a comparison open → one pick for the purpose, named in the verdict and the spoken headline', async () => {
  const prompts = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body); prompts.push(body.input[0].content[0].text);
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify({ winner: 1, verdict: '생각에 관한 생각 — 판단의 함정을 먼저 이해하면 다른 책도 더 잘 읽혀요.', tradeoff: '', extraRows: [{ label: '분량', values: ['636쪽', '728쪽'], bestIndex: 0 }] }) }] }] }) };
  };
  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const history = [{ id: 'a', name: '사피엔스', onlinePrice: 24120 }, { id: 'b', name: '생각에 관한 생각', onlinePrice: 26820 }];
  const res = await decide({ intent: 'choose', openCompareIds: ['a', 'b'], question: '네, 2개 중에 뭘 읽어야 될까?', locale: 'ko-KR', history, criteriaRows: [{ label: '분량', values: ['x', 'y'] }] }, {});
  assert.equal(prompts.length, 1, 'the app sent the intent: no routing call, and the shown criteria rows do not skip the pick');
  assert.match(prompts[0], /ONE recommendation for their stated purpose/);
  assert.equal(res.compare.winnerIndex, 1);
  assert.match(res.compare.verdict, /^생각에 관한 생각 — /); assert.equal(res.headline, res.compare.verdict);
  // the router can also say "choose"
  const prompts2 = []; let n = 0;
  const routed = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl: async (url, init) => {
    prompts2.push(JSON.parse(init.body).input[0].content[0].text);
    const text = n++ === 0 ? JSON.stringify({ action: 'choose', ids: [] }) : JSON.stringify({ winner: 0, verdict: '사피엔스 — 큰 그림부터 보기 좋아요.', extraRows: [] });
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text }] }] }) };
  } });
  const r2 = await routed({ openCompareIds: ['a', 'b'], question: '어떤 걸 사야 돼?', locale: 'ko-KR', history }, {});
  assert.match(prompts2[0], /"choose"/); assert.match(prompts2[1], /ONE recommendation/);
  assert.match(r2.headline, /^사피엔스 — /);
});

test('every prompt that writes text for the shopper carries the answer style (answer first, concrete, one short sentence)', async () => {
  const { ANSWER_STYLE } = await import('./index.mjs');
  const prompts = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body); const text = body.input?.[0]?.content?.[0]?.text || ''; prompts.push(text);
    const answer = /"winner":-1/.test(text) ? { winner: -1, verdict: '', tradeoff: '', extraRows: [] } : /"pick":"id"/.test(text) ? { pick: 'a', ranking: ['a', 'b'], reason: '치약 2개 중 a가 싸요', tradeoff: '' } : { mode: 'none', headline: '가격표가 안 보여요' };
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify(answer) }] }] }) };
  };
  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const history = [{ id: 'a', name: '치약 A', storePrice: 4800, sizeText: '120g' }, { id: 'b', name: '치약 B', storePrice: 5200, sizeText: '120g' }];
  await decide({ compareIds: ['a', 'b'], question: '어떤 게 나아?', locale: 'ko-KR', history }).catch(() => {});
  await decide({ question: '뭐가 제일 싸?', locale: 'ko-KR', frameDataUrl: 'data:image/jpeg;base64,AAAA', history: [] }).catch(() => {});
  const written = prompts.filter(p => /headline|verdict|"reason"/.test(p));
  assert.ok(written.length >= 2, 'the compare and the scene prompts were sent: ' + written.length);
  for (const p of written) assert.ok(p.includes(ANSWER_STYLE), 'answer style missing in: ' + p.slice(0, 80));
  assert.match(ANSWER_STYLE, /first words are the answer/);
});

test('criteria (#94): a shelf pick with criteria is ranked in core code (no model call); a criteria verdict is not replaced by the model', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ text: JSON.stringify({ pick: 'a', ranking: ['a', 'b'], reason: 'model pick', verdict: '모델 판정', winner: 'left', rows: [] }) }] }] }) }; };
  const decide = createDecideEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'gpt-6.1-terra' }, fetchImpl });
  const history = [{ id: 'a', name: '콜라 500ml', storePrice: 1500, storePriceText: '₩1,500', sizeText: '500ml' }, { id: 'b', name: '콜라 제로 무설탕 500ml', storePrice: 1800, storePriceText: '₩1,800', sizeText: '500ml' }];
  const shelf = await decide({ shelf: true, question: '무설탕인 거 골라줘', locale: 'ko-KR', region: 'KR', history });
  assert.equal(shelf.mode, 'pick'); assert.equal(shelf.pick.id, 'b', 'the printed "무설탕" decides'); assert.equal(calls, 0, 'no model call for a criteria shelf pick');
  assert.match(shelf.headline, /2개 중 콜라 제로 무설탕 500ml/); assert.match(shelf.headline, /300원 더 비쌈/);
  // the chip removed (criteria: []) → the model picks again
  const plain = await decide({ shelf: true, question: '무설탕인 거 골라줘', criteria: [], locale: 'ko-KR', region: 'KR', history });
  assert.equal(plain.pick.id, 'a'); assert.equal(calls, 1);
  // a comparison whose winner the criteria decided keeps that verdict after the model's quality pass
  const cmp = await decide({ compareIds: ['a', 'b'], question: '무설탕인 거', locale: 'ko-KR', region: 'KR', history });
  assert.equal(cmp.compare.winnerIndex, 1); assert.match(cmp.compare.verdict, /조건에 가장 잘 맞아요/); assert.equal(cmp.compare.criteriaDecided, true);
  assert.ok(cmp.compare.rows.some(r => r.crit && r.label === '무설탕'));
});

test('shelf timing (shelf_* telemetry): the first priced tag and all tags, streamed (server) and as one answer (the in-app engine)', async () => {
  const { createObserveEngine } = await import('./index.mjs');
  const lines = ['aisle|라면|no|mart', '진라면 매운맛|오뚜기|3980|120g 5입||||0.1,0.3,0.2,0.3|food|라면', '신라면|농심|4150|120g 5입||||0.4,0.3,0.2,0.3|food|라면'];
  const enc = new TextEncoder();
  const streamed = async (url, init) => { assert.equal(JSON.parse(init.body).stream, true);
    return new Response(new ReadableStream({ async start(c) { for (const l of lines) { c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: l + '\n' })}\n\n`)); await new Promise(r => setTimeout(r, 80)); } c.enqueue(enc.encode('data: {"type":"response.completed"}\n\n')); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } }); };
  const s = await createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'grok-4-fast-non-reasoning' }, fetchImpl: streamed })({ frameDataUrl: 'data:image/jpeg;base64,AAAA', mode: 'shelf', locale: 'ko' });
  assert.equal(s.items.length, 2); assert.equal(s.timing.streamed, true);
  assert.ok(s.timing.first_tag_ms >= 70 && s.timing.first_tag_ms < s.timing.all_tags_ms, 'the first tag before all of them: ' + JSON.stringify(s.timing));
  const plain = async (url, init) => { const b = JSON.parse(init.body); assert.equal(b.stream, undefined, 'one plain answer'); assert.equal('reasoning' in b, false); return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ text: lines.join('\n') + '\n' }] }] }), { headers: { 'content-type': 'application/json' } }); };
  const p = await createObserveEngine({ core, env: { VLM_BASE_URL: 'https://stub.local', VLM_API_KEY: 'k', VLM_MODEL: 'grok-4-fast-non-reasoning', HOWMUCH_AGENT_STREAM: '0' }, fetchImpl: plain })({ frameDataUrl: 'data:image/jpeg;base64,AAAA', mode: 'shelf', locale: 'ko' });
  assert.equal(p.items.length, 2); assert.equal(p.timing.streamed, false); assert.ok(Number.isFinite(p.timing.first_tag_ms) && p.timing.first_tag_ms <= p.timing.all_tags_ms);
});
