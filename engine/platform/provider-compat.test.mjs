import test from 'node:test';
import assert from 'node:assert/strict';
import { xaiBody, compatFetch } from './provider-compat.mjs';

test('xAI: search_context_size and reasoning options on non-reasoning models are removed; others untouched', async () => {
  assert.deepEqual(xaiBody({ model: 'grok-4.20-0309-non-reasoning', tools: [{ type: 'web_search', search_context_size: 'low', filters: { allowed_domains: ['a.com'] } }], reasoning: { effort: 'low' }, reasoning_effort: 'low' }),
    { model: 'grok-4.20-0309-non-reasoning', tools: [{ type: 'web_search', filters: { allowed_domains: ['a.com'] } }] });
  assert.equal(xaiBody({ model: 'grok-4.20-0309-non-reasoning', tools: [{ type: 'web_search' }] }), null, 'nothing to change');
  assert.deepEqual(xaiBody({ model: 'grok-4.20-0309-reasoning', reasoning: { effort: 'low' } }), null, 'a reasoning model keeps its effort');
  const seen = [];
  const f = compatFetch(async (url, init) => { seen.push([url, init?.body]); return { ok: true }; });
  await f('https://api.x.ai/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'grok-4.20-0309-non-reasoning', reasoning_effort: 'low' }) });
  await f('https://api.openai.com/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'gpt', tools: [{ type: 'web_search', search_context_size: 'low' }] }) });
  await f('https://api.x.ai/v1/models');
  assert.equal(JSON.parse(seen[0][1]).reasoning_effort, undefined);
  assert.equal(JSON.parse(seen[1][1]).tools[0].search_context_size, 'low', 'other providers untouched');
  assert.equal(seen[2][1], undefined);
});
