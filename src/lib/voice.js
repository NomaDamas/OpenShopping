// Unified voice input with live loudness (0..1) for the rainbow edge aura — full duplex conversation:
//  - the microphone stays open; what you say types itself live into the ask box;
//  - each sentence is sent when you pause (~1.6 s), and listening goes straight on for the next one;
//  - answers can be spoken back (speak) while listening; talking over an answer stops it (barge-in);
//  - after ~8 s with nothing said, the microphone turns itself off.
// iOS app: native SFSpeechRecognizer + echo-cancelled speech (`webkit.messageHandlers.voice`). Android app: SpeechRecognizer
// bridge (restarted per sentence; answers pause listening because Android has no shared echo canceller here). Browsers: Web Speech.

const nativeHandler = () => globalThis.webkit?.messageHandlers?.voice;
const androidHandler = () => globalThis.HowMuchAndroidVoice;
const webSpeechCtor = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export function voiceSupported() {
  return typeof nativeHandler()?.postMessage === 'function' || typeof androidHandler()?.start === 'function' || typeof webSpeechCtor() === 'function';
}

export const SILENCE_SEND_MS = 1600, NO_SPEECH_OFF_MS = 10000;

// iOS can restart its transcript after a short pause inside one recognition task (the new partial holds only the words after
// the pause): the earlier words would be lost. A partial no longer than the last one that shares almost nothing with how the
// last one began (character pairs) is such a restart — a revision ("두 개" → "2개") keeps most pairs. The earlier words are then
// kept in front (unless the new text already repeats them).
const squash = v => String(v || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
const pairs = s => { const a = [...s], out = []; for (let i = 0; i + 1 < a.length; i++) out.push(a[i] + a[i + 1]); return out; };
export function transcriptRestarted(prev, next) {
  const a = squash(prev), b = squash(next);
  if ([...a].length < 4 || !b || b.length > a.length || a.startsWith(b)) return false;
  const head = new Set(pairs([...a].slice(0, [...b].length + 2).join(''))), mine = pairs(b);
  if (!mine.length) return !a.startsWith(b);
  return mine.filter(p => head.has(p)).length / mine.length < 0.3;
}

/**
 * Create a voice controller. start(locale) opens the microphone; every finished sentence arrives through onFinal(text)
 * (continuous: true keeps listening afterwards). stop() sends what is pending and closes; cancel() closes without sending.
 * speak(text) reads an answer aloud (barge-in stops it).
 */
export function createVoiceController({ onState, onText, onLevel, onFinal, onError, context = null, continuous = true, silenceMs = SILENCE_SEND_MS, noSpeechMs = NO_SPEECH_OFF_MS, stopWaitMs = 2500 } = {}) {
  let active = false;
  let quietTimer = 0;
  let latestText = '';
  let sentFinal = false;
  let recognition = null;
  let audioCtx = null;
  let micStream = null;
  let rafId = 0;
  let locale = 'ko-KR';
  let webBase = 0;          // Web Speech keeps one growing result list: results before this index were already sent
  let speaking = false;     // an answer is being read aloud
  let mutedUntil = 0;
  let restartedAt = 0;
  let duplex = false;
  let carry = '', rawPrev = '';   // iOS: words before a transcript restart (see transcriptRestarted), and the last raw partial
  let stopping = false, stopTimer = 0;   // iOS: stopped by the shopper, waiting for the recogniser's last words
  let stats = null;         // this session, for analytics (voice_session): partial results, restarts, the native side's report
  const newStats = () => ({ partials: 0, resets: 0 });
  const ctx = () => { try { const c = typeof context === 'function' ? context() : context; return Array.isArray(c) ? [...new Set(c.map(x => String(x || '').trim()).filter(x => x && x.length <= 40))].slice(0, 60) : []; } catch { return []; } };
  const withCtx = msg => { const c = ctx(); return c.length ? { ...msg, context: c } : msg; };   // words the recogniser should expect (cards on screen, commands)
  const clearHeard = () => { latestText = ''; carry = ''; rawPrev = ''; };
  let saying = '';          // the answer being read out: what the microphone hears of it is echo, anything else is the shopper       // iOS reports whether echo cancellation is really on; without it the microphone ignores the answer      // Android: the recogniser was just reopened (its "idle" right after a sentence is expected)       // Android / web: ignore the microphone while (and just after) the answer plays (no echo canceller)
  const nativeOn = () => typeof nativeHandler()?.postMessage === 'function';
  const androidOn = () => !nativeOn() && typeof androidHandler()?.start === 'function';

  const stopMeter = () => {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    onLevel?.(0);
  };

  // Re-armed by every new word and by loud audio (speech the recogniser has not written down yet).
  const heard = () => {
    clearTimeout(quietTimer);
    if (!active || stopping) return;
    quietTimer = setTimeout(() => {
      if (!active) return;
      if (latestText.trim()) { if (continuous) segment(); else stop(false, 'silence'); }
      else cancel('no_speech');
    }, latestText.trim() ? silenceMs : noSpeechMs);
  };
  const level = amp => { onLevel?.(amp); if (amp > 0.22 && latestText.trim()) heard(); };
  // Software echo check (full duplex without hardware echo cancellation): while an answer plays, words that are all part of
  // the answer are its own echo and ignored; other words are the shopper talking over it → stop the answer and listen afresh.
  const norm = v => String(v || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(Boolean);
  const isEcho = heardText => { const said = new Set(norm(saying)), words = norm(heardText); if (!words.length) return true; const own = words.filter(w => said.has(w) || [...said].some(s => s.startsWith(w) || w.startsWith(s))).length; return own / words.length >= 0.7; };
  const text = txt => {
    if (Date.now() < mutedUntil) return;
    const next = String(txt || '');
    if (speaking && !duplex && saying) {
      if (isEcho(next)) return;                     // the app hearing itself
      hush(); clearHeard();                         // barge-in: drop the echo part, listen to the shopper from here
      if (nativeOn()) { try { nativeHandler().postMessage(withCtx({ op: 'next' })); } catch { /* ignore */ } }
      onText?.(''); heard(); return;
    }
    if (next.trim() && speaking) hush();           // talking over the answer stops it
    if (next !== latestText) { latestText = next; heard(); }
    onText?.(latestText);
  };

  /** Send the sentence so far and keep listening for the next one. */
  function segment(nativeAlreadyNext = false) {
    const clean = latestText.trim();
    clearHeard();
    onText?.('');
    if (clean) onFinal?.(clean);
    if (!active) return;
    if (nativeOn()) { if (!nativeAlreadyNext) try { nativeHandler().postMessage(withCtx({ op: 'next' })); } catch { /* bridge gone */ } }
    else if (androidOn()) { restartedAt = Date.now(); try { androidHandler().start(locale); } catch { /* bridge gone */ } }
    else if (recognition) webBase = recognition._len ?? webBase;   // Web Speech: later results only
    heard();
  }

  const finish = (txt, cancelled = false, reason = 'end', error = '') => {
    clearTimeout(quietTimer); clearTimeout(stopTimer);
    const clean = String(txt ?? latestText).trim();
    const wasActive = active;
    active = false; stopping = false;
    clearHeard();
    stopMeter();
    const info = wasActive && stats ? { end_reason: reason, ...(error ? { error: String(error).slice(0, 80) } : {}), ...stats } : null;
    stats = null;
    if (!cancelled && !sentFinal && clean && wasActive) {   // before 'idle': the session counts this sentence
      sentFinal = true;
      onFinal?.(clean);
    }
    onState?.('idle', info);
  };

  async function startWebMeter() {
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active) { stopMeter(); return; }
      audioCtx = new AC();
      const src = audioCtx.createMediaStreamSource(micStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let smooth = 0;
      const tick = () => {
        if (!active) return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / buf.length);
        smooth = smooth * 0.55 + Math.min(1, rms * 5.2) * 0.45;
        level(smooth);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      onLevel?.(0.25);   // recognition can still run without the meter
    }
  }

  function start(loc = 'ko-KR') {
    if (active && stopping) finish(latestText, false, 'user_stop');   // tapped again while the last words were coming: send them, start afresh
    if (active) return true;
    locale = loc;
    stats = newStats();
    clearHeard();
    sentFinal = false;
    webBase = 0;
    active = true;
    onState?.('listening');
    onText?.('');
    heard();

    // 1) iOS / Android app bridge
    if (nativeOn() || androidOn()) {
      globalThis.__howmuchVoice = {
        onLevel: amp => { if (active) level(Math.max(0, Math.min(1, Number(amp) || 0))); },
        onText: (txt, isFinal) => {
          if (!active) return;
          let t = String(txt || '');
          // restart tracking only for what the shopper says (not the muted moment after an answer, not its echo, not empty partials)
          if (nativeOn() && t.trim() && Date.now() >= mutedUntil && !(speaking && !duplex && saying && isEcho(t))) {
            if (transcriptRestarted(rawPrev, t)) { carry = (carry + ' ' + rawPrev).trim(); if (stats) stats.resets++; }
            rawPrev = t;
            if (carry && !squash(t).startsWith(squash(carry))) t = (carry + ' ' + t).trim();
          }
          if (stats && t.trim()) stats.partials++;
          text(t);
          if (isFinal) {
            if (stopping) finish(latestText, false, 'user_stop');                      // the last words after the shopper stopped
            else if (continuous) segment(nativeOn()); else finish(latestText, false, 'final');   // iOS already opened its next task
          }
        },
        onSpeaking: on => { speaking = Boolean(on); if (!on) { saying = ''; if (!duplex) { mutedUntil = Date.now() + 300; clearHeard(); if (nativeOn()) { try { nativeHandler().postMessage(withCtx({ op: 'next' })); } catch { /* ignore */ } } } } },
        onDuplex: on => { duplex = Boolean(on); },
        // iOS: what happened on the phone's side (audio buffers, recogniser restarts and its last error, echo cancellation)
        onDiag: d => { if (stats && d && typeof d === 'object') for (const [k, v] of Object.entries(d)) if (/^[a-z_]{1,24}$/.test(k) && ['number', 'string', 'boolean'].includes(typeof v)) stats['ios_' + k] = typeof v === 'string' ? v.slice(0, 80) : v; },
        onState: (st, err) => {
          if (st === 'error') {
            const wasActive = active;
            if (wasActive) finish('', true, 'error', err || 'voice_error'); else { onLevel?.(0); onState?.('idle'); }
            onError?.(err || 'voice_error');
          } else if (st === 'idle' && active) {
            // Android ends its recogniser after every sentence: in a conversation, open it again.
            if (continuous && androidOn() && !stopping) { if (latestText.trim()) segment(); else if (Date.now() - restartedAt > 600) { restartedAt = Date.now(); try { androidHandler().start(locale); } catch { finish(latestText, false, 'android_end'); } } }
            else finish(latestText, false, stopping ? 'user_stop' : 'native_idle', err || '');
          }
        },
      };
      try {
        if (nativeOn()) nativeHandler().postMessage(withCtx({ op: 'start', locale }));
        else androidHandler().start(locale);
        return true;
      } catch {
        finish('', true, 'error', 'voice_unavailable');
        onError?.('voice_unavailable');
        return false;
      }
    }

    // 2) Web Speech API + Web Audio level meter
    const Ctor = webSpeechCtor();
    if (!Ctor) {
      finish('', true, 'error', 'voice_unsupported');
      onError?.('voice_unsupported');
      return false;
    }
    try {
      const rec = new Ctor();
      rec.lang = locale;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = e => {
        rec._len = e.results.length;
        let joined = '';
        for (let i = webBase; i < e.results.length; i++) joined += e.results[i][0]?.transcript || '';
        if (stats && joined.trim()) stats.partials++;
        text(joined.trim());
      };
      rec.onerror = e => {
        if (!active) return;
        const code = e?.error || 'voice_error';
        if (code === 'no-speech') { if (latestText) segment(); return; }
        finish('', true, 'error', code);
        if (code !== 'aborted') onError?.(code);
      };
      rec.onend = () => { if (active) { if (continuous) { try { webBase = 0; rec.start(); } catch { finish(latestText, false, 'web_end'); } } else finish(latestText, false, 'final'); } };
      recognition = rec;
      rec.start();
      void startWebMeter();
      return true;
    } catch {
      finish('', true, 'error', 'voice_unavailable');
      onError?.('voice_unavailable');
      return false;
    }
  }

  function stop(wait = true, reason = 'user_stop') {
    if (!active || stopping) return;
    // iOS: the recogniser still has the last ~0.5–1.5 s of speech (its final result comes after the microphone stops). Wait for
    // it (final text or the app's idle, at most stopWaitMs) instead of sending the partial text — or nothing — at once.
    // (After a silence the text is complete already: no wait.)
    if (nativeOn() && !wait) {
      try { nativeHandler().postMessage({ op: 'stop' }); } catch { /* bridge gone */ }
      clearTimeout(stopTimer); stopTimer = setTimeout(() => { if (active) finish(latestText, false, reason); }, 280);   // finish() clears it: never ends a newer session
      return;
    }
    if (nativeOn()) {
      try { nativeHandler().postMessage({ op: 'stop' }); } catch { finish(latestText, false, 'user_stop'); return; }
      stopping = true; clearTimeout(quietTimer); onLevel?.(0); onState?.('stopping');
      stopTimer = setTimeout(() => { if (active) finish(latestText, false, 'user_stop', 'stop_timeout'); }, stopWaitMs);
      return;
    }
    if (androidOn()) {
      try { androidHandler().stop(); } catch { /* bridge gone */ }
      clearTimeout(stopTimer); stopTimer = setTimeout(() => { if (active) finish(latestText, false, reason); }, 280);
      return;
    }
    try { recognition?.stop(); } catch { /* ignore */ }
    clearTimeout(stopTimer); stopTimer = setTimeout(() => { if (active) finish(latestText, false, reason); }, 220);
  }

  function cancel(reason = 'cancel') {
    if (!active) return;
    hush();
    if (nativeOn()) { try { nativeHandler().postMessage({ op: 'cancel' }); } catch { /* ignore */ } }
    else if (typeof androidHandler()?.cancel === 'function') { try { androidHandler().cancel(); } catch { /* ignore */ } }
    else { try { recognition?.abort(); } catch { /* ignore */ } }
    finish('', true, reason);
  }

  /** Read an answer aloud. iOS: echo-cancelled, the microphone keeps listening. Elsewhere the microphone ignores itself meanwhile. */
  function speak(say, speakFallback) {
    const clean = String(say || '').trim();
    if (!clean) return;
    const ms = Math.min(12000, 900 + clean.length * 85);   // rough length of the spoken answer
    saying = clean;
    if (nativeOn()) { try { nativeHandler().postMessage({ op: 'speak', text: clean, locale }); speaking = true; return; } catch { /* fall back */ } }
    mutedUntil = Date.now() + ms;
    speaking = true; setTimeout(() => { speaking = false; }, ms);
    if (androidOn() && typeof androidHandler()?.speak === 'function') { try { androidHandler().speak(clean, locale); return; } catch { /* fall back */ } }
    speakFallback?.(clean);
  }
  function hush() {
    if (!speaking) return;
    speaking = false; mutedUntil = 0; saying = '';
    if (nativeOn()) { try { nativeHandler().postMessage({ op: 'hush' }); } catch { /* ignore */ } }
    else if (typeof androidHandler()?.hush === 'function') { try { androidHandler().hush(); } catch { /* ignore */ } }
  }

  return { start, stop, cancel, speak, hush, isActive: () => active };
}
