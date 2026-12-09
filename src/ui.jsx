import { apiFetch } from './lib/engine-client.js';
import { liftAvailable } from './lib/native-lift.js';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, ExternalLink, Star, X, Check, Camera, Mic, MicOff, Send, Sparkles, ArrowLeftRight, Lock, Unlock, Eye, Trophy, Package, Wallet, Plus, Scale, Keyboard, ShoppingCart } from 'lucide-react';
import { t, setLang, getLang, useLang, numberFormat } from './lib/i18n.js';
import { summarizeCard, amount, spatialHandoff, unitLabelOf, countryName, currencyName, toParticle, subjectParticle, dualText, amountsIn } from './lib/price-card.js';
import { country, useCountry, flagOf, COUNTRY_LIST, supported as shopSearch, marketOf as searchRegionOf } from './lib/country.js';
import { formatPrice, REGION_CHOICES, parseProductInfo, rateFromLabel, formatUnitLabel, roundMoney } from './lib/units.js';
import { unitOpts, getRegionPref, setRegionPref, getExtraRegions, toggleExtraRegion, getOverseasPref, setOverseasPref, getLocalStorePref, setLocalStorePref, getLocalHint, getUnitsPref, setUnitsPref, deviceRegion, effectiveRegion, useUnitPrefs, searchRegion, defaultSites, getSitePrefs, setSitePrefs, regionName } from './lib/unit-prefs.js';
import { MARKET_SITES } from '../server/markets.mjs';
import WorldAnchorButton from './WorldAnchorButton.jsx';
import { haptic } from './lib/haptic.js';
import { ordinal, sellerOf, isComparisonSite, shopName } from './lib/shops.js';
import { track, linkSummary, analytics, analyticsEnabled, analyticsConfigured, setAnalyticsEnabled } from './lib/analytics.js';
import { useAccount, readProfile, setConsent, openOnboarding, logout, deleteAccount, shopRegionChanged } from './lib/account.js';
import { optionView, optionPrice, sameOption } from './lib/options.js';
import { criterionId } from './lib/criteria.js';
import { criteriaView, criterionText } from './lib/criteria-view.js';
import { evaluate, jobFacts, rowFacts } from './lib/my-rules.js';
import { verdictView, ruleLines } from './lib/rules-text.js';
import { useRules, getRules } from './lib/rules-store.js';
import { googleKeyOf, setGoogleKey, openKeys, useKeys } from './lib/byok.js';
import { trialMode as trialOnNow } from './lib/experiment.js';
import { NeedKeys, limitCardText } from './Keys.jsx';

export const REPO_URL = 'https://github.com/NomaDamas/OpenShopping';

/** What to call an object: "Brand Model", else the confirmed candidate / identified name / search query subject, else a neutral word. */
export function nameOf(o) {
  if (o.phase === 'person') return t('card.person');
  const r = o.result, id = r?.identity;
  const model = id?.model ? [id.brand, id.model].filter(Boolean).join(' ') : '';
  if (model) return model;
  if (r?.candidates?.[0]?.name) return r.candidates[0].name;
  if (o.candidate?.name) return o.candidate.name;
  const act = Array.isArray(o.activity) ? o.activity : [];
  for (let i = act.length - 1; i >= 0; i--) {
    if (act[i]?.kind === 'identified' && act[i].text) return act[i].text;
  }
  for (let i = act.length - 1; i >= 0; i--) {
    if (act[i]?.kind === 'search' && act[i].text) {
      const cleaned = act[i].text.replace(/\s*(최저가|가격|시세|lowest\s*price|price)\s*$/i, '').trim();
      if (cleaned) return cleaned;
    }
  }
  return t('card.object');
}
/** What the research agents are really doing, as short text ("Searching “Switch OLED price”", "Reading enuri.com"). */
export const stepText = st => !st ? '' : st.kind === 'shops' ? t('act.shops', { text: String(st.text || '').split(',').map(h => h.trim()).filter(Boolean).slice(0, 4).map(h => shopName(h, getLang())).join('·') })
  : t('act.' + st.kind, { text: st.text || '', n: st.n ?? '' });
/** A reused answer (the same product verified within the last hours): its age, and "rechecking" while the refresh runs. */
export function checkedText(o) {
  if (!o?.reused || !Number.isFinite(o.reused.at)) return '';
  const m = Math.max(0, Math.floor((Date.now() - o.reused.at) / 60000)), when = m < 1 ? t('card.checkedNow') : m < 60 ? t('card.checkedMin', { n: m }) : t('card.checkedHour', { n: Math.floor(m / 60) });
  return o.refreshing ? `${when} · ${t('card.rechecking')}` : when;
}
export function stages(o) {
  const a = o.activity || [], done = a.filter(s => s.kind === 'agentDone').length;
  return { flags: [a.some(s => s.kind === 'identified') || Boolean(o.candidate), a.some(s => s.kind === 'search' || s.kind === 'open'), done >= 1, a.some(s => s.kind === 'compare') || done >= 2], done };
}
const busy = o => ['segmenting', 'identifying', 'loading'].includes(o.phase);
/** A card that can go into the cart: priced online (not a person, a type estimate, a market unit price or a tag-only card). */
export const cartable = o => Boolean(o?.result && !busy(o) && !o.error && ['complete', 'completed', 'partial'].includes(o.phase) && !['type_estimate', 'market_unit'].includes(o.result.pricingMode) && (o.result.offers?.length || o.sellers?.length));
export const stateText = o => o.phase === 'needKeys' ? (o.byokCode === 'experiment_limit' ? limitCardText(o.limitKind) : t('st.needKeys')) : o.error ? t('st.failed') : o.waiting ? t('busy.waiting') : o.phase === 'segmenting' ? t('st.segmenting') : o.phase === 'identifying' ? t('st.identifying') : o.phase === 'loading' ? t('st.searching')
  : o.phase === 'tagOnly' ? (o.storePrice ? '' : t('st.tagOnly')) : o.phase === 'research_unavailable' ? t('st.unavailable') : o.phase === 'followup_required' ? t('st.needModel') : o.visibility === 'reacquiring' ? t('st.reacquiring') : o.visibility === 'lost' ? t('st.lost') : '';
export function priceOf(o, fun) {
  if (!o.result && o.preliminary && busy(o)) return formatPrice(o.preliminary.price, o.preliminary.currency || unitOpts().currency);
  if (o.phase === 'person') return fun && o.coins ? '₩' + o.coins.price.toLocaleString(numberFormat()) : '—';
  if (busy(o) || o.phase === 'tagOnly') return '';
  return optionText(optionView(o)) || summarizeCard(o.result).price;
}
/** A card with options (lib/options.js): the chosen option's price, else the options' range ("₩19,900~29,900"), else ''. */
export function optionText(v) {
  if (!v) return '';
  if (v.choice) return amount(v.choice.price, v.choice.currency);
  if (!v.options?.length) return '';
  const lo = amount(v.min, v.currency), hi = amount(v.max, v.currency);
  return v.max > v.min && lo && hi ? lo + '~' + hi.replace(/^[^\d]+/, '') : lo;
}
/** The small line under a card's price: the option shown ("Option: 256GB"), or that the price depends on one. */
export function optionNote(v) {
  if (!v) return '';
  if (v.choice) return t('option.chosen', { name: v.choice.name });
  if (v.chips) return t('option.choose');
  return v.fixed ? t('option.chosen', { name: v.fixed }) : '';
}

// ── "내 규칙": the verdict on a card / detail / compare / shelf row (decided in lib/my-rules.js) ──────────────────────────────
/** The verdict for a research card with the shopper's rules (null: nothing to say). */
export const verdictOfJob = (o, rules = getRules()) => evaluate(rules, jobFacts(o, { currency: unitOpts().currency }));
/** The verdict for a shelf / memory / compare row. */
export const verdictOfRow = (e, rules = getRules()) => evaluate(rules, rowFacts(e, { currency: unitOpts().currency }));
const verdictsSeen = new Set();
/** How many rules are set (each avoided ingredient, the diet, the skin type, the budget). */
export const ruleCount = r => r.avoid.length + r.avoidText.length + r.skinAvoid.length + r.skinAvoidText.length + (r.diet ? 1 : 0) + (r.skin ? 1 : 0) + (r.budget ? 1 : 0);
/** verdict_shown once per item, verdict and place (the kinds of rules behind it, never the terms). */
export function noteVerdict(id, ev, surface) {
  const v = ev?.verdict; if (!v || id == null) return;
  const k = surface + '|' + id + '|' + v; if (verdictsSeen.has(k)) return; verdictsSeen.add(k);
  if (verdictsSeen.size > 500) verdictsSeen.delete(verdictsSeen.values().next().value);
  track('verdict_shown', { verdict: v, rule_kinds: ev.kinds, surface });
}
/** The small verdict chip: "주의 · 땅콩 포함", "비쌈 · 온라인보다 2,300원 비쌈", "통과". */
export function VerdictChip({ ev, className = '' }) {
  const vv = verdictView(ev); if (!vv) return null;
  return <span className={'verdict ' + vv.cls + (className ? ' ' + className : '')} data-verdict={vv.cls} aria-label={t('verdict.aria', { v: vv.label, r: vv.reason || vv.label })}><b>{vv.label}</b>{vv.reason && <span className="verdict-why">{vv.reason}</span>}</span>;
}
const RULE_MARK = { fail: '!', may: '!', pass: '✓', unknown: '?', info: '·' };
/** Detail: the verdict and one line per rule, the ingredients scan when a rule needs it, and "Edit rules". */
function RulesBlock({ ev, onScan, onEdit }) {
  const lines = ruleLines(ev);
  if (!lines.length) return null;
  return <div className="dt-part dt-rules">
    <div className="dt-rules-head"><small className="dt-cap">{t('rules.title')}</small><VerdictChip ev={ev} />{onEdit && <button type="button" className="link-btn" onClick={onEdit}>{t('rules.edit')}</button>}</div>
    <ul className="rule-lines">{lines.map((l, i) => <li key={i} className={'rule-line ' + l.status}><i aria-hidden="true">{RULE_MARK[l.status]}</i><span>{l.text}</span></li>)}</ul>
    {ev.scanIngredients && onScan && <button className="option" onClick={onScan}><Camera size={17} />{t('detail.scanIngredients')}</button>}
  </div>;
}

/** Bottom sheet: swipe down, drag the handle, or tap outside to close. No close button. */
export function Sheet({ label, onClose, children }) {
  const ref = useRef(null), drag = useRef(null);
  const place = (y) => { const el = ref.current; if (!el) return; el.style.transition = y ? 'none' : 'transform .2s'; el.style.transform = y ? `translateY(${y}px)` : ''; };
  const begin = y => { drag.current = { y0: y, dy: 0 }; };
  const move = y => { const d = drag.current; if (!d) return; d.dy = Math.max(0, y - d.y0); place(d.dy); };
  const end = () => { const d = drag.current; drag.current = null; if (!d) return; if (d.dy > 90) onClose(); else place(0); };
  useEffect(() => { const k = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return <div className="back" onClick={onClose}>
    <section ref={ref} className="sheet" role="dialog" aria-modal="true" aria-label={label} onClick={e => e.stopPropagation()}
      onTouchStart={e => { if (ref.current.scrollTop <= 0) begin(e.touches[0].clientY); }} onTouchMove={e => move(e.touches[0].clientY)} onTouchEnd={end} onTouchCancel={end}>
      <div className="grab" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); begin(e.clientY); }} onPointerMove={e => move(e.clientY)} onPointerUp={end} onPointerCancel={end} />
      {children}
    </section>
  </div>;
}

/** On the object: only a small price tag. The card itself is docked at the bottom, where it does not shake with the object. */
export function Tag({ o, x, y, open, fun, active }) {
  useLang();
  const price = priceOf(o, fun);
  return <><svg className={'leader ' + o.phase} aria-hidden="true"><circle className="anchor-core" cx={x} cy={y} r="4" /><circle className="anchor-ripple" cx={x} cy={y} r="9" /></svg>
    <button className={'tag' + (active ? ' active' : '')} style={{ left: x, top: y }} onClick={open} data-object-id={o.id} data-phase={o.phase} aria-label={nameOf(o) + ' ' + (price || stateText(o))}>{price || <span className="dots"><i /><i /><i /></span>}</button></>;
}

/** Pointer-friendly drag-to-compare strip:
 *  - Dragging physically moves a floating glass product box under your finger.
 *  - Drop onto another thumbnail to compare 2 items; drop onto an open CompareCard (or tap thumbnails while comparing) to compare 3, 4, or 5 items! */
/** Pointer-friendly drag-to-compare strip:
 *  - Dragging physically moves a floating glass product box under your finger.
 *  - Drop onto another thumbnail to compare 2 items; drop onto an open CompareCard (or tap thumbnails while comparing) to compare 3, 4, or 5 items!
 *  - Clean thumbnails only: no confusing Earlier-aisle / Fold buttons; "All" shows only in AR mode (Beta). */
let dragArmed = false;
if (typeof document !== 'undefined') document.addEventListener('touchmove', e => { if (dragArmed && e.cancelable) e.preventDefault(); }, { passive: false });

// While dragging, holding near the strip's left/right edge slides it so hidden thumbnails come into reach.
let edgeDir = 0, edgeRaf = 0;
function edgeScroll(x, y) {
  const el = document.querySelector('.strip');
  if (!el || el.scrollWidth <= el.clientWidth + 2) { edgeDir = 0; return; }
  const r = el.getBoundingClientRect(), near = y > r.top - 70 && y < r.bottom + 70;
  edgeDir = !near ? 0 : x < r.left + 44 ? -1 : x > r.right - 44 ? 1 : 0;
  if (edgeDir && !edgeRaf) { const tick = () => { if (!edgeDir) { edgeRaf = 0; return; } el.scrollLeft += edgeDir * 9; edgeRaf = requestAnimationFrame(tick); }; edgeRaf = requestAnimationFrame(tick); }
}
const edgeStop = () => { edgeDir = 0; };

/** The drop target, enlarged above the strip with its name, so it cannot be mistaken for a neighbour (fixed layer: never clipped). */
function DropLens({ id, entries }) {
  const el = id != null ? document.querySelector(`.strip .thumb[data-history-id="${CSS.escape(String(id))}"]`) : null;
  const e = el ? entries.find(x => String(x.id) === String(id)) : null;
  if (!el || !e) return null;
  const r = el.getBoundingClientRect(), size = Math.round(r.width * 1.45);
  return <div className="drop-lens" style={{ left: r.left + r.width / 2, top: r.top + r.height / 2, width: size }} aria-hidden="true">
    <span className="drop-lens-name" style={{ maxWidth: Math.max(size + 36, 96) }}>{e.name}</span>
    <span className="drop-lens-img" style={{ width: size, height: size }}>{e.thumb ? <img alt="" src={e.thumb} /> : <span className="dot" />}</span>
  </div>;
}

function HistoryStrip({ entries, activeId, filter, setFilter, showAllBtn, choose, onCompare, onAddCompare, onAttachOrder, comparingIds, compareCardRef, askWrapRef, onDraggingChange, fun }) {
  const [dragState, setDragState] = useState(null); // { entry, x, y, overId, overCard, overAsk }
  const [armingId, setArmingId] = useState(null);
  const dragRef = useRef(null);
  const holdTimer = useRef(null);
  const itemRefs = useRef(new Map());

  useEffect(() => () => clearTimeout(holdTimer.current), []);
  const dragOn = Boolean(dragState), onDragRef = useRef(onDraggingChange); onDragRef.current = onDraggingChange;
  useEffect(() => { onDragRef.current?.(dragOn); }, [dragOn]);
  if (entries.length < 2) return null;

  const isComparing = comparingIds && comparingIds.size >= 2;

  const hitTarget = (x, y, skipId) => {
    for (const [id, el] of itemRefs.current.entries()) {
      if (String(id) === String(skipId) || !el) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 10 && y <= r.bottom + 10) return { overId: id, overCard: false, overAsk: false };
    }
    const askEl = askWrapRef?.current;
    if (askEl) {
      const r = askEl.getBoundingClientRect();
      if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 14 && y <= r.bottom + 10) return { overId: null, overCard: false, overAsk: true };
    }
    const cardEl = compareCardRef?.current;
    if (cardEl) {
      const r = cardEl.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top - 6 && y <= r.bottom + 6) return { overId: null, overCard: true, overAsk: false };
    }
    return { overId: null, overCard: false, overAsk: false };
  };

  const clearHold = () => { clearTimeout(holdTimer.current); holdTimer.current = null; setArmingId(null); };

  const onDown = (entry, e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearHold();
    const isTouch = e.pointerType !== 'mouse';
    const d = { entry, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, armed: !isTouch, isTouch, pointerId: e.pointerId, target: e.currentTarget };
    dragRef.current = d;
    if (!isTouch) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } else {
      // Touch: normal horizontal swipe scrolls smoothly; holding ~0.85s (with 18px thumb slop) lifts the moving glass box.
      setArmingId(entry.id);
      holdTimer.current = setTimeout(() => {
        if (dragRef.current !== d || d.moved) return;
        d.armed = true; dragArmed = true;
        setArmingId(null);
        haptic('tick');
        d.target?.setPointerCapture?.(d.pointerId);
        const hit = hitTarget(d.x, d.y, entry.id);
        setDragState({ entry, x: d.x, y: d.y, ...hit });
      }, 850);
    }
  };
  const onMove = (entry, e) => {
    const d = dragRef.current;
    if (!d || String(d.entry.id) !== String(entry.id)) return;
    d.x = e.clientX; d.y = e.clientY;
    const dist = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
    if (!d.armed) {
      if (dist > 18) { d.moved = true; clearHold(); dragRef.current = null; }
      return;
    }
    if (!d.moved && dist > 10) d.moved = true;
    if (d.moved || d.isTouch) {
      edgeScroll(e.clientX, e.clientY);
      const hit = hitTarget(e.clientX, e.clientY, entry.id);
      askWrapRef?.current?.classList.toggle('drop-over', hit.overAsk);
      setDragState({ entry, x: e.clientX, y: e.clientY, ...hit });
    }
  };
  const onUp = (entry, e, cancelled = false) => {
    const d = dragRef.current;
    clearHold();
    dragRef.current = null; dragArmed = false; edgeStop();
    askWrapRef?.current?.classList.remove('drop-over');
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const wasDrag = d && d.armed && (d.moved || d.isTouch);
    const hit = !cancelled && wasDrag ? hitTarget(e.clientX, e.clientY, entry.id) : { overId: null, overCard: false, overAsk: false };
    setDragState(null);
    const inCmp = id => isComparing && comparingIds.has(String(id));
    if (hit.overCard || hit.overId != null) track('feature_used', { feature: 'compare_drag' });
    if (hit.overAsk) onAttachOrder?.(entry.id);
    else if (hit.overCard) { if (!inCmp(entry.id)) onAddCompare?.(entry.id); }
    else if (hit.overId != null) { if (inCmp(hit.overId)) { if (!inCmp(entry.id)) onAddCompare?.(entry.id); } else onCompare?.(entry.id, hit.overId); }   // onto an item already compared: join that comparison
    else if (!cancelled && d && !d.moved && !wasDrag) choose(entry);
  };

  const dragId = dragState?.entry?.id ?? null;
  const overId = dragState?.overId ?? null;

  return (
    <div className="strip-wrap">
      {dragState && (
        <>
          <div className="drag-tip">{dragState.overAsk ? t('order.dropHere') : dragState.overCard || (overId != null && isComparing && comparingIds.has(String(overId))) ? t('compare.dropAdd') : overId != null ? t('compare.drop') : t('compare.hint')}</div>
          <div className="drag-ghost" style={{ left: dragState.x, top: dragState.y }} aria-hidden="true">
            {dragState.entry.thumb ? <img alt="" src={dragState.entry.thumb} /> : <span className="dot" />}
            <span>{dragState.entry.name}</span>
          </div>
          <DropLens id={overId} entries={entries} />
        </>
      )}
      <div className="strip" role="toolbar" aria-label={t('bar.aria')}>
        {showAllBtn && <button className={'thumb all ' + (filter == null && !isComparing ? 'on' : '')} onClick={() => setFilter(null)}>{t('bar.all')}</button>}
        {entries.map(e => {
          const isBusy = e.job && busy(e.job);
          const inCompare = isComparing && comparingIds.has(String(e.id));
          const isActive = inCompare || (!isComparing && (String(e.id) === String(activeId) || String(e.rawId) === String(activeId)));
          const isSrc = String(dragId) === String(e.id);
          const isOver = String(overId) === String(e.id);
          const isArming = String(armingId) === String(e.id);
          return (
            <button
              key={e.id}
              ref={el => { if (el) itemRefs.current.set(e.id, el); else itemRefs.current.delete(e.id); }}
              className={'thumb job-chip ' + (isActive ? 'on ' : '') + (isBusy ? 'busy ' : '') + (isArming ? 'arming ' : '') + (isSrc ? 'drag-src ' : '') + (isOver ? 'drag-over ' : '') + (inCompare ? 'in-cmp ' : '')}
              aria-label={e.label || (e.job ? nameOf(e.job) + ' ' + (priceOf(e.job, fun) || stateText(e.job)) : e.name)}
              aria-pressed={isActive}
              data-history-id={e.id}
              onContextMenu={ev => ev.preventDefault()}
              onPointerDown={ev => onDown(e, ev)}
              onPointerMove={ev => onMove(e, ev)}
              onPointerUp={ev => onUp(e, ev, false)}
              onPointerCancel={ev => onUp(e, ev, true)}
            >
              {e.thumb ? <img alt="" src={e.thumb} draggable={false} /> : <span className="dot" />}
              {!isBusy && !e.seen && <i className={'mark ' + (inCompare ? 'cmp' : (e.phase || 'complete'))} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Glass card for shelf-decision results: one clear pick + reason + online price + compare/alt buttons. */
/** The shopper's criteria on a result (#94): "조건: 무설탕 · 리뷰 좋은", each chip removed by a tap. */
export function CriteriaChips({ criteria, currency, onRemove, busy = false }) {
  useLang();
  if (!criteria?.length) return null;
  const cur = currency || unitOpts().currency;
  return <div className="crit-chips" role="group" aria-label={t('crit.title')}>
    <span className="crit-label">{t('crit.title')}</span>
    {criteria.map(c => { const label = criterionText(c, cur); return onRemove
      ? <button key={criterionId(c)} type="button" className="crit-chip" aria-label={t('crit.remove', { c: label })} onClick={e => { e.stopPropagation(); onRemove(c); }}><span>{label}</span><X size={12} /></button>
      : <span key={criterionId(c)} className="crit-chip">{label}</span>; })}
    {busy && <span className="crit-busy" role="status" aria-live="polite">{t('crit.searching')}</span>}
  </div>;
}
const critCtx = () => ({ region: unitOpts().region, currency: unitOpts().currency, lang: getLang() });   // "국산": made in the country shopped in

function DecisionCard({ decision, loading, phase, altIdx, onNextAlt, onClose, onRemoveCriterion }) {
  useLang();
  if (loading && !decision) {
    return (
      <div className="card decision-card loading" role="status" aria-live="polite">
        <div className="decision-body">
          <div className="decision-top">
            <span className="pill-badge"><Sparkles size={13} />{phase === 'comparing' ? t('decide.comparing') : t('decide.scanning')}</span>
          </div>
          <span className="skeleton" />
          <span className="skeleton short" />
        </div>
        <button className="card-dismiss" aria-label={t('decide.close')} onClick={onClose}><X size={18} /></button>
      </div>
    );
  }
  if (!decision) return null;

  const list = [decision.pick, ...(decision.alternatives || [])].filter(Boolean);
  const shown = list[altIdx % Math.max(1, list.length)] || null;
  const hasAlts = list.length > 1;
  const isNone = decision.mode === 'none' || !shown;



  return (
    <div className={'card decision-card ' + (isNone ? 'none' : 'picked')} data-mode={decision.mode} role="region" aria-label={t('decide.badge')}>
      <div className="decision-body">
        <div className="decision-top">
          <span className={'pill-badge ' + (altIdx === 0 && !isNone && !decision.pendingWinner ? 'star' : '')}>
            <Sparkles size={13} />
            {isNone ? t('decide.noneTitle') : decision.pendingWinner ? t('decide.pending') : altIdx === 0 ? t('decide.badge') : t('decide.altBadge', { n: altIdx + 1 })}
          </span>
          {decision.scannedCount > 1 && !isNone && <span className="scanned-meta">{t('decide.scanned', { n: decision.scannedCount })}</span>}
          {decision.enriching && <span className="enrich-meta">{t('decide.enriching')}</span>}
        </div>
        <CriteriaChips criteria={decision.criteria} onRemove={onRemoveCriterion} />
        {isNone ? (
          <p className="decision-reason">{decision.headline}</p>
        ) : (
          <>
            <div className="decision-name">{decision.pendingWinner && decision.alternatives?.[0] ? `${decision.pick?.name} · ${decision.alternatives[0].name}` : shown.name}</div>
            {!decision.pendingWinner && <div className="decision-prices">
              {shown.storePriceText && <span className="decision-price">{dual(shown.storePriceText)}</span>}
              {shown.unitLabel && <span className="decision-unit">{shown.unitLabel}</span>}
              {!shown.storePriceText && shown.onlinePriceText && <span className="decision-price">{dual(shown.onlinePriceText)}</span>}
            </div>}
            {(shown.reason || decision.headline) && <p className="decision-reason">{altIdx === 0 ? (decision.headline || shown.reason) : shown.reason}</p>}
            {shown.caveat && <p className="decision-caveat">{shown.caveat}</p>}
          </>
        )}
        <div className="decision-actions">
          {!isNone && shown.onlinePriceText && (
            shown.onlineUrl
              ? <a className="act-chip link" href={shown.onlineUrl} target="_blank" rel="noopener noreferrer" onClick={() => track('link_clicked', { ...linkSummary({ merchant: shown.onlineMerchant, url: shown.onlineUrl, price: shown.onlinePrice }, { rank: 1, source: 'compare' }), card: 'pick' })}>{t('decide.online', { p: shown.onlinePriceText })}<ExternalLink size={12} /></a>
              : <span className="act-chip">{t('decide.online', { p: dual(shown.onlinePriceText) })}</span>
          )}
          {hasAlts && (
            <button className="act-chip" onClick={onNextAlt}>{t('decide.nextAlt')} ({(altIdx % list.length) + 1}/{list.length})<ChevronRight size={13} /></button>
          )}
        </div>
      </div>
      <button className="card-dismiss" aria-label={t('decide.close')} onClick={onClose}><X size={18} /></button>
    </div>
  );
}

/**
 * Comparison table (2..5 items): products are columns, criteria are rows. 3+ items slide sideways (the criteria column stays).
 * Rows: the price math (price + pack, same-amount cost, unit price with a bar) and then the criteria the agent picked for
 * these particular products (origin and grade for meat, fluoride and function for toothpaste, storage for phones…).
 * Above: the winner and its saving in the pack you would actually buy. Below: the trade-offs.
 */
function CompareCard({ decision, thumbMap, cardRef, canAddMore, onRemoveSide, onAddInfo, onBasis, onClose, onRemoveCriterion, verdictOf }) {
  useLang();
  const c = decision?.compare;
  const scrollRef = useRef(null), [view, setView] = useState({ left: 0, max: 0, page: 0 });
  const nSides = (c?.items?.length || 2);
  // 3+ items: the 3rd column peeks in, a "→ N more" pill and dots say there is more, and the table nudges once when it opens.
  useEffect(() => {
    const el = scrollRef.current; if (!el || nSides <= 2) return;
    const read = () => { const max = el.scrollWidth - el.clientWidth; setView({ left: el.scrollLeft, max, page: max > 0 ? Math.round(el.scrollLeft / max * (nSides - 2)) : 0 }); };
    read(); el.addEventListener('scroll', read, { passive: true });
    const t1 = setTimeout(() => el.scrollTo({ left: 56, behavior: 'smooth' }), 450), t2 = setTimeout(() => el.scrollTo({ left: 0, behavior: 'smooth' }), 1100);
    return () => { el.removeEventListener('scroll', read); clearTimeout(t1); clearTimeout(t2); };
  }, [nSides, c?.items?.map(x => x.id).join('|')]);
  if (!c) return null;
  const sides = c.items?.length >= 2 ? c.items : [c.left, c.right].filter(Boolean);
  const n = sides.length;
  const winIdx = Number.isInteger(c.winnerIndex) ? c.winnerIndex : (c.winner === 'left' ? 0 : c.winner === 'right' ? 1 : -1);
  const known = v => v && v !== '—' && !/^(등급\s*|원산지\s*)?(미확인|unknown|n\/a)$/i.test(String(v).trim()) ? v : '';
  const sv = c.savings && c.savings.winnerIndex >= 0 ? c.savings : null;
  const baseRow = /^(매장가|store|단위가격|unit price|온라인 최저가|online|门店价|单价|网上最低价)$/i;
  const unitBest = (c.rows || []).find(r => /^(단위가격|unit price|单价)$/i.test(r.label))?.bestIndex ?? -1;
  const basis = c.priceBasis === 'online' ? 'online' : 'store';
  const basisById = Object.fromEntries(sides.filter(s => s.basis && s.basis !== basis).map(s => [String(s.id), s.basis]));
  const anyBoth = sides.some(s => s.hasStore) && sides.some(s => s.hasOnline);
  const setAll = b => onBasis?.({ priceBasis: b, basisById: {} });
  const setOne = (s, b) => onBasis?.({ priceBasis: basis, basisById: { ...basisById, [String(s.id)]: b === basis ? undefined : b } });
  const more = n > 2 ? Math.max(0, n - 2 - view.page) : 0;
  const criteria = (c.rows || []).filter(r => !baseRow.test(r.label) && (r.values || []).some(v => known(v)));
  const verdicts = sides.map(s => verdictOf?.(s.id) || null);
  const add = side => onAddInfo && <button type="button" className="cmp-add" onClick={() => onAddInfo(side)}><Camera size={14} />{t('compare.addTag')}</button>;
  const rows = [
    { key: 'price', label: t('compare.rowPrice'), best: -1, cell: s => <><b className="cmp-big">{dual(known(s.priceText)) || '—'}</b>{s.packText && <small>{s.packText}</small>}{s.needsPrice && add(s)}</> },
    ...(sv?.refText && sides.some(s => s.sameAmountText) ? [{ key: 'same', label: t('compare.sameAmount', { ref: sv.refText }), best: winIdx, cell: s => s.sameAmountText ? <b>{s.sameAmountText}</b> : '—' }] : []),
    { key: 'unit', label: t('compare.rowUnit'), best: unitBest, cell: s => <>{s.barPct != null && <span className="cmp-bar" aria-hidden="true"><i style={{ width: s.barPct + '%' }} /></span>}<span>{s.unitLabel || t('compare.sizeUnknown')}</span>{s.needsSize && !s.needsPrice && add(s)}</> },
    ...criteria.map(r => ({ key: 'r-' + r.label, label: r.label, best: Number.isInteger(r.bestIndex) ? r.bestIndex : -1, cell: (s, i) => known(r.values?.[i]) || (r.scan && onAddInfo
      ? <button type="button" className="cmp-scan" onClick={() => onAddInfo(s, r.scan === 'ingredients' ? 'ingredients' : 'label')}><Camera size={12} />{r.scan === 'ingredients' ? t('compare.scanIngredients') : t('compare.scanLabel')}</button> : '—') })),
    ...(verdicts.some(v => v?.verdict) ? [{ key: 'rules', label: t('compare.rowRules'), best: -1, cell: (s, i) => verdicts[i]?.verdict ? <VerdictChip ev={verdicts[i]} className="cmp-verdict" /> : '—' }] : []),
    ...(sides.some(s => known(s.onlinePriceText) && s.onlinePriceText !== s.priceText) ? [{ key: 'online', label: t('compare.rowOnline'), best: -1, cell: (s, i) => {
      const v = known(s.onlinePriceText); if (!v || v === s.priceText) return '—';
      return s.onlineUrl ? <a className="cmp-online" href={s.onlineUrl} target="_blank" rel="noopener noreferrer" onClick={() => track('link_clicked', { ...linkSummary({ merchant: s.onlineMerchant, url: s.onlineUrl, price: s.onlinePrice }, { rank: i + 1, source: 'compare' }), card: 'table' })}>{v}<ExternalLink size={11} /></a> : <span className="cmp-online">{v}</span>;
    } }] : []),
  ];
  const tradeIcon = k => k === 'quantity' ? <Package size={14} /> : k === 'upfront' ? <Wallet size={14} /> : <Star size={14} />;
  const trades = c.tradeoffs?.length ? c.tradeoffs : c.tradeoff ? [{ kind: 'quality', text: c.tradeoff }] : [];
  return (
    <div ref={cardRef} className={'card compare-card v3' + (n > 2 ? ' multi' : '')} role="region" aria-label={t('compare.title')}>
      <div className="compare-body">
        {sv ? (
          <div className="cmp-banner" aria-label={c.verdict}>
            <Trophy size={18} className="cmp-trophy" />
            <div className="cmp-banner-text"><strong>{sides[sv.winnerIndex]?.name}</strong><span>{sv.refText ? t('compare.saves', { ref: sv.refText }) : t('compare.savesPrice')}{sv.detail ? ` · ${sv.detail}` : ''}</span></div>
            <b className="cmp-save">−{sv.amountText}</b>
          </div>
        ) : <div className="cmp-banner plain"><Scale size={16} /><span>{c.verdict || t('compare.title')}</span></div>}
        {sv && c.criteriaDecided && c.verdict && <div className="cmp-crit-verdict">{c.verdict}</div>}
        <CriteriaChips criteria={decision.criteria} onRemove={onRemoveCriterion} />
        {anyBoth && onBasis && <div className="cmp-basis" role="group" aria-label={t('compare.basis')}>
          <span>{t('compare.basis')}</span>
          <div className="seg mini">{[['store', t('compare.basisStore')], ['online', t('compare.basisOnline')]].map(([k, l]) => <button key={k} className={basis === k && !Object.keys(basisById).length ? 'on' : basis === k ? 'on part' : ''} aria-pressed={basis === k} onClick={() => setAll(k)}>{l}</button>)}</div>
        </div>}
        <div className={'cmp-table-wrap' + (more ? ' has-more' : '')}>
        <div className="cmp-table-scroll" ref={scrollRef}>
          <div className="cmp-table" style={{ gridTemplateColumns: `var(--cmp-lab) repeat(${n}, ${n === 2 ? 'minmax(0,1fr)' : 'var(--cmp-col)'})` }}>
            <div className="cmp-lab cmp-corner" />
            {sides.map((s, i) => {
              const th = thumbMap.get(String(s.id));
              return <div key={'h' + s.id + i} className={'cmp-th' + (i === winIdx ? ' win' : '')}>
                <span className="cmp-th-img">{th ? <img alt="" src={th} /> : <i />}{i === winIdx && <span className="cmp-crown"><Trophy size={11} /></span>}</span>
                <strong>{s.name}</strong>
                {onBasis && s.hasStore && s.hasOnline && <div className="seg micro" role="group" aria-label={t('compare.basis')}>{[['store', t('compare.basisStore')], ['online', t('compare.basisOnline')]].map(([k, l]) => <button key={k} className={s.basis === k ? 'on' : ''} aria-pressed={s.basis === k} onClick={() => setOne(s, k)}>{l}</button>)}</div>}
                {n > 2 && <button className="cmp-rm" aria-label={t('bar.remove')} onClick={() => onRemoveSide?.(s.id)}><X size={13} /></button>}
              </div>;
            })}
            {rows.map(r => <React.Fragment key={r.key}>
              <div className="cmp-lab" data-row={r.key}>{r.label}</div>
              {sides.map((s, i) => <div key={r.key + i} data-row={r.key} className={'cmp-td' + (i === winIdx ? ' wincol' : '') + (r.best === i ? ' best' : '')}>{r.cell(s, i)}</div>)}
            </React.Fragment>)}
          </div>
        </div>
        {more > 0 && <button type="button" className="cmp-more" onClick={() => scrollRef.current?.scrollBy({ left: 140, behavior: 'smooth' })}>{t('compare.more', { n: more })}<ChevronRight size={14} /></button>}
        </div>
        {n > 2 && <div className="cmp-dots" aria-hidden="true">{Array.from({ length: n - 1 }, (_, i) => <i key={i} className={i === view.page ? 'on' : ''} />)}</div>}
        {decision.enriching && <div className="cmp-pending"><span className="skeleton" />{t('compare.criteria')}</div>}
        {trades.length > 0 && <div className="cmp-trade">{trades.map((x, i) => <div key={i} className={'cmp-chip ' + x.kind}>{tradeIcon(x.kind)}<span>{x.text}</span></div>)}</div>}
        {c.note && <div className="compare-note">{c.note}</div>}
        {canAddMore && n < 5 && <div className="compare-add-tip">{t('compare.addHint')}</div>}
      </div>
      <button className="card-dismiss" aria-label={t('decide.close')} onClick={onClose}><X size={18} /></button>
    </div>
  );
}

/** The currency of the market a card was searched in (the current country's), for the shelf price typed or read on it. */
const cardCurrency = r => r?.representative?.currency || r?.estimate?.currency || unitOpts().currency;
/** "≈ ₩13,500" for a price text, only when the shopper turned the second currency on (Settings, or yes on the card's
 *  question; computed in code, src/lib/country.js). One currency otherwise. */
const convOf = (text, cur) => { const d = text ? dualText(text, cur) : ''; return d.length > (text || '').length ? d.slice(text.length).trim() : ''; };
/** Price text with its home-currency value, for text-only places (shelf rows, answers, chips). */
export const dual = text => dualText(text, unitOpts().currency);
/** No shop search here: tags are read (with the second currency when the shopper turned it on). */
const tagModeText = c => c.convert ? t('country.tagMode', moneyVars(c)) : t('country.tagModePlain');   // a conversion is promised only where the rate table has both currencies
const moneyVars = c => { const money = currencyName(c.residenceCurrency); return { money, ro: toParticle(money) }; };
/** The "compare with home" line / block of a card: loading, not found, or the home lowest + a verdict (10 % or more). */
export function homeLines(o) {
  const h = o?.home; if (!h) return null;
  const name = countryName(h.residence);
  if (h.status === 'loading') return { status: 'loading', text: t('home.loading', { c: name }) };
  const v = h.view;
  if (!v || v.status !== 'found') return { status: 'none', text: t('home.none', { c: name }) };
  const verdict = v.verdict ? (v.verdict.kind === 'here' ? t('home.here', { n: v.verdict.pct }) : t('home.home', { c: name, ga: subjectParticle(name), n: v.verdict.pct })) : '';
  const tag = o2 => o2 ? (v.bestIsDirect && o2 === v.best || o2 === v.direct ? ' · ' + t(o2.shippingKnown ? 'home.direct' : 'home.directNoShip') : '') : '';
  return { status: 'found', name, flag: flagOf(h.residence), best: amount(v.best.price, v.best.currency), bestTag: tag(v.best), url: v.best.url, merchant: v.best.merchant,
    direct: v.direct ? amount(v.direct.price, v.direct.currency) : '', directUrl: v.direct?.url, directShip: Boolean(v.direct?.shippingKnown), verdict, kind: v.verdict?.kind || '' };
}

/** Single product glass card inside the swipeable Dock carousel (zero-toggle hybrid: shows offline sticker price + 100g unit price immediately AND online price underneath). */
function ProductCard({ item, isActive = true, fun, open, cancel, onAddCart, canComparePrev, onComparePrev, onCardDragStart, onCardDragMove, onCardDragEnd, onRemoveCriterion, onScanIngredients }) {
  const { rules } = useRules();
  const r = item.result, onlinePrice = priceOf(item, fun), last = busy(item) ? (item.activity || []).at(-1) : null, cut = item.selection?.cutoutDataUrl;
  const storeCur = item.storeCurrency || unitOpts().currency, storeText = item.storePrice ? formatPrice(item.storePrice, storeCur) : '';
  const unitText = item.unitLabel || (item.storePrice && item.sizeText ? unitLabelOf(item.storePrice, item.sizeText) : '');
  // A shelf tag matched by its text and an online price: both on one line, "매장 3,980원 · 온라인 3,450원".
  const both = item.storeFrom === 'tag' && storeText && onlinePrice && !busy(item) && r;
  const mainPrice = both ? `${t('card.store')} ${storeText} · ${t('card.online')} ${onlinePrice}` : storeText || onlinePrice;
  const originStr = typeof item.originCountry === 'string' ? item.originCountry : (typeof item.origin === 'string' ? item.origin : '');
  const sub = item.phase === 'person' ? ''
    : busy(item) ? (storeText ? [unitText, originStr, onlinePrice ? `${t('card.online')} ${onlinePrice}` : t('st.searching')].filter(Boolean).join(' · ') : (item.preliminary && !r ? t('price.prelim', { n: item.preliminary.count }) : last ? stepText(last) : stateText(item)))
    : r && onlinePrice ? [storeText && !both ? `${t('card.online')} ${onlinePrice}` : '', originStr, checkedText(item)].filter((x, i, a) => x && a.indexOf(x) === i && x !== mainPrice).join(' · ')
    : [originStr, item.phase === 'needKeys' ? '' : stateText(item)].filter(Boolean).join(' · ');   // needKeys: its own line below and the ask row say why
  const optNote = r && !busy(item) ? optionNote(optionView(item)) : '';
  // Abroad: the home-currency value under the price, the once-per-trip question, and the "compare with home" line
  const cs = country.state(), conv = !busy(item) && mainPrice ? convOf(mainPrice, storeText ? storeCur : cardCurrency(r)) : '';
  const askConv = cs.askConvert && !busy(item) && item.phase !== 'person' && amountsIn(mainPrice, storeText ? storeCur : cardCurrency(r)).length > 0, hl = homeLines(item);   // only under a real price
  const tagOnly = item.phase === 'tagOnly';
  const cv = !busy(item) && item.phase !== 'person' ? criteriaView(item, critCtx()) : null;   // the shopper's criteria (#94)
  const ev = item.phase === 'person' ? null : verdictOfJob(item, rules);
  useEffect(() => { noteVerdict(item.id, ev, 'card'); }, [item.id, ev?.verdict]);
  const askScan = Boolean(ev?.scanIngredients && onScanIngredients && !busy(item) && !askConv && (item.original || item.lastRequest || item.selection?.cutoutDataUrl));
  const holdRef = useRef(null), timerRef = useRef(null), [arming, setArming] = useState(false);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const clear = () => { clearTimeout(timerRef.current); timerRef.current = null; setArming(false); };
  const onDown = e => {
    if (e.target.closest('.card-dismiss,.card-ask,.card-cart,.card-crit')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clear();
    const d = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, armed: false, moved: false, id: 'j-' + item.id, name: nameOf(item), thumb: cut || '', pid: e.pointerId, target: e.currentTarget };
    holdRef.current = d;
    setArming(true);
    timerRef.current = setTimeout(() => {
      if (holdRef.current !== d || d.moved) return;
      d.armed = true; dragArmed = true; setArming(false);
      haptic('tick');
      d.target?.setPointerCapture?.(d.pid);
      onCardDragStart?.(d);
    }, 850);
  };
  const onMove = e => {
    const d = holdRef.current; if (!d) return;
    d.x = e.clientX; d.y = e.clientY;
    const dist = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
    if (!d.armed) { if (dist > 18) { d.moved = true; clear(); holdRef.current = null; } return; }
    onCardDragMove?.(d);
  };
  const onUp = (e, cancelled = false) => {
    const d = holdRef.current; clear(); holdRef.current = null; dragArmed = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.armed) { e.preventDefault(); onCardDragEnd?.(d, cancelled); }
  };
  return (
    <div className={'card' + (isActive ? ' active' : '') + (arming ? ' arming' : '') + (askConv || askScan || item.phase === 'needKeys' ? ' with-ask' : '') + (cv ? ' with-crit' : '')} data-object-id={item.id} data-phase={item.phase} onContextMenu={e => e.preventDefault()} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={e => onUp(e, false)} onPointerCancel={e => onUp(e, true)}>
      <button className="card-main" onClick={() => open(item.id)}>
        {item.tagThumb ? <span className="card-tagthumb" style={{ width: Math.round(52 * Math.min(1.4, Math.max(.6, item.tagThumb.aspect || 1))) }}><img alt="" src={item.tagThumb.src} draggable={false} /><i className="tag-ring" style={{ left: item.tagThumb.ring.left + '%', top: item.tagThumb.ring.top + '%', width: item.tagThumb.ring.width + '%', height: item.tagThumb.ring.height + '%' }} /></span>
          : cut ? <img alt="" src={cut} draggable={false} /> : <span className="card-blank" />}
        <span className="card-text"><span className="card-name">{nameOf(item)}{unitText && <span className="card-unit-pill">{unitText}</span>}</span>
          {busy(item) && !mainPrice ? <span className="skeleton" /> : <span className={'card-price' + (busy(item) && !storeText ? ' prelim' : '') + (mainPrice.length > 11 ? ' long' : '')}>{mainPrice || stateText(item)}</span>}
          {optNote && <span className="card-opt">{optNote}</span>}
          {ev?.verdict && <VerdictChip ev={ev} className="card-verdict" />}
          {sub && <span className={'card-sub' + (busy(item) ? ' live' : '')}>{sub}</span>}
          {conv && <span className="card-conv">{conv}</span>}
          {tagOnly && !mainPrice && <span className="card-sub">{tagModeText(cs)}</span>}
          {item.phase === 'needKeys' && item.byokCode !== 'experiment_limit' && <span className="card-sub">{t(item.byokCode === 'byok_invalid' ? 'keys.need.invalid' : item.byokCode === 'byok_quota' ? 'keys.need.quota' : 'keys.need')}</span>}
          {hl && <span className={'card-home ' + hl.status}>{hl.status === 'found' ? <>{hl.flag} {t('home.lowest', { c: hl.name })} {hl.best}{hl.bestTag}{hl.verdict && <b className={'home-verdict ' + hl.kind}>{hl.verdict}</b>}</> : hl.text}</span>}</span>
      </button>
      {busy(item) && <div className="card-busy" aria-hidden="true"><span className="card-busy-sheen" /><span className="card-busy-ring" /></div>}
      <div className="card-side">
        <button className="card-dismiss job-chip-x" aria-label={t('sheet.cancelItem', { n: item.id })} onClick={() => cancel(item.id)}><X size={18} /></button>
        {onAddCart && cartable(item) && <button className="card-cart" aria-label={t('cart.addAria', { name: nameOf(item) })} onClick={() => onAddCart(item.id, 'card')}><ShoppingCart size={18} /><Plus size={10} className="card-cart-plus" /></button>}
      </div>
      {cv && <div className="card-crit">
        <CriteriaChips criteria={cv.criteria} currency={cv.currency} busy={cv.busy} onRemove={onRemoveCriterion ? c => onRemoveCriterion(item.id, c) : undefined} />
        {cv.top ? <span className="crit-pick"><b>{t('crit.pick')}</b> {sellerOf(cv.top.item, getLang()).name} {amount(cv.top.total, cv.top.currency)}{cv.top.item.option ? ' · ' + t('option.chosen', { name: cv.top.item.option }) : ''}{cv.why && <small>{cv.why}</small>}</span>
          : !cv.busy && <span className="crit-pick none">{t('crit.none')}</span>}
        {cv.usedNotFound && <small className="crit-note">{t('crit.usedNotFound')}</small>}
      </div>}
      {askConv && <div className="card-ask" role="group" aria-label={t('conv.ask', moneyVars(cs))}><span>{t('conv.ask', moneyVars(cs))}</span>
        <button className="act-chip" onClick={() => country.answerConvert(false)}>{t('conv.no')}</button><button className="act-chip primary" onClick={() => country.answerConvert(true)}>{t('conv.yes')}</button></div>}
      {item.phase === 'needKeys' && <NeedKeys code={item.byokCode} kind={item.limitKind} className="card-ask" />}
      {askScan && <div className="card-ask card-rules" role="group" aria-label={t('rules.needIngr')}><span>{t('rules.needIngr')}</span>
        <button className="act-chip primary" onClick={() => onScanIngredients(item.id)}><Camera size={14} />{t('detail.scanIngredients')}</button></div>}
    </div>
  );
}

/** Thumb zone: swipe-down handle collapses into a 38px 1-line glass mini-pill; expanded shows drag-to-compare strip + swipeable cards / Decision / CompareCard. */
export function Dock({ items, historyEntries, active, filter, setFilter, showAllBtn, collapsed, setCollapsed, cardHidden, typing = false, choose, onSelectJob, open, cancel, onAddCart, fun, decision, decideBusy, decidePhase, altIdx, onNextAlt, onCompare, onAddCompare, onRemoveCompare, onAttachOrder, onScanTag, onEditManual, onAddInfo, onCompareBasis, onComparePrev, askWrapRef, onDraggingChange, onCloseDecision, onRemoveCriterion, onRemoveDecisionCriterion, onScanIngredients, verdictOf }) {
  useLang(); useRules();
  const compareCardRef = useRef(null);
  const deckRef = useRef(null);
  const swipeTimer = useRef(null);
  const vDrag = useRef(null);
  const [cardDrag, setCardDrag] = useState(null);
  const rowDrag = useRef(null);   // handle-row swipe (declared before any early return: hook order)
  const entries = historyEntries || items.map(o => ({ id: o.id, job: o, name: nameOf(o), thumb: o.selection?.cutoutDataUrl, phase: o.phase }));
  const showDecision = decideBusy || !!decision;
  const activeIdx = active ? items.findIndex(o => o.id === active.id) : -1;

  useEffect(() => {
    const el = deckRef.current;
    if (!el || activeIdx < 0 || showDecision || collapsed || cardHidden) return;
    const targetLeft = activeIdx * el.clientWidth;
    if (Math.abs(el.scrollLeft - targetLeft) > 8) {
      el.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }
  }, [activeIdx, items.length, showDecision, collapsed, cardHidden]);

  if (!active && !showDecision && entries.length < 2) return null;
  if (typing && !(active || showDecision)) return null;   // keyboard open: the strip steps aside, the camera stays visible

  const thumbMap = new Map(entries.map(e => [String(e.id), e.thumb]).filter(([, th]) => Boolean(th)));
  const canComparePrev = entries.length >= 1;
  const comparingSides = decision?.mode === 'compare' ? (decision.compare?.items || [decision.compare?.left, decision.compare?.right]).filter(Boolean) : [];
  const comparingIds = new Set(comparingSides.map(s => String(s.id)));

  const onDeckScroll = () => {
    clearTimeout(swipeTimer.current);
    swipeTimer.current = setTimeout(() => {
      const el = deckRef.current;
      if (!el || !el.clientWidth || !items.length) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
      const hit = items[idx];
      if (hit && hit.id !== active?.id) onSelectJob?.(hit.id);
    }, 90);
  };

  const hitCardDrop = (x, y, srcId) => {
    const thumbs = document.querySelectorAll('.strip .thumb[data-history-id]');
    for (const el of thumbs) {
      const id = el.getAttribute('data-history-id');
      if (!id || String(id) === String(srcId)) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 10 && y <= r.bottom + 10) return { overId: id, overAsk: false };
    }
    const askEl = askWrapRef?.current;
    if (askEl) {
      const r = askEl.getBoundingClientRect();
      if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 14 && y <= r.bottom + 10) return { overId: null, overAsk: true };
    }
    return { overId: null, overAsk: false };
  };
  const onCardDragStart = d => { onDraggingChange?.(true); setCardDrag({ ...d, ...hitCardDrop(d.x, d.y, d.id) }); };
  const onCardDragMove = d => { edgeScroll(d.x, d.y); const hit = hitCardDrop(d.x, d.y, d.id); askWrapRef?.current?.classList.toggle('drop-over', hit.overAsk); setCardDrag({ ...d, ...hit }); };
  const onCardDragEnd = (d, cancelled) => {
    edgeStop();
    askWrapRef?.current?.classList.remove('drop-over');
    onDraggingChange?.(false);
    const hit = !cancelled ? hitCardDrop(d.x, d.y, d.id) : { overId: null, overAsk: false };
    setCardDrag(null);
    if (hit.overId) track('feature_used', { feature: 'compare_drag' });
    if (hit.overAsk) onAttachOrder?.(d.id);
    else if (hit.overId) { if (comparingIds.size >= 2 && comparingIds.has(String(hit.overId))) { if (!comparingIds.has(String(d.id))) onAddCompare?.(d.id); } else onCompare?.(d.id, hit.overId); }
  };

  // The whole handle row (an invisible line across the dock at the grab bar) collapses on a downward swipe.
  // Capture starts only after a clear vertical move, so taps on the memory pill in the same row still work.
  const onRowDown = e => { rowDrag.current = { x0: e.clientX, y0: e.clientY, dy: 0, id: e.pointerId, el: e.currentTarget, captured: false }; };
  const onRowMove = e => { const d = rowDrag.current; if (!d) return; d.dy = e.clientY - d.y0; if (!d.captured && Math.abs(d.dy) > 8 && Math.abs(d.dy) > Math.abs(e.clientX - d.x0)) { d.captured = true; d.el.setPointerCapture?.(d.id); } };
  const onRowUp = () => { const d = rowDrag.current; rowDrag.current = null; if (!d) return; if (d.el.hasPointerCapture?.(d.id)) d.el.releasePointerCapture(d.id); if (d.captured && d.dy > 30) setCollapsed?.(true); };
  const onHandleDown = e => { vDrag.current = { y0: e.clientY, dy: 0 }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onHandleMove = e => { if (vDrag.current) vDrag.current.dy = e.clientY - vDrag.current.y0; };
  const onHandleUp = (e, expandMode) => {
    const d = vDrag.current; vDrag.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (expandMode && d.dy < -24) setCollapsed?.(false);
    else if (!expandMode && d.dy > 38) setCollapsed?.(true);
  };

  if ((collapsed || typing) && (active || showDecision)) {   // typing: one line saying what the question is about
    const miniName = decision?.mode === 'compare' ? (decision.compare?.verdict || t('compare.title'))
      : decision?.mode === 'pick' && decision.pick ? decision.pick.name
      : active ? nameOf(active) : t('decide.scanning');
    const miniPrice = decision?.mode === 'pick' && decision.pick ? (decision.pick.unitLabel || decision.pick.storePriceText || decision.pick.onlinePriceText)
      : active ? (active.unitLabel || dual(priceOf(active, fun)) || (active.storePrice ? dualText(formatPrice(active.storePrice, active.storeCurrency || unitOpts().currency), active.storeCurrency || unitOpts().currency) : '')) : '';
    return <div className="dock collapsed">
      <button className="dock-mini" aria-label={t('dock.expand')} onClick={() => setCollapsed?.(false)} onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={e => onHandleUp(e, true)}>
        <span className="mini-main"><span className="mini-name">{miniName}</span>{miniPrice && <span className="mini-price">{miniPrice}</span>}</span>
        <span className="mini-count">{entries.length > 1 ? t('dock.count', { n: entries.length }) : ''}<ChevronUp size={15} /></span>
      </button>
    </div>;
  }

  return <div className="dock">
    {cardDrag && (
      <>
        <div className="drag-tip">{cardDrag.overAsk ? t('order.dropHere') : cardDrag.overId ? (comparingIds.size >= 2 && comparingIds.has(String(cardDrag.overId)) ? t('compare.dropAdd') : t('compare.drop')) : t('compare.hint')}</div>
        <div className="drag-ghost" style={{ left: cardDrag.x, top: cardDrag.y }} aria-hidden="true">
          {cardDrag.thumb ? <img alt="" src={cardDrag.thumb} /> : <span className="dot" />}
          <span>{cardDrag.name}</span>
        </div>
        <DropLens id={cardDrag.overId} entries={entries} />
      </>
    )}
    {(active || showDecision) && !cardHidden && (
      <div className="dock-handle-row" onPointerDown={onRowDown} onPointerMove={onRowMove} onPointerUp={onRowUp} onPointerCancel={onRowUp}>
        <span />
        <button className="dock-handle" aria-label={t('dock.collapse')} onClick={() => setCollapsed?.(true)} />
        <span />
      </div>
    )}
    <HistoryStrip entries={entries} activeId={active?.id} filter={filter} setFilter={setFilter} showAllBtn={showAllBtn} choose={choose} onCompare={onCompare} onAddCompare={onAddCompare} onAttachOrder={onAttachOrder} comparingIds={comparingIds} compareCardRef={compareCardRef} askWrapRef={askWrapRef} onDraggingChange={onDraggingChange} fun={fun} />
    {decision?.mode === 'compare' ? (
      <CompareCard decision={decision} thumbMap={thumbMap} cardRef={compareCardRef} canAddMore={entries.length > comparingSides.length} onRemoveSide={onRemoveCompare} onAddInfo={onAddInfo} onBasis={onCompareBasis} onClose={onCloseDecision} onRemoveCriterion={onRemoveDecisionCriterion} verdictOf={verdictOf} />
    ) : showDecision ? (
      <DecisionCard decision={decision} loading={decideBusy} phase={decidePhase} altIdx={altIdx} onNextAlt={onNextAlt} onComparePrev={onComparePrev} canComparePrev={canComparePrev} onClose={onCloseDecision} onRemoveCriterion={onRemoveDecisionCriterion} />
    ) : !cardHidden && items.length > 1 ? (
      <div className="card-deck-wrap">
        <div ref={deckRef} className="card-deck" onScroll={onDeckScroll} aria-label={t('bar.aria')}>
          {items.map(o => (
            <div className="card-slide" key={o.id}>
              <ProductCard item={o} isActive={o.id === active?.id} fun={fun} open={open} cancel={cancel} onAddCart={onAddCart} onScanIngredients={onScanIngredients} onCardDragStart={onCardDragStart} onCardDragMove={onCardDragMove} onCardDragEnd={onCardDragEnd} onRemoveCriterion={onRemoveCriterion} />
            </div>
          ))}
        </div>
        <div className="deck-dots" aria-hidden="true">
          {items.map(o => <i key={o.id} className={o.id === active?.id ? 'on' : ''} onClick={() => onSelectJob?.(o.id)} />)}
        </div>
      </div>
    ) : !cardHidden && active ? (
      <ProductCard item={active} isActive fun={fun} open={open} cancel={cancel} onAddCart={onAddCart} onScanIngredients={onScanIngredients} onCardDragStart={onCardDragStart} onCardDragMove={onCardDragMove} onCardDragEnd={onCardDragEnd} onRemoveCriterion={onRemoveCriterion} />
    ) : null}
  </div>;
}

/** Bottom Visual Intelligence ask bar + attached Order HUD:
 *  - Auto-growing multi-line textarea (no inner focus box, no auto-popup chips on focus).
 *  - Drag any product thumbnail or card onto this bar to attach it to your voice/text order!
 *  - While speaking, recognized text streams smoothly character-by-character directly inside this box and wraps across lines. */
/** Label scan: a dot (with a short trail) runs once over the printed lines being read — left to right, line by line, top to
 *  bottom — instead of boxing each line. lines: [{x,y,w,h}] in screen fractions; at: a new value runs it again. */
export function ScanDots({ lines, at }) {
  const ref = useRef(null);
  useEffect(() => {
    const host = ref.current; if (!host || !lines?.length) return undefined;
    if ((() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })()) return undefined;
    const rows = [...lines].sort((a, b) => (a.y - b.y) || (a.x - b.x)).slice(0, 8);
    const pts = rows.flatMap(l => [{ x: l.x, y: l.y + l.h / 2 }, { x: l.x + l.w, y: l.y + l.h / 2 }]);
    const len = pts.slice(1).reduce((k, p, i) => k + Math.hypot(p.x - pts[i].x, (p.y - pts[i].y) * 2), 0) || 1;
    let run = 0; const frames = pts.map((p, i) => { if (i) run += Math.hypot(p.x - pts[i - 1].x, (p.y - pts[i - 1].y) * 2); return { left: p.x * 100 + '%', top: p.y * 100 + '%', offset: run / len }; });
    const duration = Math.min(1600, 450 + rows.length * 220);
    const anims = [...host.children].map((dot, k) => dot.animate(frames, { duration, delay: k * 55, easing: 'cubic-bezier(.45,0,.35,1)', fill: 'both' }));
    const fade = [...host.children].map((dot, k) => dot.animate([{ opacity: 0 }, { opacity: 1, offset: .08 }, { opacity: 1, offset: .9 }, { opacity: 0 }], { duration, delay: k * 55, fill: 'both' }));
    return () => [...anims, ...fade].forEach(a => a.cancel());
  }, [at]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="scan-dots" ref={ref} aria-hidden="true"><i /><i /><i /></div>;
}

/** Text that types itself out, letter by letter (text being read from a label / tag). */
export function TypeOut({ text = '', delay = 0, speed = 32 }) {
  const still = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();   // reduce motion: the whole text at once
  const [n, setN] = useState(still ? text.length : 0);
  useEffect(() => {
    if (still) { setN(text.length); return undefined; }
    setN(0); let i = 0, next = 0;
    const tick = () => { i++; setN(i); if (i < text.length) next = setTimeout(tick, speed); };
    const start = setTimeout(tick, delay);
    return () => { clearTimeout(start); clearTimeout(next); };
  }, [text, delay, speed, still]);
  return <span className="typeout">{text.slice(0, n)}{n < text.length && <i className="caret" />}</span>;
}

export function AskBar({ wrapRef, listening, voiceText = '', command = null, busy, hasHistory, attached = [], onRemoveAttach, onSubmit, onVoiceStart, onVoiceStop }) {
  useLang();
  const [text, setText] = useState('');
  const [streamed, setStreamed] = useState('');
  const [chipsOpen, setChipsOpen] = useState(false);
  const holdRef = useRef({ downAt: 0, held: false, startedByPress: false });
  const inputRef = useRef(null);

  // Smooth character-by-character streaming animation inside the textbox while speaking.
  useEffect(() => {
    if (!listening) { setStreamed(''); return; }
    const target = String(voiceText || '');
    if (!target) { setStreamed(''); return; }
    if (streamed === target) return;
    if (!target.startsWith(streamed)) { setStreamed(target); return; }
    const timer = setTimeout(() => {
      const step = Math.max(1, Math.ceil((target.length - streamed.length) / 4));
      setStreamed(target.slice(0, streamed.length + step));
    }, 24);
    return () => clearTimeout(timer);
  }, [listening, voiceText, streamed]);

  const shownValue = listening ? streamed : text;

  // Auto-grow textarea cleanly across multiple lines as user speaks or types.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(112, Math.max(40, el.scrollHeight)) + "px";
  }, [shownValue, listening]);

  const submit = q => {
    const clean = String(q ?? text).trim();
    if (!clean) return;
    setText('');
    setChipsOpen(false);
    inputRef.current?.blur();
    onSubmit(clean);
  };

  const onMicDown = e => {
    e.preventDefault();
    if (listening) {
      holdRef.current = { downAt: 0, held: false, startedByPress: false };
      onVoiceStop();
      return;
    }
    setChipsOpen(false);
    holdRef.current = { downAt: performance.now(), held: false, startedByPress: true };
    onVoiceStart();   // first: a failing pointer capture (WebKit throws NotFoundError for some touches) must never block the mic
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* hold-to-talk still ends on pointerup */ }
  };
  const onMicUp = e => {
    const h = holdRef.current;
    try { if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!h.startedByPress) return;
    h.startedByPress = false;
    if (performance.now() - h.downAt >= 650) onVoiceStop();
  };

  const quickChips = [
    t('chip.value'),
    ...(hasHistory ? [t('chip.compare')] : []),
    t('chip.best'),
  ];

  return (
    <div ref={wrapRef} className="ask-wrap">
      {attached.length > 0 && (
        <div className="order-hud" role="region" aria-label={t('order.hud')}>
          {attached.map(a => (
            <span className="attach-chip" key={a.id}>
              {a.thumb && <img alt="" src={a.thumb} />}
              <span>{a.name}</span>
              <button type="button" aria-label={t('bar.remove')} onClick={() => onRemoveAttach?.(a.id)}><X size={13} /></button>
            </span>
          ))}
        </div>
      )}
      {command && (
        <div className={'ask-cmd' + (command.done ? ' done' : '')} role="status" aria-live="polite">
          <Mic size={14} /><span className="ask-cmd-text">{command.text}</span>
          {command.done ? <span className="ask-cmd-tick">✓</span> : <span className="wdots"><i>.</i><i>.</i><i>.</i></span>}
        </div>
      )}
      {chipsOpen && !listening && (
        <div className="quick-chips" role="group" aria-label={t('ask.chips')}>
          {quickChips.map(c => <button key={c} type="button" className="qchip" onMouseDown={e => e.preventDefault()} onClick={() => { analytics.markInput('chip'); submit(c); }}>{c}</button>)}
        </div>
      )}
      <form className={'ask-bar ' + (listening ? 'listening ' : '') + (busy ? 'busy' : '')} onSubmit={e => { e.preventDefault(); submit(); }}>
        <button type="button" className={'ask-spark ' + (chipsOpen ? 'on' : '')} aria-label={t('ask.chips')} aria-expanded={chipsOpen} onClick={() => setChipsOpen(o => !o)}>
          <Sparkles size={18} />
        </button>
        <textarea
          ref={inputRef}
          rows={1}
          className={'ask-input' + (listening ? ' streaming' : '')}
          value={shownValue}
          readOnly={listening}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
          placeholder={listening ? t('ask.listening') : ''}
          aria-label={t('ask.aria')}
          maxLength={240}
          autoComplete="off"
        />
        {busy && !listening && !text && <span className="ask-working" aria-live="polite">{t('ask.working')}<span className="wdots"><i>.</i><i>.</i><i>.</i></span></span>}
        {!listening && text.trim() ? (
          <button type="submit" className="ask-send" aria-label={t('ask.send')}><Send size={17} /></button>
        ) : (
          <button
            type="button"
            className={'ask-mic ' + (listening ? 'on' : '')}
            aria-label={listening ? t('ask.micStop') : t('ask.mic')}
            aria-pressed={listening}
            onPointerDown={onMicDown}
            onPointerUp={onMicUp}
            onPointerCancel={onMicUp}
          >
            {listening ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
        )}
      </form>
    </div>
  );
}


/** Shown while research runs: stage bar plus the agents' real actions as they happen. */
function WorkPanel({ o }) {
  useLang();
  const { flags, done } = stages(o), feed = (o.activity || []).slice(-6);
  const names = ['work.identify', 'work.search', 'work.compare', 'work.verify'];
  return <div className="work" role="status" aria-live="polite">
    <div className="work-head"><strong>{t('work.title')}</strong><small>{done > 0 ? t('work.agents', { n: done }) : t('work.wait')}</small></div>
    <div className="stages">{names.map((n, i) => <div key={n} className={'stage ' + (flags[i] ? 'on' : flags.findIndex(f => !f) === i ? 'now' : '')}><i /><span>{t(n)}</span></div>)}</div>
    <ul className="feed">{feed.map((st, i) => <li key={i + stepText(st)} className={'step ' + st.kind}>{stepText(st)}</li>)}</ul>
  </div>;
}

/** The seller list stays open until the shopper folds it; folded stays folded (remembered) until they open it again. */
const RESULTS_KEY = 'howmuch-results-open';
const resultsOpenPref = () => { try { return localStorage.getItem(RESULTS_KEY) !== '0'; } catch { return true; } };
const hostOf = m => String(m || '').replace(/^www\./, '');

/** Tap an object: everything at once, in partitions — online price (lowest, min ~ max), the search results (sellers, foldable),
 *  the shelf (store price · unit · size), origin / grade, ingredients. Scan buttons fill what is missing; "Exact search with label" always. */
export function Detail({ o, close, click, fun, beginLabel, onType, onOption, onAddCart, pause, resume, arMode = false, onCompareHome, onRemoveCriterion, onEditRules, onSellers }) {
  useLang(); const { rules } = useRules();
  const [resultsOpen, setResultsOpen] = useState(resultsOpenPref);
  const [addedNow, setAddedNow] = useState(false);   // "In your cart" on the button after adding from here (another tap adds one more)
  useEffect(() => setAddedNow(false), [o.id]);
  const toggleResults = () => setResultsOpen(v => { const next = !v; track('feature_used', { feature: 'results_toggle', open: next }); try { localStorage.setItem(RESULTS_KEY, next ? '1' : '0'); } catch { /* storage may be unavailable */ } return next; });
  const r = o.result, display = summarizeCard(r), est = r?.estimate, repr = r?.representative, name = nameOf(o), isBusy = busy(o);
  const person = o.phase === 'person';
  const nativeURL = arMode && !person && !isBusy ? spatialHandoff(name, display.label, o.signature) : null;   // AR feature: only in AR mode (Beta)
  const mobile = /(iPhone|iPad|Android)/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const storeCur = o.storeCurrency || unitOpts().currency, storeText = o.storePrice ? dualText(formatPrice(o.storePrice, storeCur), storeCur) : '';
  const unit = o.unitLabel || (o.storePrice && o.sizeText ? unitLabelOf(o.storePrice, o.sizeText) : '');
  const shelf = [storeText && [t('detail.store'), storeText], unit && [t('detail.unit'), unit], o.sizeText && [t('detail.size'), o.sizeText]].filter(Boolean);
  const facts = [o.originCountry && [t('detail.origin'), o.originCountry], o.grade && [t('detail.grade'), o.grade]].filter(Boolean);
  const nutrition = Object.entries(o.nutrition || {}).slice(0, 6);
  // Search results: the research's listings first; when the seller agent has found the shops, comparison-site rows (Danawa…)
  // give way to the shops' own product pages. Sorted by price.
  const sellers = Array.isArray(o.sellers) ? o.sellers : [];
  const base = (r?.offers || []).filter(a => !sellers.length || !isComparisonSite(a.merchant));
  const ov = !person && !isBusy ? optionView(o) : null;   // options (size, colour, count): the pick, or the range + chips
  const rowOption = a => ov?.offer && a.url === ov.offer.url && ov.choice && ov.choice.url === a.url ? ov.options.find(x => sameOption(x.name, ov.choice.name)) : null;
  const rowCompare = a => { const op = rowOption(a); return op ? optionPrice(a, op).price : a.comparePrice ?? a.price; };   // ranked by the price the row shows
  const offers = [...base, ...sellers].filter((a, i, all) => all.findIndex(b => b.url === a.url) === i).sort((a, b) => rowCompare(a) - rowCompare(b));
  // With the shopper's criteria (#94) the rows are in the criteria's order (code), each with what shows it; misfits last.
  const cv = !person && !isBusy ? criteriaView(o, { ...critCtx(), listings: offers }) : null;
  const rowOf = cv ? new Map(cv.rows.map(e => [e.item, e])) : null, shown = cv ? cv.rows.map(e => e.item) : offers;
  useEffect(() => { if (resultsOpen && sellers.length) track('feature_used', { feature: 'sellers_open', sellers: sellers.length }); }, [resultsOpen && sellers.length > 0]);   // the shops' own pages are listed
  const mode = r?.pricingMode;
  const lo = est ? est.min ?? est.mean : repr?.min, hi = est ? est.max ?? est.mean : repr?.max, cur = est?.currency || repr?.currency;
  const hasRange = lo > 0 && hi > lo;
  const big = mode === 'type_estimate' && hasRange ? `${amount(lo, cur)} ~ ${amount(hi, cur)}` : optionText(ov) || display.price;
  const optNote = ov?.choice ? t('option.chosen', { name: ov.choice.name }) + (ov.choice.source === 'auto' ? ' · ' + t('option.auto') : '') : ov?.fixed ? t('option.chosen', { name: ov.fixed }) : '';
  const canScan = !person && !isBusy && (o.original || o.lastRequest || o.selection?.cutoutDataUrl);
  const cs = country.state(), bigConv = !person && !isBusy ? convOf(big, cur || unitOpts().currency) : '', hl = homeLines(o);
  const ev = person ? null : verdictOfJob(o, rules), rulesScan = Boolean(ev?.scanIngredients && canScan);
  useEffect(() => { noteVerdict(o.id, ev, 'detail'); }, [o.id, ev?.verdict]);
  const canCompareHome = Boolean(onCompareHome && cs.abroad && cs.supported && cs.residence && shopSearch(cs.residence) && !person && !isBusy && r && o.home?.status !== 'loading');
  return <Sheet label={name} onClose={close}>
    <div className="dt-hero">
      {o.selection?.cutoutDataUrl ? <span className="dt-img"><img alt="" src={o.selection.cutoutDataUrl} draggable={false} /></span> : <span className="dt-img empty" />}
      <div className="dt-hero-text"><h2>{name}</h2>{!person && !isBusy && display.type && <span className="dt-type">{display.type}</span>}</div>
    </div>
    <div className="dt-panel">
      {person ? <div className="dt-part"><div className="dt-price">{priceOf(o, fun)}</div><small className="dt-cap">{fun && o.coins ? t(o.coins.vibe) : t('detail.person')}</small></div>
        : isBusy ? <div className="dt-part"><WorkPanel o={o} /></div>
        : o.error ? <div className="dt-part"><p>{o.error}</p></div>
        : o.phase === 'research_unavailable' ? <div className="dt-part"><p>{t('detail.unavailable')}</p></div>
        : o.phase === 'tagOnly' ? <div className="dt-part"><p>{tagModeText(cs)}</p></div>
        : o.phase === 'needKeys' ? <div className="dt-part"><NeedKeys code={o.byokCode} kind={o.limitKind} /></div>
        : <div className="dt-part">
            <small className="dt-cap">{mode === 'market_unit' ? t('price.market') : t('detail.online')}</small>
            <div className="dt-price">{big}</div>{bigConv && <div className="dt-conv">{bigConv}</div>}
            {optNote && <small className="dt-opt">{optNote}</small>}
            {hasRange && mode !== 'type_estimate' && <div className="dt-range"><span><small>{t('detail.min')}</small><b>{amount(lo, cur)}</b></span><i>~</i><span><small>{t('detail.max')}</small><b>{amount(hi, cur)}</b></span>{est?.unit && <small>/ {est.unit}</small>}</div>}
          </div>}
      {cv && <div className="dt-part dt-crit">
        <CriteriaChips criteria={cv.criteria} currency={cv.currency} busy={cv.busy} onRemove={onRemoveCriterion ? c => onRemoveCriterion(o.id, c) : undefined} />
        {cv.top ? <a className="dt-crit-pick" href={cv.top.item.url} target="_blank" rel="noopener noreferrer" onClick={() => { click?.(); track('link_clicked', linkSummary(cv.top.item, { rank: 1, source: 'criteria', offers: shown })); }}>
          <small>{t('crit.pick')}</small><strong>{sellerOf(cv.top.item, getLang()).name}</strong>
          <b>{amount(cv.top.total, cv.top.currency)}</b><ExternalLink size={12} />{cv.top.item.option && <span className="dt-res-opt">{t('option.chosen', { name: cv.top.item.option })}</span>}{cv.why && <span className="dt-crit-why">{cv.why}</span>}</a>
          : !cv.busy && <p className="dt-crit-none">{t('crit.none')}</p>}
        {cv.usedNotFound && <small className="dt-note">{t('crit.usedNotFound')}</small>}
        {cv.unknown.length > 0 && !cv.busy && <small className="dt-note">{t('crit.noInfo', { c: cv.unknown.map(c => criterionText(c, cv.currency)).join(', ') })}</small>}
        {cv.failed && <small className="dt-note">{t('crit.failed')}</small>}
      </div>}
      {ov?.chips && <div className="dt-part dt-options" role="group" aria-label={t('option.title')}>
        <small className="dt-cap">{t('option.title')}</small>
        <div className="opt-chips">{ov.options.map(x => { const on = Boolean(ov.choice && sameOption(ov.choice.name, x.name)); const op = optionPrice(ov.offer, x), p = amount(op.price, op.currency); return <button key={x.name} type="button" className={'opt-chip' + (on ? ' on' : '')} aria-pressed={on} aria-label={t('option.aria', { name: x.name, p })} onClick={() => onOption?.(o.id, x, 'tap')}>{on && <Check size={13} />}<span>{x.name}</span><b>{p}</b></button>; })}</div>
      </div>}
      {ev && <RulesBlock ev={ev} onScan={rulesScan ? () => beginLabel('ingredients') : null} onEdit={onEditRules} />}
      {onAddCart && cartable(o) && <div className="dt-part dt-cart"><button className={'option dt-cart-add' + (addedNow ? ' done' : '')} onClick={() => { if (onAddCart(o.id, 'detail')) setAddedNow(true); }}>{addedNow ? <Check size={18} /> : <ShoppingCart size={18} />}{addedNow ? t('cart.inCart') : t('cart.add')}{ov?.choice ? <small>{ov.choice.name}</small> : null}</button></div>}
      {(hl || canCompareHome) && <div className="dt-part dt-home">
        {hl?.status === 'found' ? <>
          <a className="dt-home-row" href={hl.url} target="_blank" rel="noopener noreferrer" onClick={() => track('link_clicked', { merchant: hl.merchant, domain: hl.merchant, rank: 0, source: 'home_compare' })}>
            <small>{hl.flag} {t('home.lowest', { c: hl.name })}{hl.bestTag}</small><b>{hl.best}</b><small>{hostOf(hl.merchant)}</small></a>
          {hl.direct && <a className="dt-home-row" href={hl.directUrl} target="_blank" rel="noopener noreferrer"><small>{t(hl.directShip ? 'home.direct' : 'home.directNoShip')}</small><b>{hl.direct}</b></a>}
          {hl.verdict && <div className={'home-verdict big ' + hl.kind}>{hl.verdict}</div>}
          <small className="dt-note">{t('home.note')}{cs.fxDate ? ' · ' + t('conv.rate', { d: cs.fxDate }) : ''}</small>
        </> : hl ? <p className={'dt-home-status ' + hl.status}>{hl.text}</p> : null}
        {canCompareHome && hl?.status !== 'found' && <button className="option" onClick={onCompareHome}>{flagOf(cs.residence)} {t('home.btn', { c: countryName(cs.residence) })}</button>}
      </div>}
      {cs.convert && bigConv && !hl && cs.fxDate && <small className="dt-note dt-rate">{t('conv.rate', { d: cs.fxDate })}</small>}
      {shelf.length > 0 && <div className="dt-part dt-cells" style={{ gridTemplateColumns: `repeat(${shelf.length}, minmax(0,1fr))` }}>{shelf.map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}</div>}
      {facts.length > 0 && <div className="dt-part dt-cells" style={{ gridTemplateColumns: `repeat(${facts.length}, minmax(0,1fr))` }}>{facts.map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}</div>}
      {(o.ingredients || nutrition.length > 0) && <div className="dt-part">
        <small className="dt-cap">{t('detail.ingredients')}</small>
        {o.ingredients && <p className="dt-ingr">{o.ingredients}</p>}
        {nutrition.length > 0 && <div className="dt-nutri">{nutrition.map(([k, v]) => <span key={k}><small>{k}</small><b>{v}</b></span>)}</div>}
      </div>}
    </div>
    {canScan && <div className="dt-exact">
      <div className="dt-exact-title">{t('label.title')}</div>
      <div className="dt-scans">
        <button className="primary big" onClick={() => beginLabel('label')}><Camera size={19} />{t('model.scan')}</button>
        {onType && <button className="option big" onClick={onType}><Keyboard size={18} />{t('detail.typeInfo')}</button>}
        {o.needsIngredients && !o.ingredients && !rulesScan && <button className="option" onClick={() => beginLabel('ingredients')}><Camera size={17} />{t('detail.scanIngredients')}</button>}
      </div>
    </div>}
    {!person && !isBusy && (offers.length > 0 || o.sellersLoading || o.sellersAsk) && <div className="dt-results">
      {(offers.length > 0 || o.sellersLoading) && <button className="dt-results-head" aria-expanded={resultsOpen} onClick={toggleResults}><span>{t('detail.results')} <small>{offers.length}</small></span><ChevronDown size={18} /></button>}
      {resultsOpen && <div className="dt-results-list">{shown.map((a, i) => <a key={i} className={'dt-res' + (rowOf && !rowOf.get(a)?.fits ? ' misfit' : '')} href={a.url} target="_blank" rel="noopener noreferrer" onClick={() => { click?.(); track('link_clicked', linkSummary(a, { rank: i + 1, source: sellers.includes(a) ? 'sellers' : 'results', offers: shown })); }} title={hostOf(a.merchant)}>
        <span className={'dt-rank' + (i === 0 ? ' first' : '')}>{ordinal(i + 1)}</span>
        {(() => { const sh = sellerOf(a, getLang()), picked = rowOption(a), opt = picked?.name || a.option; const ce = rowOf?.get(a); return <span className="dt-res-main"><strong>{sh.name}{sh.via && <em className="dt-via"> · {t('detail.via', { s: sh.via })}</em>}</strong>{opt && <span className="dt-res-opt">{t('option.chosen', { name: opt })}</span>}{ce && (ce.why || !ce.fits) && <span className="dt-res-crit">{[ce.fits ? '' : t('crit.misfit'), ce.why].filter(Boolean).join(' · ')}</span>}<small>{a.title}</small></span>; })()}
        <b className="dt-res-price">{amount(rowOption(a)?.price ?? a.price, a.currency)}{a.unit ? ' / ' + a.unit : ''}</b><ExternalLink size={12} />
      </a>)}{o.sellersLoading && <div className="dt-res-finding" aria-live="polite"><span className="skeleton" />{sellers.length ? t('detail.findingSellersN', { n: sellers.length }) : t('detail.findingSellers')}</div>}</div>}
      {o.sellersAsk && !o.sellersLoading && onSellers && <button className="act-chip exp-sellers" onClick={onSellers}>{t('exp.sellers')}</button>}   {/* the free trial: a seller list uses a free scan, only on request */}
    </div>}
    {cv?.alternatives.length > 0 && <div className="dt-results dt-alts">
      <div className="dt-results-head static"><span>{t('crit.alts')} <small>{cv.alternatives.length}</small></span></div>
      <div className="dt-results-list">{cv.alternatives.map((e, i) => <a key={e.item.url} className="dt-res" href={e.item.url} target="_blank" rel="noopener noreferrer" onClick={() => { click?.(); track('link_clicked', linkSummary(e.item, { rank: i + 1, source: 'alternatives', offers: cv.alternatives.map(x => x.item) })); }}>
        <span className="dt-rank">{ordinal(i + 1)}</span>
        <span className="dt-res-main"><strong>{e.item.name || e.item.title}</strong>{e.why && <span className="dt-res-crit">{e.why}</span>}<small>{sellerOf(e.item, getLang()).name}</small></span>
        <b className="dt-res-price">{amount(e.total, e.currency)}</b><ExternalLink size={12} /></a>)}</div>
    </div>}
    {nativeURL && <div className="dt-section"><WorldAnchorButton title={name} price={display.label} target={o.signature} onSessionStart={pause} onSessionEnd={resume} />{mobile && <a className="option dt-action" href={nativeURL}>{t('xr.open')}</a>}</div>}
  </Sheet>;
}

export function ItemsSheet({ items, fun, close, open, cancel }) {
  useLang();
  useEffect(() => { track('feature_used', { feature: 'memory_open' }); }, []);
  return <Sheet label={t('sheet.items')} onClose={close}>
    <h2>{t('sheet.items')}</h2>
    {!items.length && <p>{t('sheet.empty')}</p>}
    {items.map(o => <div className="row" key={o.id}>
      <button className="row-btn" onClick={() => open(o.id)}>{o.selection?.cutoutDataUrl && <img alt="" src={o.selection.cutoutDataUrl} />}<span><strong>{nameOf(o)}</strong><br /><small>{priceOf(o, fun) || stateText(o)}</small></span></button>
      <button className="icon-btn" aria-label={t('sheet.cancelListItem', { n: o.id })} onClick={() => cancel(o.id)}><X size={18} /></button>
    </div>)}
  </Sheet>;
}

const IMG_KEY = 'howmuch-imagesearch';
/** Google search (Beta) is opt-in: nothing is sent to Google unless this is on (Settings > Advanced). */
export const imageSearchOn = () => { try { return localStorage.getItem(IMG_KEY) === '1'; } catch { return false; } };
const setImageSearch = on => { try { localStorage.setItem(IMG_KEY, on ? '1' : '0'); } catch { /* ignore */ } };
/** The shopper's own Google API key (BYOK): kept on this device, sent only with their own searches when Google search is on. */
export const googleKey = () => googleKeyOf();   // kept encrypted with the other keys (src/lib/key-vault.js), never in plain localStorage
const GKEY_RE = /^AIza[0-9A-Za-z_-]{30,45}$/;

export const Switch = ({ on, label, onClick, disabled }) => <button className="switch" role="switch" aria-checked={Boolean(on)} aria-label={label} disabled={disabled} onClick={onClick} />;

/** Less-used settings behind one toggle: scan style, glasses, fun mode, image search, Mac memory monitor, phone pairing. */
function Advanced({ skin, setSkin, glasses, setGlasses, fun, setFun, memShare, setMemShare, memShareStatus, pair }) {
  useLang();
  useUnitPrefs();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(imageSearchOn), [available, setAvailable] = useState(null);
  useEffect(() => { if (!open || available != null) return; let live = true; apiFetch('/api/image-search/status').then(r => r.json()).then(b => live && setAvailable(Boolean(b.available)), () => live && setAvailable(false)); return () => { live = false; }; }, [open, available]);
  const toggle = () => { const next = !on; setOn(next); setImageSearch(next); };
  const [key, setKey] = useState(googleKey), [draftKey, setDraftKey] = useState(''), [keyMsg, setKeyMsg] = useState('');
  const saveKey = e => { e.preventDefault(); const k = draftKey.trim(); if (!GKEY_RE.test(k)) { setKeyMsg(t('settings.googleBad')); return; } void setGoogleKey(k); setKey(k); setDraftKey(''); setKeyMsg(t('settings.googleSaved')); if (!on) { setOn(true); setImageSearch(true); } };
  const [usage, setUsage] = useState(analyticsEnabled);
  const clearKey = () => { void setGoogleKey(''); setKey(''); setKeyMsg(''); };
  return <div className="advanced">
    <button type="button" className="row adv-head" aria-expanded={open} onClick={() => setOpen(o => !o)}><span>{t('settings.advanced')}</span><ChevronDown size={20} className="adv-chev" /></button>
    {open && <div className="adv-body">
      {setSkin && <div className="row"><span>{t('settings.skin')}</span><div className="seg" role="group" aria-label={t('settings.skin')}>
        {[['frame', t('skin.frame')], ...(liftAvailable() || import.meta.env?.VITE_HOWMUCH_NO_AR !== '1' ? [['ar', t('skin.ar')]] : [])].map(([k, n]) => <button key={k} className={skin === k ? 'on' : ''} aria-pressed={skin === k} onClick={() => setSkin(k)}>{n}</button>)}</div></div>}
      {setGlasses && <div className="row"><span>{t('settings.glasses')}</span><Switch on={glasses} label={t('settings.glasses')} onClick={() => setGlasses(!glasses)} /></div>}
      <div className="row"><span>{t('settings.localStore')}<small className="row-note">{t('settings.localStoreNote')}{getLocalStorePref() && getLocalHint() ? ' · ' + getLocalHint() : ''}</small></span><Switch on={getLocalStorePref()} label={t('settings.localStore')} onClick={() => setLocalStorePref(!getLocalStorePref())} /></div>
      <div className="row"><span>{t('settings.fun')}</span><Switch on={fun} label={t('settings.fun')} onClick={() => setFun(!fun)} /></div>
      <div className="row"><span>{t('settings.google')}<small className="row-note">{t('settings.googleNote')}{available === false && !key ? ' ' + t('settings.imageSearch.off') : ''}</small></span><Switch on={on && (available !== false || Boolean(key))} disabled={available === false && !key} label={t('settings.google')} onClick={toggle} /></div>
      <form className="site-add gkey" onSubmit={saveKey}><input type="password" value={draftKey} onChange={e => { setDraftKey(e.target.value); setKeyMsg(''); }} placeholder={key ? '••••' + key.slice(-4) : t('settings.googleKey')} aria-label={t('settings.googleKey')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done" /><button className="primary" type="submit">{t('settings.googleSave')}</button></form>
      {(keyMsg || key) && <p className="row-note gkey-msg">{keyMsg || t('settings.googleSaved')}{key && <button type="button" className="link-btn" onClick={clearKey}>{t('settings.googleClear')}</button>}</p>}
      {setMemShare && <div className="row"><span>{t('mem.share')}<small className="row-note">{memShare ? (memShareStatus || t('mem.shareOn')) : t('mem.shareHint')}</small></span><Switch on={memShare} label={t('mem.share')} onClick={() => setMemShare(!memShare)} /></div>}
      {analyticsConfigured() && <div className="row"><span>{t('settings.usage')}<small className="row-note">{t('settings.usageNote')}</small></span><Switch on={usage} label={t('settings.usage')} onClick={() => { setAnalyticsEnabled(!usage); setUsage(!usage); }} /></div>}
      <AccountRows />
      {pair && <button className="option adv-pair" onClick={pair}>{t('settings.pair')}</button>}
    </div>}
  </div>;
}

/** Settings → Advanced: marketing consent, change the onboarding answers, and (when logged in) log out / delete the account. */
function AccountRows() {
  const { account } = useAccount();
  const consent = readProfile().marketing_consent, [msg, setMsg] = useState('');
  const [deleting, setDeleting] = useState(false);
  const remove = async () => { if (deleting || !window.confirm(t('acct.deleteConfirm'))) return; setDeleting(true); try { setMsg(await deleteAccount() ? t('acct.deleted') : t('acct.deleteFailed')); } finally { setDeleting(false); } };
  return <>
    <div className="row"><span>{t('acct.consent')}<small className="row-note">{t('acct.consentNote')}</small></span><Switch on={consent} label={t('acct.consent')} onClick={() => setConsent(!consent)} /></div>
    <div className="row"><span>{t('acct.intro')}</span><button className="act-chip" aria-label={t('acct.intro')} onClick={() => openOnboarding('demo')}>{t('acct.introBtn')}<ChevronRight size={13} /></button></div>
    <div className="row"><span>{t('acct.answers')}</span><button className="act-chip" aria-label={t('acct.answers')} onClick={() => openOnboarding('edit')}>{t('sites.edit')}<ChevronRight size={13} /></button></div>
    {account && <div className="row"><span>{t('acct.account')}<small className="row-note">{t('acct.provider', { p: t('prov.' + account.provider) })}</small></span>
      <div className="acct-actions"><button className="act-chip" onClick={() => { void logout(); }}>{t('acct.logout')}</button><button className="act-chip danger" disabled={deleting} aria-busy={deleting} onClick={remove}>{t('acct.delete')}</button></div></div>}
    {msg && <p className="row-note" role="status">{msg}</p>}
  </>;
}

/** "Enter product info": one free text box (name / model, price, size, anything else). The agent reads it together with the
 *  photo and searches again; a price and a size written in it also fill the shelf facts right away. */
export function ManualUnitSheet({ target, close, onSave }) {
  useLang();
  useEffect(() => { track('feature_used', { feature: 'type_info' }); }, []);
  const [text, setText] = useState('');
  const info = parseProductInfo(text), preview = info.price && info.sizeText ? unitLabelOf(info.price, info.sizeText) : '';
  const submit = e => { e.preventDefault(); const q = text.trim().slice(0, 240); if (q) onSave(target.id, info.price, info.sizeText, q); };
  const box = useRef(null);
  // each chip starts its own line ("가격: "), the cursor waits after it
  const addField = k => { const label = t('manual.chip.' + k) + ': '; setText(v => { const base = v.replace(/\s+$/, ''); return (base ? base + '\n' : '') + label; }); setTimeout(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 0); };
  return <Sheet label={t('manual.title')} onClose={close}>
    <h2 className="manual-title">{t('manual.title')}</h2>
    {target?.name && <p className="dt-note">{target.name}</p>}
    <p className="info-hint">{t('manual.infoHint')}</p>
    <form className="manual-form" onSubmit={submit}>
      <textarea ref={box} className="info-input" rows={5} value={text} onChange={e => setText(e.target.value)} placeholder={t('manual.infoPlaceholder')} aria-label={t('manual.title')} maxLength={240} autoFocus />
      <div className="info-chips">{['name', 'price', 'size', 'other'].map(k => <button type="button" key={k} className="info-chip" onMouseDown={e => e.preventDefault()} onClick={() => addField(k)}>+ {t('manual.chip.' + k)}</button>)}</div>
      {preview && <div className="manual-preview">{preview}</div>}
      <button type="submit" className="primary big" disabled={!text.trim()}>{t('manual.save')}</button>
    </form>
  </Sheet>;
}


/** Search sites per country: pick a country, turn its default sites on/off, add your own, reset. Same choices as "쿠팡 빼고 검색해줘". */
export function SitesSheet({ close }) {
  const lang = useLang();
  useUnitPrefs();
  // where only tags are read (no shop search) the list opens on the residence's market, else the first one
  const current = MARKET_SITES[searchRegion()] ? searchRegion() : [country.state().residence && searchRegionOf(country.state().residence)].find(r => MARKET_SITES[r]) || Object.keys(MARKET_SITES)[0];
  const [region, setRegion] = useState(current);
  const defaults = defaultSites(region), prefs = getSitePrefs(region);
  const [draft, setDraft] = useState('');
  const toggle = d => setSitePrefs(region, prefs.exclude.includes(d) ? { ...prefs, exclude: prefs.exclude.filter(x => x !== d) } : { ...prefs, exclude: [...prefs.exclude, d] });
  const add = e => { e.preventDefault(); const raw = draft.trim(), d = raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''); if (!raw) return; if (/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) { setSitePrefs(region, { ...prefs, include: [...prefs.include.filter(x => x !== d), d], exclude: prefs.exclude.filter(x => x !== d) }); } else { setSitePrefs(region, { ...prefs, names: [...(prefs.names || []).filter(x => x !== raw), raw.slice(0, 40)] }); } setDraft(''); };
  return <Sheet label={t('sites.title')} onClose={close}>
    <h2>{t('sites.title')}</h2>
    <div className="row"><span>{t('sites.country')}</span>
      <select className="select" value={region} aria-label={t('sites.country')} onChange={e => setRegion(e.target.value)}>
        {Object.keys(MARKET_SITES).map(r => <option key={r} value={r}>{regionName(r, lang)}{r === current ? ' ✓' : ''}</option>)}
      </select></div>
    <div className="site-chips">{defaults.map(d => { const on = !prefs.exclude.includes(d); return <button key={d} className={'site-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => toggle(d)}>{on ? <Check size={13} /> : <X size={13} />}{d}</button>; })}
      {prefs.include.map(d => <button key={d} className="site-chip on extra" aria-label={t('bar.remove') + ' ' + d} onClick={() => setSitePrefs(region, { ...prefs, include: prefs.include.filter(x => x !== d) })}><Check size={13} />{d}<X size={12} /></button>)}
      {(prefs.names || []).map(n => <button key={n} className="site-chip on extra" aria-label={t('bar.remove') + ' ' + n} onClick={() => setSitePrefs(region, { ...prefs, names: (prefs.names || []).filter(x => x !== n) })}><Check size={13} />{n}<X size={12} /></button>)}</div>
    <form className="site-add" onSubmit={add}><input value={draft} onChange={e => setDraft(e.target.value)} placeholder={t('sites.placeholder')} inputMode="url" autoCapitalize="none" autoCorrect="off" enterKeyHint="done" /><button className="primary" type="submit"><Plus size={16} />{t('sites.add')}</button></form>
    <p className="dt-note">{t('sites.voice')}</p>
    {(prefs.include.length > 0 || prefs.exclude.length > 0 || (prefs.names || []).length > 0) && <button className="option" onClick={() => setSitePrefs(region, { include: [], exclude: [], names: [] })}>{t('sites.reset')}</button>}
  </Sheet>;
}

/** The one-line banners at the top of the camera screen, one at a time and only when needed (the country is no longer a
 *  chip on the camera screen: it lives in Settings): keep the chosen country after a move, the location question (reason
 *  first), where the shopper lives (asked once, nothing preselected), and the tag-reading note (a few seconds, once per country). */
const NOTE_MS = 6000, notesShown = new Set();
export function CountryPrompts({ onPick }) {
  useLang(); const c = useCountry();
  const name = x => countryName(x);
  // the tag-reading note's few seconds count only while it is the banner on screen
  const noteFor = !c.askKeep && c.ask?.kind !== 'location' && !c.residenceAsk && c.current && !c.supported && !notesShown.has(c.current) ? c.current : '';
  const [, bump] = useState(0);
  useEffect(() => { if (!noteFor) return; const id = setTimeout(() => { notesShown.add(noteFor); bump(n => n + 1); }, NOTE_MS); return () => clearTimeout(id); }, [noteFor]);
  if (c.askKeep) return <div className="country-prompt" role="group" aria-label={t('country.keep', { name: name(c.manual) })}><p>{t('country.keep', { name: name(c.manual) })}</p>
    <div className="country-prompt-actions"><button className="act-chip" onClick={() => country.answerKeep(false)}>{t('country.keepNo', { name: name(c.detected), ro: toParticle(name(c.detected)) })}</button><button className="act-chip primary" onClick={() => country.answerKeep(true)}>{t('country.keepYes')}</button></div></div>;
  if (c.ask?.kind === 'location') return <div className="country-prompt" role="group" aria-label={t('country.locYes')}><p>{t('country.why.' + (c.ask.reason === 'onboarding' ? 'onboarding' : 'scan'))}</p>
    <div className="country-prompt-actions"><button className="act-chip" onClick={() => void country.answerLocation(false)}>{t('country.locNo')}</button><button className="act-chip primary" onClick={() => void country.answerLocation(true)}>{t('country.locYes')}</button></div></div>;
  if (c.residenceAsk) return <div className="country-prompt" role="group" aria-label={t('residence.title')}><p>{t('residence.title')}</p>
    <div className="country-prompt-actions"><button className="act-chip" onClick={() => country.dismissResidence()}>{t('residence.later')}</button><button className="act-chip primary" onClick={() => onPick?.('residence')}>{t('residence.pick')}</button></div></div>;
  if (noteFor) return <button type="button" className="country-prompt note" role="status" onClick={() => { notesShown.add(noteFor); bump(n => n + 1); }}><p>{tagModeText(c)}</p></button>;
  return null;
}
/** A country's name in a list or a Settings row ("US", not the sentence form "the US"). */
const listName = (c, lang) => countryName(c, lang).replace(/^the /, '');
/** The country list as a bottom sheet (Settings rows, the residence question, the blocking picker). kind: 'current' (where
 *  the shopper shops) | 'residence' (where they live; first row "same as the shopping country"). blocking: nothing is
 *  known, so the shopper must pick (no guess). */
export function CountrySheet({ close, blocking = false, kind = 'current', via = 'settings' }) {
  const lang = useLang(); const c = useCountry();
  const pick = code => { country.choose(code); shopRegionChanged(); track('feature_used', { feature: 'country_change', country: code || 'auto' }); close?.(); };
  const live = code => { if (code) country.setResidence(code, via === 'ask' ? 'asked' : 'manual'); else country.clearResidence(); track('feature_used', { feature: 'residence_change', country: code || 'same' }); close?.(); };
  const residence = kind === 'residence' && !blocking, title = residence ? t('settings.residence') : t(blocking ? 'country.pickTitle' : 'country.sheet');
  const row = (key, on, label, fn) => <button key={key} role="option" aria-selected={on} className={'country-row' + (on ? ' on' : '')} onClick={fn}>{label}</button>;
  const body = <>
    <h2>{title}</h2>
    {blocking && <p className="sheet-sub">{t('country.pickSub')}</p>}
    {residence && <p className="sheet-sub">{t('residence.sub')}</p>}
    <div className="country-list" role="listbox" aria-label={title}>
      {residence ? <>
        {row('same', !c.residenceSet, t('residence.same'), () => live(''))}
        {[...(c.residenceSet && !COUNTRY_LIST.includes(c.residence) ? [c.residence] : []), ...COUNTRY_LIST].map(k => row(k, c.residenceSet && c.residence === k, flagOf(k) + ' ' + listName(k, lang), () => live(k)))}
      </> : <>
        {!blocking && row('auto', !c.manual, c.detected ? t('country.auto', { name: flagOf(c.detected) + ' ' + listName(c.detected, lang) }) : t('country.autoNone'), () => pick(''))}
        {[...(c.manual && !COUNTRY_LIST.includes(c.manual) ? [c.manual] : []), ...COUNTRY_LIST].map(k => row(k, c.manual === k, flagOf(k) + ' ' + listName(k, lang), () => pick(k)))}
      </>}
    </div></>;
  return blocking ? <div className="onboarding country-block" role="dialog" aria-modal="true" aria-label={t('country.pickTitle')}><div className="ob-card">{body}</div></div> : <Sheet label={title} onClose={close}>{body}</Sheet>;
}

/** Settings → My API keys: whether the shopper's keys are connected; tapping opens the keys sheet (src/Keys.jsx). */
function KeysRow({ close }) {
  const ks = useKeys(), st = ks.status?.model?.status, sst = ks.status?.serp?.status;
  const val = !ks.hasModel ? t('keys.st.missing') : !st ? t('keys.st.unchecked') : st !== 'ok' ? t('keys.st.' + st)
    : !ks.hasSerp ? t('keys.st.missing') + ' · SerpApi' : sst && sst !== 'ok' ? t('keys.st.' + sst) + ' · SerpApi' : !sst ? t('keys.st.unchecked') + ' · SerpApi' : t('keys.st.ok');
  return <button type="button" className={'row row-pick' + (ks.required && !ks.hasModel ? ' need' : '')} data-row="keys" aria-label={t('keys.settingsRow') + ': ' + val} onClick={() => { close(); openKeys(true); }}>
    <span>{t('keys.settingsRow')}</span><span className="row-val"><small>{val}</small><ChevronRight size={15} /></span></button>;
}

export function SettingsSheet({ close, fun, setFun, fontSize, setFontSize, skin, setSkin, glasses, setGlasses, onOpenSites, onOpenCountry, onOpenRules, memShare, setMemShare, memShareStatus, pair }) {
  const lang = useLang(); const { rules } = useRules(), nRules = ruleCount(rules);
  useUnitPrefs(); const cs = useCountry();
  useEffect(() => { track('feature_used', { feature: 'settings_open' }); }, []);
  return <Sheet label={t('sheet.settings')} onClose={close}>
    <h2>{t('sheet.settings')}</h2>
    <div className="row"><span>{t('settings.language')}</span><div className="seg" role="group" aria-label={t('settings.language')}>
      {[['en', 'English'], ['ko', '한국어'], ['zh', '中文']].map(([k, n]) => <button key={k} className={lang === k ? 'on' : ''} aria-pressed={lang === k} onClick={() => setLang(k)}>{n}</button>)}</div></div>
    {setFontSize && <div className="row"><span>{t('settings.font')}</span><div className="seg" role="group" aria-label={t('settings.font')}>
      {[['s', t('font.s')], ['m', t('font.m')], ['l', t('font.l')]].map(([k, n]) => <button key={k} className={fontSize === k ? 'on' : ''} aria-pressed={fontSize === k} onClick={() => setFontSize(k)}>{n}</button>)}</div></div>}
    {!trialOnNow() && <KeysRow close={close} />}
    {onOpenRules && <button type="button" className="row row-pick" data-row="rules" aria-label={t('rules.title') + ': ' + (nRules ? t('rules.count', { n: nRules }) : t('rules.none'))} onClick={onOpenRules}>
      <span>{t('rules.title')}</span><span className="row-val">{nRules ? t('rules.count', { n: nRules }) : <small>{t('rules.none')}</small>}<ChevronRight size={15} /></span></button>}
    {/* the two countries: one row each, tapping opens the country list (a bottom sheet) */}
    <button type="button" className="row row-pick" data-row="current" aria-label={t('settings.current') + ': ' + (cs.current ? listName(cs.current, lang) : t('country.autoNone'))} onClick={() => onOpenCountry?.('current')}>
      <span>{t('settings.current')}</span><span className="row-val">{cs.current ? <>{flagOf(cs.current)} {listName(cs.current, lang)}</> : t('country.autoNone')}<ChevronRight size={15} /></span></button>
    <button type="button" className="row row-pick" data-row="residence" aria-label={t('settings.residence') + ': ' + (cs.residenceSet ? listName(cs.residence, lang) : t('residence.same'))} onClick={() => onOpenCountry?.('residence')}>
      <span>{t('settings.residence')}</span><span className="row-val">{cs.residenceSet ? <>{flagOf(cs.residence)} {listName(cs.residence, lang)}</> : <small>{t('residence.same')}</small>}<ChevronRight size={15} /></span></button>
    {/* one currency by default; the smaller second line (≈ the residence's money) only when turned on here */}
    <div className="row"><span>{t('settings.second')}<small className="row-note">{cs.residenceSet ? t('settings.secondNote', moneyVars(cs)) : t('settings.secondNeedHome')}</small></span>
      <Switch on={cs.second} label={t('settings.second')} onClick={() => { const on = !cs.second; country.setSecond(on); track('feature_used', { feature: on ? 'second_currency_on' : 'second_currency_off' }); }} /></div>
    <div className="row"><span>{t('settings.extraRegions')}<small className="row-note">{t('settings.extraRegionsNote')}</small></span></div>
    <div className="site-chips">{REGION_CHOICES.filter(r => r !== effectiveRegion()).map(r => { const on = getExtraRegions().includes(r); return <button key={r} type="button" className={'site-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => toggleExtraRegion(r)}>{on ? <Check size={13} /> : <Plus size={12} />}{regionName(r, lang)}</button>; })}</div>
    <div className="row"><span>{t('settings.overseas')}<small className="row-note">{t('settings.overseasNote')}</small></span><Switch on={getOverseasPref()} label={t('settings.overseas')} onClick={() => setOverseasPref(!getOverseasPref())} /></div>
    <div className="row"><span>{t('settings.units')}</span><div className="seg" role="group" aria-label={t('settings.units')}>
      {[['auto', t('units.auto')], ['metric', 'g · ml'], ['imperial', 'oz · lb']].map(([k, n]) => <button key={k} className={getUnitsPref() === k ? 'on' : ''} aria-pressed={getUnitsPref() === k} onClick={() => setUnitsPref(k)}>{n}</button>)}</div></div>
    {onOpenSites && <div className="row"><span>{t('sites.title')}<small className="row-note">{(() => { const p = getSitePrefs(); const n = defaultSites().length - p.exclude.filter(d => defaultSites().includes(d)).length + p.include.length + (p.names || []).length; return t('sites.count', { n }); })()}</small></span><button className="act-chip" onClick={onOpenSites}>{t('sites.edit')}<ChevronRight size={13} /></button></div>}
    <Advanced skin={skin} setSkin={setSkin} glasses={glasses} setGlasses={setGlasses} fun={fun} setFun={setFun} memShare={memShare} setMemShare={setMemShare} memShareStatus={memShareStatus} pair={pair} />
    
  </Sheet>;
}

// Deprecated (not shown for now): the GitHub star prompt. Kept for a later return.
const STAR_KEY = 'howmuch-starred';
export const hasStarred = () => { try { return localStorage.getItem(STAR_KEY) === '1'; } catch { return false; } };
const markStarred = () => { try { localStorage.setItem(STAR_KEY, '1'); } catch { /* ignore */ } };
/** Phones and the app shells never see the star prompt on load; it is only for the desktop web app (Settings works everywhere). */
export const onPhone = () => typeof navigator !== 'undefined' && /(HowMuchApp|iPhone|iPad|Android)/i.test(navigator.userAgent);
// The star step needs the GitHub CLI of the machine running HowMuch, so it only exists on that machine (localhost).
export const shouldAskStar = () => !hasStarred() && !onPhone() && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

const api = async (url, init) => { const r = await fetch(url, init); if (!(r.headers.get('content-type') || '').includes('json')) throw Error('not_json'); return { ok: r.ok, status: r.status, body: await r.json() }; };

/** The star button and everything behind it. Nothing is starred until the user taps the star. With the GitHub CLI signed in
 *  on the computer running HowMuch, the button names the account ("Star as @you"); if the CLI is not signed in, one tap
 *  starts the sign-in and shows the one-time code; otherwise a GitHub OAuth app (device flow) or the repo page is used. */
export function StarFlow({ onDone }) {
  useLang();
  const [gh, setGh] = useState(null), [phase, setPhase] = useState('loading'), [code, setCode] = useState(null), [error, setError] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const finish = (already) => { markStarred(); setPhase(already ? 'already' : 'done'); setTimeout(onDone, 1200); };
  const refresh = async () => { try { const r = await api('/api/github/star/status'); setGh(r.body); return r.body; } catch { const none = { enabled: false }; setGh(none); return none; } };
  useEffect(() => { (async () => { const s = await refresh(); if (s.starred) finish(true); else setPhase('ready'); })(); }, []);
  const local = gh?.enabled && gh.installed;

  async function starNow() {                       // the tap is the approval
    setError(''); setPhase('working');
    try { const r = await api('/api/github/star/local', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) }); if (r.ok && r.body.starred) return finish(); throw Error(); }
    catch { setPhase('ready'); setError(t('star.fail')); }
  }
  async function signIn() {
    setError(''); setPhase('working');
    try {
      const r = await api('/api/github/star/login', { method: 'POST' }); if (!r.ok) throw Error();
      setCode(r.body); setPhase('code');
      const poll = async () => { const s = await refresh(); if (s.signedIn) { setCode(null); setPhase('ready'); if (s.starred) finish(true); } else timer.current = setTimeout(poll, 3000); };
      timer.current = setTimeout(poll, 3000);
    } catch { setPhase('ready'); setError(t('star.fail')); }
  }
  async function oauth() {                         // shared server with a GitHub OAuth app: device flow
    setError('');
    try {
      const r = await api('/api/github/star/start', { method: 'POST' });
      if (r.status === 501) { window.open(REPO_URL, '_blank', 'noopener'); return setPhase('manual'); }
      if (!r.ok) throw Error(); const d = r.body; setCode({ code: d.userCode, url: d.verificationUri }); setPhase('code'); window.open(d.verificationUri, '_blank', 'noopener');
      const poll = async () => { try { const p = await api('/api/github/star/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pollId: d.pollId }) }); if (p.body.starred) return finish(); if (p.body.error) throw Error(); timer.current = setTimeout(poll, Math.max(3, p.body.interval || d.interval || 5) * 1000); } catch { setPhase('ready'); setError(t('star.fail')); } };
      timer.current = setTimeout(poll, (d.interval || 5) * 1000);
    } catch { setError(t('star.fail')); }
  }
  const press = phase === 'manual' ? () => finish() : local && gh.signedIn ? starNow : local ? signIn : oauth;
  const label = phase === 'loading' ? t('star.checking') : local && gh.signedIn ? t('star.as', { user: gh.user }) : local ? t('star.signin') : '';
  return <>
    <button className={'star-btn ' + (phase === 'done' || phase === 'already' ? 'done' : '')} aria-label={t('star.aria')} onClick={press} disabled={['loading', 'working', 'code', 'done', 'already'].includes(phase)}>
      {phase === 'done' || phase === 'already' ? <Check size={56} /> : <Star size={56} fill="currentColor" />}
    </button>
    {label && phase !== 'done' && phase !== 'already' && <p className="star-as">{label}</p>}
    {phase === 'code' && code && <><p>{t('star.codeHelp')}</p><div className="star-code">{code.code || code.userCode}</div><p>{t('star.waiting')}</p></>}
    {phase === 'manual' && <p>{t('star.done')} ⭐</p>}
    {phase === 'done' && <p>{t('star.thanks')}</p>}{phase === 'already' && <p>{t('star.already')}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

/** Shown before the camera on the desktop web app until the repo is starred; "Later" skips it. */
export function StarGate({ onDone }) {
  useLang();
  return <div className="stargate" role="dialog" aria-label={t('star.title')}>
    <h1>{t('star.title')}</h1><p>{t('star.sub')}</p>
    <StarFlow onDone={onDone} />
    <button className="later" onClick={onDone}>{t('star.later')}</button>
  </div>;
}

/** The same star flow from Settings on any device, app included. */
export function StarSheet({ close }) {
  useLang();
  return <Sheet label={t('star.title')} onClose={close}><div className="star-sheet"><h2>{t('star.title')}</h2><p>{t('star.sub')}</p><StarFlow onDone={close} /></div></Sheet>;
}

/**
 * Shelf mode panel (offline comparison in the store): what was read off the shelf tags, best unit price first. Keep moving the
 * camera along the shelf and the list grows; say or tap what you want ("cheapest per 100g", "no sugar", "big pack") and the
 * agent picks from this list only. Tap rows to choose a few and compare them (store prices).
 */
export function ShelfPanel({ items, aisle = '', reading, decision, busy, selected, onToggle, onAsk, onCompare, onClear, onRemoveCriterion }) {
  useLang(); const { rules } = useRules();
  // "내 규칙": a row whose name or tag breaks a rule (an avoided ingredient in its name, over the budget) is marked
  const flags = new Map(items.map(it => { const ev = verdictOfRow(it, rules); return [it.id, ev?.verdict === 'caution' ? ev : null]; }));
  useEffect(() => { for (const [id, ev] of flags) if (ev) noteVerdict(id, ev, 'shelf'); });
  const rate = it => { const r = it.unitPrice && it.unitLabel ? rateFromLabel(it.unitPrice, it.unitLabel) : null; return r ? { unit: r.unit, v: r.rate } : null; };
  const units = items.map(rate).filter(Boolean), major = units.length ? [...units.reduce((m, r) => m.set(r.unit, (m.get(r.unit) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1])[0][0] : '';
  const sorted = [...items].sort((a, b) => { const ra = rate(a), rb = rate(b); const ka = ra && ra.unit === major ? ra.v : Infinity, kb = rb && rb.unit === major ? rb.v : Infinity; return ka - kb || (a.storePrice || Infinity) - (b.storePrice || Infinity); });
  // One unit for the whole list (the most common, e.g. per 100 g): a row priced per 10 g is shown per 100 g too.
  const disp = (() => { const n = new Map(); for (const it of items) { const r = it.unitPrice && it.unitLabel ? rateFromLabel(it.unitPrice, it.unitLabel) : null; if (r && r.unit === major) { const k = r.displayPer + '|' + r.displayUnit; n.set(k, { per: r.per, displayPer: r.displayPer, displayUnit: r.displayUnit, c: (n.get(k)?.c || 0) + 1 }); } } return [...n.values()].sort((a, b) => b.c - a.c)[0] || null; })();
  const uo = unitOpts();
  const unitOf = it => { const r = rate(it), raw = it.unitPrice && it.unitLabel ? rateFromLabel(it.unitPrice, it.unitLabel) : null;
    if (!disp || !raw || raw.unit !== major || (raw.displayPer === disp.displayPer && raw.displayUnit === disp.displayUnit)) return it.unitLabel || '';
    return formatUnitLabel(roundMoney(r.v * disp.per, uo.currency), disp.displayPer, disp.displayUnit, uo.currency, uo.lang); };
  const pickId = decision?.mode === 'pick' ? decision.pick?.id : null, ranking = decision?.ranking || [];
  const chips = ['value', 'bigPack', 'noSugar', 'brand', 'promo'];
  return <div className="card shelf-panel" role="region" aria-label={t('shelf.title')}>
    <div className="shelf-head"><span className={'shelf-dot' + (reading ? ' on' : '')} /><span className="beta-tag">Beta</span><b>{aisle ? aisle + ' · ' : ''}{t('shelf.count', { n: items.length })}</b><small>{reading ? t('shelf.reading') : t('shelf.keepMoving')}</small>{items.length > 0 && <button className="link-btn" onClick={onClear}>{t('shelf.clear')}</button>}</div>
    {decision?.criteria?.length > 0 && <CriteriaChips criteria={decision.criteria} onRemove={onRemoveCriterion} />}
    {decision?.mode === 'none' && decision.criteria?.length > 0 && decision.headline && <p className="shelf-none">{decision.headline}</p>}
    {decision?.mode === 'pick' && decision.pick && <div className="shelf-pick"><Trophy size={16} /><div><strong>{decision.pick.name}</strong><span>{decision.headline || decision.pick.reason}</span>{decision.tradeoff && <small>{decision.tradeoff}</small>}{decision.pick.caveat && <small>{decision.pick.caveat}</small>}</div>
      {ranking.length >= 2 && <button className="act-chip" onClick={() => onCompare(ranking.slice(0, 3))}>{t('shelf.compareTop', { n: Math.min(3, ranking.length) })}</button>}</div>}
    <div className="shelf-chips">{chips.map(k => <button key={k} className="info-chip" disabled={busy || items.length < 2} onClick={() => { analytics.markInput('chip'); onAsk(t('shelf.q.' + k)); }}>{t('shelf.chip.' + k)}</button>)}</div>
    {items.length === 0 ? <p className="shelf-empty">{t('shelf.empty')}</p> : <div className="shelf-list">{sorted.map((it, i) => {
      const on = selected.includes(it.id), rank = ranking.indexOf(it.id);
      const flag = flags.get(it.id);
      return <button key={it.id} className={'shelf-row' + (on ? ' on' : '') + (flag ? ' rule-bad' : '') + (it.id === pickId ? ' pick' : '') + (it.addedAt && Date.now() - it.addedAt < 2500 ? ' fresh' : '')} aria-pressed={on} onClick={() => onToggle(it.id)}>
        <span className="shelf-rank">{rank >= 0 ? '★' + (rank + 1) : i + 1}</span>
        <span className="shelf-name"><strong>{it.name}</strong><small>{[it.sizeText, it.promo].filter(Boolean).join(' · ')}</small>{flag && <VerdictChip ev={flag} className="shelf-verdict" />}</span>
        <span className="shelf-price"><b>{dual(it.storePriceText) || '—'}</b><small>{unitOf(it)}</small></span>
      </button>;
    })}</div>}
    {selected.length >= 2 && <button className="primary shelf-compare" onClick={() => onCompare(selected)}>{t('shelf.compareSel', { n: selected.length })}</button>}
  </div>;
}
