// Onboarding (docs/ONBOARDING-V5.md): full-screen app pages — language → where do you shop → connect your keys (BYOK, src/Keys.jsx) → login → what do you do → age range →
// gender → marketing consent (one per page, Skip / Next / Back) — then a 27.5-second auto demo (five 5.5 s steps) on the real main screen (src/Demo.jsx).
// The pages sit on the live camera (blurred, dimmed), one question per glass card.
// Settings → Advanced: "Show the demo again" (the demo alone) and "Change my answers" (job → consent).
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, Check, ScanLine, ChevronLeft } from 'lucide-react';
import { t, useLang, setLang } from './lib/i18n.js';
import { useAccount, accountState, readProfile, startLogin, skipOnboarding, completeOnboarding, onboardingPage, languageChosen, countryChosen, cleanJobOther, JOBS, AGE_BANDS, GENDERS } from './lib/account.js';
import { regionName, flagOf } from './lib/unit-prefs.js';
import { country, useCountry, tzCountry, deviceTimeZone, SUPPORTED } from './lib/country.js';
import { KeysForm, emptyDraft, mergedDraft, draftTyped } from './Keys.jsx';
import { saveKeys, checkKeys, markKeysSeen, keysState } from './lib/byok.js';
import { useExperiment } from './lib/experiment.js';

const APPLE = <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M16.4 12.6c0-2.5 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9s-2-.9-3.3-.9C6.1 7 4.5 8 3.6 9.6c-1.8 3.2-.5 7.9 1.3 10.4.9 1.3 1.9 2.7 3.2 2.6 1.3 0 1.8-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.3-1.3 3.1-2.6 1-1.4 1.4-2.8 1.4-2.9 0 0-2.8-1.1-2.8-4.5zM14 5.1c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/></svg>;
const MARK = { google: 'G', apple: APPLE, kakao: 'K', naver: 'N', facebook: 'f' };
const LOGIN_ORDER = ['apple', 'google', 'naver', 'kakao', 'facebook'];   // only the offered and configured ones are shown
const QUESTIONS = ['job', 'age', 'gender', 'consent'];
export const pagesFor = (mode, ageFromLogin = false) => (mode === 'edit' ? QUESTIONS : ['language', 'country', 'keys', 'login', ...QUESTIONS]).filter(p => !(p === 'age' && ageFromLogin));
// "Where do you shop?" — the CURRENT country of the two (src/lib/country.js). Preselected from the time-zone country, never the
// phone language; the tiles are the countries with shop search (plus the detected one when it only has tag reading).
// "Use my location instead" / "Skip this question" / skipping the whole introduction → the one-line reason, then the location.
export const SHOP_TILES = [...SUPPORTED].filter(c => c !== 'EU');
const detectedTz = () => tzCountry(deviceTimeZone());
/** The country tile preselected: the saved choice, else the time zone's country, else "find by location". */
export const initialRegion = () => country.state().manual || detectedTz() || 'auto';
const ANSWERED_KEY = 'howmuch-ob-country';   // sessionStorage: a web login's page round trip keeps it
const answered = () => { try { return sessionStorage.getItem(ANSWERED_KEY) === '1'; } catch { return false; } };
const setAnswered = () => { try { sessionStorage.setItem(ANSWERED_KEY, '1'); } catch { /* ignore */ } };
/** Skipping the whole introduction before the country page was answered: ask for the location (reason first, on the camera). */
export function skipOnboardingCountry() { if (answered()) return; setAnswered(); if (!country.state().manual) void country.askLocation('onboarding'); }
const PAGE_KEY = 'howmuch-ob-page', DRAFT_KEY = 'howmuch-ob-draft';
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const ss = { get: k => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } }, del: k => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } } };

/** The pages sit on the live camera (the app's own view behind them), softly blurred and dimmed. */
function Backdrop() { return <div className="ob3-bg" aria-hidden="true"><span className="ob3-veil" /></div>; }
const Chips = ({ list, value, label, onPick, name }) => <div className="ob-chips" role="group" aria-label={label}>
  {list.map(k => <button key={k} className={'ob-chip' + (value === k ? ' on' : '')} aria-pressed={value === k} onClick={() => onPick(k)}>{name(k)}</button>)}</div>;

export function Onboarding({ mode }) {
  const lang = useLang(), cs = useCountry(), trialOn = useExperiment().status.on === true;   // the free trial: keys are optional
  const { account, providers, busy, error, resumeAbout } = useAccount();
  const ageFromLogin = Boolean(account?.age_from_provider && account?.age_band);
  const pages = pagesFor(mode, ageFromLogin).filter(p => !(p === 'keys' && trialOn));   // the free beta runs on our keys: no keys page
  const keepPage = mode === 'first';
  const [index, setIndex] = useState(() => { const saved = keepPage ? Number(ss.get(PAGE_KEY)) : 0; if (resumeAbout && mode === 'first') return Math.max(0, pages.indexOf('login')); return Number.isInteger(saved) && saved > 0 && saved < pages.length ? saved : 0; });
  const page = pages[Math.min(index, pages.length - 1)], seen = useRef(new Set());
  const [draft, setDraft] = useState(() => { try { const d = JSON.parse(ss.get(DRAFT_KEY) || 'null'); if (d) return d; } catch { /* ignore */ } const p = readProfile(); return { job: p.job, job_other: p.job_other, age_band: p.age_band, gender: p.gender, consent: mode === 'edit' && p.marketing_consent, region: initialRegion() }; });
  const region0 = useRef(draft.region || initialRegion());   // the preselected tile (country_chosen.changed)
  useEffect(() => { ss.set(DRAFT_KEY, JSON.stringify(draft)); }, [draft]);   // survives the web login's page round trip
  useEffect(() => { if (keepPage) ss.set(PAGE_KEY, String(index)); }, [index, keepPage]);
  useEffect(() => { seen.current.add(page); onboardingPage(page, index); }, [page, index]);
  // Logged in while this is open (or back from the login page): the account's earlier answers fill what is still empty.
  const hadAccount = useRef(Boolean(account) && !resumeAbout);
  useEffect(() => { const fresh = account && !hadAccount.current; hadAccount.current = Boolean(account); if (fresh) setDraft(d => ({ job: d.job || account.job || '', job_other: d.job_other || account.job_other || '', age_band: d.age_band || account.age_band || '', gender: d.gender || account.gender || '', consent: Boolean(d.consent || account.marketing_consent) })); }, [account?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const clear = () => { ss.del(DRAFT_KEY); ss.del(PAGE_KEY); };
  // Smooth: the whole overlay fades out (onto the live camera) before onboarding ends or hands over to the demo
  const [leaving, setLeaving] = useState(false), leavingRef = useRef(false);
  const leave = fn => { if (leavingRef.current) return; leavingRef.current = true; setLeaving(true); setTimeout(fn, reduceMotion() ? 140 : 300); };
  const skip = () => { clear(); const at = page; if (mode === 'first') skipOnboardingCountry(); leave(() => skipOnboarding(at)); };
  const finish = consent => leave(() => {
    clear();
    const fromLogin = Boolean(accountState().account?.age_from_provider && accountState().account?.age_band);
    completeOnboarding({ job: draft.job, job_other: draft.job === 'other' ? cleanJobOther(draft.job_other) : '', age_band: fromLogin ? '' : draft.age_band, gender: draft.gender || '', consent, pagesSeen: seen.current.size });
  });
  const go = d => setIndex(i => Math.max(0, Math.min(pages.length - 1, i + d)));
  const pick = (k, v) => setDraft(d => ({ ...d, [k]: d[k] === v ? '' : v }));
  const back = index > 0 && page !== 'language';
  const lq = '?lang=' + (lang === 'ko' ? 'ko' : 'en');
  const loginList = account ? [] : LOGIN_ORDER.filter(p => (providers || []).includes(p));
  useEffect(() => { const k = e => { if (e.key === 'Escape') skip(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });

  // Cross-fade between pages: the page left stays for ~0.2 s as an inert copy fading out while the new one fades in
  const [exiting, setExiting] = useState(null), shown = useRef(null);
  useLayoutEffect(() => { const prev = shown.current; if (prev && prev.page !== page) { setExiting(prev); const id = setTimeout(() => setExiting(null), reduceMotion() ? 140 : 240); return () => clearTimeout(id); } }, [page]);
  useEffect(() => { shown.current = { page, body, foot }; });   // eslint-disable-line react-hooks/exhaustive-deps
  let body, foot;
  const next = (label = t('ob2.next')) => <button className="primary big ob-next" onClick={() => go(1)}>{label}</button>;
  const skipQ = <button className="ob-skipq" onClick={() => go(1)}>{t('ob3.skipQ')}</button>;
  // "Connect your keys": typed keys are saved on this phone and checked in the background when Next is pressed without "Check"
  const [keysDraft, setKeysDraft] = useState(emptyDraft);
  useEffect(() => { if (page === 'keys') markKeysSeen(); }, [page]);
  // typed keys, or a changed provider / model for the saved key (saveKeys skips an unchanged record)
  const keysNext = () => { if (draftTyped(keysDraft) || keysState().keys?.apiKey) void saveKeys(mergedDraft(keysDraft)).then(r => { if (r.changed && r.keys) void checkKeys(r.keys); }, () => {}); setKeysDraft(d => ({ ...d, apiKey: '', serpApiKey: '' })); go(1); };
  if (page === 'language') {
    // only the choice: a small wordmark and three big options (no description line)
    body = <section className="ob3-page ob3-lang"><h1 className="brand ob-brand"><i aria-hidden="true"><ScanLine size={18} /></i>HowMuch</h1>
      <div className="ob-langs" role="group" aria-label={t('settings.language')}>{[['en', 'English'], ['ko', '한국어'], ['zh', '中文']].map(([k, n]) => <button key={k} className={lang === k ? 'on' : ''} aria-pressed={lang === k} onClick={() => { if (k !== lang) { setLang(k); languageChosen(k); } }}>{n}</button>)}</div></section>;
    foot = next();
  } else if (page === 'country') {
    // where they shop now (src/lib/country.js): one tap selects; the time zone's country is preselected, never the language
    const det = detectedTz(), sel = draft.region || initialRegion();
    const tiles = [...(det && !SHOP_TILES.includes(det) ? [det] : []), ...SHOP_TILES, 'auto'];
    const locate = () => { setAnswered(); country.choose(''); countryChosen({ region: 'auto', detected: det, changed: region0.current !== 'auto' }); void country.askLocation('onboarding').then(st => { if (!st.ask) go(1); }); };
    const choose = () => { if (sel === 'auto') return locate(); setAnswered(); country.choose(sel); countryChosen({ region: sel, detected: det, changed: sel !== region0.current }); go(1); };
    const answer = yes => void country.answerLocation(yes).then(() => go(1));
    body = <section className="ob3-page"><h1>{t('ob5.country.title')}</h1><p className="ob-line ob3-small">{t('ob5.country.line')}</p>
      {/* tiles that always fit (iPhone mini, 360 pt): flag + the two-letter code; the selected country's full name below the grid */}
      <div className="ob-countries" role="group" aria-label={t('ob5.country.title')}>{tiles.map(r => <button key={r} className={'ob-country' + (r === 'auto' ? ' auto' : '') + (sel === r ? ' on' : '')} aria-pressed={sel === r} aria-label={r === 'auto' ? t('country.skip') : regionName(r)} onClick={() => setDraft(d => ({ ...d, region: r }))}>
        <span className="ob-flag" aria-hidden="true">{r === 'auto' ? '📍' : flagOf(r)}</span><span className="ob-cname" aria-hidden="true">{r === 'auto' ? t('country.skip') : r}</span></button>)}</div>
      {sel !== 'auto' && <p className="ob-csel" aria-live="polite">{flagOf(sel)} {regionName(sel)}</p>}
      {cs.ask?.kind === 'location' && <div className="country-prompt inline" role="group" aria-label={t('country.locYes')}><p>{t('country.why.onboarding')}</p>
        <div className="country-prompt-actions"><button className="act-chip" onClick={() => answer(false)}>{t('country.locNo')}</button><button className="act-chip primary" onClick={() => answer(true)}>{t('country.locYes')}</button></div></div>}</section>;
    foot = <><button className="primary big ob-next" onClick={choose}>{t('ob2.next')}</button><button className="ob-skipq" onClick={locate}>{t('ob3.skipQ')}</button></>;
  } else if (page === 'keys') {
    body = <section className="ob3-page ob-keys"><h1>{t('keys.title')}</h1>{trialOn && <p className="ob-line exp-optional">{t('exp.keysOptional')}</p>}<p className="ob-line ob3-small">{t('keys.why')}</p><p className="ob-line ob3-small">{t('keys.private')}</p>
      <KeysForm draft={keysDraft} setDraft={setKeysDraft} /></section>;
    foot = <><button className="primary big ob-next" onClick={keysNext}>{t('ob2.next')}</button><button className="ob-skipq" onClick={() => go(1)}>{t('keys.later')}</button></>;
  } else if (page === 'login') {
    body = <section className="ob3-page"><h1>{t('ob3.login.title')}</h1><p className="ob-line">{t('ob3.login.line')}</p>
      {account ? <p className="ob-logged"><Check size={15} />{t('ob.loggedIn', { p: t('prov.' + account.provider) })}</p>
        : <div className="ob-logins">{loginList.map(p => <button key={p} className={'ob-login ' + p} disabled={Boolean(busy)} aria-busy={busy === p} onClick={() => startLogin(p)}><i aria-hidden="true">{MARK[p]}</i>{t('ob.loginWith', { p: t('prov.' + p) })}</button>)}</div>}
      {error && <p className="ob-error" role="alert">{t('ob.loginFailed')}</p>}</section>;
    foot = account ? next() : <button className="primary big ob-next" onClick={() => go(1)}>{t('ob3.noLogin')}</button>;
  } else if (page === 'job') {
    body = <section className="ob3-page"><h1>{t('ob.job')}</h1>
      <Chips list={JOBS} value={draft.job} label={t('ob.job')} onPick={v => pick('job', v)} name={j => t(j === 'other' ? 'ob2.job.other' : 'ob.job.' + j)} />
      {draft.job === 'other' && <input className="ob-other" value={draft.job_other || ''} maxLength={40} autoFocus aria-label={t('ob2.job.otherLabel')} placeholder={t('ob2.job.otherPlaceholder')} onChange={e => setDraft(d => ({ ...d, job_other: e.target.value.slice(0, 40) }))} enterKeyHint="done" autoComplete="off" />}</section>;
    foot = <>{next()}{skipQ}</>;
  } else if (page === 'age') {
    body = <section className="ob3-page"><h1>{t('ob.age')}</h1><Chips list={AGE_BANDS} value={draft.age_band} label={t('ob.age')} onPick={v => pick('age_band', v)} name={a => t('ob.age.' + a)} /></section>;
    foot = <>{next()}{skipQ}</>;
  } else if (page === 'gender') {
    body = <section className="ob3-page"><h1>{t('ob.gender')}</h1><Chips list={GENDERS} value={draft.gender} label={t('ob.gender')} onPick={v => pick('gender', v)} name={g => t('ob.gender.' + g)} /></section>;
    foot = <>{next()}{skipQ}</>;
  } else {
    body = <section className="ob3-page"><h1>{t('ob3.consent.title')}</h1><p className="ob-line">{t('ob3.consent.line')}</p><p className="ob-line ob3-small">{t('ob3.consent.optional')}</p>
      <p className="ob-notice">{t('ob.age14')} <a href={'/privacy' + lq} target="_blank" rel="noopener noreferrer">{t('ob.privacy')}</a> · <a href={'/terms' + lq} target="_blank" rel="noopener noreferrer">{t('ob.terms')}</a></p></section>;
    foot = <><button className="primary big ob-next" onClick={() => finish(true)}>{t('ob3.agree')}</button><button className="ob-skipq" onClick={() => finish(false)}>{t('ob3.notNow')}</button></>;
  }
  return <div className={'onboarding ob3' + (leaving ? ' leaving' : '')} role="dialog" aria-modal="true" aria-label={t(mode === 'edit' ? 'ob.editTitle' : 'ob2.aria')} data-page={page}>
    <Backdrop />
    <div className="ob3-top">
      {back ? <button className="ob3-back" onClick={() => go(-1)} aria-label={t('ob3.back')}><ChevronLeft size={20} /></button> : <span />}
      <div className="ob-dots" aria-label={t('ob2.pageN', { n: index + 1, total: pages.length })}>{pages.map((p, i) => <i key={p} className={i === index ? 'on' : i < index ? 'done' : ''} />)}</div>
      <button className="ob-skip" onClick={skip} aria-label={t(mode === 'edit' ? 'pair.close' : 'ob.skip')}>{mode === 'edit' ? <X size={18} /> : t('ob.skip')}</button>
    </div>
    <div className="ob3-stage">
      {exiting && <div className="ob3-body ob-exit" aria-hidden="true" inert key={'x-' + exiting.page}><div className="ob3-card">{exiting.body}</div></div>}
      <div className="ob3-body ob-enter" key={page}><div className="ob3-card">{body}</div></div>
    </div>
    <div className="ob3-feet">
      {exiting && <div className="ob3-foot ob-exit" aria-hidden="true" inert key={'xf-' + exiting.page}>{exiting.foot}</div>}
      <div className="ob3-foot ob-enter" key={'f-' + page}>{foot}</div>
    </div>
  </div>;
}

/** The onboarding pages while the account store says so (the demo itself runs on the main screen: src/Demo.jsx). */
export default function OnboardingHost() {
  const { onboarding, obStage } = useAccount();
  return onboarding && obStage === 'pages' ? <Onboarding key={onboarding} mode={onboarding} /> : null;
}
