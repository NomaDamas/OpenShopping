// Measured model spend, read by the gateway for the experiment's daily dollar cap (server/experiment.mjs).
// The engine appends one JSON line per model call to HOWMUCH_SPEND_FILE (HowMuch-hosting packages/analytics, the same place
// that sends llm_call to PostHog): {"t":<ms>,"cost":<$ from tokens × MODEL_PRICES_JSON>,"searches":<hosted web searches>,
// "keys":"server"|"byok","feature":…,"model":…}. A call made with the shopper's own key ("byok") costs us nothing and is left out.
// Spend of a line = cost + searches × $0.005 (HOWMUCH_WEB_SEARCH_USD). Days are Korea time, like the experiment's.
// The file is read incrementally (only the bytes added since the last read); a truncated or replaced file is read again.
import { openSync, readSync, closeSync, statSync } from 'node:fs';

const kstDayOf = t => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);   // the same Korea day as server/experiment.mjs

export function spendOfLine(e, searchUsd = 0.005) {
  if (!e || typeof e !== 'object' || e.keys === 'byok') return 0;
  const cost = Number(e.cost), searches = Number(e.searches);
  return (Number.isFinite(cost) && cost > 0 ? cost : 0) + (Number.isFinite(searches) && searches > 0 ? searches * searchUsd : 0);
}

export function createSpendMeter({ file = '', now = Date.now, searchUsd = 0.005 } = {}) {
  let offset = 0, ino = -1, partial = '', byDay = new Map(), present = false;
  function read() {
    if (!file) return;
    let st; try { st = statSync(file); present = true; } catch { present = false; return; }
    if (st.ino !== ino || st.size < offset) { ino = st.ino; offset = 0; partial = ''; byDay = new Map(); }
    if (st.size === offset) return;
    let fd; try { fd = openSync(file, 'r'); } catch { return; }
    try {
      const want = Math.min(st.size - offset, 8 * 1024 * 1024), buf = Buffer.alloc(want);
      const n = readSync(fd, buf, 0, want, offset); offset += n;
      const lines = (partial + buf.subarray(0, n).toString('utf8')).split('\n'); partial = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        const usd = spendOfLine(e, searchUsd), at = Number(e?.t);
        if (!usd || !Number.isFinite(at)) continue;
        const d = kstDayOf(at); byDay.set(d, (byDay.get(d) || 0) + usd);
      }
    } finally { closeSync(fd); }
  }
  return {
    /** A spend file is configured and exists (else the experiment estimates spend per scan). */
    active() { read(); return present; },
    /** Measured spend ($) of a Korea day (default: today). */
    today(day = kstDayOf(now())) { read(); return byDay.get(day) || 0; },
  };
}
