import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {gateway,sellersAgent,sanitizeSellerOffers} from './analyze.mjs';
import {createAgentServer} from './agent-runtime.mjs';
import {agentResearch} from './agent-research.mjs';
import {offerOptions} from './research-contract.mjs';
import {readSellers,mergeSellers} from '../src/lib/research-stream.js';

const listen=async(t,srv)=>{srv.listen(0,'127.0.0.1');await once(srv,'listening');t.after(()=>{srv.closeAllConnections();return new Promise(r=>srv.close(r))});return 'http://127.0.0.1:'+srv.address().port};
const shop=(i,price,extra={})=>({url:'https://www.shop'+i+'.co.kr/p/'+i,title:'페리오 토탈7 120g',price,seller:'shop'+i,quote:price+'원',...extra});
/** A sellers function like the engine's: one batch now, the second only when the test lets it go. */
function twoBatches(){
 let release;const gate=new Promise(r=>release=r);
 const fn=async(body,{onOffers}={})=>{onOffers?.([shop(1,6450),shop(2,6900,{optionUnsure:true,options:[{name:'120g',price:6900},{name:'150g',price:7900}]})]);await gate;onOffers?.([shop(1,6450),shop(3,7200,{verified:true})]);return {offers:[shop(1,6450),shop(2,6900),shop(3,7200)]};};
 return {fn,release};
}
const lines=async(res,until)=>{const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();let text='';while(!until(text)){const p=await reader.read();if(p.done)break;text+=p.value}return {text,reader,parsed:()=>text.trim().split('\n').filter(Boolean).map(JSON.parse)}};

test('agent runtime: /agent/sellers streams one ndjson line per batch, before the slower search is done; plain JSON without the header',async t=>{
 const {fn,release}=twoBatches(),url=await listen(t,createAgentServer(undefined,{telemetry:null,sellers:fn}));
 const res=await fetch(url+'/agent/sellers',{method:'POST',headers:{accept:'application/x-ndjson'},body:JSON.stringify({name:'x'})});
 assert.equal(res.headers.get('content-type'),'application/x-ndjson');assert.equal(res.headers.get('x-accel-buffering'),'no');assert.match(res.headers.get('cache-control'),/no-cache/);
 const r=await lines(res,s=>s.includes('\n'));
 assert.deepEqual(r.parsed().map(e=>e.offers.map(o=>o.price)),[[6450,6900]],'the first batch is out while the second search still runs');
 release();for(;;){const p=await r.reader.read();if(p.done)break;r.text+=p.value}
 const all=r.text.trim().split('\n').map(JSON.parse);
 assert.deepEqual(all.map(e=>e.done?'done':e.offers.map(o=>o.price)),[[6450,6900],[7200],'done'],'a seller already sent is not sent again');
 const plain=await fetch(url+'/agent/sellers',{method:'POST',body:JSON.stringify({name:'x'})});
 assert.equal(plain.headers.get('content-type'),'application/json');assert.equal((await plain.json()).offers.length,3);
 const legacy=await listen(t,createAgentServer(undefined,{telemetry:null,sellers:async()=>({offers:[shop(4,5000)]})}));
 const one=await fetch(legacy+'/agent/sellers',{method:'POST',headers:{accept:'application/x-ndjson'},body:JSON.stringify({name:'x'})});
 assert.deepEqual((await one.text()).trim().split('\n').map(JSON.parse).map(e=>e.done?'done':e.offers.length),[1,'done'],'a sellers function that does not stream: one batch');
});

test('gateway: /api/sellers streams sanitized batches through from the engine (flushed per line), ids unique; old JSON answer kept',async t=>{
 const {fn,release}=twoBatches(),engine=await listen(t,createAgentServer(undefined,{telemetry:null,sellers:fn}));
 const before=process.env.SELLERS_AGENT_ENDPOINT;process.env.SELLERS_AGENT_ENDPOINT=engine+'/agent/sellers';
 t.after(()=>{if(before===undefined)delete process.env.SELLERS_AGENT_ENDPOINT;else process.env.SELLERS_AGENT_ENDPOINT=before});
 const routes=gateway({research:async()=>({status:'no_result',offers:[]}),sellers:sellersAgent}),app=http.createServer(routes.host),url=await listen(t,app);
 const post=(headers,body={name:'페리오 토탈7 120g',price:6450,region:'KR'})=>fetch(url+'/api/sellers',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
 const res=await post({accept:'application/x-ndjson'});
 assert.equal(res.headers.get('content-type'),'application/x-ndjson');assert.equal(res.headers.get('x-accel-buffering'),'no');assert.match(res.headers.get('cache-control'),/no-cache/);
 const r=await lines(res,s=>s.includes('\n'));
 const first=r.parsed()[0].offers;
 assert.deepEqual(first.map(o=>[o.id,o.price,o.merchant]),[['seller-0',6450,'www.shop1.co.kr'],['seller-1',6900,'www.shop2.co.kr']],'the first shops reach the app before the engine is done');
 assert.equal(first[1].optionUnsure,true);assert.deepEqual(first[1].options,[{name:'120g',price:6900},{name:'150g',price:7900}],'options pass through for the app to ask later');
 release();for(;;){const p=await r.reader.read();if(p.done)break;r.text+=p.value}
 const all=r.text.trim().split('\n').map(JSON.parse);
 assert.deepEqual(all.map(e=>e.done?'done':e.offers.map(o=>o.id)),[['seller-0','seller-1'],['seller-2'],'done']);
 assert.equal(all[1].offers[0].verified,true);
 const {release:r2,fn:fn2}=twoBatches();r2();
 const routes2=gateway({research:async()=>({status:'no_result',offers:[]}),sellers:(a,s,on)=>fn2(a,{onOffers:on})}),url2=await listen(t,http.createServer(routes2.host));
 const byBody=await fetch(url2+'/api/sellers',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'x',stream:true})});
 assert.equal(byBody.headers.get('content-type'),'application/x-ndjson','stream:true in the body asks for the stream too');
 assert.equal((await byBody.text()).trim().split('\n').length,3);
 const plain=await post({});
 assert.equal(plain.headers.get('content-type'),'application/json');
 const body=await plain.json();assert.deepEqual(body.offers.map(o=>o.id),['seller-0','seller-1','seller-2'],'without the header: one JSON answer, as before');
 const broken=gateway({research:async()=>({status:'no_result',offers:[]}),sellers:async()=>{throw Error('x')}}),url3=await listen(t,http.createServer(broken.host));
 const failed=await fetch(url3+'/api/sellers',{method:'POST',headers:{'content-type':'application/json',accept:'application/x-ndjson'},body:JSON.stringify({name:'x'})});
 assert.deepEqual((await failed.text()).trim().split('\n').map(JSON.parse),[{done:true}],'an engine failure ends the stream with no shops');
});

test('seller offers: http pages, credentials and bad prices are dropped; ids continue across batches; options cleaned',()=>{
 const out=sanitizeSellerOffers([shop(1,100),{...shop(2,200),url:'http://www.shop2.co.kr/p'},{...shop(3,0)},shop(4,400,{optionUnsure:true,options:[{name:'a<b>',price:1},{name:'x',price:-1},...Array.from({length:8},(_,i)=>({name:'o'+i,price:10+i}))]})],'KRW',5);
 assert.deepEqual(out.map(o=>o.id),['seller-5','seller-6']);
 assert.equal(out[1].options.length,6);assert.equal(out[1].options[0].name,'a b');
 assert.deepEqual(offerOptions({optionUnsure:true,options:[]}),{},'no options: not unsure');
 assert.deepEqual(offerOptions({verified:true,option:'2TB'}),{option:'2TB',verified:true});
});

test('research merge keeps the verify fields an engine set on its offers',async()=>{
 const im='data:image/png;base64,AAAA',o=(i,p,x={})=>({url:'https://www.shop'+i+'.co.kr/p/'+i,title:'텀블러 '+i,price:p,currency:'KRW',condition:'new',quote:p+'원',...x});
 const runAgent=async()=>({kind:'product',level:'type',identity:{brand:'',model:'',brandAliases:[],modelAliases:[],category:'kitchen',subcategory:'텀블러',confidence:.5,evidence:[]},type:{name:'텀블러',attributes:[]},commodity:{name:'',unit:'',region:''},
  offers:[o(1,20000,{verified:true,priceWas:15000}),o(2,21000,{optionUnsure:true,options:[{name:'500ml',price:21000},{name:'700ml',price:25000}]}),o(3,22000)],notes:''});
 const r=await agentResearch({imageDataUrl:im,cutoutDataUrl:im,locale:'ko-KR'},{agents:1,graceMs:10,runAgent,quickName:async()=>null,cache:{find:()=>null,put:()=>{}}});
 assert.equal(r.pricingMode,'type_estimate');
 const by=Object.fromEntries(r.offers.map(x=>[x.price,x]));
 assert.equal(by[20000].verified,true);assert.ok(by[20000].evidence.some(e=>/shop's own page \(the search showed 15000\)/.test(e)));
 assert.deepEqual([by[21000].optionUnsure,by[21000].options.length],[true,2]);assert.equal(by[22000].optionUnsure,undefined);
});

test('app: the sellers stream is read batch by batch (split UTF-8 too), a plain JSON answer is one batch; batches merge by page',async()=>{
 let controller;const stream=new ReadableStream({start(c){controller=c}}),got=[];let first;const arrived=new Promise(r=>first=r);
 const read=readSellers(new Response(stream,{headers:{'content-type':'application/x-ndjson'}}),b=>{got.push(b.map(o=>o.title));first()});
 for(const b of new TextEncoder().encode(JSON.stringify({offers:[{url:'https://a.kr/1',title:'한글 상품'}]})+'\n'))controller.enqueue(Uint8Array.of(b));
 await arrived;assert.deepEqual(got,[['한글 상품']],'the first batch is handed over before the stream ends');
 controller.enqueue(new TextEncoder().encode(JSON.stringify({offers:[{url:'https://a.kr/2',title:'b'}]})+'\n'+JSON.stringify({done:true})+'\n'));controller.close();
 await read;assert.deepEqual(got,[['한글 상품'],['b']]);
 const once=[];await readSellers(new Response(JSON.stringify({offers:[{url:'https://a.kr/9',title:'c'}]}),{headers:{'content-type':'application/json'}}),b=>once.push(b.length));
 assert.deepEqual(once,[1]);
 assert.deepEqual(mergeSellers(null,[{url:'u1'},{url:'u2'}]).map(o=>o.url),['u1','u2']);
 assert.deepEqual(mergeSellers([{url:'u1',price:1}],[{url:'u1',price:2},{url:'u3'},{nourl:1}]).map(o=>[o.url,o.price]),[['u1',1],['u3',undefined]]);
});

test('review: "stream":true asks /agent/sellers too; a repeat inside one batch is sent once and takes no slot; 12 shops fit; unnamed options dropped',async t=>{
 const many=Array.from({length:12},(_,i)=>shop(i+10,5000+i));
 const fn=async(body,{onOffers}={})=>{onOffers?.([shop(1,6450),shop(1,6450),{...shop(1,6990)},...many]);return {offers:[]};};
 const engine=await listen(t,createAgentServer(undefined,{telemetry:null,sellers:fn}));
 const viaBody=await fetch(engine+'/agent/sellers',{method:'POST',body:JSON.stringify({name:'x',stream:true})});
 assert.equal(viaBody.headers.get('content-type'),'application/x-ndjson');
 const ev=(await viaBody.text()).trim().split('\n').map(JSON.parse);
 assert.deepEqual(ev[0].offers.slice(0,2).map(o=>o.price),[6450,6990],'the same page and price twice in one batch: once');assert.equal(ev[0].offers.length,14);
 const before=process.env.SELLERS_AGENT_ENDPOINT;process.env.SELLERS_AGENT_ENDPOINT=engine+'/agent/sellers';
 t.after(()=>{if(before===undefined)delete process.env.SELLERS_AGENT_ENDPOINT;else process.env.SELLERS_AGENT_ENDPOINT=before});
 const url=await listen(t,http.createServer(gateway({research:async()=>({status:'no_result',offers:[]}),sellers:sellersAgent}).host));
 const res=await fetch(url+'/api/sellers',{method:'POST',headers:{'content-type':'application/json',accept:'application/x-ndjson'},body:JSON.stringify({name:'x'})});
 const lines=(await res.text()).trim().split('\n').map(JSON.parse),rows=lines.flatMap(e=>e.offers||[]);
 assert.equal(rows.length,12,'12 rows: the second price of the same page took no slot');
 assert.equal(new Set(rows.map(o=>o.url)).size,12);assert.deepEqual(rows.map(o=>o.id),rows.map((_,i)=>'seller-'+i));
 const twelve=sanitizeSellerOffers([{...shop(0,0)},{...shop(1,1),url:'http://x.kr/1'},...many],'KRW');
 assert.equal(twelve.length,12,'invalid entries first do not push valid ones out; 12 kept, not 10');
 assert.deepEqual(offerOptions({optionUnsure:true,options:[{name:'',price:19900},{price:1000},{name:'2TB',price:289000}]}).options,[{name:'2TB',price:289000}]);
 assert.deepEqual(offerOptions({optionUnsure:true,options:[{name:' ',price:19900}]}),{},'no named option: not unsure');
});

test('gateway: the product category goes with the seller search (a book is searched at the bookshops), cleaned and short',async t=>{
 const asks=[];const g=gateway({research:async()=>({status:'no_result',offers:[]}),sellers:async ask=>{asks.push(ask);return {offers:[]}}}),url=await listen(t,http.createServer(g.host));
 await (await fetch(url+'/api/sellers',{method:'POST',headers:{'content-type':'application/json',accept:'application/x-ndjson'},body:JSON.stringify({name:'생각에 관한 생각',category:'books',subcategory:'Book\n<b>'+'x'.repeat(80),region:'KR'})})).text();
 await (await fetch(url+'/api/sellers',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'삼다수 2L'})})).text();
 assert.equal(asks[0].category,'books');assert.ok(!/[<>\n]/.test(asks[0].subcategory)&&asks[0].subcategory.length<=40&&asks[0].subcategory.startsWith('Book'));
 assert.equal(asks[1].category,'');
});
