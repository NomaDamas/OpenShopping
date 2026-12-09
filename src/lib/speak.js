// Short spoken feedback for AI Smart Glasses & hands-free audio mode.
// Uses Web SpeechSynthesis (works in Chrome/Safari/WKWebView/Android WebView) cleanly and never throws.

export function speakSupported() {
  return typeof globalThis.speechSynthesis?.speak === 'function' && typeof globalThis.SpeechSynthesisUtterance === 'function';
}

export function stopSpeaking() {
  try { globalThis.speechSynthesis?.cancel(); } catch {}
}

export function speakText(text, locale = 'ko-KR') {
  const clean = String(text || '').replace(/[*#`]+/g, '').trim().slice(0, 220);
  if (!clean || !speakSupported()) return false;
  try {
    globalThis.speechSynthesis.cancel();
    const u = new globalThis.SpeechSynthesisUtterance(clean);
    u.lang = locale;
    u.rate = 1.06;
    globalThis.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}
