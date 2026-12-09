// The onboarding demo (docs/ONBOARDING-V5.md): five direct gestures, 5.5 s each (gesture ≈ 1.9–2.4 s, result held ≈ 3 s), played
// by a ghost hand on the real app UI over the live camera, acting on sample products that float in the camera view — hold to
// scan (the + locks onto the chips), tap to pick (the crackers), drag to compare (the chips card lifted onto the crackers card),
// sweep a shelf (shelf mode reads every item at once: price tags pop over the packs, rows fill one after another, best value
// starred), shake to pause (and shake again to come back). Everything changes smoothly: captions cross-fade, cards, the
// comparison and the panels fade and scale in and out, the packs glide, and the demo fades out into the app at the end.
// Sample products (bundled cutouts, names / sizes as on the packs, prices in the shopper's currency; two more shelf items as
// rows only), local only: no server calls, nothing saved; the App removes it all when it ends. A caption band under the header
// (caption, dots, Skip) never covers the gesture or its result; a shield takes real touches. Reduce motion: each step's end
// state, opacity-only fades.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pointer, Smartphone } from 'lucide-react';
import chipsImg from './assets/demo/chips.webp';
import crackersImg from './assets/demo/crackers.webp';
import granolaImg from './assets/demo/granola.webp';
import { t, useLang, getLang } from './lib/i18n.js';
import { unitOpts } from './lib/unit-prefs.js';
import { rateFromLabel } from './lib/units.js';
import { sanitizeShelf, buildMultiCompare } from '../server/decide.mjs';
import { endDemo, onboardingPage } from './lib/account.js';

export const DEMO_STEPS = ['hold', 'tap', 'compare', 'shelf', 'shake'];
export const STEP_MS = 5500;   // owner: 3.5 s was too fast — each step ~2 s longer
// the gestures and their results keep their place in the step: every beat is scaled with the step (fades keep their length)
const PACE = STEP_MS / 3500, k = ms => Math.round(ms * PACE);
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

// the sample products (src/assets/demo: fictional brands): pack size, shelf price per currency, image aspect (w / h)
const SAMPLE = {
  a: { img: chipsImg, size: '150g', aspect: 440 / 560, price: { KRW: 2480, JPY: 248, CNY: 12.9, USD: 2.49, GBP: 1.99, EUR: 2.29, CAD: 3.29, AUD: 3.5 } },
  b: { img: crackersImg, size: '120g', aspect: 1, price: { KRW: 2280, JPY: 228, CNY: 11.9, USD: 2.29, GBP: 1.85, EUR: 2.09, CAD: 2.99, AUD: 3.2 } },
  c: { img: granolaImg, size: '500g', aspect: 396 / 560, price: { KRW: 6900, JPY: 690, CNY: 35.9, USD: 6.99, GBP: 4.99, EUR: 5.49, CAD: 8.99, AUD: 8.5 } },
  // read off the same shelf, shown as rows only (no pack image)
  d: { size: '90g', price: { KRW: 1980, JPY: 198, CNY: 9.9, USD: 1.99, GBP: 1.49, EUR: 1.79, CAD: 2.49, AUD: 2.8 } },
  e: { size: '20g', price: { KRW: 1500, JPY: 150, CNY: 7.9, USD: 1.49, GBP: 1.19, EUR: 1.39, CAD: 1.99, AUD: 2.2 } },
};
const priceOf = (key, cur) => SAMPLE[key].price[cur] ?? SAMPLE[key].price.USD;
function resultFor(key, cur) {
  const name = t('demo.p.' + key), now = new Date().toISOString(), online = Math.round(priceOf(key, cur) * .9 * 100) / 100;
  const offers = [{ id: 'demo-' + key, title: name, url: 'https://shop.example/demo', merchant: 'shop.example', condition: 'new', availability: 'in_stock', price: online, currency: cur, checkedAt: now, evidence: ['demo'], confidence: .9 }];
  return { status: 'complete', pricingMode: 'exact_model', candidates: [{ name, confidence: .95 }], identity: { brand: '', model: name, category: 'food', subcategory: '' },
    offers, lowest: offers[0].id, highest: offers[0].id, representative: { min: online, median: online, max: online, currency: cur, condition: 'new', basis: 'item_only', sampleCount: 1 }, tools: ['demo'], startedAt: now, completedAt: now };
}
/** Where the products float for a step (px, centre + height), in the band-free middle of the view: the + sits at 44 % height. */
export function sceneLayout(step, W, H) {
  const h1 = Math.max(130, Math.min(210, H * .24)), y = H * .44;
  if (step === 'hold') return { a: { x: W / 2, y, h: h1 } };
  if (step === 'tap' || step === 'compare') { const h = Math.min(h1 * .92, (W * .44)); return { a: { x: W * .27, y, h }, b: { x: W * .73, y, h } }; }
  if (step === 'shake') return { a: { x: W / 2, y, h: h1 } };   // back in Target mode: the chips under the +
  const short = H < 720, h = Math.min(H * (short ? .17 : .19), (W - 56) / (SAMPLE.a.aspect + SAMPLE.b.aspect + SAMPLE.c.aspect)), gap = 12, ws = ['a', 'b', 'c'].map(k => h * SAMPLE[k].aspect);
  let x = (W - ws.reduce((s, w) => s + w, 0) - gap * 2) / 2; const out = {};
  ['a', 'b', 'c'].forEach((k, i) => { out[k] = { x: x + ws[i] / 2, y: H * (short ? .3 : .32), h }; x += ws[i] + gap; });
  return out;
}

/** api (from the App): size(), newId(), addJob(o), history(), unitLabel(price, size), set.{lockPct, snapAnim, activeId, decision, scanMode, modeFlash, shelfItems, shelfAisle}.
 *  The App sets the user's state aside while the demo is on and puts it back when it ends (endDemo), so this only plays. */
export function DemoLayer({ api }) {
  useLang();
  const [step, setStep] = useState(0), [ghost, setGhost] = useState(null), [scene, setScene] = useState({}), [drag, setDrag] = useState(null), [tags, setTags] = useState({}), [paused, setPaused] = useState(false);
  const [caps, setCaps] = useState({ cur: DEMO_STEPS[0], prev: null }), [ending, setEnding] = useState(false);
  const runRef = useRef({}), rm = useRef(reduceMotion()).current;
  useEffect(() => {
    onboardingPage('demo', 7);
    let cancelled = false, done = false, at = 0; const timers = new Set();
    const after = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); if (!cancelled) fn(); }, rm ? 0 : ms); timers.add(id); };
    const ids = {}, cur = unitOpts().currency || 'USD';
    const W = () => Math.max(1, api.size().width), H = () => Math.max(1, api.size().height);
    // the packs glide to a step's layout; a pack no longer in it fades out where it is, then goes
    const place = name => { const l = sceneLayout(name, W(), H());
      setScene(old => { const out = { ...l }; for (const [k, p] of Object.entries(old)) if (!l[k] && !p.leaving) out[k] = { ...p, leaving: true }; return out; });
      after(380, () => setScene(old => Object.fromEntries(Object.entries(old).filter(([, p]) => !p.leaving)))); return l; };
    // an app part leaves softly (fade + scale) before the state change that removes it
    const fadeOut = (sel, fn, ms = 230) => { for (const el of document.querySelectorAll(sel)) el.classList.add('demo-leave'); after(ms, fn); };
    const boxOf = p => ({ x: (p.x - p.h * .5) / W(), y: (p.y - p.h * .5) / H(), width: p.h / W(), height: p.h / H() });   // square around the pack (the cutout is centred)
    const card = (key, box) => {
      if (ids[key]) return ids[key];
      const b = box || { x: .32, y: .3, width: .36, height: .28 }, store = priceOf(key, cur), sizeText = SAMPLE[key].size;
      const o = { id: api.newId(), demo: true, phase: 'complete', manual: false, seen: true,
        selection: { ...b, cutoutDataUrl: SAMPLE[key].img, polygon: [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }] },
        position: null, result: resultFor(key, cur), candidate: { name: t('demo.p.' + key), confidence: .95 }, storePrice: store, sizeText, unitLabel: api.unitLabel(store, sizeText), sellers: [], sellersFor: t('demo.p.' + key), activity: [] };
      api.addJob(o); api.set.activeId(o.id); ids[key] = o.id; return o.id;
    };
    const snap = (p, key, t0) => {   // the real snap: the frame closes on the pack, flies into the dock, then the card
      const box = boxOf(p), sid = Date.now(), dx = Math.round(52 - p.x), dy = Math.round(H() - 122 - p.y);
      after(t0, () => api.set.snapAnim({ id: sid, box, img: SAMPLE[key].img, phase: 'scan', dx, dy }));
      after(t0 + 200, () => api.set.snapAnim({ id: sid, box, img: SAMPLE[key].img, phase: 'fly', dx, dy }));
      after(t0 + 460, () => { api.set.snapAnim(null); card(key, box); });
    };
    const thumbAt = i => { const el = document.querySelectorAll('.strip .thumb')[i]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const STEPS = {
      hold() {
        const l = place('hold');
        if (rm) { card('a', boxOf(l.a)); return; }   // reduce motion: the end state, no ghost hand
        setGhost({ kind: 'hold', x: W() / 2, y: H() * .44 + 16 });
        after(k(200), () => { const t0 = performance.now(); const ring = () => { if (cancelled) return; const p = Math.min(100, (performance.now() - t0) / k(1000) * 100); api.set.lockPct(p); if (p < 100) requestAnimationFrame(ring); }; requestAnimationFrame(ring); });
        after(k(1220), () => { api.set.lockPct(0); setGhost(null); }); snap(l.a, 'a', k(1220));
      },
      tap() {
        const l = place('tap'); card('a', boxOf(sceneLayout('hold', W(), H()).a));
        if (rm) { card('b', boxOf(l.b)); return; }
        after(k(450), () => setGhost({ kind: 'tap', x: l.b.x, y: l.b.y }));
        snap(l.b, 'b', k(1000)); after(k(1300), () => setGhost(null));
      },
      compare() {
        const l = place('compare'); card('a', boxOf(sceneLayout('hold', W(), H()).a)); card('b', boxOf(l.b));
        const show = () => { const want = [ids.a, ids.b].map(x => 'j-' + x), entries = api.history().filter(e => want.includes(e.id)); if (entries.length === 2) api.set.decision(buildMultiCompare(entries, '', getLang() === 'ko', { ...unitOpts(), lang: getLang() })); };
        if (rm) { after(60, show); return; }
        // the real drag: the hand presses the chips thumb (it arms), lifts it (the strip's drag card follows the hand in an arc),
        // carries it onto the crackers thumb (it lights up, the drop lens shows), lets go — then the comparison opens
        const thumbs = () => document.querySelectorAll('.strip .thumb'), mark = (i, cls, on) => thumbs()[i]?.classList.toggle(cls, on);
        after(k(150), () => {
          const a = thumbAt(0), b = thumbAt(1); if (!a || !b) return;   // the second thumb is in the strip by now
          setGhost({ kind: 'press', x: a.x, y: a.y }); mark(0, 'arming', true);
          after(k(450), () => {
            mark(0, 'arming', false); const t0 = performance.now(), D = k(950);
            const frame = () => {
              if (cancelled) return;
              const k = Math.min(1, (performance.now() - t0) / D), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
              const x = a.x + (b.x - a.x) * e, y = a.y + (b.y - a.y) * e - Math.sin(Math.PI * e) * 90, over = k > .72;
              mark(0, 'drag-src', true); mark(1, 'drag-over', over);
              setDrag({ x, y, over, lens: b }); setGhost({ kind: 'carry', x, y });
              if (k < 1) requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          });
          after(k(1550), () => { mark(0, 'drag-src', false); mark(1, 'drag-over', false); setDrag(null); setGhost(null); show(); });
        });
      },
      shelf() {
        // shelf mode reads every item at once: the packs line up, a price tag pops over each as it is read, the rows fill one
        // after another (two more products from the same shelf come as rows only), then the best value gets its star
        const keys = ['a', 'b', 'c', 'd', 'e'];
        const list = (sanitizeShelf({ aisle: t('demo.aisle'), items: keys.map((k, i) => ({ name: t('demo.p.' + k), storePrice: priceOf(k, cur), sizeText: SAMPLE[k].size, box: { x: .04 + i * .19, y: .3, width: .17, height: .2 } })) }, { ...unitOpts(), lang: getLang() }).items || []).map((it, i) => ({ ...it, id: 'sh-demo-' + i, addedAt: Date.now() }));
        const best = () => { const rate = it => (it.unitPrice && it.unitLabel && rateFromLabel(it.unitPrice, it.unitLabel)?.rate) || Infinity; const b = [...list].sort((x, y) => rate(x) - rate(y))[0]; return b ? { mode: 'rank', ranking: [b.id] } : null; };   // the panel's own order: lowest unit price
        const toShelf = () => { place('shelf'); api.set.shelfAisle(t('demo.aisle')); api.set.scanMode('shelf'); api.set.modeFlash({ mode: 'shelf', at: Date.now() }); };
        const money = k => { const it = list[keys.indexOf(k)]; return it?.storePriceText || ''; };
        if (rm) { fadeOut('.compare-card', () => { api.set.decision(null); toShelf(); api.set.shelfItems(list); api.set.decision(best()); }); return; }
        fadeOut('.compare-card', () => api.set.decision(null), 220);
        after(k(150), () => setGhost({ kind: 'swipe', x: W() * .84, y: H() * .5, dx: -W() * .66, dy: 0 }));
        after(k(650), () => fadeOut('.dock:not(.shelf-dock)', () => {}, 1));
        after(k(880), () => { setGhost(null); toShelf(); });
        keys.forEach((key, i) => after(k(1150 + i * 210), () => {
          api.set.shelfItems(list.slice(0, i + 1));
          if (SAMPLE[key].img) { setTags(o => ({ ...o, [key]: money(key) })); after(k(950), () => setTags(o => { const n = { ...o }; delete n[key]; return n; })); }
        }));
        after(k(2350), () => api.set.decision(best()));
      },
      shake() {
        // shake the phone: the view wiggles, auto-scan pauses (the toast says so, the packs dim); shake again: Target mode is back
        const wiggle = () => { const cam = document.querySelector('.camera'); cam?.classList.remove('demo-shake'); void cam?.offsetWidth; cam?.classList.add('demo-shake'); setGhost({ kind: 'shake', x: W() / 2, y: H() * .44 }); after(k(560), () => { cam?.classList.remove('demo-shake'); setGhost(null); }); };
        const pause = () => { api.set.scanMode('off'); api.set.modeFlash({ mode: 'off', at: Date.now() }); setPaused(true); };
        setTags({});
        if (rm) { fadeOut('.shelf-dock', () => { api.set.decision(null); api.set.shelfItems([]); pause(); }); return; }
        after(k(150), wiggle);
        after(k(620), () => fadeOut('.shelf-dock', () => { api.set.decision(null); pause(); after(260, () => api.set.shelfItems([])); }, 250));   // gone only once its .22 s fade has ended
        after(k(1950), wiggle);
        after(k(2450), () => { setPaused(false); place('shake'); api.set.scanMode('single'); api.set.modeFlash({ mode: 'single', at: Date.now() }); });
      },
    };
    function run() {
      if (cancelled) return;
      if (at >= DEMO_STEPS.length) return finish('');
      const i = at; setStep(i); setCaps(c => ({ cur: DEMO_STEPS[i], prev: i ? c.cur : null })); STEPS[DEMO_STEPS[i]]();   // the caption cross-fades
      if (i) after(300, () => setCaps(c => ({ ...c, prev: null })));
      const id = setTimeout(() => { timers.delete(id); if (!cancelled) { at = i + 1; run(); } }, STEP_MS); timers.add(id);   // 5.5 s a step (with reduce motion the end state stays 5.5 s)
    }
    // the end: the demo layer and the demo's UI fade out, then the App tears it all down (and fades the app's own dock back in)
    function finish(skippedAt) {
      if (done) return; done = true; cancelled = true; for (const id of timers) clearTimeout(id); timers.clear();
      setEnding(true); setGhost(null); setDrag(null); document.documentElement.classList.add('demo-out');
      setTimeout(() => { document.documentElement.classList.remove('demo-out'); endDemo(skippedAt); }, rm ? 140 : 320);
    }
    runRef.current.skip = () => finish(DEMO_STEPS[at] || DEMO_STEPS.at(-1));
    run();
    return () => { cancelled = true; for (const id of timers) clearTimeout(id); timers.clear(); document.documentElement.classList.remove('demo-out'); document.querySelector('.camera')?.classList.remove('demo-shake'); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const name = DEMO_STEPS[step];
  return <>
    {/* the sample products float in the camera view (under the app's UI: the +, the dock, the cards); price tags pop over them */}
    <div className={'demo-scene' + (rm ? ' still' : '') + (paused ? ' paused' : '') + (ending ? ' out' : '')} aria-hidden="true">{Object.entries(scene).map(([k, p]) => <img key={k} className={'demo-prod p-' + k + (p.leaving ? ' leaving' : '')} src={SAMPLE[k].img} alt="" draggable={false}
      style={{ left: p.x - p.h * SAMPLE[k].aspect / 2, top: p.y - p.h / 2, width: p.h * SAMPLE[k].aspect, height: p.h }} />)}
      {Object.entries(tags).map(([k, txt]) => { const p = scene[k]; return p && <span key={'t' + k} className="demo-tag" style={{ left: p.x, top: p.y - p.h / 2 + 8 }}>{txt}</span>; })}</div>
    {createPortal(<>
    <div className="demo-shield" aria-hidden="true" onPointerDown={e => { e.stopPropagation(); e.preventDefault(); }} onClick={e => e.stopPropagation()} />
    <div className={'demo-band' + (ending ? ' out' : '')} role="dialog" aria-label={t('demo.aria')} data-step={name}>
      <span className="demo-caps">{caps.prev && <p className="demo-caption out" key={'o-' + caps.prev} aria-hidden="true">{t('demo.step.' + caps.prev)}</p>}<p className="demo-caption" key={caps.cur}>{t('demo.step.' + caps.cur)}</p></span>
      <div className="demo-dots" aria-hidden="true">{DEMO_STEPS.map((s, i) => <i key={s} className={i === step ? 'on' : i < step ? 'past' : ''} />)}</div>
      <button className="demo-skip" onClick={() => runRef.current.skip?.()}>{t('demo.skip')}</button>
    </div>
    {drag && <div className="drag-ghost demo-drag" style={{ left: drag.x, top: drag.y }} aria-hidden="true"><img alt="" src={SAMPLE.a.img} /></div>}
    {drag?.over && (() => { const size = 64; return <div className="drop-lens" style={{ left: drag.lens.x, top: drag.lens.y, width: size }} aria-hidden="true">
      <span className="drop-lens-name" style={{ maxWidth: size + 60 }}>{t('demo.p.b')}</span><span className="drop-lens-img" style={{ width: size, height: size }}><img alt="" src={SAMPLE.b.img} /></span></div>; })()}
    {ghost && <div className={'demo-ghost g-' + ghost.kind} style={{ left: ghost.x, top: ghost.y, '--dx': (ghost.dx || 0) + 'px', '--dy': (ghost.dy || 0) + 'px' }} aria-hidden="true"><span className="ghost-ring" />{ghost.kind === 'shake' ? <Smartphone size={44} strokeWidth={1.6} /> : <Pointer size={34} strokeWidth={1.6} />}</div>}
  </>, document.body)}
  </>;
}
