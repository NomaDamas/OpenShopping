import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceController, voiceSupported, transcriptRestarted } from './voice.js';

test('voice controller uses native iOS bridge when present and forwards level + final text', () => {
  const prevWebkit = globalThis.webkit;
  const sent = [];
  globalThis.webkit = { messageHandlers: { voice: { postMessage: m => sent.push(m) } } };
  try {
    assert.equal(voiceSupported(), true);
    const levels = [], finals = [], texts = [], states = [];
    const vc = createVoiceController({
      continuous: false,
      onState: s => states.push(s),
      onText: t => texts.push(t),
      onLevel: l => levels.push(l),
      onFinal: f => finals.push(f),
    });
    assert.equal(vc.start('ko-KR'), true);
    assert.deepEqual(sent[0], { op: 'start', locale: 'ko-KR' });
    globalThis.__howmuchVoice.onLevel(0.75);
    globalThis.__howmuchVoice.onText('잇몸에 좋은 가성비', false);
    globalThis.__howmuchVoice.onText('잇몸에 좋은 가성비 뭐야', true);
    assert.equal(levels[0], 0.75);
    assert.deepEqual(finals, ['잇몸에 좋은 가성비 뭐야']);
    assert.equal(states.at(-1), 'idle');
    assert.equal(vc.isActive(), false);
  } finally {
    globalThis.webkit = prevWebkit;
    delete globalThis.__howmuchVoice;
  }
});

test('voice controller uses native Android bridge when present', () => {
  const prev = globalThis.HowMuchAndroidVoice;
  const calls = [];
  globalThis.HowMuchAndroidVoice = { start: l => calls.push(['start', l]), stop: () => calls.push(['stop']), cancel: () => calls.push(['cancel']) };
  try {
    assert.equal(voiceSupported(), true);
    const finals = [];
    const vc = createVoiceController({ onFinal: f => finals.push(f) });
    assert.equal(vc.start('ko-KR'), true);
    assert.deepEqual(calls[0], ['start', 'ko-KR']);
    globalThis.__howmuchVoice.onText('아까 본 치약 비교', true);
    assert.deepEqual(finals, ['아까 본 치약 비교']);
  } finally {
    if (prev) globalThis.HowMuchAndroidVoice = prev; else delete globalThis.HowMuchAndroidVoice;
    delete globalThis.__howmuchVoice;
  }
});

test('voice controller reports unsupported cleanly when neither native nor Web Speech exists', () => {
  const prevWebkit = globalThis.webkit;
  const prevSR = globalThis.SpeechRecognition;
  const prevWSR = globalThis.webkitSpeechRecognition;
  delete globalThis.webkit;
  delete globalThis.SpeechRecognition;
  delete globalThis.webkitSpeechRecognition;
  try {
    assert.equal(voiceSupported(), false);
    const errs = [];
    const vc = createVoiceController({ onError: e => errs.push(e) });
    assert.equal(vc.start('ko-KR'), false);
    assert.deepEqual(errs, ['voice_unsupported']);
  } finally {
    if (prevWebkit) globalThis.webkit = prevWebkit;
    if (prevSR) globalThis.SpeechRecognition = prevSR;
    if (prevWSR) globalThis.webkitSpeechRecognition = prevWSR;
  }
});

test('voice sends by itself after a short silence, and turns off without sending when nothing is said', async () => {
  const prevWebkit = globalThis.webkit;
  const sent = [];
  globalThis.webkit = { messageHandlers: { voice: { postMessage: m => sent.push(m) } } };
  try {
    const finals = [], states = [];
    const vc = createVoiceController({ continuous: false, onFinal: f => finals.push(f), onState: s => states.push(s), silenceMs: 60, noSpeechMs: 120 });
    vc.start('ko-KR');
    globalThis.__howmuchVoice.onText('삼겹살', false);
    await new Promise(r => setTimeout(r, 30));
    globalThis.__howmuchVoice.onText('삼겹살 어디가 싸', false);   // still talking: the timer restarts
    await new Promise(r => setTimeout(r, 40));
    assert.equal(vc.isActive(), true, 'not cut off mid-sentence');
    await new Promise(r => setTimeout(r, 400));                   // quiet → stop → final text sent
    assert.deepEqual(sent.map(m => m.op), ['start', 'stop']);
    assert.deepEqual(finals, ['삼겹살 어디가 싸']);
    assert.equal(vc.isActive(), false);

    sent.length = 0; finals.length = 0;
    vc.start('ko-KR');
    await new Promise(r => setTimeout(r, 200));                   // nothing said → mic off, nothing sent
    assert.deepEqual(sent.map(m => m.op), ['start', 'cancel']);
    assert.deepEqual(finals, []);
    assert.equal(states.at(-1), 'idle');
  } finally {
    globalThis.webkit = prevWebkit;
    delete globalThis.__howmuchVoice;
  }
});

test('full duplex: each sentence is sent on a pause while the microphone stays open; silence turns it off; talking over an answer stops it', async () => {
  const prevWebkit = globalThis.webkit;
  const sent = [];
  globalThis.webkit = { messageHandlers: { voice: { postMessage: m => sent.push(m) } } };
  try {
    const finals = [], states = [];
    const vc = createVoiceController({ onFinal: f => finals.push(f), onState: s => states.push(s), silenceMs: 50, noSpeechMs: 150 });
    vc.start('ko-KR');
    globalThis.__howmuchVoice.onDuplex(true);                          // the app reports echo cancellation on
    globalThis.__howmuchVoice.onText('삼겹살 가격 알려줘', false);
    await new Promise(r => setTimeout(r, 90));
    assert.deepEqual(finals, ['삼겹살 가격 알려줘']); assert.equal(vc.isActive(), true, 'still listening after the first sentence');
    assert.ok(sent.some(m => m.op === 'next'), 'asks the app for the next sentence');
    vc.speak('한돈 삼겹살이 1,350원 싸요');
    assert.ok(sent.some(m => m.op === 'speak'));
    globalThis.__howmuchVoice.onSpeaking(true);
    globalThis.__howmuchVoice.onText('제일 싼 걸로', false);           // barge-in
    assert.ok(sent.some(m => m.op === 'hush'), 'talking over the answer stops it');
    globalThis.__howmuchVoice.onText('제일 싼 걸로 골라줘', true);      // the app finished this sentence itself
    assert.deepEqual(finals, ['삼겹살 가격 알려줘', '제일 싼 걸로 골라줘']);
    await new Promise(r => setTimeout(r, 260));                       // nothing more said → off, nothing extra sent
    assert.equal(vc.isActive(), false); assert.equal(states.at(-1), 'idle'); assert.equal(finals.length, 2);
  } finally {
    globalThis.webkit = prevWebkit;
    delete globalThis.__howmuchVoice;
  }
});

test('without echo cancellation: its own answer is ignored, the shopper talking over it stops it (software full duplex)', () => {
  const prevWebkit = globalThis.webkit;
  const sent = [];
  globalThis.webkit = { messageHandlers: { voice: { postMessage: m => sent.push(m) } } };
  try {
    const texts = [];
    const vc = createVoiceController({ onText: t => texts.push(t), silenceMs: 50, noSpeechMs: 150 });
    vc.start('ko-KR');
    globalThis.__howmuchVoice.onDuplex(false);
    vc.speak('한돈 삼겹살이 1,350원 싸요');
    globalThis.__howmuchVoice.onSpeaking(true);
    globalThis.__howmuchVoice.onText('한돈 삼겹살이', false);          // its own voice through the speaker
    assert.equal(texts.filter(Boolean).length, 0, 'echo ignored');
    globalThis.__howmuchVoice.onText('한돈 삼겹살이 잠깐 치약도 보여줘', false);   // the shopper cuts in
    assert.ok(sent.some(m => m.op === 'hush'), 'answer stopped'); assert.ok(sent.some(m => m.op === 'next'), 'listening afresh');
    globalThis.__howmuchVoice.onText('치약도 보여줘', false);
    assert.equal(texts.filter(Boolean).at(-1), '치약도 보여줘');
    vc.cancel();
  } finally { globalThis.webkit = prevWebkit; delete globalThis.__howmuchVoice; }
});

test('iOS: stopping waits for the recogniser\'s last words, and voice_session learns why it ended', async () => {
  const prevWebkit = globalThis.webkit;
  const sent = [];
  globalThis.webkit = { messageHandlers: { voice: { postMessage: m => sent.push(m) } } };
  try {
    const finals = [], states = [], infos = [];
    const order = [];
    const vc = createVoiceController({ onFinal: f => { finals.push(f); order.push('final'); }, onState: (s, info) => { states.push(s); order.push(s); if (info) infos.push(info); }, context: () => ['CRUNO 칩', '진열대 스캔', ''], stopWaitMs: 200 });
    vc.start('ko-KR');
    assert.deepEqual(sent[0], { op: 'start', locale: 'ko-KR', context: ['CRUNO 칩', '진열대 스캔'] }, 'words on screen go to the recogniser');
    globalThis.__howmuchVoice.onText('둘 중에', false);
    vc.stop();                                                        // the shopper lets go of the mic mid-sentence
    assert.equal(vc.isActive(), true, 'still waiting for the last words');
    assert.equal(states.at(-1), 'stopping');
    globalThis.__howmuchVoice.onDiag({ buffers: 120, restarts: 0, task_error: '', vp: true, 'bad key': 1 });
    globalThis.__howmuchVoice.onText('둘 중에 뭘 읽어야 될까', true);   // the recogniser's final result after the microphone stopped
    assert.deepEqual(finals, ['둘 중에 뭘 읽어야 될까']);
    assert.equal(vc.isActive(), false);
    assert.deepEqual(order.slice(-2), ['final', 'idle'], 'the sentence is sent before the session ends (voice_session counts it)');
    assert.deepEqual(infos.at(-1), { end_reason: 'user_stop', partials: 2, resets: 0, ios_buffers: 120, ios_restarts: 0, ios_task_error: '', ios_vp: true });

    vc.start('ko-KR');                                                 // no final from the app: sent after stopWaitMs anyway
    globalThis.__howmuchVoice.onText('삼겹살', false);
    vc.stop();
    await new Promise(r => setTimeout(r, 260));
    assert.deepEqual(finals, ['둘 중에 뭘 읽어야 될까', '삼겹살']);
    assert.equal(infos.at(-1).end_reason, 'user_stop');
    assert.equal(infos.at(-1).error, 'stop_timeout');

    vc.start('ko-KR');                                                 // an error from the app ends it with the code
    globalThis.__howmuchVoice.onState('error', 'audio_engine:-10868');
    assert.deepEqual([infos.at(-1).end_reason, infos.at(-1).error], ['error', 'audio_engine:-10868']);
  } finally {
    globalThis.webkit = prevWebkit;
    delete globalThis.__howmuchVoice;
  }
});

test('iOS: a transcript that restarts after a pause keeps the words said before it', () => {
  assert.equal(transcriptRestarted('네 2개 중에 뭘', '읽어야'), true);
  assert.equal(transcriptRestarted('네 두 개 중에', '네, 2개 중에'), false, 'a revision is not a restart');
  assert.equal(transcriptRestarted('삼겹살 어디', '삼겹살 어디가 싸'), false);
  assert.equal(transcriptRestarted('', '삼겹살'), false);
  const prevWebkit = globalThis.webkit;
  globalThis.webkit = { messageHandlers: { voice: { postMessage: () => {} } } };
  try {
    const finals = [], texts = [], infos = [];
    const vc = createVoiceController({ continuous: false, onFinal: f => finals.push(f), onText: t => texts.push(t), onState: (s, info) => { if (info) infos.push(info); } });
    vc.start('ko-KR');
    globalThis.__howmuchVoice.onText('네, 2개 중에', false);
    globalThis.__howmuchVoice.onText('뭘 읽어야', false);              // iOS dropped the first words after the pause
    assert.equal(texts.at(-1), '네, 2개 중에 뭘 읽어야');
    globalThis.__howmuchVoice.onText('뭘 읽어야 될까?', true);
    assert.deepEqual(finals, ['네, 2개 중에 뭘 읽어야 될까?']);
    assert.equal(infos.at(-1).resets, 1);
  } finally {
    globalThis.webkit = prevWebkit;
    delete globalThis.__howmuchVoice;
  }
});
