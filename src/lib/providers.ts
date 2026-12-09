import {readResearch} from './research-stream.js';
import {withByok, keysReady} from './byok.js';
import {apiFetch, engineMode, noSegmenter} from './engine-client.js';
import type { NormalizedSelection } from './types';
import type { ResearchAgentProvider, ResearchContext, ResearchResult } from './research';

type Point = { x: number; y: number };
type Segment = NormalizedSelection & { polygon: Point[]; contours?: Point[][]; cutoutDataUrl?: string };
const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
const point = (p: Point) => p && unit(p.x) && unit(p.y);
const valid = (s: Segment) => s && point(s) && unit(s.width) && unit(s.height) && s.width > 0 && s.height > 0 &&
  s.x+s.width <= 1.000001 && s.y+s.height <= 1.000001 && Array.isArray(s.polygon) && s.polygon.length >= 3 &&
  s.polygon.every(point) && (!s.cutoutDataUrl || s.cutoutDataUrl.startsWith('data:image/png;base64,'));
/** The shopper's keys are missing or were refused (BYOK): an error the app turns into "connect your keys". */
export const byokFailure = (code: string) => Object.assign(new Error(code), { code });
const BYOK_CODE = /^byok_(required|invalid|quota)$/;
/** The server is full right now (too many searches / questions at once, or this phone's queue): try again shortly — not a failure. */
export const BUSY_CODES = /^(busy|experiment_busy|rate_limited|job_capacity|agent_unavailable)$/;
export const busyError = () => Object.assign(new Error('busy'), { busy: true, code: 'busy' });
async function failure(response: Response, label: string) {
  let reason = '', data: { error?: unknown; kind?: unknown; resetAt?: unknown } | null = null; try { data = await response.json(); reason = String(data?.error ?? '').slice(0, 180); } catch {}
  // the free trial (server/experiment.mjs): its limit, or "pass the browser check first" — never a failed search
  if (reason === 'experiment_limit') throw Object.assign(new Error(reason), { code: reason, kind: String(data?.kind || ''), resetAt: typeof data?.resetAt === 'string' ? data.resetAt : null });
  if (reason === 'experiment_verify') throw Object.assign(new Error(reason), { code: reason });
  if ((response.status === 429 || response.status === 503) && (BUSY_CODES.test(reason) || !reason)) throw busyError();
  if (BYOK_CODE.test(reason)) throw byokFailure(reason);
  if (reason === 'invalid_byok') throw byokFailure('byok_invalid');   // the saved keys are malformed: fix them in My API keys
  return label + ' 실패 (' + response.status + ')' + (reason ? ': ' + reason : '');
}

export class HttpSegmentationProvider {
  constructor(private readonly endpoint: string) {}
  async segment(input: { imageDataUrl: string; point?: Point; stroke?: Point[]; selection?: NormalizedSelection; boxOnly?: boolean; propagation?: {previousImageDataUrl:string;selection:NormalizedSelection}; signal?: AbortSignal }) {
    if (noSegmenter()) throw new Error('no_segmenter');   // no SAM server behind the phone's own engine: callers fall back to the phone's cut-out or a box
    const response = await fetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({image:input.imageDataUrl, point:input.point, stroke:input.stroke, selection:input.selection, ...(input.boxOnly&&{boxOnly:true}), propagation:input.propagation}), signal:input.signal });
    if (response.status === 429 || response.status === 503) throw Object.assign(new Error('busy'), { busy: true });   // the shared segmenter is full: not a failure of the picture
    if (!response.ok) throw new Error(await failure(response, '물체 윤곽 인식'));
    const data = await response.json();
    const list = data.selections ?? (data.selection ? [data.selection] : null);
    if (!Array.isArray(list) || list.length > 4 || !list.every(valid)) throw new Error('올바른 물체 윤곽을 받지 못했습니다.');
    return { selection: list[0] ?? null, selections: list as Segment[], model: data.model };
  }
}

/** Live object tracking (video object segmentation on the server): start with the chosen outline, then step with each new frame. */
export class HttpTrackProvider {
  constructor(private readonly endpoint: string) {}
  private async call(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: boolean; tracked?: boolean; reason?: string; busy?: boolean; selection?: Segment }> {
    if (noSegmenter()) return { ok: false, reason: 'unavailable' };   // live tracking needs the SAM server: not in the app
    const response = await fetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (response.status === 429) return { ok: true, busy: true };   // the server is behind: skip this frame, never queue stale ones
    if (!response.ok) throw new Error('track_' + response.status);
    const data = await response.json() as { track?: { ok: boolean; tracked?: boolean; reason?: string; selection?: Segment } };
    const t = data.track ?? { ok: false };
    if (t.selection && !valid(t.selection)) return { ok: true, tracked: false, reason: 'invalid' };
    return t;
  }
  start(sid: string, imageDataUrl: string, contours: Point[][], signal?: AbortSignal) { return this.call({ op: 'start', sid, imageDataUrl, contours }, signal); }
  step(sid: string, imageDataUrl: string, signal?: AbortSignal) { return this.call({ op: 'step', sid, imageDataUrl }, signal); }
  end(sid: string) { return this.call({ op: 'end', sid }).catch(() => undefined); }
}

export class HttpResearchProvider implements ResearchAgentProvider {
  constructor(private readonly endpoint: string, private readonly jobsEndpoint?: string) {}
  private async stream(input: ResearchContext, signal?: AbortSignal, onPhase?: (event: {phase: string; candidate?: {name: string}; step?: unknown; activity?: unknown[]; price?: number; count?: number; currency?: string; result?: ResearchResult}) => void) {
    const response = await apiFetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json' }, body: JSON.stringify(withByok(input)), signal });
    if (!response.ok) throw new Error(await failure(response, '가격 조사'));
    return readResearch(response, onPhase && ((e: {phase: string; result?: unknown}) => { if (e.phase !== 'reused') return onPhase(e as Parameters<typeof onPhase>[0]); const prev = checkedEnvelope(e.result); if (prev) onPhase({ phase: 'reused', result: prev }); }));
  }
  // Background-safe transport for phones: submit a job, then poll it. The server keeps researching while the app is
  // suspended; when the app resumes, the same job id is read again. No long-lived connection has to survive.
  private async pollJob(input: ResearchContext, signal?: AbortSignal, onPhase?: (event: {phase: string; candidate?: {name: string}; step?: unknown; activity?: unknown[]; price?: number; count?: number; currency?: string; result?: ResearchResult}) => void) {
    const start = await apiFetch(this.jobsEndpoint as string, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(withByok(input)), signal });
    if (!start.ok) throw new Error(await failure(start, '가격 조사'));
    const { jobId, status } = await start.json() as { jobId: string; status: string };
    try { sessionStorage.setItem('howmuch-job-' + jobId, String(Date.now())); } catch { /* storage may be unavailable */ }
    onPhase?.({ phase: 'researching' });
    const started = Date.now(), deadline = started + 300000;
    let delay = 350, lastName = '', lastActivity = '', lastPrelim = 0, reusedSent = false, tagsSent = false;
    while (Date.now() < deadline) {
      await new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, delay); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); }, { once: true }); });
      const r = await apiFetch(status, { signal });
      if (r.status === 404) throw new Error('가격 조사 작업을 찾을 수 없습니다.');
      if (!r.ok) { delay = Math.min(4000, delay * 1.5); continue; } // transient network loss while backgrounded: keep polling
      const event = await r.json() as { status: string; error?: string; result?: unknown; candidate?: { name: string }; activity?: unknown[]; preliminary?: { price: number; count: number; currency?: string }; reused?: unknown; tags?: unknown };
      if (event.status === 'running' && event.reused && !reusedSent) { reusedSent = true; const prev = checkedEnvelope(event.reused); if (prev) onPhase?.({ phase: 'reused', result: prev }); }
      if (event.status === 'running' && event.preliminary && event.preliminary.price !== lastPrelim) { lastPrelim = event.preliminary.price; onPhase?.({ phase: 'preliminary', price: event.preliminary.price, count: event.preliminary.count, currency: event.preliminary.currency }); }
      if (event.status === 'running' && event.activity?.length) { const sig = JSON.stringify(event.activity); if (sig !== lastActivity) { lastActivity = sig; onPhase?.({ phase: 'progress', activity: event.activity }); } }
      if (event.status === 'running' && event.candidate && event.candidate.name !== lastName) { lastName = event.candidate.name; onPhase?.({ phase: 'researching', candidate: event.candidate }); }
      if (event.status === 'running' && event.tags && !tagsSent && onPhase) { tagsSent = true; onPhase(event.tags as Parameters<typeof onPhase>[0]); }   // the shelf tags the engine read
      if (event.status === 'completed' && event.result) return event.result;
      if (event.status === 'failed') throw BYOK_CODE.test(String(event.error)) ? byokFailure(String(event.error)) : BUSY_CODES.test(String(event.error)) ? busyError() : new Error('가격 조사에 실패했습니다.');
      delay = Date.now() - started < 12000 ? 350 : Math.min(2500, delay + 250);   // most answers arrive in about five seconds: do not add a poll interval on top
    }
    throw new Error('가격 조사 시간이 초과됐습니다.');
  }
  async research(input: ResearchContext, signal?: AbortSignal, onPhase?: (event: {phase: string; candidate?: {name: string}; step?: unknown; activity?: unknown[]; price?: number; count?: number; currency?: string; result?: ResearchResult}) => void): Promise<ResearchResult> {
    await keysReady();   // the vault is read before the first request (the keys go with it)
    // the phone's own engine streams its phases in-process: no background job to poll
    const envelope = checkedEnvelope(this.jobsEndpoint && engineMode() !== 'local' ? await this.pollJob(input, signal, onPhase) : await this.stream(input, signal, onPhase));
    if (!envelope) throw new Error('Research agent returned an invalid contract');
    return envelope;
  }
}

/** A research answer that keeps the contract (also a reused answer shown before the refresh), else null. */
function checkedEnvelope(raw: unknown): ResearchResult | null {
  const envelope = raw as { candidates?: ResearchResult['candidates']; offers?: ResearchResult['offers']; startedAt?: string; completedAt?: string; tools?: string[] } | null;
  if (!envelope || typeof envelope !== 'object') return null;
  if (!Array.isArray(envelope.candidates) || !Array.isArray(envelope.offers) || typeof envelope.startedAt !== 'string' || Number.isNaN(Date.parse(envelope.startedAt)) || typeof envelope.completedAt !== 'string' || Number.isNaN(Date.parse(envelope.completedAt)) || !Array.isArray(envelope.tools) || envelope.tools.length === 0 || envelope.tools.some((tool) => typeof tool !== 'string' || !tool.trim())) return null;
  if (envelope.candidates.some((candidate) => !candidate?.name || typeof candidate.name !== 'string' || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1)) return null;
  if (envelope.offers.some((offer) => !offer?.title || typeof offer.title !== 'string' || !/^https?:\/\//i.test(offer.url) || !offer.merchant || typeof offer.merchant !== 'string' || !Number.isFinite(offer.price) || offer.price <= 0 || !/^[A-Z]{3}$/.test(offer.currency) || !['new', 'used', 'unknown'].includes(offer.condition) || typeof offer.checkedAt !== 'string' || Number.isNaN(Date.parse(offer.checkedAt)) || !Array.isArray(offer.evidence) || offer.evidence.length === 0 || offer.evidence.some((e) => typeof e !== 'string' || !e.trim()) || !Number.isFinite(offer.confidence) || offer.confidence < 0 || offer.confidence > 1)) return null;
  return envelope as unknown as ResearchResult;
}

export interface DecideCandidate {
  name: string;
  storePrice: number | null;
  storePriceText: string;
  sizeText: string;
  unitPrice: number | null;
  unitLabel: string;
  onlinePrice: number | null;
  onlinePriceText: string;
  onlineUrl: string;
  onlineMerchant: string;
  reason: string;
  caveat: string;
  box: { x: number; y: number; width: number; height: number } | null;
}

export interface DecideCompareSide {
  id: string;
  name: string;
  storePriceText: string;
  unitLabel: string;
  onlinePriceText: string;
  onlineUrl: string;
  note: string;
}

export interface DecideResult {
  mode: 'pick' | 'compare' | 'answer' | 'none';
  question: string;
  headline: string;
  spoken?: string;
  pick: DecideCandidate | null;
  alternatives: DecideCandidate[];
  scannedCount: number;
  compare: {
    winner: 'left' | 'right' | 'tie' | 'unclear';
    winnerIndex?: number;
    verdict: string;
    left: DecideCompareSide;
    right: DecideCompareSide;
    items?: DecideCompareSide[];
    rows: { label: string; left: string; right: string; values?: string[]; better: 'left' | 'right' | 'tie' | 'none'; bestIndex?: number }[];
  } | null;
  enriching?: boolean;
  pendingWinner?: boolean;
  completedAt: string;
}

export class HttpDecideProvider {
  constructor(private readonly endpoint: string) {}
  async decide(
    input: { frameDataUrl?: string; question?: string; history?: unknown[]; compareIds?: string[]; attachedIds?: string[]; selectedBox?: { x: number; y: number; width: number; height: number }; activeHistoryId?: string; locale?: string },
    signal?: AbortSignal,
    onPhase?: (event: { phase: string; decision?: DecideResult }) => void
  ): Promise<DecideResult> {
    await keysReady();
    const response = await apiFetch(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json' },
      body: JSON.stringify(withByok(input)),
      signal,
    });
    if (!response.ok) throw new Error(await failure(response, '추천 분석'));
    if (!response.headers.get('content-type')?.includes('application/x-ndjson') || !response.body) {
      return await response.json() as DecideResult;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finalResult: DecideResult | null = null;
    const handleLine = (line: string) => {
      if (!line.trim()) return;
      const ev = JSON.parse(line) as { phase?: string; decision?: DecideResult; result?: DecideResult; error?: string };
      if (ev.error) throw BYOK_CODE.test(ev.error) ? byokFailure(ev.error) : BUSY_CODES.test(ev.error) ? busyError() : Object.assign(new Error(ev.error), { code: ev.error });
      if (ev.result) { finalResult = ev.result; return; }
      if (ev.phase) onPhase?.({ phase: ev.phase, decision: ev.decision });
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) handleLine(line);
    }
    if (buf.trim()) handleLine(buf);
    if (!finalResult) throw new Error('추천 결과를 받지 못했습니다.');
    return finalResult;
  }
}

export function providerConfig() {
  // Keep the browser client runnable out of the box. The Vite proxy routes
  // these relative paths to the local API and agent; secrets stay server-side.
  return {
    researchEndpoint: (import.meta.env.VITE_RESEARCH_ENDPOINT as string | undefined) || '/api/research',
    decideEndpoint: (import.meta.env.VITE_DECIDE_ENDPOINT as string | undefined) || '/api/decide',
    observeEndpoint: (import.meta.env.VITE_OBSERVE_ENDPOINT as string | undefined) || '/api/observe',
    // Native app shells (UA contains HowMuchApp) and VITE_USE_JOBS=1 use the background-safe job transport.
    // Native app shells talking to a server (UA contains HowMuchApp) and VITE_USE_JOBS=1 use the background-safe job transport;
    // the phone's own engine (src/lib/engine-client.js) streams instead.
    jobsEndpoint: engineMode() !== 'local' && ((typeof navigator !== 'undefined' && /HowMuchApp/.test(navigator.userAgent)) || import.meta.env.VITE_USE_JOBS === '1') ? '/api/jobs' : undefined,
    trackEndpoint: (import.meta.env.VITE_TRACK_ENDPOINT as string | undefined) || '/agent/track',
    segmentationEndpoint: (import.meta.env.VITE_SEGMENTATION_ENDPOINT as string | undefined) || '/agent/segment',
  };
}
