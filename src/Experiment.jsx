// The free-trial experiment's screens (src/lib/experiment.js): the limit sheets (never an error toast), the waitlist with its
// consent box, the "free scans left" counter and the one-time "add to home screen" hint.
import React, { useEffect, useState } from 'react';
import { Gift, ExternalLink, KeyRound, BellRing, X } from 'lucide-react';
import { t, useLang, getLang } from './lib/i18n.js';
import { Sheet } from './ui.jsx';
import { openKeys, useKeys } from './lib/byok.js';
import { useExperiment, trialMode, leftToday, closeLimit, paywallClick, openWaitlist, closeWaitlist, submitWaitlist, installHomeScreen, closeHomeScreen, GITHUB_URL } from './lib/experiment.js';

function LimitSheet({ kind, perDay, perTotal }) {
  const body = kind === 'device_day' ? { title: t('exp.day.title', { n: perDay }), line: t('exp.day.line', { n: perDay }), main: [t('exp.day.btn'), () => openWaitlist('device_day', false)] }
    : kind === 'device_total' ? { title: t('exp.total.title', { n: perTotal }), line: t('exp.total.line'), main: [t('exp.total.btn'), paywallClick], door: true }
    : kind === 'daily' ? { title: t('exp.daily.title'), line: t('exp.daily.line'), main: [t('exp.daily.btn'), () => openWaitlist('daily', false)] }
    : { title: t('exp.ended.title'), line: t('exp.ended.line'), main: [t('exp.ended.btn'), () => openWaitlist(kind === 'total' ? 'total' : 'ended', false)], ended: true };
  return <Sheet label={body.title} onClose={closeLimit}>
    <div className="exp-sheet" data-kind={kind}>
      <i className="exp-icon" aria-hidden="true">{body.door ? <Gift size={22} /> : <BellRing size={22} />}</i>
      <h2>{body.title}</h2><p>{body.line}</p>
      <button className={'primary big exp-main' + (body.door ? ' exp-door' : '')} onClick={body.main[1]}>{body.main[0]}</button>
      {body.ended && <div className="exp-alt">
        <a className="act-chip link" href={GITHUB_URL} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('exp.github')}</a>
        <button className="act-chip" onClick={() => { closeLimit(); openKeys(true); }}><KeyRound size={14} />{t('exp.byok')}</button>
      </div>}
      <button className="exp-close" onClick={closeLimit}>{body.door ? t('exp.later') : t('exp.close')}</button>
    </div>
  </Sheet>;
}

function WaitlistSheet({ source, wantsPaid }) {
  const [email, setEmail] = useState(''), [consent, setConsent] = useState(false), [state, setState] = useState('');
  const send = async e => { e?.preventDefault?.(); if (state === 'sending') return; setState('sending'); setState(await submitWaitlist({ email, consent, wantsPaid, source })); };
  const msg = { invalid_email: t('exp.wl.badEmail'), consent_required: t('exp.wl.needConsent'), rate_limited: t('exp.wl.later'), failed: t('exp.wl.failed') }[state];
  const title = wantsPaid ? t('exp.wl.paidTitle') : t('exp.wl.title');
  return <Sheet label={title} onClose={closeWaitlist}>
    <div className="exp-sheet exp-wl" data-source={source}>
      <h2>{title}</h2><p>{wantsPaid ? t('exp.wl.paidLine') : t('exp.wl.line')}</p>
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
    {ex.limit && <LimitSheet key={ex.limit.at} kind={ex.limit.kind} perDay={ex.status.perDay || 2} perTotal={ex.status.perTotal || 4} />}
    {ex.waitlist && <WaitlistSheet key={ex.waitlist.source + ex.waitlist.wantsPaid} {...ex.waitlist} />}
    {ex.a2hs && !ex.limit && !ex.waitlist && <HomeScreenHint platform={ex.a2hs.platform} />}
  </>;
}
