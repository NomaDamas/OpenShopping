// The per-request analytics context (device id, route, feature, whether the shopper's own keys were used): portable. On a
// server it is a real AsyncLocalStorage (engine/platform/index.mjs); in the app it is a pass-through (engine/platform/web.mjs),
// so markByok / setFeature do nothing there — the in-app engine sends no analytics.
import { AsyncLocalStorage } from '../platform/index.mjs';

export const context = new AsyncLocalStorage();
export const observeFeature = mode => mode === 'shelf' ? 'observe_shelf' : mode === 'label' || mode === 'ingredients' ? 'observe_label' : 'observe_memory';
export function setFeature(feature) { const s = context.getStore(); if (s && feature) s.feature = feature; }
export const currentRequest = () => context.getStore() || null;
export function markByok() { const s = context.getStore(); if (s) s.byok = true; }
