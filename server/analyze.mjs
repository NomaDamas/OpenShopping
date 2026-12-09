import http from 'node:http';
import https from 'node:https';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assertResearchEnvelope, isValidResearchInput } from './research-contract.mjs';
import { isValidDecideInput, isValidObserveInput, sanitizeDecision, sanitizeObservations, sanitizeShelf, sanitizeLabelCheck, unitOptsFrom } from './decide.mjs';
import { createObserveMonitor, MONITOR_HTML } from './monitor.mjs';
import { pairingStore } from './pairing.mjs';
import { imageSearchAvailable } from './image-lookup.mjs';
import { jobStore } from './jobs.mjs';
import { githubStar } from './github-star.mjs';
import { ghLocal, localHost } from './gh-local.mjs';
import { createAuth, browserAuthRoute } from './auth.mjs';
import { serveLegal } from './legal.mjs';
import { ecbRates } from './market.mjs';
import { lensDataUrlOf, lensImageHostFromEnv, noLensImageHost } from './lens-image.mjs';
import { parseByok, hasModelKey, byokCodeOf, byokError, checkKeys } from '../src/lib/byok-core.js';
import { safeStep, researchBody, researchEvents, decideEvents, sanitizeSellerOffers, sellerBatches, sellersAsk } from './api-core.mjs';
// Keys forwarded to the engine are always re-checked (researchBody in api-core.mjs; run() is also called directly, not only through the gateway route).
import { createExperiment, SCAN_ROUTES, EXTRA_ROUTES, researchCounts, networkKey } from './experiment.mjs';
import { createWaitlist } from './waitlist.mjs';

// Progress steps are display text only: whitelist the kinds, strip control characters and cap the length.
export { safeStep, sanitizeSellerOffers };
// The app's anonymous analytics id (x-howmuch-device) travels with each request to the engine, so the engine's model-cost
// events join the same person. Kept per request in async context; every engine call adds it through engineHeaders().
// x-howmuch-keys says whose keys pay for the request ('byok': the shopper's own; 'server': ours), so the engine's spend meter
// (server/spend-meter.mjs) counts only what we pay for.
const requestDevice=new AsyncLocalStorage();
export const deviceOf=req=>{const d=String(req?.headers?.['x-howmuch-device']||'');return /^[\w-]{8,64}$/.test(d)?d:''};
export const engineHeaders=(h={})=>{const s=requestDevice.getStore();return {...h,...(s?.device&&{'x-howmuch-device':s.device}),...(s?.keys&&{'x-howmuch-keys':s.keys})}};
/** The operator's token (HOWMUCH_OPS_TOKEN, at least 16 characters), compared in constant time. */
export function opsTokenOk(v,token=process.env.HOWMUCH_OPS_TOKEN||''){if(token.length<16||typeof v!=='string')return false;const a=Buffer.from(v),b=Buffer.from(token);return a.length===b.length&&timingSafeEqual(a,b)}
const addCookie=(res,c)=>{if(!c)return;const prev=res.getHeader('set-cookie');res.setHeader('set-cookie',[...(Array.isArray(prev)?prev:prev?[String(prev)]:[]),c])};
const timeout = () => Math.max(1000,Math.min(600000, Number(process.env.RESEARCH_TIMEOUT_MS)||180000));
const json = (res,status,body,extra={}) => {
  res.writeHead(status, {'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',...extra});
  res.end(JSON.stringify(body));
};
async function readBody(req,limit=16000000) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) throw Object.assign(Error(),{status:415});
  let n=0; const chunks=[];
  for await (const chunk of req) { n+=chunk.length; if (n>limit) throw Object.assign(Error(),{status:413}); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw Object.assign(Error(),{status:400}); }
}
// An engine answer 401 {error: byok_required | byok_invalid | byok_quota}: the request's keys are missing or refused.
async function upstreamByok(response) {
  if (response.status !== 401) return null;
  const code = await response.json().then(d => byokCodeOf({ code: d?.error }), () => '');
  return code ? byokError(code) : null;
}
export async function researchAgent(input, signal, onPhase) {
  if (!process.env.RESEARCH_AGENT_ENDPOINT) throw Object.assign(Error(), {status:503});
  const image=input.imageDataUrl||input.image, cutout=input.cutoutDataUrl||input.cutout;
  const validated=raw=>assertResearchEnvelope(raw);
  const streamed=typeof onPhase==='function';
  const response=await fetch(process.env.RESEARCH_AGENT_ENDPOINT,{method:'POST',signal,
    headers:engineHeaders({'content-type':'application/json',accept:streamed?'application/x-ndjson':'application/json'}),body:JSON.stringify(researchBody(input,{jobId:randomUUID(),allowCustom:process.env.HOWMUCH_BYOK_CUSTOM_BASE==='1'}))});
  if (!response.ok) throw (await upstreamByok(response)) || Object.assign(Error('research_agent_unavailable'),{status:response.status});
  if (!streamed || !response.headers.get('content-type')?.includes('application/x-ndjson')) return validated(await response.json());
  let buffer='';
  const events=researchEvents(onPhase), parseLine=line=>events.event(JSON.parse(line));
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    if(buffer.length>2_000_000)throw Error('research_event_too_large');
    const lines = buffer.split('\n'); buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      parseLine(line);
    }
  }
  if (buffer.trim()) parseLine(buffer);
  const result=events.result();
  if (!result) throw Object.assign(Error('research_agent_missing_result'),{status:502});
  return result;
}
const imageValid = v=> typeof v==='string' && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(v) && v.length<=12000000;
/** Only devices on the same private network (or this machine) may reach the phone server. */
export function privateAddress(a=''){
  const ip=String(a).replace(/^::ffff:/,'');
  if(ip==='::1'||/^fe80:/i.test(ip)||/^f[cd][0-9a-f]{2}:/i.test(ip))return true;
  const p=ip.split('.').map(Number); if(p.length!==4||p.some(n=>!Number.isInteger(n)||n<0||n>255))return false;
  return p[0]===10||p[0]===127||(p[0]===192&&p[1]===168)||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===169&&p[1]===254);
}
// Cloudflare Turnstile (the experiment's optional bot check, TURNSTILE_SITE_KEY): its script and its invisible frame.
const TURNSTILE='https://challenges.cloudflare.com';
export const pageHeaders=(env=process.env)=>({'referrer-policy':'no-referrer','x-content-type-options':'nosniff','cache-control':'no-store','x-frame-options':'DENY','cross-origin-opener-policy':'same-origin','cross-origin-resource-policy':'same-origin',
  'permissions-policy':'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), accelerometer=(self), gyroscope=(self), magnetometer=(self)',
  'content-security-policy':"default-src 'self'; script-src 'self'"+(env.TURNSTILE_SITE_KEY?' '+TURNSTILE:'')+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self' https://*.posthog.com"+(env.HOWMUCH_ANALYTICS_ORIGIN?' '+env.HOWMUCH_ANALYTICS_ORIGIN:'')+"; font-src 'self' data:; "+(env.TURNSTILE_SITE_KEY?"frame-src "+TURNSTILE+"; ":'')+"object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
export async function decideAgent(input, signal, onPhase) {
  const endpoint = process.env.DECIDE_AGENT_ENDPOINT || (process.env.RESEARCH_AGENT_ENDPOINT ? process.env.RESEARCH_AGENT_ENDPOINT.replace(/\/research\/?$/, '/decide') : '');
  if (!endpoint) throw Object.assign(Error(), { status: 503 });
  const streamed = typeof onPhase === 'function';
  const response = await fetch(endpoint, {
    method: 'POST', signal,
    headers: engineHeaders({ 'content-type': 'application/json', accept: streamed ? 'application/x-ndjson' : 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw (await upstreamByok(response)) || Object.assign(Error('decide_agent_unavailable'), { status: response.status });
  if (!streamed || !response.headers.get('content-type')?.includes('application/x-ndjson')) return sanitizeDecision(await response.json(), input.question, input.currency);
  let buffer = '';
  const events = decideEvents(input, onPhase), parseLine = line => events.event(JSON.parse(line));
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    if (buffer.length > 2_000_000) throw Error('decide_event_too_large');
    const lines = buffer.split('\n'); buffer = lines.pop() || '';
    for (const line of lines) if (line.trim()) parseLine(line);
  }
  if (buffer.trim()) parseLine(buffer);
  const result = events.result();
  if (!result) throw Object.assign(Error('decide_agent_missing_result'), { status: 502 });
  return result;
}
export async function observeAgent(input, signal) {
  const endpoint = process.env.OBSERVE_AGENT_ENDPOINT || (process.env.RESEARCH_AGENT_ENDPOINT ? process.env.RESEARCH_AGENT_ENDPOINT.replace(/\/research\/?$/, '/observe') : '');
  if (!endpoint) return ['label','ingredients'].includes(input?.mode) ? sanitizeLabelCheck({}) : { aisle: '', items: [], observedAt: new Date().toISOString() };
  const response = await fetch(endpoint, { method: 'POST', signal, headers: engineHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(input) });
  if (!response.ok) { const e = await upstreamByok(response); if (e) throw e; return ['label','ingredients'].includes(input?.mode) ? sanitizeLabelCheck({}) : { aisle: '', items: [], observedAt: new Date().toISOString() }; }
  const data = await response.json();
  return ['label','ingredients'].includes(input?.mode) ? sanitizeLabelCheck(data) : input?.mode === 'shelf' ? sanitizeShelf(data, unitOptsFrom(input)) : sanitizeObservations(data, unitOptsFrom(input));
}
/** Sellers found after the price (async): the agent searches the market's shops for the same product and returns product pages.
 *  With `onOffers` the engine is asked to stream (ndjson): each search agent's sellers arrive as one batch as soon as it is done. */
export async function sellersAgent(input, signal, onOffers) {
  const endpoint = process.env.SELLERS_AGENT_ENDPOINT || (process.env.RESEARCH_AGENT_ENDPOINT ? process.env.RESEARCH_AGENT_ENDPOINT.replace(/\/research\/?$/, '/sellers') : '');
  if (!endpoint) return { offers: [] };
  const streamed = typeof onOffers === 'function';
  const response = await fetch(endpoint, { method: 'POST', signal, headers: engineHeaders({ 'content-type': 'application/json', accept: streamed ? 'application/x-ndjson' : 'application/json' }), body: JSON.stringify(input) });
  if (!response.ok) { const e = await upstreamByok(response); if (e) throw e; return { offers: [] }; }
  if (!streamed || !response.headers.get('content-type')?.includes('application/x-ndjson')) return response.json();
  const all = []; let buffer = '';
  let failed = '';
  const line = l => { if (!l.trim()) return; let ev; try { ev = JSON.parse(l); } catch { return; } if (Array.isArray(ev?.offers)) { all.push(...ev.offers); onOffers(ev.offers); } else if (byokCodeOf({ code: ev?.error })) failed = ev.error; };
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk; if (buffer.length > 2_000_000) break;
    const lines = buffer.split('\n'); buffer = lines.pop() || ''; lines.forEach(line);
  }
  line(buffer);
  if (failed && !all.length) throw byokError(failed);
  return { offers: all };
}
/** Without a segmenter (agentOrigin ''): the box the app would draw itself — around the tapped point (28 % × 24 % of the frame),
 *  the drawn stroke's bounds, or the given selection — so a tap or a stroke still scans. */
export function boxSegment(input) {
  const c=v=>Math.max(0,Math.min(1,Number(v)||0)), pts=Array.isArray(input?.stroke)?input.stroke.filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)).slice(0,500):[];
  let x,y,w,h;
  if(pts.length>=2){const xs=pts.map(p=>c(p.x)),ys=pts.map(p=>c(p.y));x=Math.min(...xs);y=Math.min(...ys);w=Math.max(.08,Math.max(...xs)-x);h=Math.max(.08,Math.max(...ys)-y)}
  else if(input?.selection&&Number.isFinite(input.selection.width)){x=c(input.selection.x);y=c(input.selection.y);w=Math.max(.08,c(input.selection.width));h=Math.max(.08,c(input.selection.height))}
  else{const p=input?.point||{x:.5,y:.5};w=.28;h=.24;x=c(p.x)-w/2;y=c(p.y)-h/2}
  w=Math.min(w,.96);h=Math.min(h,.96);x=Math.max(.02,Math.min(x,.98-w));y=Math.max(.02,Math.min(y,.98-h));
  const r=n=>Math.round(n*1e4)/1e4,sel={x:r(x),y:r(y),width:r(w),height:r(h)};sel.polygon=[{x:sel.x,y:sel.y},{x:r(x+w),y:sel.y},{x:r(x+w),y:r(y+h)},{x:sel.x,y:r(y+h)}];
  return {selections:[sel],selection:sel,model:'box'};
}
/** lensImageHost: where a photo gets a short-lived public URL for Google Lens (server/lens-image.mjs) — off by default (the engine
 *  uploads the photo to SerpApi instead); LENS_PUBLIC_BASE turns the in-memory host on. */
/** experiment: the demand experiment's gate (server/experiment.mjs; off unless HOWMUCH_EXPERIMENT=on); waitlist: its store. */
export function gateway({phoneOrigin, publicHost, research=researchAgent, decide=decideAgent, observe=observeAgent, sellers=sellersAgent, agentOrigin='http://127.0.0.1:8791', auth=createAuth(), lensImageHost=noLensImageHost, experiment=createExperiment(), waitlist=createWaitlist()}={}) {
  const pairing=pairingStore(Date.now,{file:process.env.HOWMUCH_PAIRING_FILE||resolve('.howmuch','pairing.json')}), jobs=jobStore(), star=githubStar(), gh=ghLocal(), budget=new Map(), observeMon=createObserveMonitor(); let active=0,asking=0;
  // Searches and questions running at once on this server, counted apart so searches never block a question (HOWMUCH_MAX_RESEARCH / _MAX_DECIDE).
  const cap=(name,d)=>{const n=Number(process.env[name]);return Number.isFinite(n)&&n>0?n:d};
  const tracks=new Map(), exchangeFails=new Map(), segFlight=new Map();
  const locked=ip=>{const v=exchangeFails.get(ip);return !!v&&v.until>Date.now()&&v.n>=8};
  const failed=ip=>{const t=Date.now();for(const [k,v] of exchangeFails)if(v.until<=t)exchangeFails.delete(k);const v=exchangeFails.get(ip)||{n:0,until:t+300000};v.n++;if(v.n>=8)v.until=t+300000;exchangeFails.set(ip,v)};
  function trackRate(owner) {
    const t=Date.now(); for(const [id,v] of tracks) if(v.at<=t-2000) tracks.delete(id);
    const v=tracks.get(owner)||{at:t,n:0}; tracks.set(owner,v); if(t-v.at>1000){v.at=t;v.n=0} return ++v.n<=40;
  }
  const trial=trialBudget();
  function rate(owner,max=30) {
    const t=Date.now(); for(const [id,v] of budget) if(v.until<=t) budget.delete(id);
    const v=budget.get(owner)||{until:t+60000,n:0}; budget.set(owner,v); return ++v.n<=max;
  }
  async function run(input0, disconnect, onPhase) {
    if(active>=cap('HOWMUCH_MAX_RESEARCH',24)) throw Object.assign(Error(),{status:429}); active++;
    let pub=null;
    try {
      // A public URL for Lens only from this server's own host (a client never names one); gone when the research is done.
      // The product photo only (the Lens copy, the cut-out or the label close-up), never the whole frame.
      const {lensImageUrl:_ignored,...input}=input0||{};
      if(lensImageHost.enabled)pub=[lensDataUrlOf(input.lensDataUrl),input.cutoutDataUrl||input.cutout,input.labelDataUrl].reduce((p,u)=>p||(typeof u==='string'?lensImageHost.publish(u):null),null);   // the first that fits
      const limit=AbortSignal.timeout(timeout()); return await research(pub?{...input,lensImageUrl:pub.url}:input,disconnect?AbortSignal.any([limit,disconnect]):limit,onPhase);
    } finally { active--; try{pub?.release()}catch{} }
  }
  async function runDecide(input, disconnect, onPhase) {
    if(asking>=cap('HOWMUCH_MAX_DECIDE',16)) throw Object.assign(Error(),{status:429}); asking++;
    try { const limit=AbortSignal.timeout(Math.min(60000,timeout())); return await decide(input,disconnect?AbortSignal.any([limit,disconnect]):limit,onPhase); } finally { asking--; }
  }
  const api = (isPhone,isPublic=false) => (req,res) => requestDevice.run({device:deviceOf(req),keys:''}, async () => {
    const disconnect=new AbortController();
    let ticket=null,extraDone=null;   // an experiment scan reserved for this request: settled once (counted, or given back) — see the finally below; a question's cost reservation
    res.once('close',()=>{if(!res.writableEnded)disconnect.abort()});
    try {
      const route=new URL(req.url,'http://localhost').pathname;
      const host=req.headers.host||'', origin=req.headers.origin;
      if (isPublic ? host!==publicHost : isPhone ? host!==new URL(phoneOrigin).host : !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return json(res,403,{error:'invalid_host'});
      if (lensImageHost.serve(req,res,route)) return;   // GET /api/lens-image/<token>.jpg: Google's fetcher, no cookie, no origin
      if (route==='/privacy'||route==='/terms') { if(serveLegal(req,res))return; return json(res,405,{error:'method_not_allowed'}); }
      // The providers send the browser back to the callback from their own site (Apple posts a form): no same-origin check there.
      const authCallback=/^\/api\/auth\/[a-z]+\/callback$/.test(route);
      if (!authCallback && ((origin && origin !== (isPublic ? 'https://'+publicHost : isPhone ? phoneOrigin : 'http://'+host)) || req.headers['sec-fetch-site']==='cross-site')) return json(res,403,{error:'cross_origin'});
      if (route.startsWith('/api/auth/')||route==='/api/profile'||route==='/api/account') {   // optional login (server/auth.mjs)
        if(!rate('auth-'+String(req.headers['cf-connecting-ip']||req.socket.remoteAddress),40)) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
        if(await auth.handle(req,res,{route,origin:isPublic?'https://'+publicHost:isPhone?phoneOrigin:'http://'+host}))return;
      }
      if (route==='/v1/pairing/sessions' && req.method==='POST' && !isPhone && !isPublic) {
        if(!phoneOrigin) return json(res,503,{error:'phone_https_not_configured'});
        await readBody(req,1024); const {sessionId,token,expiresAt}=pairing.create();
        return json(res,201,{sessionId,expiresAt,url:phoneOrigin+'/#pair='+sessionId+'.'+token});
      }
      if (route==='/v1/pairing/exchange' && req.method==='POST' && isPhone) {
        const ip=req.socket.remoteAddress||''; if(locked(ip)) return json(res,429,{error:'too_many_attempts'},{'retry-after':'300'});
        const body=await readBody(req,2048), c=pairing.exchange(body?.sessionId,body?.token);
        if(!c){failed(ip);return json(res,401,{error:'invalid_or_expired'});}
        return json(res,200,{expiresAt:c.expiresAt},{'set-cookie':'__Host-howmuch='+c.id+'.'+c.clientToken+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=604800'});
      }
      const [sid,token]=(req.headers.cookie?.match(/(?:^|;\s*)__Host-howmuch=([^;]+)/)?.[1]||'').split('.');
      let owner=isPhone?sid:'desktop';
      if(isPublic){   // anonymous visitors: one random id per browser, rate limited per id and per client address (Cloudflare sets the header; this port only listens on loopback)
        const known=req.headers.cookie?.match(/(?:^|;\s*)howmuch_visitor=([\w-]{16,40})/)?.[1], vid=known||randomUUID();
        if(!known)res.setHeader('set-cookie','howmuch_visitor='+vid+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000');
        owner='v-'+vid; const addr=String(req.headers['cf-connecting-ip']||req.socket.remoteAddress);
        if(req.method==='POST'&&['/api/research','/api/jobs','/api/decide','/api/observe','/api/sellers','/api/byok/check','/api/waitlist','/api/experiment/verify'].includes(route)&&!rate('ip-'+addr,cap('HOWMUCH_RATE_PER_MIN',60))) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
      }
      const addr=String((isPublic&&req.headers['cf-connecting-ip'])||req.socket.remoteAddress||'');
      // The demand experiment (server/experiment.mjs): the signed device cookie, set on the first request that needs it.
      let expDev=null;const expDevice=()=>{if(!expDev){expDev=experiment.device(req);addCookie(res,expDev.cookie)}return expDev.id};
      if(route==='/api/experiment'&&req.method==='GET'){
        if(!isPublic||!experiment.enabled())return json(res,200,{on:false});
        return json(res,200,experiment.status(expDevice(),networkKey(addr),{early:fromStoreApp(req)}));
      }
      if(route==='/api/experiment/stats'&&req.method==='GET'){   // the operator only (HOWMUCH_OPS_TOKEN); never the visitors' ids
        if(!opsTokenOk(req.headers['x-howmuch-ops']))return json(res,404,{error:'not_found'});
        return json(res,200,experiment.stats());
      }
      if(route==='/api/experiment/verify'&&req.method==='POST'){   // Cloudflare Turnstile, once per device before its first scan
        if(!isPublic||!experiment.enabled())return json(res,404,{error:'not_found'});
        if(!rate('ts-'+networkKey(addr),10))return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
        const body=await readBody(req,4096);
        return (await experiment.verify(expDevice(),body?.token,addr))?json(res,200,{ok:true}):json(res,403,{error:'verify_failed'});
      }
      // The waitlist (server/waitlist.mjs): email + consent, stored in this server's own file only; nothing of it is logged.
      if(route==='/api/waitlist'&&req.method==='POST'){
        if(!waitlist.allowed('ip-'+networkKey(addr)))return json(res,429,{error:'rate_limited'},{'retry-after':'3600'});
        const out=waitlist.add(await readBody(req,2048));
        if(!out.ok)return json(res,400,{error:out.error});
        await waitlist.saved?.();   // a remote copy (Cloud Run: the bucket) before saying it is stored
        return json(res,200,{ok:true});
      }
      if(isPhone && !pairing.valid(sid,token)) return json(res,401,{error:'pairing_required'});
      if (req.method==='DELETE' && /^\/v1\/pairing\/sessions\/[\w-]+$/.test(route)) {
        const target=route.split('/').at(-1); if(isPhone && target!==sid) return json(res,403,{error:'forbidden'}); pairing.revoke(target);return json(res,200,{revoked:true});
      }
      if (req.method==='GET' && /^\/api\/jobs\/[\w-]+(?:\/events)?$/.test(route)) {
        const job=jobs.get(route.split('/')[3],owner); if(!job)return json(res,404,{error:'job_not_found'});
        if(!route.endsWith('/events'))return json(res,200,job.events.at(-1));
        const after=Number(req.headers['last-event-id'])||0;
        res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','x-accel-buffering':'no'});
        const send=e=>{ if(e.sequence>after)res.write('id: '+e.sequence+'\ndata: '+JSON.stringify(e)+'\n\n'); if(['failed','completed'].includes(e.status))res.end(); };
        for(const e of job.events)send(e); if(res.writableEnded)return;
        job.listeners.add(send); const timer=setInterval(()=>res.write(': keepalive\n\n'),15000);
        res.on('close',()=>{clearInterval(timer);job.listeners.delete(send)}); return;
      }
      // Star with the GitHub CLI signed in on this machine: local servers only, fixed repo, and only after the user's approval.
      // Localhost-only live background observation monitor (never exposed on phone/public hosts).
      if(!isPhone && !isPublic && localHost(host)) {
        if(req.method==='GET' && route==='/monitor') { res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); res.end(MONITOR_HTML); return; }
        if(req.method==='GET' && route==='/api/observe/debug') return json(res,200,observeMon.snapshot());
        if(req.method==='POST' && route==='/api/observe/clear') { observeMon.clear(); return json(res,200,{cleared:true}); }
      }
      // Opt-in: a phone shares its background memory so the owner can watch it on /monitor (localhost only).
      if(req.method==='POST' && route==='/api/memory/sync'){
        if(!rate('mem-'+owner,40)) return json(res,429,{error:'rate_limited'},{'retry-after':'30'});
        const body=await readBody(req,900*1024); return json(res,200,observeMon.syncDevice(owner,body));
      }
      if(route==='/api/image-search/status'&&req.method==='GET')return json(res,200,{available:imageSearchAvailable()});
      if(['/api/github/star/status','/api/github/star/local','/api/github/star/login'].includes(route)){
        if(!localHost(host)) return json(res,404,{error:'not_found'});
        if(!rate(owner)) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
        if(req.method==='GET' && route.endsWith('/status')) return json(res,200,{...gh.status(),oauth:star.configured()});
        if(req.method==='POST' && route.endsWith('/local')){ if((await readBody(req,1024))?.confirm!==true) return json(res,400,{error:'confirmation_required'}); const o=gh.star(); return json(res,o.status,o.body); }
        if(req.method==='POST' && route.endsWith('/login')){ const o=await gh.startLogin(); return json(res,o.status,o.body); }
        return json(res,405,{error:'method_not_allowed'});
      }
      if(req.method==='POST' && route.startsWith('/api/github/star/')){
        if(isPublic) return json(res,404,{error:'not_found'});
        if(!rate(owner)) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
        const out=route==='/api/github/star/start'?await star.start():route==='/api/github/star/poll'?await star.poll((await readBody(req,1024))?.pollId):null;
        if(!out) return json(res,404,{error:'not_found'});
        return json(res,out.status,out.body);
      }
      // Exchange rates for showing prices in the shopper's home currency (ECB daily table, cached an hour). The app converts in
      // code with these numbers; a language model never does the arithmetic.
      if(req.method==='GET' && route==='/api/fx'){
        try { const fx=await ecbRates(); return json(res,200,{rates:fx.rates,date:fx.date,source:fx.url},{'cache-control':'public, max-age=1800'}); }
        catch { return json(res,503,{error:'exchange_rate_unavailable'}); }
      }
      // BYOK (src/lib/byok-core.js): whether this server needs the shopper's own keys, and the key check behind "확인" (cheap
      // calls to the shopper's provider / SerpApi; the keys are used for that call only and never stored, logged or echoed).
      if(req.method==='GET' && route==='/api/byok/status') return json(res,200,{required:process.env.HOWMUCH_BYOK==='required'&&!(isPublic&&experiment.enabled()),customBase:process.env.HOWMUCH_BYOK_CUSTOM_BASE==='1'});   // during the experiment keys are optional (its gate decides)
      if(req.method==='POST' && route==='/api/byok/check'){
        if(!rate('byok-'+owner,10)) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
        const p=parseByok((await readBody(req,4096))?.byok,{allowCustom:process.env.HOWMUCH_BYOK_CUSTOM_BASE==='1'});
        if(!p.ok||!p.byok) return json(res,400,{error:'invalid_byok'});
        return json(res,200,await checkKeys(p.byok,{signal:AbortSignal.any([disconnect.signal,AbortSignal.timeout(30000)])}));
      }
      if(req.method!=='POST' || !['/api/research','/api/jobs','/api/decide','/api/observe','/api/sellers','/agent/segment','/agent/track'].includes(route))return json(res,404,{error:'not_found'});
      if(route==='/agent/track'){
        // Live tracking sends many small frames per second: its own limit (frames/second per owner), not the 30/min of research.
        if(!trackRate(owner))return json(res,429,{error:'rate_limited'});
        const input=await readBody(req);
        if(!agentOrigin)return json(res,200,{track:{ok:false,reason:'unavailable'}});   // no segmenter here (Cloud Run): the app keeps its own tracking
        const r=await fetch(agentOrigin+'/agent/track',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.any([disconnect.signal,AbortSignal.timeout(15000)]),body:JSON.stringify(input)});
        if(!r.ok)return json(res,r.status>=400&&r.status<600?r.status:502,{error:'upstream_unavailable'});
        return json(res,200,await r.json());
      }
      if(!rate(owner,route==='/agent/segment'?90:30)) return json(res,429,{error:'rate_limited'},{'retry-after':'60'});
      let input=await readBody(req);
      if(route.startsWith('/api/')){   // the model routes: the shopper's keys, checked; only the clean copy goes on to the engine
        const p=parseByok(input?.byok,{allowCustom:process.env.HOWMUCH_BYOK_CUSTOM_BASE==='1'});
        if(!p.ok) return json(res,400,{error:'invalid_byok'});
        if(input&&typeof input==='object'){const {byok:_raw,...rest}=input;input=p.byok?{...rest,byok:p.byok}:rest}
        const ownKey=hasModelKey(p.byok);requestDevice.getStore().keys=ownKey?'byok':'server';
        if(isPublic&&!ownKey&&experiment.enabled()){
          // The demand experiment: keyless visitors scan on the server's keys within its limits. Requests with the shopper's own
          // key never get here. Only the app's own pages may spend it (a POST from them always carries Origin).
          if(origin!=='https://'+publicHost&&req.headers['sec-fetch-site']!=='same-origin')return json(res,403,{error:'cross_origin'});
          const limited=g=>json(res,429,{error:'experiment_limit',kind:g.kind,resetAt:g.resetAt||null},{...(g.resetAt?{'retry-after':String(Math.max(60,Math.round((Date.parse(g.resetAt)-Date.now())/1000)))}:{})});
          const dev=expDevice(),netKey=networkKey(addr);
          if(SCAN_ROUTES.has(route)){const g=experiment.take(dev,netKey,{early:fromStoreApp(req)});if(!g.ok)return g.verify?json(res,403,{error:'experiment_verify'}):limited(g);ticket=g.ticket}
          else if(route==='/api/observe'&&!['label','ingredients','shelf'].includes(input?.mode))return json(res,200,{aisle:'',items:[],observedAt:new Date().toISOString()});   // background memory: never on the server's keys
          else if(EXTRA_ROUTES.has(route)){const g=experiment.extra(dev,netKey,{early:fromStoreApp(req),read:route==='/api/observe'});if(!g.ok)return g.verify?json(res,403,{error:'experiment_verify'}):limited(g);extraDone=g.done}
        }
        else if(process.env.HOWMUCH_BYOK==='required'&&!ownKey) return json(res,401,{error:'byok_required'});
        // Open trial (the hosted demo, a few days): searches on the server's keys, within a per-address and a whole-day budget.
        // Over the budget or after HOWMUCH_TRIAL_UNTIL the answer is byok_required — the app then asks for the shopper's own keys.
        else if(isPublic&&!ownKey&&TRIAL_ROUTES.has(route)){const why=trial.take(String(req.headers['cf-connecting-ip']||req.socket.remoteAddress));if(why)return json(res,401,{error:'byok_required',reason:why})}
      }
      // One experiment scan at a time per device (two more may wait); a reserved scan is counted only when it answered.
      const dev0=ticket?.device;
      const oneAtATime=async fn=>{if(!dev0)return fn();const release=await experiment.lock(dev0);try{if(disconnect.signal.aborted)throw Object.assign(Error('gone'),{gone:true});return await fn()}finally{release()}};   // left while queued: never ran, given back
      const settle=counted=>{if(ticket){ticket.settle(counted);ticket=null}};
      const settleNever=()=>{if(ticket){ticket.settle(false,{neverRan:true});ticket=null}};   // refused or left while waiting: never ran, always given back
      if(route==='/agent/segment') {
        if(!imageValid(input?.imageDataUrl||input?.image))return json(res,400,{error:'invalid_image'});
        if(!agentOrigin)return json(res,200,boxSegment(input));   // no segmenter here (Cloud Run): a plain box around the tap / the drawn stroke
        if((segFlight.get(owner)||0)>=2)return json(res,429,{error:'busy'},{'retry-after':'2'});   // one visitor cannot fill the shared segmenter's queue
        segFlight.set(owner,(segFlight.get(owner)||0)+1); res.once('close',()=>{const n=(segFlight.get(owner)||1)-1;n?segFlight.set(owner,n):segFlight.delete(owner)});
        const r=await fetch(agentOrigin+'/agent/segment',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.any([disconnect.signal,AbortSignal.timeout(timeout())]),body:JSON.stringify(input)});
        if(!r.ok)return json(res,r.status>=400&&r.status<600?r.status:502,{error:'upstream_unavailable'});
        return json(res,200,await r.json());
      }
      if(route==='/api/sellers') {
        const uo=unitOptsFrom(input), ask=sellersAsk(input,uo), limit=AbortSignal.any([AbortSignal.timeout(60000),disconnect.signal]);
        if(!ask)return json(res,400,{error:'invalid_input'});
        // Streamed (accept: application/x-ndjson, or {"stream":true}): one {"offers":[…]} line per batch as the engine finds them,
        // then {"done":true}; the app shows the first shops without waiting for the slower search. Otherwise one JSON answer (MCP, older apps).
        if(req.headers.accept?.includes('application/x-ndjson')||input?.stream===true){
          res.writeHead(200,{'content-type':'application/x-ndjson','cache-control':'no-cache, no-store, no-transform','x-content-type-options':'nosniff','x-accel-buffering':'no'});
          const emit=event=>{if(!res.writableEnded&&!res.destroyed)res.write(JSON.stringify(event)+'\n')}; let n=0;
          // One row per page: a repeat (also within one batch) uses no slot; ids follow the rows sent.
          const batch=list=>{n=sellersBatch(list)}, sellersBatch=sellerBatches(uo.currency,clean=>emit({offers:clean}));
          let gone=false;try{await oneAtATime(async()=>{const out=await sellers(ask,limit,batch);batch(out?.offers)})}catch(e){gone=Boolean(e?.gone);const c=byokCodeOf(e);if(c&&!n)emit({error:c})}
          settle(n>0||(disconnect.signal.aborted&&!gone));   // a seller list counts once it found shops (or the shopper left while it ran)
          emit({done:true});if(!res.destroyed)res.end();return;
        }
        const out=await oneAtATime(()=>sellers(ask,limit)).catch(e=>{if(byokCodeOf(e))throw e;return {offers:[]}});
        const offers=sanitizeSellerOffers(out?.offers,uo.currency);settle(offers.length>0);
        return json(res,200,{offers});
      }
      if(route==='/api/observe') {
        if(!isValidObserveInput(input))return json(res,400,{error:'invalid_image'});
        const t0=Date.now(), limit=AbortSignal.timeout(input?.mode==='shelf'?22000:16000);   // a dense shelf takes ~20 s; the engine keeps what is read by then
        const out=await observe(input,AbortSignal.any([limit,disconnect.signal]));
        observeMon.record(input?.mode||'background', out, Date.now()-t0);
        return json(res,200,out);
      }
      if(route==='/api/decide') {
        if(!isValidDecideInput(input))return json(res,400,{error:'frame_or_compare_required'});
        const streamed = req.headers.accept?.includes('application/x-ndjson');
        if(streamed) {
          res.writeHead(200, {'content-type':'application/x-ndjson','cache-control':'no-store','x-content-type-options':'nosniff','x-accel-buffering':'no'});
          const emit = event => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(event)+'\n'); };
          emit({phase:'scanning'});
          try { const result=await runDecide(input,disconnect.signal,emit); emit({result}); } catch(e) { emit({error:byokCodeOf(e)||(e?.status===429?'busy':'decide_failed')}); } finally { if(!res.destroyed)res.end(); }
          return;
        }
        return json(res,200,await runDecide(input,disconnect.signal));
      }
      if(!isValidResearchInput(input))return json(res,400,{error:'image_and_selection_required'});
      if(route==='/api/jobs') {
        const activity=[],live={};   // a phone polls and sees only the newest event, so every event carries everything known so far
        const tk=ticket;ticket=null;   // the job settles its own scan when it ends
        const id=jobs.start(owner,progress=>oneAtATime(()=>run(input,undefined,e=>{
          if(e?.candidate)live.candidate=e.candidate; if(e?.step)activity.push(e.step); if(e?.phase==='preliminary')live.preliminary={price:e.price,count:e.count,currency:e.currency||'KRW'}; if(e?.phase==='reused'&&e.result)live.reused=e.result; if(e?.phase==='tags')live.tags=e;
          if(e?.candidate||e?.step||e?.phase==='preliminary'||e?.phase==='reused'||e?.phase==='tags')progress({...live,activity:activity.slice(-8)});
        })).then(r=>{tk?.settle(researchCounts(r));return r},e=>{tk?.settle(false,{neverRan:e?.status===429||Boolean(e?.gone)});throw e})); if(!id){tk?.settle(false);return json(res,429,{error:'job_capacity'})}
        return json(res,202,{jobId:id,events:'/api/jobs/'+id+'/events',status:'/api/jobs/'+id});
      }
      const streamed = req.headers.accept?.includes('application/x-ndjson');
      if (streamed) {
        res.writeHead(200, {'content-type':'application/x-ndjson','cache-control':'no-store','x-content-type-options':'nosniff','x-accel-buffering':'no'});
        const emit = event => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(event)+'\n'); };
        emit({phase:'identifying'});
        try { const result=await oneAtATime(()=>run(input,disconnect.signal,emit)); settle(researchCounts(result)); emit({result}); } catch(e) { if(e?.status===429||e?.gone)settleNever();else settle(disconnect.signal.aborted); emit({error:byokCodeOf(e)||(e?.status===429?'busy':'research_failed')}); } finally { if(!res.destroyed)res.end(); }
        return;
      }
      const result=await oneAtATime(()=>run(input,disconnect.signal));settle(researchCounts(result));
      return json(res,200,result);
    } catch(e){if(ticket){if(e?.status===429||e?.gone)ticket.settle(false,{neverRan:true});else ticket.settle(disconnect.signal.aborted);ticket=null}if(byokCodeOf(e))return json(res,401,{error:byokCodeOf(e)});return json(res,e?.status||502,{error:({400:'malformed_json',413:'payload_too_large',415:'json_required',503:'agent_unavailable',429:'busy'})[e?.status]||'upstream_unavailable'});}
    finally{if(ticket){ticket.settle(false);ticket=null}extraDone?.()}   // reserved but never run (bad input, the device's queue full): given back
  });
  return {host:api(false),phone:api(true),public:api(false,true)};
}
// Dogfooding: a branch build served under /preview/ (built with --base /preview/, synced to dist-preview/) next to the live app.
const APP_ONLY_HTML=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>HowMuch</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f1a;color:#f2f3f8;font:16px/1.5 -apple-system,system-ui,sans-serif}main{max-width:420px;padding:32px;text-align:center}h1{font-size:28px;margin:0 0 12px}p{margin:6px 0;color:#b8bccc}</style></head>
<body><main><h1>HowMuch</h1><p>HowMuch는 이제 iPhone · Android 앱에서만 쓸 수 있어요.</p><p>HowMuch now works only in the iPhone and Android apps.</p></main></body></html>`;
export async function serveDist(req,res,path){
  if(path==='/preview'||path.startsWith('/preview/')){
   const p=path.replace(/^\/preview/,'')||'/',asset=p==='/'?'index.html':/^\/(assets\/[\w.-]+\.(js|css|svg|png|webp|woff2)|manifest\.webmanifest|apple-touch-icon\.png|favicon\.png|icon-[\w-]+\.png)$/.test(p)?p.slice(1):null;
   if(!asset||req.method!=='GET')return json(res,404,{error:'not_found'});
   try{const bytes=await readFile(resolve('dist-preview',asset));res.writeHead(200,{'content-type':({html:'text/html',webmanifest:'application/manifest+json',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',webp:'image/webp',woff2:'font/woff2'})[asset.split('.').pop()]||'application/octet-stream','cache-control':asset==='index.html'?'no-cache':'public, max-age=31536000, immutable'});return res.end(bytes)}catch{return json(res,404,{error:'no_preview'})}
  }
  const asset=path==='/'?'index.html':path==='/manifest.webmanifest'?'manifest.webmanifest':/^\/(apple-touch-icon|favicon|icon-[\w-]+)\.png$/.test(path)?path.slice(1):/^\/assets\/[\w.-]+\.(js|css|svg|png|webp|woff2)$/.test(path)?path.slice(1):null;
  if(!asset || req.method!=='GET')return json(res,404,{error:'not_found'});
  try { const bytes=await readFile(resolve('dist',asset)); res.writeHead(200,{'content-type':({html:'text/html',webmanifest:'application/manifest+json',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',webp:'image/webp',woff2:'font/woff2'})[asset.split('.').at(-1)],...pageHeaders()});res.end(bytes); }catch{return json(res,404,{error:'build_required'});}
}
// Open trial budget (env, all optional): HOWMUCH_TRIAL_UNTIL (ISO time; after it, server keys are not used for searches),
// HOWMUCH_TRIAL_PER_ADDRESS (searches per address per UTC day, default 15), HOWMUCH_TRIAL_DAILY (all addresses, default 500).
// Only searches count (a scan's research, a seller list); requests with the shopper's own keys never do. In memory: a restart resets it.
export const TRIAL_ROUTES = new Set(['/api/research', '/api/jobs', '/api/sellers']);
export function trialBudget(env = process.env, now = () => Date.now()) {
  const until = Date.parse(env.HOWMUCH_TRIAL_UNTIL || ''), perAddress = Number(env.HOWMUCH_TRIAL_PER_ADDRESS) || 15, daily = Number(env.HOWMUCH_TRIAL_DAILY) || 500;
  let day = '', total = 0, byAddress = new Map();
  return {
    take(address) {
      const t = now();
      if (Number.isFinite(until) && t > until) return 'trial_over';
      const d = new Date(t).toISOString().slice(0, 10); if (d !== day) { day = d; total = 0; byAddress = new Map(); }
      const a = String(address || 'unknown'), n = byAddress.get(a) || 0;
      if (n >= perAddress) return 'address_limit';
      if (total >= daily) return 'daily_limit';
      byAddress.set(a, n + 1); total++; return '';
    },
    stats: () => ({ day, total, addresses: byAddress.size })
  };
}
/** The public demo's handler (behind the Cloudflare tunnel). The app-only gate keeps browsers off the API — but not off the Lens
 *  photo (Google's fetcher is no app) or the legal pages. */
// The store apps (iOS / Android shells) add "HowMuchApp" to their user agent: their testers and app review may start before the public
// launch time. Easy to imitate, so it only lifts the start time; every other limit (device, address, day, dollars) still applies.
export const fromStoreApp = req => /\bHowMuchApp\b/.test(String(req.headers['user-agent'] || ''));
// Security headers on the public site (Cloud Run / the hosted demo). The camera, microphone and location stay usable by the page itself.
export const SECURITY_HEADERS = [
  ['strict-transport-security', 'max-age=31536000; includeSubDomains'],
  ['x-frame-options', 'DENY'],
  ['content-security-policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['permissions-policy', 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()'],
  ['cross-origin-opener-policy', 'same-origin'],
  ['x-content-type-options', 'nosniff'],
];
export function publicHandler({api,publicHost,lensImageHost=noLensImageHost,appOnly=true,fromApp=()=>false}){
  return (req,res)=>{const path=req.url.split('?')[0];
   for(const [k,v] of SECURITY_HEADERS)res.setHeader(k,v);   // every public answer: HTTPS only, never framed, no referrer leaks, device features only for this page
   if(lensImageHost.serve(req,res,path))return;   // the photo for Google Lens (optional, LENS_PUBLIC_BASE); also under /preview
   if(serveLegal(req,res))return;   // /privacy, /terms: for everyone (store listings link to them)
   if(appOnly&&!fromApp(req)){
    if(browserAuthRoute(path))return api.public(req,res);   // the login round trip runs in the system browser (no app user agent)
    if(path.startsWith('/api/')||path.startsWith('/v1/')||path.startsWith('/agent/'))return json(res,403,{error:'app_only'});
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex'});return res.end(APP_ONLY_HTML);
   }
   if(path.startsWith('/api/')||path.startsWith('/v1/')||path.startsWith('/agent/'))return api.public(req,res); if((req.headers.host||'')!==publicHost)return json(res,403,{error:'invalid_host'}); return serveDist(req,res,path)};
}
export async function start() {
  const port=Number(process.env.PORT||8787), origin=process.env.HOWMUCH_PHONE_ORIGIN, publicHost=process.env.HOWMUCH_PUBLIC_HOST;
  const auth=createAuth(), lensImageHost=lensImageHostFromEnv();
  const api=gateway({phoneOrigin:origin,publicHost,agentOrigin:process.env.AGENT_SEGMENT_ORIGIN||'http://127.0.0.1:'+(process.env.AGENT_PORT||8791),auth,lensImageHost});
  auth.startRevocationJob();   // Apple revocations that failed at account deletion: now and every hour (no-op without Apple keys + HOWMUCH_AUTH_SECRET)
  const local=http.createServer(api.host);local.listen(port,'127.0.0.1',()=>console.log('HowMuch API: http://127.0.0.1:'+port));
  // Public demo behind a Cloudflare Tunnel: loopback only; the tunnel terminates TLS for HOWMUCH_PUBLIC_HOST.
  // The public web address is app-only: the iPhone / Android apps (user agent "HowMuchApp", or the native apps' client header)
  // get the app and its API; a plain browser gets a short "use the app" page and no API (nobody can run the product — or our
  // hosted model budget — from a browser). HOWMUCH_APP_ONLY=0 turns this off; HOWMUCH_OPS_TOKEN lets the operator test.
  // Not real security (a user agent can be faked): it stops casual use; device attestation is the follow-up.
  // The demand experiment (HOWMUCH_EXPERIMENT=on) is for everyone with a phone browser: the web is open unless HOWMUCH_APP_ONLY=1.
  const appOnly=process.env.HOWMUCH_APP_ONLY?process.env.HOWMUCH_APP_ONLY!=='0':process.env.HOWMUCH_EXPERIMENT!=='on';
  const fromApp=req=>/HowMuchApp/.test(req.headers['user-agent']||'')||req.headers['x-howmuch-client']==='app'||opsTokenOk(req.headers['x-howmuch-ops']);   // constant-time
  if(publicHost)http.createServer(publicHandler({api,publicHost,lensImageHost,appOnly,fromApp}))
    .listen(Number(process.env.HOWMUCH_PUBLIC_PORT||8788),'127.0.0.1',()=>console.log('HowMuch public: https://'+publicHost));
  if(!origin)return;
  const url=new URL(origin);
  const server=https.createServer({cert:await readFile(process.env.HOWMUCH_TLS_CERT),key:await readFile(process.env.HOWMUCH_TLS_KEY)},async(req,res)=>{
    if(!privateAddress(req.socket.remoteAddress)){req.socket.destroy();return}   // a port-forward or tunnel from the public internet is dropped
    const path=req.url.split('?')[0]; if(path.startsWith('/api/')||path.startsWith('/v1/')||path.startsWith('/agent/'))return api.phone(req,res);
    if(serveLegal(req,res))return;
    return serveDist(req,res,path);   // same assets as the public demo, incl. PWA manifest + icon
  });server.listen(Number(url.port)||443,url.hostname,()=>console.log('HowMuch phone: '+origin));
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await start();
