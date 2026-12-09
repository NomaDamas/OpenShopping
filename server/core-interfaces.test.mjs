import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileTelemetry, summarizeMetric, openGate } from './core-interfaces.mjs';
import { agentResearch } from './agent-research.mjs';

test('summarizeMetric sums tokens and searches, keeps no content', () => {
  const m = summarizeMetric({ nameMs: 2000, firstAgentMs: 9000, cache: false, agents: [{ inputTokens: 10, outputTokens: 2, searches: 3, ms: 9000 }, undefined, { inputTokens: 5, outputTokens: 1, searches: 2, ms: 12000 }] }, { status: 'complete', pricingMode: 'exact_model', offers: [{ price: 1 }] }, 13000);
  assert.deepEqual([m.inputTokens, m.outputTokens, m.searches, m.agents, m.totalMs], [15, 3, 5, 2, 13000]);
  assert.equal(JSON.stringify(m).includes('price'), false);
});
test('file telemetry appends one JSON line and never throws', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'hm-')), 'm.jsonl'), t = fileTelemetry(f);
  await t.record({ totalMs: 1 }); await t.record({ totalMs: 2 });
  assert.equal(readFileSync(f, 'utf8').trim().split('\n').length, 2);
  await fileTelemetry('/dev/null/x/y.jsonl').record({ a: 1 });
});
test('open gate admits', async () => assert.equal((await openGate.admit()).ok, true));
test('an injected cache and strategy are used instead of the defaults', async () => {
  const seen = { find: 0, put: 0, foci: [] }, img = 'data:image/png;base64,AAAA';
  const cache = { find: async () => { seen.find++; return null; }, put: async () => { seen.put++; } };
  const runAgent = async focus => { seen.foci.push(focus); return null; };
  await agentResearch({ imageContext: { cutoutDataUrl: img, fullFrameDataUrl: img } }, { cache, strategy: { foci: ['only one'] }, runAgent, quickName: async () => ({ name: 'Sony WH-1000XM5' }), graceMs: 10, env: {} });
  assert.deepEqual(seen.foci, ['only one']); assert.equal(seen.put, 1); assert.equal(seen.find, 1);
});
