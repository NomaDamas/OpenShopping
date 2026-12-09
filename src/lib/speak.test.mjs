import test from 'node:test';
import assert from 'node:assert/strict';
import { speakText, stopSpeaking, speakSupported } from './speak.js';

test('speakText sends cleaned text to speechSynthesis and returns true', () => {
  const prevSynth = globalThis.speechSynthesis, prevUtt = globalThis.SpeechSynthesisUtterance;
  const spoken = [];
  let cancelled = 0;
  globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; } };
  globalThis.speechSynthesis = { cancel: () => { cancelled++; }, speak: u => spoken.push(u) };
  try {
    assert.equal(speakSupported(), true);
    assert.equal(speakText('**2080 치약** 10g당 242원이에요.', 'ko-KR'), true);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].text, '2080 치약 10g당 242원이에요.');
    assert.equal(spoken[0].lang, 'ko-KR');
    stopSpeaking();
    assert.equal(cancelled, 2);
  } finally {
    globalThis.speechSynthesis = prevSynth;
    globalThis.SpeechSynthesisUtterance = prevUtt;
  }
});
