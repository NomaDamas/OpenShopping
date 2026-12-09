// UTF-8 chunks may split a JSON line (or a Korean character) at any byte.
export async function readResearch(response, onPhase) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) return response.json();
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending='',result;
  const consume=line=>{
    if (!line.trim()) return;
    const event=JSON.parse(line);
    if (event.error) throw /^byok_(required|invalid|quota)$/.test(event.error) ? Object.assign(Error(event.error),{code:event.error}) : /^(busy|experiment_busy|rate_limited|job_capacity)$/.test(event.error) ? Object.assign(Error('busy'),{busy:true,code:'busy'}) : Error('가격 조사에 실패했습니다: '+String(event.error).slice(0,100));
    if (event.result && event.phase===undefined) result=event.result;   // a phase may carry an answer too (reused): never the final one
    if (event.phase==='researching' || event.phase==='identifying' || event.phase==='progress' || event.phase==='preliminary' || event.phase==='tags' || (event.phase==='reused' && event.result)) onPhase?.(event);   // tags: the shelf tags the engine read in the frame   // reused: the same product's recent verified answer, shown while it is refreshed
  };
  try {
    while(true){const next=await reader.read();if(next.done)break;
      pending+=next.value;if(pending.length>1_000_000)throw Error('가격 응답 크기 초과');
      const lines=pending.split('\n');pending=lines.pop();lines.forEach(consume);
    }
    consume(pending);if(!result)throw Error('가격 조사 연결이 중단됐습니다.');return result;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

/** Sellers (/api/sellers, asked with accept: application/x-ndjson): every {"offers":[…]} line is one batch, handed to onOffers as
 *  it arrives; {"done":true} ends it. A plain JSON answer ({"offers":[…]}, an older server) is one batch. */
export async function readSellers(response, onOffers) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson') || !response.body) {
    const d = await response.json().catch(() => null); if (Array.isArray(d?.offers) && d.offers.length) onOffers(d.offers); return;
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  const consume = line => { if (!line.trim()) return; let ev; try { ev = JSON.parse(line); } catch { return; } if (Array.isArray(ev?.offers) && ev.offers.length) onOffers(ev.offers); };
  try {
    while (true) { const next = await reader.read(); if (next.done) break;
      pending += next.value; if (pending.length > 1_000_000) break;
      const lines = pending.split('\n'); pending = lines.pop(); lines.forEach(consume);
    }
    consume(pending);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
/** The shops found so far plus a new batch: one row per page (url), the first one kept. */
export function mergeSellers(have, batch) {
  const out = Array.isArray(have) ? [...have] : [], seen = new Set(out.map(o => o?.url));
  for (const o of Array.isArray(batch) ? batch : []) if (o && typeof o.url === 'string' && !seen.has(o.url)) { seen.add(o.url); out.push(o); }
  return out;
}
