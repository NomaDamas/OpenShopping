import {byokCodeOf} from '../src/lib/byok-core.js';
import {randomUUID} from 'node:crypto';
export function jobStore(now=Date.now){
 const jobs=new Map();function trim(){for(const [id,j] of jobs)if(j.finished && j.finished+300000<=now())jobs.delete(id)}
 return {
 start(owner,run){trim();if(jobs.size>=128)return null;const id=randomUUID(),job={owner,listeners:new Set(),events:[]};jobs.set(id,job);
 const emit=(status,extra)=>{const e={jobId:id,sequence:job.events.length+1,status,...extra};job.events.push(e);for(const fn of job.listeners)fn(e)};
 emit('queued');Promise.resolve().then(()=>{emit('running');return run(extra=>{if(!job.finished)emit('running',extra)})}).then(result=>{job.finished=now();emit('completed',{result})},e=>{const code=byokCodeOf(e);if(process.env.HOWMUCH_DEBUG)console.error('[job failed]',/^[a-z0-9_]{1,50}$/.test(String(e?.message))?e.message:'error',e?.status);job.finished=now();emit('failed',{error:code||(e?.status===429?'busy':'research_failed')})});return id;},
 get(id,owner){trim();const j=jobs.get(id);return j?.owner===owner?j:null}};
}
