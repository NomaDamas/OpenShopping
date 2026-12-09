// "내 규칙" on this phone (localStorage howmuch-my-rules), and — only when the shopper turns on "Keep in my account" while
// logged in — a copy on the account (PATCH /api/profile { rules }). Turning it off deletes the account's copy. Allergies and
// diet are health information: analytics only ever gets which kinds are set (rules_set { kinds }), never the terms.
import { useSyncExternalStore } from 'react';
import { track } from './analytics.js';
import { cleanRules, ruleKinds, mergeRules } from './my-rules.js';

export const RULES_KEY = 'howmuch-my-rules', RULES_SYNC_KEY = 'howmuch-my-rules-sync';
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const get = k => { try { return ls()?.getItem(k) ?? null; } catch { return null; } };
const put = (k, v) => { try { ls()?.setItem(k, v); } catch { /* storage off */ } };
const del = k => { try { ls()?.removeItem(k); } catch { /* storage off */ } };
const read = () => { try { return cleanRules(JSON.parse(get(RULES_KEY) || '{}')); } catch { return cleanRules({}); } };

let rules = read(), account = null, syncOn = get(RULES_SYNC_KEY) === '1';
const listeners = new Set();
let snapshot = { rules, sync: syncOn, account: false };
const emit = () => { snapshot = { rules, sync: syncOn, account: Boolean(account) }; listeners.forEach(fn => fn()); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const patch = body => fetch('/api/profile', { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
let pushTimer = null, trackTimer = null, trackVia = '';
const pushSoon = () => { if (!account || !syncOn) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => { pushTimer = null; if (account && syncOn) void patch({ rules }); }, 600); };

export const getRules = () => rules;
/** { rules, sync, account } for React (re-renders on any change). */
export function useRules() { return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => snapshot); }
/** Saves the rules (via: settings | voice | text). rules_set is sent once the shopper stops tapping for a moment. */
export function setRules(next, via = 'settings') {
  const c = cleanRules(next);
  if (same(c, rules)) return false;
  rules = c; put(RULES_KEY, JSON.stringify(c)); emit(); pushSoon();
  trackVia = via; clearTimeout(trackTimer);
  trackTimer = setTimeout(() => track('rules_set', { kinds: ruleKinds(rules), via: trackVia }), via === 'settings' ? 1500 : 0);
  return true;
}
/** "Keep in my account" (logged in only): on copies the rules to the account, off deletes the account's copy. */
export function setRulesSync(on) {
  if (!account || on === syncOn) return;
  clearTimeout(pushTimer); pushTimer = null;   // a change still waiting to be sent never re-uploads after "off"
  syncOn = on; if (on) put(RULES_SYNC_KEY, '1'); else del(RULES_SYNC_KEY); emit();
  track('feature_used', { feature: on ? 'rules_sync_on' : 'rules_sync_off' });
  const acc = account;
  void patch({ rules: on ? rules : null }).then(res => {   // not saved / not deleted: the switch goes back, so it never shows what did not happen
    if (res?.ok || account !== acc || syncOn !== on) return;
    syncOn = !on; if (syncOn) put(RULES_SYNC_KEY, '1'); else del(RULES_SYNC_KEY); emit();
  });
}
/** The account (from account.js: login, restored session, logout = null). An account that holds rules brings them to this
 *  phone (joined with the phone's own) and turns the sync on; a logout keeps the phone's rules and stops the sync. */
export function rulesAccount(acc) {
  const same0 = account?.id === acc?.id;
  account = acc ? { id: acc.id } : null;
  if (!acc) { clearTimeout(pushTimer); pushTimer = null; syncOn = false; del(RULES_SYNC_KEY); emit(); return; }
  if (acc.rules && typeof acc.rules === 'object' && syncOn && !(same0 && pushTimer)) {
    // already synced (session restore, another phone may have changed them): the account's copy is the current one
    const theirs = cleanRules(acc.rules);
    if (!same(theirs, rules)) { rules = theirs; put(RULES_KEY, JSON.stringify(theirs)); }
  } else if (acc.rules && typeof acc.rules === 'object') {
    // first time on this phone (or it was not synced): the phone's rules and the account's are joined
    const merged = mergeRules(rules, acc.rules);
    syncOn = true; put(RULES_SYNC_KEY, '1');
    if (!same(merged, rules)) { rules = merged; put(RULES_KEY, JSON.stringify(merged)); }
    if (!same(merged, cleanRules(acc.rules))) pushSoon();
  } else if (syncOn) { syncOn = false; del(RULES_SYNC_KEY); }   // the account holds none (turned off on another phone): this phone keeps its own, unsynced
  emit();
}
