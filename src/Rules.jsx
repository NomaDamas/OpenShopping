// Settings → "내 규칙" (my rules): allergies / ingredients to avoid, diet, skin type and cosmetic ingredients to avoid, a budget
// per item. All optional, saved on this phone (lib/rules-store.js); "Keep in my account" only when logged in. The same rules can
// be said in the ask bar ("나 땅콩 알레르기 있어", "비건이야", "예산 3만원"; lib/my-rules.js parseRulesCommand).
import React, { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { t, useLang } from './lib/i18n.js';
import { formatMoney, formatPrice } from './lib/units.js';
import { unitOpts } from './lib/unit-prefs.js';
import { FOOD_KEYS, SKIN_KEYS, SKIN_TYPES, SKIN_SUGGEST, resolveTerm, isSkinKey, hasRules } from './lib/my-rules.js';
import { useRules, setRules, setRulesSync } from './lib/rules-store.js';
import { termName } from './lib/rules-text.js';
import { Sheet, Switch } from './ui.jsx';

const FIRST = 10;   // allergy chips shown before "More"
const toggle = (list, k) => list.includes(k) ? list.filter(x => x !== k) : [...list, k];
const BUDGET_EXAMPLE = { KRW: 30000, JPY: 3000, USD: 30, EUR: 30, GBP: 25, CNY: 200, TWD: 900, HKD: 200 };

/** Typed words → catalog keys where they name one (in the list that fits), else custom words. */
function addWords(rules, text, skin) {
  const next = { ...rules, avoid: [...rules.avoid], avoidText: [...rules.avoidText], skinAvoid: [...rules.skinAvoid], skinAvoidText: [...rules.skinAvoidText] };
  for (const w of String(text || '').split(/[,，、\n]+/).map(x => x.trim()).filter(Boolean)) {
    const k = resolveTerm(w);
    if (k && isSkinKey(k)) next.skinAvoid.push(k); else if (k) next.avoid.push(k);
    else (skin ? next.skinAvoidText : next.avoidText).push(w);
  }
  return next;
}

function Chips({ keys, on, onToggle, suggest = [] }) {
  return <div className="site-chips rule-chips">{keys.map(k => { const sel = on.includes(k); return <button key={k} type="button" className={'site-chip' + (sel ? ' on' : '') + (!sel && suggest.includes(k) ? ' suggest' : '')} aria-pressed={sel} onClick={() => onToggle(k)}>{sel ? <Check size={13} /> : <Plus size={12} />}{termName(k)}</button>; })}</div>;
}
function Custom({ words, onRemove }) {
  if (!words.length) return null;
  return <div className="site-chips rule-chips">{words.map(w => <button key={w} type="button" className="site-chip on extra" aria-label={t('rules.removeAria', { x: w })} onClick={() => onRemove(w)}><Check size={13} />{w}<X size={12} /></button>)}</div>;
}
function AddBox({ onAdd, label }) {
  const [draft, setDraft] = useState('');
  return <form className="site-add" onSubmit={e => { e.preventDefault(); if (draft.trim()) { onAdd(draft); setDraft(''); } }}>
    <input value={draft} onChange={e => setDraft(e.target.value)} placeholder={t('rules.addPh')} aria-label={label} maxLength={60} enterKeyHint="done" />
    <button className="primary" type="submit"><Plus size={16} />{t('rules.add')}</button></form>;
}

export function RulesSheet({ close }) {
  useLang();
  const { rules, sync, account } = useRules();
  const [more, setMore] = useState(() => rules.avoid.some(k => FOOD_KEYS.indexOf(k) >= FIRST));
  const cur = rules.budget?.currency || unitOpts().currency;
  const [budget, setBudget] = useState(rules.budget ? String(rules.budget.amount) : '');
  const save = next => setRules(next, 'settings');
  const saveBudget = e => { e?.preventDefault(); const n = Number(String(budget).replace(/[^\d.]/g, '')); save({ ...rules, budget: n > 0 ? { amount: n, currency: cur } : null }); if (!(n > 0)) setBudget(''); };
  const suggest = SKIN_SUGGEST[rules.skin] || [];
  return <Sheet label={t('rules.title')} onClose={close}>
    <h2>{t('rules.title')}</h2>
    <p className="sheet-sub">{t('rules.sub')}</p>

    <div className="rules-sec" data-sec="allergy">
      <div className="row"><span>{t('rules.allergy')}</span></div>
      <Chips keys={more ? FOOD_KEYS : FOOD_KEYS.slice(0, FIRST)} on={rules.avoid} onToggle={k => save({ ...rules, avoid: toggle(rules.avoid, k) })} />
      <button type="button" className="link-btn rules-more" aria-expanded={more} onClick={() => setMore(m => !m)}>{more ? t('rules.less') : t('rules.more')}</button>
      <Custom words={rules.avoidText} onRemove={w => save({ ...rules, avoidText: rules.avoidText.filter(x => x !== w) })} />
      <AddBox label={t('rules.allergy')} onAdd={text => save(addWords(rules, text, false))} />
    </div>

    <div className="row"><span>{t('rules.diet')}</span><div className="seg" role="group" aria-label={t('rules.diet')}>
      {[['', t('diet.none')], ['vegetarian', t('diet.vegetarian')], ['vegan', t('diet.vegan')]].map(([k, n]) => <button key={k || 'none'} className={rules.diet === k ? 'on' : ''} aria-pressed={rules.diet === k} onClick={() => save({ ...rules, diet: k })}>{n}</button>)}</div></div>

    <div className="rules-sec" data-sec="skin">
      <div className="row"><span>{t('rules.skin')}</span></div>
      <div className="site-chips rule-chips" role="group" aria-label={t('rules.skin')}>{['', ...SKIN_TYPES].map(k => <button key={k || 'none'} type="button" className={'site-chip' + (rules.skin === k ? ' on' : '')} aria-pressed={rules.skin === k} onClick={() => save({ ...rules, skin: k })}>{rules.skin === k && <Check size={13} />}{t(k ? 'skin.' + k : 'skin.none')}</button>)}</div>
      <div className="row"><span>{t('rules.skinAvoid')}{suggest.length > 0 && <small className="row-note">{t('rules.suggest', { s: t('skin.' + rules.skin) })}</small>}</span></div>
      <Chips keys={SKIN_KEYS} on={rules.skinAvoid} suggest={suggest} onToggle={k => save({ ...rules, skinAvoid: toggle(rules.skinAvoid, k) })} />
      <Custom words={rules.skinAvoidText} onRemove={w => save({ ...rules, skinAvoidText: rules.skinAvoidText.filter(x => x !== w) })} />
      <AddBox label={t('rules.skinAvoid')} onAdd={text => save(addWords(rules, text, true))} />
    </div>

    <div className="rules-sec" data-sec="budget">
      <div className="row"><span>{t('rules.budget')}<small className="row-note">{rules.budget ? formatMoney(rules.budget.amount, rules.budget.currency) + ' · ' : ''}{t('rules.budgetNote')}</small></span></div>
      <form className="site-add" onSubmit={saveBudget}>
        <input value={budget} onChange={e => setBudget(e.target.value)} inputMode="decimal" placeholder={t('rules.budgetPh', { e: formatPrice(BUDGET_EXAMPLE[cur] || 30, cur) })} aria-label={t('rules.budget') + ' (' + cur + ')'} enterKeyHint="done" />
        <button className="primary" type="submit">{t('rules.budgetSave')}</button>
        {rules.budget && <button type="button" className="option" onClick={() => { setBudget(''); save({ ...rules, budget: null }); }}>{t('rules.budgetClear')}</button>}
      </form>
    </div>

    <p className="dt-note">{t('rules.voice')}</p>
    {account && <div className="row"><span>{t('rules.sync')}<small className="row-note">{t('rules.syncNote')}</small></span><Switch on={sync} label={t('rules.sync')} onClick={() => setRulesSync(!sync)} /></div>}
    {hasRules(rules) && <button className="option" onClick={() => { setBudget(''); save({}); }}>{t('rules.clear')}</button>}
  </Sheet>;
}
