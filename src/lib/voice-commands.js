// Spoken / typed app commands that switch the scan mode, and "which one of these?" questions. Pure helpers (tested in
// voice-commands.test.mjs), used by askDecision (src/main.jsx) and the question classifier (analytics.js).
//
// Mode names in the UI (i18n): Target mode / Shelf / Pause · 타겟 모드 / 진열대 스캔 / 일시정지 · 目标模式 / 货架扫描 / 暂停.
// The old names stay as aliases (매대 모드 / 매대 스캔 / shelf mode / 자동 인식 꺼·켜). Commands are matched at the start of
// what was said, so a question that only mentions a mode ("진열대 스캔은 어떻게 써?") is still a question … unless it starts
// with the name; recognisers add punctuation, which is ignored.

const SHELF = /^(?:(?:매대|진열대)\s*(?:모드|스캔)|진열대\s*(?:으로|로)?\s*(?:바꿔|전환|켜)|shelf\s*(?:mode|scan)|(?:switch|go|change)\s+to\s+(?:the\s+)?shelf|shelf[.!。]?$|货架(?:扫描|模式)|(?:切换到?|切到)\s*货架)/i;
const SINGLE = /^(?:(?:타겟|타깃)\s*(?:모드|으로|로)|target\s*mode|(?:switch|go|change)\s+to\s+(?:the\s+)?target|目标模式|(?:切换到?|切到)\s*目标)/i;
const PAUSE = /^(?:자동\s*인식\s*(?:꺼|잠궈|멈춰|일시\s*정지|pause)|일시\s*정지|(?:pause|stop)\s+scan(?:ning)?|pause[.!。]?$|暂停)/i;
const RESUME = /^(?:자동\s*인식\s*(?:켜|풀어|재개|resume)|(?:스캔\s*)?재개|resume|继续(?:扫描)?)/i;

/** 'shelf' | 'single' | 'off' | 'resume' for a mode command, else null. */
export function parseModeCommand(text) {
  const q = String(text || '').trim();
  if (!q) return null;
  if (PAUSE.test(q)) return 'off';
  if (RESUME.test(q)) return 'resume';
  if (SHELF.test(q)) return 'shelf';
  if (SINGLE.test(q)) return 'single';
  return null;
}

/** The shopper asks which ONE of the items in front of them to take ("둘 중에 뭘 읽어야 돼?", "which of these should I get?"). */
const CHOOSE = /(?:둘|두\s*개|2\s*개|세\s*개|3\s*개|이\s*중|이것들?\s*중|그\s*중)\s*(?:중|중에|중에서)?\s*(?:뭘|뭐|무엇|어느|어떤|어떤\s*걸|어떤\s*게)|(?:뭘|뭐를|어느\s*(?:거|것|게|걸|쪽)|어떤\s*(?:거|것|게|걸))\s*(?:사|살|골라|고를|읽|먹|마시|써|쓸|입|봐|볼|해|할|선택|추천)|which\s+(?:one|of)|which\s+(?:\w+\s+)?should\s+i|(?:哪个|哪一个|选哪)/i;
export const isChooseQuestion = text => CHOOSE.test(String(text || ''));

/** "256기가" / "블랙" / "2개입" while a card with options is open: the option it names (lib/options.js), else null. */
export { parseOptionCommand } from './options.js';

/** "이거 장바구니에 담아줘" / "둘 다 담아줘" / "장바구니 보여줘": { action: 'add', which } | { action: 'show' } (lib/cart.js), else null. */
export { parseCartCommand } from './cart.js';

/** "나 땅콩 알레르기 있어" / "비건이야" / "예산 3만원" / "내 규칙 보여줘": a "my rules" command (lib/my-rules.js), else null. */
export { parseRulesCommand } from './my-rules.js';

/** Words the speech recogniser should expect besides the products on screen (iOS contextualStrings). */
export const VOICE_WORDS = ['타겟 모드', '진열대 스캔', '일시정지', '재개', '비교해줘', '골라줘', '추천해줘', '가성비', '단위 가격', '장바구니', '장바구니에 담아줘', '장바구니 보여줘', '알레르기', '비건', '내 규칙', '예산', 'Target mode', 'Shelf', 'Pause', 'compare', 'add to cart', 'cart', 'allergic', 'vegan', 'my rules', '目标模式', '货架扫描', '暂停', '购物车'];
