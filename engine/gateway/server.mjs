// Optional quota gateway for a public server (signed device tokens, per-device / per-network daily limits, Turnstile for the web;
// App Attest / Play Integrity are NOT implemented). Not used by the app or `npm run demo`.
// Run: HOSTING_SECRET=<32+ chars> TURNSTILE_SECRET=... HOSTING_ADMIN_TOKEN=... node engine/gateway/server.mjs
import { openStore } from '../store/index.mjs';
import { createGateway } from './gateway.mjs';
import { installServerAnalytics, instrumentServer } from '../analytics/index.mjs';
import { createCategoryRegistry } from '../categories/index.mjs';

const analytics = installServerAnalytics();   // llm_call / api_error to PostHog; a no-op without POSTHOG_PROJECT_KEY

const core = await import(new URL('../../server/agent-research.mjs', import.meta.url).href);
const verifiers = {
  // Cloudflare Turnstile server-side check (invisible challenge on the web page).
  web: async (proof, ip) => { if (!process.env.TURNSTILE_SECRET || typeof proof !== 'string') return false;
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: proof, remoteip: ip }), signal: AbortSignal.timeout(5000) });
    return (await r.json()).success === true; },
  // App Attest / Play Integrity: NOT implemented yet. Refuses unless explicitly allowed for development.
  app: async () => process.env.HOSTING_DEV_ALLOW_UNATTESTED_APP === '1'
};
const store = openStore(process.env.HOSTING_DB || '.howmuch/gateway.sqlite');
instrumentServer(createGateway({ core, store, categories: createCategoryRegistry({ db: store.db, analytics }), secret: process.env.HOSTING_SECRET, verifiers,
  trustProxy: process.env.HOSTING_TRUST_PROXY === '1', adminToken: process.env.HOSTING_ADMIN_TOKEN }), analytics)
  .listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1', () => console.log('howmuch hosting gateway ready'));
