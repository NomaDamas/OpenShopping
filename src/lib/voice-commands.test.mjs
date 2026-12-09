import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModeCommand, isChooseQuestion, parseOptionCommand } from './voice-commands.js';

test('mode commands: the new names (Target mode / Shelf / Pause in en, ko, zh) and the old aliases', () => {
  for (const q of ['진열대 스캔', '진열대 스캔으로 바꿔줘', '진열대로 바꿔', '매대 모드', '매대 스캔.', 'Shelf mode', 'shelf scan', 'Switch to shelf', 'shelf', '货架扫描', '切换到货架'])
    assert.equal(parseModeCommand(q), 'shelf', q);
  for (const q of ['타겟 모드', '타깃 모드로 바꿔줘', '타겟으로 바꿔', 'Target mode', 'switch to target mode', '目标模式'])
    assert.equal(parseModeCommand(q), 'single', q);
  for (const q of ['일시정지', '일시 정지해줘', '자동 인식 꺼', '자동인식 멈춰', 'Pause', 'pause scanning', '暂停'])
    assert.equal(parseModeCommand(q), 'off', q);
  for (const q of ['자동 인식 켜', '재개', '스캔 재개', 'resume', '继续扫描'])
    assert.equal(parseModeCommand(q), 'resume', q);
});

test('mode commands: questions that only mention a product or a mode are not commands', () => {
  for (const q of ['이 진열대에서 제일 싼 거', 'which shelf price is lower', 'shelf price of this?', '타겟 매장 가격', 'target price for this tv', '2개 중에 뭘 사야 돼', ''])
    assert.equal(parseModeCommand(q), null, q);
});

test('choose questions: which ONE of the items to take', () => {
  for (const q of ['네, 2개 중에 뭘 읽어야 될까?', '둘 중에 뭐가 나아', '이 중에 어떤 걸 사야 돼', '어느 거 살까', '어떤 거 먹을까', 'which one should I buy', 'which of these should I read?', 'Which should I get', '哪个更好'])
    assert.equal(isChooseQuestion(q), true, q);
  for (const q of ['원산지도 비교해줘', '100g당 가격', 'is it gluten free', '이거 얼마야'])
    assert.equal(isChooseQuestion(q), false, q);
});

test('option commands: a short phrase naming one option of the open card (more cases in options.test.mjs)', () => {
  const opts = [{ name: '256GB', price: 1300000 }, { name: '512GB', price: 1600000 }], colours = [{ name: 'Black', price: 19900 }, { name: 'White', price: 24900 }];
  for (const [q, want] of [['256기가', '256GB'], ['512 GB로', '512GB'], ['option 256GB', '256GB']]) assert.equal(parseOptionCommand(q, opts)?.name, want, q);
  for (const [q, want] of [['블랙', 'Black'], ['흰색으로 해줘', 'White'], ['黑色', 'Black']]) assert.equal(parseOptionCommand(q, colours)?.name, want, q);
  for (const q of ['진열대 스캔', '256기가 얼마야?', '이거 뭐야', 'compare these']) assert.equal(parseOptionCommand(q, opts), null, q);
  assert.equal(parseModeCommand('256기가'), null, 'not a mode command');
});
