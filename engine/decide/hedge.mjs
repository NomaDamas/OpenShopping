// Hedged model request (docs/ONBOARDING-V2.md §3): send ONE request; only if it has not answered within `ms` (or it failed)
// send another; the first good answer wins and the others are aborted. Replaces `Promise.any([ask(), ask()])`, which paid for
// every read twice.

export const HEDGE_MS_DEFAULT = 3500;
/** HEDGE_MS from env (milliseconds, ≥ 0), else 3500. */
const MAX_TIMER_MS = 2147483647;   // setTimeout's limit (a larger delay fires at once)
export const hedgeMsFrom = env => { const raw = env?.HEDGE_MS; if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return HEDGE_MS_DEFAULT; const n = Number(raw); return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_TIMER_MS) : HEDGE_MS_DEFAULT; };

/**
 * hedged(ask, {ms, signal, max}) → the first answer that resolves.
 * ask(signal): one request; its signal aborts when another request won or the caller's signal aborts.
 * The next request starts `ms` after the latest one started while none has answered, or at once when one fails; at most `max`
 * requests in all (max 1 = no hedge). Rejects with an AggregateError when all of them failed, or with the caller's abort reason.
 */
export function hedged(ask, { ms = HEDGE_MS_DEFAULT, signal, max = 2 } = {}) {
  max = Math.max(1, Math.floor(Number(max) || 1));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const ctls = [], errors = []; let started = 0, failed = 0, settled = false, timer = null;
    const finish = () => { settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); for (const c of ctls) c.abort(Error('hedge_lost')); };
    function onAbort() { if (settled) return; finish(); reject(signal.reason); }
    signal?.addEventListener('abort', onAbort, { once: true });
    function launch() {
      if (settled || started >= max) return;
      clearTimeout(timer);
      const ctl = new AbortController(); ctls.push(ctl); started++;
      const s = signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal;
      if (started < max && ms !== Infinity) timer = setTimeout(launch, Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MAX_TIMER_MS) : HEDGE_MS_DEFAULT);   // Infinity: a second request only when the first fails
      let p; try { p = Promise.resolve(ask(s)); } catch (e) { p = Promise.reject(e); }
      p.then(v => { if (settled) return; ctls.splice(ctls.indexOf(ctl), 1); finish(); resolve(v); },
        e => {
          if (settled) return; const i = ctls.indexOf(ctl); if (i >= 0) ctls.splice(i, 1);   // a failed request is not 'lost' later
          errors.push(e); failed++;
          if (started < max) launch();
          else if (failed >= started) { finish(); reject(new AggregateError(errors, 'all hedged requests failed')); }
        });
    }
    launch();
  });
}
