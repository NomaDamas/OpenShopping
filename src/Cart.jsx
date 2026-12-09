// The cart sheet and the header's cart button (issue #101 phase 1; the model is src/lib/cart.js). Lines grouped by shop with
// quantity / seller / remove, per-shop subtotal with shipping, the grand total, the "buy everything at ○○" hint; checkout
// checks old lines again, shows what changed, then opens each shop's own product page and lets the shopper mark it bought.
// No payment, no login, no card data: the shopper buys on the shop's page.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ShoppingCart, Minus, Plus, X, ExternalLink, Check, ChevronLeft } from 'lucide-react';
import { t, useLang, getLang } from './lib/i18n.js';
import { amount, homeOf } from './lib/price-card.js';
import { sellerOf, shopName } from './lib/shops.js';
import { track, domainOf } from './lib/analytics.js';
import { cart, cartView, togetherHint, needsRecheck, shopOf, checkoutStartEvent, shopEvent } from './lib/cart.js';
import { haptic } from './lib/haptic.js';
import { Sheet } from './ui.jsx';

export const useCart = () => useSyncExternalStore(cart.subscribe, cart.state);
const shopLabel = merchant => shopName(merchant, getLang());
const sellerLabel = s => sellerOf(s, getLang()).name;
const shipText = (v, c) => v == null ? t('cart.shipUnknown') : v === 0 ? t('cart.shipFree') : t('cart.ship', { p: amount(v, c) });
const Conv = ({ v, c }) => { const h = homeOf(v, c); return h ? <small className="cart-conv">{h}</small> : null; };

/** Header button: only while something is in the cart (the top bar stays light); the badge counts pieces. */
export function CartButton({ onOpen }) {
  useLang();
  const state = useCart(), n = cartView(state).count;
  if (!n) return null;
  return <button className="icon-btn cart-btn" aria-label={t('cart.open', { n })} onClick={onOpen}><ShoppingCart size={19} /><b>{n > 99 ? '99+' : n}</b></button>;
}

function Line({ v, checkout, onOpened }) {
  const l = v.line, c = v.currency;
  const others = l.sellers.length > 1;
  return <div className={'cart-line' + (l.unavailable ? ' off' : '')} data-line={l.id}>
    <div className="cart-line-top">
      <div className="cart-line-main">
        <strong className="cart-name">{l.name}</strong>
        {l.option && <span className="cart-opt">{t('option.chosen', { name: l.option })}</span>}
      </div>
      <div className="cart-line-side"><b className="cart-total">{amount(v.items, c)}</b><Conv v={v.items} c={c} /></div>
    </div>
    {checkout || !others ? <span className="cart-seller">{sellerLabel(v.seller)}</span>
      : <select className="cart-seller-pick" aria-label={t('cart.seller', { name: l.name })} value={v.seller.url} onChange={e => { cart.switchSeller(l.id, e.target.value); track('feature_used', { feature: 'cart_seller_switch' }); }}>
        {l.sellers.map(s => <option key={s.url} value={s.url}>{sellerLabel(s)} · {amount(s.price, c)}{s.shipping ? ' + ' + amount(s.shipping, c) : s.shipping === 0 ? ' · ' + t('cart.shipFree') : ''}</option>)}
      </select>}
    <div className="cart-line-bottom">
      <small className="cart-ship">{amount(v.unit, c)}{l.qty > 1 ? ' × ' + l.qty : ''} · {shipText(v.shipping, c)}{l.unavailable && <span className="cart-warn"> · {t('cart.unavailable')}</span>}</small>
      {checkout ? <a className="act-chip link cart-open" href={v.seller.url} target="_blank" rel="noopener noreferrer" aria-label={t('cart.openAria', { name: l.name, s: sellerLabel(v.seller) })} onClick={() => onOpened?.(v)}>{t('cart.openItem')}<ExternalLink size={12} /></a>
        : <div className="cart-qty">
          <button className="cart-step" aria-label={t('cart.less', { name: l.name })} disabled={l.qty <= 1} onClick={() => cart.setQty(l.id, l.qty - 1)}><Minus size={16} /></button>
          <span aria-live="polite">{l.qty}</span>
          <button className="cart-step" aria-label={t('cart.more', { name: l.name })} onClick={() => cart.setQty(l.id, l.qty + 1)}><Plus size={16} /></button>
          <button className="cart-step cart-remove" aria-label={t('cart.remove', { name: l.name })} onClick={() => { cart.remove(l.id); haptic('tick'); }}><X size={16} /></button>
        </div>}
    </div>
  </div>;
}

function changeText(ch) {
  const s = ch.merchant ? shopLabel(ch.merchant) : '', p = v => v == null ? t('cart.shipUnknown') : amount(v, ch.currency);
  const next = ch.next ? t('cart.chNext', { t: shopLabel(ch.next), p: amount(ch.after, ch.currency) }) : '';
  if (ch.kind === 'price') return t('cart.chPrice', { name: ch.name, s, a: p(ch.before), b: p(ch.after) });
  if (ch.kind === 'shipping') return t('cart.chShip', { name: ch.name, s, a: p(ch.before), b: p(ch.after) });
  if (ch.kind === 'stock') return t('cart.chStock', { name: ch.name, s }) + (next || t('cart.chKept'));
  if (ch.kind === 'option') return t('cart.chOption', { name: ch.name, s, o: ch.option }) + (next || t('cart.chKept'));
  return t('cart.unchecked', { name: ch.name, s });
}

/** Line amounts are the items (unit × quantity); shipping is shown on the line and charged once in the shop's subtotal, so a
 *  shop's numbers add up. recheck(line, signal) → fresh offers for that product (the card's own when fresh, else the seller search), or null. */
export function CartSheet({ close, recheck }) {
  useLang();
  const state = useCart(), view = cartView(state), hint = togetherHint(state);
  const [stage, setStage] = useState('cart'), [changes, setChanges] = useState([]), [opened, setOpened] = useState(() => new Set());
  const totals = Object.entries(view.totals);
  // One check at a time: Back, closing the sheet or a new checkout stops the one running (its answers are ignored).
  const run = useRef({ n: 0, ac: null });
  const stopCheck = () => { run.current.n++; run.current.ac?.abort(); run.current.ac = null; };
  useEffect(() => stopCheck, []);
  const back = () => { stopCheck(); setStage('cart'); };
  useEffect(() => { if (!view.lines && stage !== 'cart' && stage !== 'shops') back(); }, [view.lines, stage]);   // emptied while reviewing
  async function checkout() {
    stopCheck();
    const me = run.current.n, ac = new AbortController(); run.current.ac = ac;
    track('checkout_start', checkoutStartEvent(view));
    setOpened(new Set()); setChanges([]);
    const old = (cart.state().lines || []).filter(l => needsRecheck(l));
    if (!old.length) { setStage('shops'); return; }
    setStage('checking');
    const fetched = await Promise.all(old.map(async l => { try { return await recheck(l, ac.signal); } catch { return null; } }));
    if (run.current.n !== me) return;   // cancelled: nothing applied
    run.current.ac = null;
    const all = old.flatMap((l, i) => cart.recheck(l.id, Array.isArray(fetched[i]) ? fetched[i] : []));
    const real = all.filter(c => c.kind !== 'unchecked');
    if (real.length) track('price_changed_at_checkout', { changes: real.length, kinds: [...new Set(real.map(c => c.kind))].join(','), lines: old.length });
    setChanges(all);
    setStage(all.length ? 'review' : 'shops');
  }
  const openedShop = v => {
    const shop = shopOf(v.seller), g = view.shops.find(x => x.shop === shop && x.currency === v.currency);
    if (!opened.has(shop)) track('checkout_shop_open', { ...(g ? shopEvent(g) : { shop, total: v.total, currency: v.currency, lines: 1 }), domain: domainOf(v.seller.url) });
    setOpened(prev => new Set(prev).add(shop));
  };
  const bought = g => { track('purchase_marked', { ...shopEvent(g), opened: opened.has(g.shop) }); cart.markBought(g.lines.map(v => v.line.id)); haptic('success'); track('feature_used', { feature: 'cart_bought', lines: g.lines.length }); };
  const checkoutView = stage === 'shops';
  return <Sheet label={t('cart.title')} onClose={close}>
    <div className="cart-head">
      {stage !== 'cart' && <button className="icon-btn cart-back" aria-label={t('cart.back')} onClick={back}><ChevronLeft size={20} /></button>}
      <h2>{t('cart.title')}</h2>{view.count > 0 && <small>{t('cart.count', { n: view.count })}</small>}
    </div>
    {!view.lines && <p className="cart-empty">{view.bought.length ? t('cart.done') : t('cart.empty')}</p>}
    {stage === 'checking' && <p className="cart-checking" role="status"><span className="skeleton" />{t('cart.checking')}</p>}
    {stage === 'review' && view.lines > 0 && <div className="cart-changes" role="status">
      <small className="dt-cap">{t('cart.changed')}</small>
      <ul>{changes.map((c, i) => <li key={i} className={'cart-change ' + c.kind}>{changeText(c)}</li>)}</ul>
      <button className="primary big" onClick={() => setStage('shops')}>{t('cart.continue')}</button>
    </div>}
    {checkoutView && view.lines > 0 && <p className="cart-steps">{t('cart.steps')}</p>}
    {stage !== 'checking' && view.shops.map(g => <section key={g.key} className="cart-shop" data-shop={g.shop}>
      <div className="cart-shop-head"><strong>{shopLabel(g.merchant)}</strong>
        {checkoutView && <button className={'act-chip cart-bought' + (opened.has(g.shop) ? ' on' : '')} aria-label={t('cart.boughtAria', { s: shopLabel(g.merchant) })} onClick={() => bought(g)}><Check size={13} />{t('cart.markBought')}</button>}</div>
      {g.lines.map(v => <Line key={v.line.id} v={v} checkout={checkoutView} onOpened={openedShop} />)}
      <div className="cart-sub">
        <span>{t('cart.shopShip')}</span><b>{g.shipping == null ? t('cart.shipUnknown') : g.shipping === 0 ? t('cart.shipFree') : amount(g.shipping, g.currency)}{g.shipping != null && !g.shippingKnown ? ' +' : ''}</b>
        <span>{t('cart.subtotal')}</span><b>{amount(g.subtotal, g.currency)}</b>
      </div>
    </section>)}
    {stage === 'cart' && hint && <div className="cart-hint" role="note">
      <span>{t(hint.priceSame ? 'cart.togetherShip' : 'cart.together', { s: shopLabel(hint.merchant), p: amount(hint.saving, hint.currency) })}</span>
      <button className="act-chip" onClick={() => { cart.switchAllTo(hint.shop); track('feature_used', { feature: 'cart_together' }); }}>{t('cart.togetherApply', { s: shopLabel(hint.merchant) })}</button>
    </div>}
    {view.lines > 0 && stage !== 'checking' && <div className="cart-grand">
      <span>{t('cart.total')}</span>
      <b className="cart-grand-total">{totals.map(([c, v]) => amount(v, c)).join(' + ')}</b>
      {totals.length === 1 && <Conv v={totals[0][1]} c={totals[0][0]} />}
      {view.shippingUnknown && <small className="cart-note">{t('cart.totalUnknown')}</small>}
    </div>}
    {stage === 'cart' && view.lines > 0 && <button className="primary big cart-checkout" onClick={checkout}>{t('cart.checkout')}</button>}
    {view.lines > 0 && <small className="cart-note cart-nopay">{t('cart.noPay')}</small>}
    {view.bought.length > 0 && stage === 'cart' && <div className="cart-done">
      <div className="cart-shop-head"><strong>{t('cart.bought')}</strong><button className="act-chip" onClick={() => cart.clearBought()}>{t('cart.clearBought')}</button></div>
      {view.bought.map(l => <div key={l.id} className="cart-done-row"><Check size={14} /><span>{l.name}{l.option ? ' · ' + l.option : ''}</span><small>{l.qty > 1 ? '× ' + l.qty : ''}</small></div>)}
    </div>}
  </Sheet>;
}
