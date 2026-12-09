// The free-trial experiment's screens (src/lib/experiment.js): the limit sheets (never an error toast), the waitlist with its
// consent box, the "free scans left" counter and the one-time "add to home screen" hint.
import React, { useEffect, useState } from 'react';
import { Gift, ExternalLink, KeyRound, BellRing, X } from 'lucide-react';
import { t, useLang, getLang } from './lib/i18n.js';
import { Sheet } from './ui.jsx';
import { openKeys, useKeys } from './lib/byok.js';
import { useExperiment, trialMode, leftToday, closeLimit, paywallClick, paywallDecline, inStoreApp, openWaitlist, closeWaitlist, submitWaitlist, installHomeScreen, closeHomeScreen, GITHUB_URL } from './lib/experiment.js';

/** The launch time in Korea, e.g. "12월 10일 오전 6:30" (ko) / "Dec 10, 6:30 AM" (en). */
const openTime = iso => { try { return new Date(iso).toLocaleString(document.documentElement.lang || undefined, { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
/** perDay / perTotal: the server's limits (/api/experiment); never a number of our own — unknown: the same words without one. */
function LimitSheet({ kind, perDay, perTotal, resetAt }) {
  const n = v => Number.isFinite(v) && v > 0, totalTitle = n(perTotal) ? t('exp.total.title', { n: perTotal }) : t('exp.total.titleAny');
  const body = kind === 'device_day' ? { title: n(perDay) ? t('exp.day.title', { n: perDay }) : t('exp.day.titleAny'), line: n(perDay) ? t('exp.day.line', { n: perDay }) : t('exp.day.lineAny'), main: [t('exp.day.btn'), () => openWaitlist('device_day', false)] }
    // In the store apps nothing is sold (App Store 3.1.1 / Play payments: paid plans only through in-app purchase): the same two prices
    // as a survey question with "no payment" said plainly, plus "I wouldn't pay"; no link, no "buy" wording.
    : kind === 'device_total' ? (inStoreApp() ? { title: totalTitle, line: t('exp.survey.line'), main: [t('exp.survey.monthly'), () => paywallClick('monthly')], year: [t('exp.survey.yearly'), () => paywallClick('yearly')], no: [t('exp.survey.no'), paywallDecline], note: t('exp.survey.note'), door: true }
      : { title: totalTitle, line: t('exp.total.line'), main: [t('exp.total.btn'), () => paywallClick('monthly')], year: [t('exp.total.btnYear'), () => paywallClick('yearly')], door: true })
    : kind === 'soon' ? { title: t('exp.soon.title'), line: t('exp.soon.line', { when: openTime(resetAt) }), main: [t('exp.soon.btn'), () => openWaitlist('soon', false)] }
    : kind === 'daily' ? { title: t('exp.daily.title'), line: t('exp.daily.line'), main: [t('exp.daily.btn'), () => openWaitlist('daily', false)] }
    : { title: t('exp.ended.title'), line: t('exp.ended.line'), main: [t('exp.ended.btn'), () => openWaitlist(kind === 'total' ? 'total' : 'ended', false)], ended: true };
  return <Sheet label={body.title} onClose={closeLimit}>
    <div className="exp-sheet" data-kind={kind}>
      <i className="exp-icon" aria-hidden="true">{body.door ? <Gift size={22} /> : <BellRing size={22} />}</i>
      <h2>{body.title}</h2><p>{body.line}</p>
      <button className={'primary big exp-main' + (body.door ? ' exp-door' : '')} onClick={body.main[1]}>{body.main[0]}</button>
      {body.year && <button className="big exp-main exp-door exp-year" onClick={body.year[1]}>{body.year[0]}</button>}
      {body.no && <button className="exp-close exp-no" onClick={body.no[1]}>{body.no[0]}</button>}
      {body.note && <p className="exp-note">{body.note}</p>}
      {body.ended && <div className="exp-alt">
        <a className="act-chip link" href={GITHUB_URL} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('exp.github')}</a>
        <button className="act-chip" onClick={() => { closeLimit(); openKeys(true); }}><KeyRound size={14} />{t('exp.byok')}</button>
      </div>}
      <button className="exp-close" onClick={closeLimit}>{body.door ? t('exp.later') : t('exp.close')}</button>
    </div>
  </Sheet>;
}

function WaitlistSheet({ source, wantsPaid, plan }) {
  const [email, setEmail] = useState(''), [consent, setConsent] = useState(false), [state, setState] = useState('');
  const send = async e => { e?.preventDefault?.(); if (state === 'sending') return; setState('sending'); setState(await submitWaitlist({ email, consent, wantsPaid, source, plan })); };
  const msg = { invalid_email: t('exp.wl.badEmail'), consent_required: t('exp.wl.needConsent'), rate_limited: t('exp.wl.later'), failed: t('exp.wl.failed') }[state];
  const survey = wantsPaid && inStoreApp(), title = survey ? t('exp.survey.thanks') : wantsPaid ? t(plan === 'yearly' ? 'exp.wl.paidTitleYear' : 'exp.wl.paidTitle') : t('exp.wl.title');
  return <Sheet label={title} onClose={closeWaitlist}>
    <div className="exp-sheet exp-wl" data-source={source}>
      <h2>{title}</h2><p>{survey ? t('exp.wl.line') : wantsPaid ? t('exp.wl.paidLine') : t('exp.wl.line')}</p>
      {state === 'ok' ? <><p className="exp-done" role="status">{t('exp.wl.done')}</p><button className="primary big" onClick={closeWaitlist}>{t('exp.close')}</button></>
        : <form onSubmit={send} noValidate>
          <input className="keys-input exp-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" aria-label={t('exp.wl.email')} value={email} maxLength={254} onChange={e => { setEmail(e.target.value); setState(''); }} />
          <label className="exp-consent"><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setState(''); }} /><span>{t('exp.wl.consent')} <a href={'/privacy?lang=' + (getLang() === 'ko' ? 'ko' : 'en')} target="_blank" rel="noopener noreferrer">{t('exp.wl.privacy')}</a></span></label>
          {msg && <p className="exp-msg" role="alert">{msg}</p>}
          <button type="submit" className="primary big" disabled={state === 'sending'}>{state === 'sending' ? t('exp.wl.sending') : t('exp.wl.submit')}</button>
        </form>}
    </div>
  </Sheet>;
}

/** "무료 스캔 N번 남음" while a keyless visitor uses the free trial. */
export function TrialCounter() {
  useLang(); useKeys(); const ex = useExperiment();
  if (!trialMode() || !ex.status.open) return null;
  const n = leftToday(); if (n == null) return null;
  return <div className={'trial-counter' + (n === 0 ? ' empty' : '')} role="status">{n === 1 ? t('exp.counter1') : t('exp.counter', { n })}</div>;
}

function HomeScreenHint({ platform }) {
  useEffect(() => { const id = setTimeout(closeHomeScreen, 20000); return () => clearTimeout(id); }, []);
  return <div className="a2hs" role="status" data-platform={platform}>
    <span>{t(platform === 'ios' ? 'exp.a2hs.ios' : 'exp.a2hs.android')}</span>
    {platform === 'android' && <button className="act-chip primary" onClick={installHomeScreen}>{t('exp.a2hs.add')}</button>}
    <button className="a2hs-x" aria-label={t('exp.close')} onClick={closeHomeScreen}><X size={16} /></button>
  </div>;
}

export default function ExperimentHost() {
  useLang(); const ex = useExperiment();
  return <>
    {ex.limit && <LimitSheet key={ex.limit.at} kind={ex.limit.kind} perDay={ex.status.perDay} perTotal={ex.status.perTotal} resetAt={ex.limit.resetAt} />}
    {ex.waitlist && <WaitlistSheet key={ex.waitlist.source + ex.waitlist.wantsPaid} {...ex.waitlist} />}
    {ex.a2hs && !ex.limit && !ex.waitlist && <HomeScreenHint platform={ex.a2hs.platform} />}
  </>;
}
