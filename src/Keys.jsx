// "Connect your keys" (BYOK, src/lib/byok.js): the shopper's own AI provider key + model and SerpApi key (Google Lens).
// The same form is the onboarding page "내 키 연결" (src/Onboarding.jsx) and Settings → "My API keys" (KeysSheet). "Check" saves
// the keys on this phone and checks them through the server with cheap calls; a status chip per key says what works.
import React, { useEffect, useState } from 'react';
import { KeyRound, ExternalLink, Check, AlertTriangle, Cpu } from 'lucide-react';
import { t, useLang } from './lib/i18n.js';
import { PROVIDERS, SERPAPI_KEYS_URL } from './lib/byok-core.js';
import { useKeys, keysState, saveKeys, clearKeys, checkKeys, openKeys, masked } from './lib/byok.js';
import { Sheet } from './ui.jsx';
import { useEngineMode, engineSetting, setEngineSetting } from './lib/engine-client.js';
import { reopenLimit } from './lib/experiment.js';

/** The draft the form edits: empty key fields keep the saved key (shown masked as the placeholder). */
export const emptyDraft = () => { const k = keysState().keys || {}; return { provider: k.provider || 'openai', apiKey: '', model: k.model || PROVIDERS[k.provider || 'openai']?.model || '', baseUrl: k.baseUrl || '', serpApiKey: '' }; };
/** The keys to save from a draft: typed values replace saved ones, empty fields keep them (a new provider needs a new key). */
export function mergedDraft(d, k = keysState().keys || {}) {
  const sameProvider = d.provider === k.provider;
  return { provider: d.provider, apiKey: d.apiKey.trim() || (sameProvider ? k.apiKey || '' : ''), model: d.model.trim(), baseUrl: d.baseUrl.trim(), serpApiKey: d.serpApiKey.trim() || k.serpApiKey || '' };
}
export const draftTyped = d => Boolean(d.apiKey.trim() || d.serpApiKey.trim());

/** One status chip: ok (green), a problem (amber), not connected / not checked (plain). */
function Chip({ part, st, have }) {
  const s = !have ? 'missing' : st?.status || 'unchecked';
  const text = s === 'ok' ? (part === 'serp' && Number.isFinite(st?.searchesLeft) ? t('keys.st.okLeft', { n: st.searchesLeft }) : t('keys.st.ok')) : t('keys.st.' + s);
  const tone = s === 'ok' ? 'ok' : ['missing', 'unchecked'].includes(s) ? 'idle' : 'bad';
  return <span className={'key-chip ' + tone} data-part={part} data-status={s} role="status">{tone === 'ok' ? <Check size={12} /> : tone === 'bad' ? <AlertTriangle size={12} /> : null}{text}</span>;
}

export function KeysForm({ draft: outer, setDraft: setOuter, settings = false }) {
  useLang(); const ks = useKeys();
  const [inner, setInner] = useState(emptyDraft);
  const draft = outer || inner, setDraft = setOuter || setInner;
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  // opened before the vault was read: show the saved provider / model once it is (nothing typed is overwritten)
  useEffect(() => { if (ks.loaded && !draftTyped(draft)) setDraft(emptyDraft()); }, [ks.loaded]);   // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => { setMsg(''); setDraft(d => ({ ...d, [k]: v })); };
  const p = PROVIDERS[draft.provider], saved = ks.keys || {};
  const list = [...Object.keys(PROVIDERS), ...(ks.customBase ? ['custom'] : [])];
  const pick = id => setDraft(d => ({ ...d, provider: id, model: id === saved.provider ? saved.model || PROVIDERS[id]?.model || '' : PROVIDERS[id]?.model || '', apiKey: '' }));
  const check = async () => {
    if (busy) return; setBusy(true); setMsg('');
    try {
      const r = await saveKeys(mergedDraft(draft));
      // a part that failed the shape check keeps its text so a typo can be fixed; the saved key is unchanged
      setDraft(d => ({ ...d, ...(r.rejected.includes('model') ? {} : { apiKey: '' }), ...(r.rejected.includes('serp') ? {} : { serpApiKey: '' }) }));
      if (r.keys) await checkKeys(r.keys);
      setMsg(r.rejected.length ? t('keys.st.malformed') : r.saved ? t('keys.saved') : t('keys.saveFailed'));
    } catch { setMsg(t('keys.saveFailed')); }
    finally { setBusy(false); }
  };
  const remove = async () => { const ok = await clearKeys().catch(() => false); setDraft(emptyDraft()); setMsg(ok ? t('keys.removed') : t('keys.saveFailed')); };
  const keyHere = draft.provider === saved.provider && saved.apiKey;
  return <div className="keys-form">
    <div className="keys-part">
      <b className="keys-head">{t('keys.model')}</b>
      <div className="ob-chips keys-providers" role="group" aria-label={t('keys.provider')}>{list.map(id => <button key={id} type="button" className={'ob-chip' + (draft.provider === id ? ' on' : '')} aria-pressed={draft.provider === id} onClick={() => pick(id)}>{id === 'custom' ? t('keys.custom') : PROVIDERS[id].name}</button>)}</div>
      <small className={'keys-note' + (p && p.search === false ? ' warn' : '')}>{t(!p ? 'keys.note.beta' : p.search === true ? 'keys.note.full' : p.search === 'beta' ? 'keys.note.beta' : 'keys.note.none')}{p && <> <a className="keys-link" href={p.keysUrl} target="_blank" rel="noopener noreferrer">{t('keys.get')}<ExternalLink size={11} /></a></>}</small>
      {draft.provider === 'custom' && <input className="keys-input" value={draft.baseUrl} onChange={e => set('baseUrl', e.target.value)} placeholder="https://…/v1" aria-label={t('keys.baseUrl')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} inputMode="url" />}
      <input className="keys-input" type="password" value={draft.apiKey} onChange={e => set('apiKey', e.target.value)} placeholder={keyHere ? masked(saved.apiKey) : (p?.keyHint || t('keys.apiKey'))} aria-label={t('keys.apiKey')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      <input className="keys-input small" value={draft.model} onChange={e => set('model', e.target.value)} placeholder={p?.model || t('keys.modelName')} aria-label={t('keys.modelName')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      <Chip part="model" st={ks.status.model} have={Boolean(keyHere)} />
    </div>
    <div className="keys-part">
      <b className="keys-head">{t('keys.serp')}</b>
      <small className="keys-note">{t('keys.serpWhy')} <a className="keys-link" href={SERPAPI_KEYS_URL} target="_blank" rel="noopener noreferrer">{t('keys.get')}<ExternalLink size={11} /></a></small>
      <input className="keys-input" type="password" value={draft.serpApiKey} onChange={e => set('serpApiKey', e.target.value)} placeholder={saved.serpApiKey ? masked(saved.serpApiKey) : 'SerpApi'} aria-label={t('keys.serp')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      <Chip part="serp" st={ks.status.serp} have={Boolean(saved.serpApiKey)} />
    </div>
    <small className="keys-note">{t('keys.checkCost')}</small>
    <div className="keys-actions">
      <button type="button" className="primary keys-check" onClick={check} disabled={busy || !(draftTyped(draft) || saved.apiKey || saved.serpApiKey)} aria-busy={busy}>{busy ? t('keys.checking') : settings && !draftTyped(draft) && (saved.apiKey || saved.serpApiKey) ? t('keys.recheck') : t('keys.check')}</button>
      {settings && (saved.apiKey || saved.serpApiKey) && <button type="button" className="link-btn" onClick={remove}>{t('keys.remove')}</button>}
    </div>
    {msg && <p className="keys-msg" role="status">{msg}</p>}
    <small className="keys-note keys-where"><KeyRound size={11} /> {t('keys.where.' + (ks.vault || 'none'))}</small>
  </div>;
}

/** Settings → My API keys (also opened from a card's "connect your keys"). */
export function KeysSheet({ close }) {
  useLang();
  return <Sheet label={t('keys.settingsRow')} onClose={close}>
    <div className="keys-sheet"><h2>{t('keys.settingsRow')}</h2>
      <p className="keys-why">{t('keys.why')}</p><p className="keys-why small">{t('keys.private')}</p>
      <KeysForm settings /><EngineRow /></div>
  </Sheet>;
}
export default function KeysHost() { const ks = useKeys(); return ks.sheet ? <KeysSheet close={() => openKeys(false)} /> : null; }

/** A card stopped by the free trial: why, in the limit's own words ("opens soon" before the start, never "used up"). */
export const limitCardText = kind => t(kind === 'soon' ? 'exp.soon.title' : kind === 'daily' ? 'exp.daily.title' : ['ended', 'total'].includes(kind) ? 'exp.ended.title' : 'exp.card');

/** The scan's "connect your keys" state (a card / the detail): the reason and one button to Settings → My API keys. */
export function NeedKeys({ code = 'byok_required', kind = '', className = '' }) {
  useLang();
  if (code === 'experiment_limit') { const line = limitCardText(kind), over = ['ended', 'total'].includes(kind);   // the free trial's limit (src/Experiment.jsx)
    return <div className={'need-keys ' + className} role="group" aria-label={line}><span>{line}</span>
      <button type="button" className={'act-chip' + (over ? '' : ' primary')} onClick={e => { e.stopPropagation(); reopenLimit(); }}>{t('exp.more')}</button>
      {over && <button type="button" className="act-chip primary" onClick={e => { e.stopPropagation(); openKeys(true); }}><KeyRound size={14} />{t('exp.byok')}</button>}</div>; }
  const line = code === 'byok_invalid' ? t('keys.need.invalid') : code === 'byok_quota' ? t('keys.need.quota') : t('keys.need');
  return <div className={'need-keys ' + className} role="group" aria-label={line}><span>{line}</span>
    <button type="button" className="act-chip primary" onClick={e => { e.stopPropagation(); openKeys(true); }}><KeyRound size={14} />{t('keys.connect')}</button></div>;
}

/** Settings → My API keys → Price engine: automatic (the app's own engine in the apps, the server in a browser), or forced either
 *  way for testing (src/lib/engine-client.js; also ?engine=local|server|auto in the address). */
export function EngineRow() {
  useLang(); const mode = useEngineMode(); const [v, setV] = useState(engineSetting);
  const pick = x => { setEngineSetting(x); setV(x); };
  return <div className="keys-part engine-row"><b className="keys-head"><Cpu size={13} /> {t('engine.row')}</b>
    <div className="ob-chips" role="group" aria-label={t('engine.row')}>{['auto', 'local', 'server'].map(x => <button key={x} type="button" className={'ob-chip' + (v === x ? ' on' : '')} aria-pressed={v === x} data-engine={x} onClick={() => pick(x)}>{t('engine.' + x)}</button>)}</div>
    <small className="keys-note" data-engine-now={mode}>{t('engine.now', { mode: t('engine.' + (mode === 'none' ? 'server' : mode)) })}</small></div>;
}
/** A static copy of the web app with no engine behind it: say how to get one (shown once the first key-status call told). */
export function EngineNotice() {
  useLang(); const mode = useEngineMode();
  if (mode !== 'none') return null;
  return <div className="engine-none" role="alert"><b>{t('engine.none.title')}</b><span>{t('engine.none.body')}</span></div>;
}
