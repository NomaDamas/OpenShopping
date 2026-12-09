// What the verdict of "내 규칙" says, in the shopper's language (the decision itself is lib/my-rules.js).
import { t, getLang } from './i18n.js';
import { formatMoney } from './units.js';
import { termLabel } from './my-rules.js';

const money = (v, cur) => formatMoney(v, cur, getLang());
/** A catalog key's name ("땅콩" / "Peanut" / "花生"), or a custom word as typed. */
export const termName = x => termLabel(x, getLang());
const names = terms => (terms || []).map(termName).join(' · ');
const same = (a, b) => String(a || '').replace(/\s+/g, '').toLowerCase() === String(b || '').replace(/\s+/g, '').toLowerCase();
const found = (label, word) => word && !same(label, word) ? ' (' + word + ')' : '';
const dietName = d => t('diet.' + d);

/** The short reason on a card ("땅콩 포함", "비건 아님 — 우유", "온라인보다 2,300원 비쌈"). */
export function reasonText(reason) {
  if (!reason) return '';
  switch (reason.kind) {
    case 'allergy': case 'skin': return t(reason.status === 'may' ? 'verdict.may' : 'verdict.contains', { x: termName(reason.terms[0]) });
    case 'diet': return t(reason.terms[0] === 'vegan' ? 'verdict.notVegan' : 'verdict.notVegetarian', { x: termName(reason.group) || reason.word });
    case 'budget': return t('verdict.overBudget', { gap: money(reason.gap, reason.budget.currency) });
    case 'price': return t(reason.dir === 'over' ? 'verdict.over' : 'verdict.under', { gap: money(reason.gap, reason.currency) });
    default: return '';
  }
}
/** { label: '주의', reason: '땅콩 포함', cls } for a verdict (null when there is none). */
export function verdictView(ev) {
  if (!ev?.verdict) return null;
  return { cls: ev.verdict, label: t('verdict.' + ev.verdict), reason: ev.verdict === 'pass' ? '' : reasonText(ev.reason) };
}
/** One line per rule for the detail: [{ status: 'fail' | 'may' | 'pass' | 'unknown' | 'info', text }]. */
export function ruleLines(ev) {
  if (!ev) return [];
  const out = [];
  for (const l of ev.lines) {
    if (l.kind === 'allergy' || l.kind === 'skin') {
      const x = names(l.terms);
      const text = l.status === 'fail' ? (l.source === 'name' ? t('rules.line.inName', { x }) : t('rules.line.contains', { x }) + found(x, l.word))
        : l.status === 'may' ? t('rules.line.may', { x }) + found(x, l.word)
        : l.status === 'pass' ? t('rules.line.none', { x }) : t(l.why === 'cut' ? 'rules.line.cut' : 'rules.line.unread', { x });
      out.push({ status: l.status, text });
    } else if (l.kind === 'diet') {
      const d = dietName(l.terms[0]);
      out.push({ status: l.status, text: l.status === 'fail' ? t('rules.line.dietNo', { d, x: termName(l.group) }) + found(termName(l.group), l.word)
        : l.status === 'pass' ? t('rules.line.dietOk', { d }) : t(l.why === 'unsure' ? 'rules.line.unsure' : l.why === 'cut' ? 'rules.line.cut' : 'rules.line.unread', { x: d }) });
    } else if (l.kind === 'budget') {
      const b = money(l.budget.amount, l.budget.currency);
      out.push({ status: l.status, text: l.status === 'fail' ? t('rules.line.budgetOver', { b, gap: money(l.gap, l.budget.currency) })
        : l.status === 'pass' ? t('rules.line.budgetOk', { b, p: money(l.price, l.budget.currency) }) : t('rules.line.budgetUnknown', { b }) });
    }
  }
  const p = ev.price;
  if (p) {
    const o = money(p.online, p.currency), gap = money(p.gap, p.currency);
    out.push({ status: p.kind === 'over' ? 'fail' : p.kind === 'cheaper' ? 'pass' : 'info',
      text: p.kind === 'over' ? t('rules.line.priceOver', { o, gap, n: p.pct }) : p.kind === 'cheaper' ? t('rules.line.priceUnder', { o, gap }) : t('rules.line.priceFair', { o, n: p.pct }) });
  }
  return out;
}
