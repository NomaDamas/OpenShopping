// HowMuch research/segmentation service. Research is agent-only (see agent-research.mjs); there is no crawler,
// browser, or search-engine scraping here. Segmentation (SAM) is separate and lives in segment.mjs.
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { agentResearch } from './agent-research.mjs';
import { defaultDecide, defaultObserve } from './decide.mjs';
import { fileTelemetry, summarizeMetric } from './core-interfaces.mjs';
import { byokCodeOf } from '../src/lib/byok-core.js';

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.AGENT_EXTRA_HOST)createAgentServer(undefined,{routes:'segment,track'}).listen(Number(process.env.AGENT_PORT||8791),process.env.AGENT_EXTRA_HOST,()=>console.log('HowMuch agent also on '+process.env.AGENT_EXTRA_HOST));   // e.g. a Tailscale address, so another machine can use this one's segmenter
  // The engine (engine/: Lens, fast lane, verify tier, sellers, decide, observe, 6 h product cache) runs in this process;
  // HOWMUCH_ENGINE=core keeps only the core's own agents (server/agent-research.mjs, decide.mjs).
  {const {compatFetch}=await import('../engine/platform/provider-compat.mjs');globalThis.fetch=compatFetch(globalThis.fetch);}   // xAI refuses OpenAI-only options (self-host with an xAI key)
  const server=process.env.HOWMUCH_ENGINE==='core'?createAgentServer():await (await import('../engine/agent/server.mjs')).createLocalAgent({createAgentServer});
  server.listen(Number(process.env.AGENT_PORT||8791),process.env.AGENT_HOST||'127.0.0.1',()=>{console.log('HowMuch local research agent ready ('+(process.env.HOWMUCH_ENGINE==='core'?'core agents':'engine')+')');if(process.env.HOWMUCH_TRACK_WARM!=='off')import('./segment.mjs').then(m=>m.warmTracker()).catch(()=>{});});
}
// An error is answered and recorded only as a short code: a message could quote a request's key (src/lib/byok-core.js).
export const errorCode=e=>/^[a-z0-9_]{1,50}$/.test(String(e?.message||''))?e.message:'agent_failed';
export function createAgentServer(baseResearch=agentResearch,{telemetry=process.env.HOWMUCH_METRICS==='off'?null:fileTelemetry(),cache,strategy,decide=defaultDecide,observe=defaultObserve,sellers=async()=>({offers:[]}),routes:onlyRoutes}={}){
  const runResearch=(body,deps={})=>{const t=Date.now();let metric={};return baseResearch(body,{...deps,...(cache&&{cache}),...(strategy&&{strategy}),onMetric:m=>{metric=m;deps.onMetric?.(m);}}).then(r=>{telemetry?.record(summarizeMetric(metric,r,Date.now()-t));return r;},e=>{telemetry?.record({...summarizeMetric(metric,null,Date.now()-t),error:errorCode(e)});throw e;});};
  const jobs={'/agent/research':0,'/agent/decide':0,'/agent/observe':0,'/agent/segment':0,'/agent/track':0,'/agent/sellers':0};
  return http.createServer(async(req,res)=>{
    const disconnect=new AbortController();
    res.once('close',()=>{if(!res.writableEnded)disconnect.abort();});
    const send=(n,body)=>{if(res.destroyed)return;res.writeHead(n,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
    // HOWMUCH_AGENT_ROUTES=segment,track limits what this process answers (a segmenter shared over a private network never serves research).
    const routes=(onlyRoutes||process.env.HOWMUCH_AGENT_ROUTES||'research,decide,observe,segment,track,sellers').split(',').map(x=>'/agent/'+x.trim());
    if(req.method!=='POST'||!routes.includes(req.url)) return send(404,{error:'not_found'});
    if(req.headers.origin || jobs[req.url]>=(req.url==='/agent/track'?12:req.url==='/agent/segment'?12:4)) return send(req.headers.origin?403:429,{error:'agent_unavailable'});
    jobs[req.url]++;
    try {
      let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>25e6)return send(413,{error:'payload_too_large'});chunks.push(chunk);}
      let body;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{return send(400,{error:'invalid_json'});}
      if((req.url==='/agent/research'||req.url==='/agent/decide') && req.headers.accept?.includes('application/x-ndjson')){
        res.writeHead(200,{'content-type':'application/x-ndjson','cache-control':'no-store','x-accel-buffering':'no'});
        const emit=event=>{if(!res.destroyed && !res.writableEnded)res.write(JSON.stringify(event)+'\n');};
        try{
          const out=req.url==='/agent/decide'?await decide(body,{onPhase:emit,signal:disconnect.signal}):await runResearch(body,{onPhase:emit,signal:disconnect.signal});
          emit({result:out});
        }catch(e){emit({error:byokCodeOf(e)||(req.url==='/agent/decide'?'decide_unavailable':'research_unavailable')});}
        return res.end();
      }
      if(req.url==='/agent/sellers' && (req.headers.accept?.includes('application/x-ndjson')||body?.stream===true)){
        // Sellers one batch at a time, as each search agent is done: {"offers":[…]} lines, then {"done":true}. A sellers function
        // that does not stream (no onOffers) still answers: its whole list is the one batch.
        res.writeHead(200,{'content-type':'application/x-ndjson','cache-control':'no-cache, no-store, no-transform','x-accel-buffering':'no'});
        const sent=new Set(),emit=event=>{if(!res.destroyed && !res.writableEnded)res.write(JSON.stringify(event)+'\n');};
        const batch=list=>{const fresh=[];for(const o of Array.isArray(list)?list:[]){if(!o||typeof o.url!=='string')continue;const k=o.url+'|'+o.price;if(sent.has(k))continue;sent.add(k);fresh.push(o);}if(fresh.length)emit({offers:fresh});};   // also a repeat within one batch
        try{const out=await sellers(body,{signal:disconnect.signal,onOffers:batch});batch(out?.offers);emit({done:true});}catch(e){emit({error:byokCodeOf(e)||'sellers_unavailable'});}
        return res.end();
      }
      const run=req.url==='/agent/segment'?(await import('./segment.mjs')).segment:req.url==='/agent/track'?(await import('./segment.mjs')).track:req.url==='/agent/decide'?decide:req.url==='/agent/observe'?observe:req.url==='/agent/sellers'?sellers:runResearch;
      return send(200,await run(body,{signal:disconnect.signal}));
    } catch(e){if(byokCodeOf(e))return send(401,{error:byokCodeOf(e)});return send([400,413,422,429,503,504].includes(e?.status)?e.status:502,{error:errorCode(e)});} finally {jobs[req.url]--;}
  });
}
