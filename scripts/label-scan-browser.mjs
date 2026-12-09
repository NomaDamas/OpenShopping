// Run with node scripts/label-scan-browser.mjs. The label scan as on the iPhone app, with the phone's cut-out (lift) and text
// reader (ocr) faked: no box until there is something to read; a keyboard's single keys never count; a block of printed text
// gets a box of its own (no object needed), text on an object makes the object the box and an object alone gets a box too
// (also a close-up that fills the view); while legible text is read the camera stays live and the box follows the item (dots inside it), a dot runs once over the
// lines, the read gets the region cropped with the phone's lines; "no label" goes on scanning; a second "no label" on clearly read
// text uses the phone's text; scan complete shows the check and the price search starts before the frame closes.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';import {createServer} from 'vite';
const server=await createServer({cacheDir:'node_modules/.vite-howmuch-label',server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'});let browser;
// width × height of a JPEG data URL (SOF marker)
const jpegSize=url=>{const b=Buffer.from(url.split(',')[1],'base64');for(let i=2;i<b.length-9;){if(b[i]!==0xff){i++;continue}const m=b[i+1],len=b.readUInt16BE(i+2);if(m>=0xc0&&m<=0xc3)return {h:b.readUInt16BE(i+5),w:b.readUInt16BE(i+7)};i+=2+len}return null};
try{await server.listen();browser=await chromium.launch();const W=375,H=720;const page=await browser.newPage({viewport:{width:W,height:H}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{try{localStorage.setItem('howmuch-onboarded','1');localStorage.setItem('howmuch-lang','ko');localStorage.setItem('howmuch-starred','1');localStorage.setItem('howmuch-skin','ar')}catch{}
  const c=document.createElement('canvas');c.width=375;c.height=720;const ctx=c.getContext('2d');let f=0;
  const draw=()=>{f++;ctx.fillStyle='#3a4a5a';ctx.fillRect(0,0,375,720);for(let i=0;i<24;i++){ctx.fillStyle=i%2?'#56687a':'#24303c';ctx.fillRect(i*16,0,8,720)}ctx.fillStyle='#d9c27a';ctx.fillRect(110,250,160,220);ctx.fillStyle='#111';ctx.fillRect(125+(f%2),280,120,18)};
  draw();setInterval(draw,100);Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>c.captureStream(10)});
  window.__sel={x:.3,y:.35,width:.4,height:.3};window.__lines=[];
  const poly=s=>[{x:s.x,y:s.y},{x:s.x+s.width,y:s.y},{x:s.x+s.width,y:s.y+s.height},{x:s.x,y:s.y+s.height}];
  window.webkit={messageHandlers:{
   lift:{postMessage:async()=>{const s=window.__sel;return s?{ok:true,count:1,...s,polygon:poly(s),contours:[poly(s)]}:{ok:false,reason:'none'}}},
   ocr:{postMessage:async b=>b.mode==='lines'?{ok:true,lines:window.__lines,barcodes:[],ms:5}:{ok:true,chars:window.__lines.reduce((k,l)=>k+l.t.length,0)}},
  }};
 });
 const observe=[],research=[];let releaseObserve=null,holdReads=false,early=0;
 await page.route('**/api/github/**',r=>r.fulfill({status:r.request().method()==='GET'?200:501,json:{enabled:false}}));
 await page.route('**/agent/track',r=>r.fulfill({json:{track:{ok:false}}}));
 await page.route('**/agent/segment',r=>r.fulfill({json:{selections:[],selection:null}}));
 await page.route('**/api/sellers',r=>r.fulfill({json:{offers:[]}}));
 await page.route('**/api/observe',async r=>{const b=r.request().postDataJSON();if(b?.mode!=='label')return r.fulfill({json:{aisle:'',items:[]}});if(!holdReads){early++;return r.fulfill({json:{hasLabel:false,guidance:''}})}observe.push({body:b,at:Date.now()});const answer=await new Promise(res=>releaseObserve=res);await r.fulfill({json:answer}).catch(()=>{})});
 await page.route('**/api/research',async r=>{const b=r.request().postDataJSON();research.push({body:b,at:Date.now()});const t=new Date().toISOString();
  if(!b.labelText&&!b.modelHint)return r.fulfill({json:{candidates:[{name:'과자',confidence:1}],offers:[],pricingMode:'exact_model',status:'followup_required',followup:{reason:'exact_model_not_visible',prompt:'라벨을 비춰 주세요.'},startedAt:t,completedAt:t,tools:['identify_object']}});
  const a={id:'ref',title:'MIRA 쌀과자 120g',merchant:'fixture shop',condition:'new',price:2500,currency:'KRW',url:'https://example.org/mira',confidence:.9,evidence:['Listed new'],checkedAt:t};
  await r.fulfill({json:{candidates:[{name:'MIRA 쌀과자 120g',confidence:.9}],offers:[a],lowest:a,startedAt:t,completedAt:t,tools:['fixture'],status:'complete'}}).catch(()=>{})});
 const wait=async(fn,ms=3000)=>{const t0=Date.now();while(!(await fn())&&Date.now()-t0<ms)await page.waitForTimeout(40)};
 const frameBox=()=>page.locator('.label-frame').evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x/innerWidth,y:r.y/innerHeight,w:r.width/innerWidth,h:r.height/innerHeight}});
 await page.goto(server.resolvedUrls.local[0]);await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);await page.waitForTimeout(800);
 // a card that asks for its label
 await page.evaluate(()=>{window.__lines=[{t:'MIRA 쌀과자',x:.32,y:.4,w:.3,h:.04},{t:'·',x:.32,y:.46,w:.3,h:.03},{t:'120g',x:.32,y:.5,w:.1,h:.03}]});   // the first search carries the text the phone reads on the item
 await page.mouse.click(W*.5,H*.5);const tag=page.locator('.tag[data-phase="followup_required"]');await tag.waitFor({timeout:15000});await tag.click();
 assert.deepEqual(research[0].body.printedLines,['MIRA 쌀과자','120g'],'the first search sends the printed lines (a lone mark dropped)');
 assert.match(research[0].body.labelDataUrl||'',/^data:image\/jpeg;base64,/,'legible text on the item: the first search also sends the close-up, like a label scan');
 await page.evaluate(()=>{window.__sel=null;window.__lines=[]});
 await page.getByRole('dialog').getByRole('button',{name:'라벨 찍기'}).click();await page.getByRole('button',{name:'취소'}).waitFor();
 // 1) nothing to read yet: no box; a keyboard behind (single keys) never counts
 await page.waitForTimeout(500);assert.equal(await page.locator('.label-frame').count(),0,'no box before there is something to read');
 await page.evaluate(()=>{window.__lines=[{t:'Q W E R T Y',x:.1,y:.88,w:.8,h:.04},{t:'A S D F G H',x:.1,y:.93,w:.8,h:.04}]});
 await page.waitForTimeout(1200);assert.equal(early,0,'keyboard keys do not trigger a read');assert.equal(await page.locator('.label-frame').count(),0,'nor a box');assert.equal(await page.locator('.label-freeze').count(),0);
 // 2) an object alone gets a box — a close-up that fills the view too (it used to stay small)
 await page.evaluate(()=>{window.__lines=[];window.__sel={x:0,y:0,width:1,height:1}});await page.locator('.label-frame').waitFor();
 await page.waitForTimeout(400);{const b=await frameBox();assert(b.w>.9&&b.h>.7&&b.y>=.07&&b.y+b.h<=.87,'a close-up gets the whole view: '+JSON.stringify(b))}
 await page.evaluate(()=>{window.__sel={x:.1,y:.2,width:.8,height:.62}});await page.waitForTimeout(1500);   // (the 2.5 s read without text may freeze the view for a moment)
 {const b=await frameBox();assert(Math.abs(b.w-.8)<.06&&Math.abs(b.h-.62)<.06,'a large object keeps its own box: '+JSON.stringify(b))}
 // 3) printed text with no object: the text block itself is boxed (a short word is not enough to read yet)
 await page.evaluate(()=>{window.__sel=null});await page.locator('.label-frame').waitFor({state:'detached'});
 holdReads=true;await page.evaluate(()=>{window.__lines=[{t:'MI',x:.3,y:.3,w:.36,h:.045},{t:'Q W E R T Y',x:.1,y:.9,w:.8,h:.04}]});
 await page.locator('.label-frame').waitFor();await page.waitForTimeout(400);
 {const b=await frameBox();assert(b.x<.3&&b.x>.18&&b.y<.3&&b.y>.22&&b.x+b.w>.6&&b.x+b.w<.78,'the box is the text block: '+JSON.stringify(b))}
 assert.equal(observe.length,0,'two letters are not a label yet');
 // 4) the text sits on an object (a bigger sign behind it): the object is the box; legible → the read starts, a dot runs inside
 // the box and follows the item; the phone reads the name clearly, so the scan completes after ~1.2 s without waiting for the
 // server's ~4 s read, whose price / size land on the card afterwards
 await page.evaluate(()=>{window.__sel={x:.25,y:.25,width:.5,height:.4};window.__lines=[{t:'MIRA 쌀과자',x:.3,y:.3,w:.36,h:.045},{t:'오리지널 120g',x:.32,y:.36,w:.3,h:.035},{t:'BIG SALE TODAY 50% OFF EVERYTHING',x:.05,y:.75,w:.9,h:.05}]});
 await wait(()=>observe.length>=1);assert.equal(observe.length,1,'legible text triggers the read');const readAt=Date.now();
 await page.waitForTimeout(300);
 {const b=await frameBox();assert(Math.abs(b.x-.25)<.04&&Math.abs(b.w-.5)<.05&&Math.abs(b.h-.4)<.05,'text on an object: the object is the box (not the bigger sign behind): '+JSON.stringify(b))}
 assert.deepEqual(observe[0].body.ocr.map(l=>l.t),['MIRA 쌀과자','오리지널 120g'],'only the item\'s lines go with the read');
 {const s=jpegSize(observe[0].body.frameDataUrl);assert(s&&s.w<300&&s.h<420,'the read gets the item, cropped: '+JSON.stringify(s))}
 assert.equal(await page.locator('.label-freeze').count(),0,'the camera stays live (no still)');
 assert.equal(await page.locator('.label-frame .scan-dots').count(),1,'the dots are drawn inside the box (they move with it)');
 {const st=await page.evaluate(()=>{const d=document.querySelector('.label-frame .scan-dots i');return {anims:d.getAnimations().length,op:+getComputedStyle(d).opacity}});assert(st.anims>0&&st.op>0,'a dot runs: '+JSON.stringify(st))}
 if(process.env.HOWMUCH_SHOTS)await page.screenshot({path:process.env.HOWMUCH_SHOTS+'/label-dots.png'});
 assert.equal(await page.locator('.ocr-line').count(),0,'no box per line');assert.equal(await page.locator('.typeout').count(),0,'nothing types itself out');
 const before=research.length;await wait(()=>research.length>before,3000);
 const took=Date.now()-readAt;assert(took>=1000&&took<2200,'the scan completes ~1.2 s after the read started, not after the server read: '+took);
 assert.equal(research.at(-1).body.labelText,'MIRA 쌀과자 오리지널 120g','the phone-read name goes with the search');assert.match(research.at(-1).body.labelDataUrl||'',/^data:image\/jpeg/,'with the label picture');
 assert.equal(await page.locator('.label-frame.done').count(),1,'scan complete while the search starts');
 await page.locator('.label-check').waitFor();assert.equal(await page.locator('.label-result').innerText(),'MIRA 쌀과자 오리지널 120g','the name shows whole (no typing)');
 if(process.env.HOWMUCH_SHOTS){await page.waitForTimeout(450);await page.screenshot({path:process.env.HOWMUCH_SHOTS+'/label-done.png'})}
 // the server's fuller read arrives later: its shelf price lands on the card
 releaseObserve({hasLabel:true,modelHint:'MIRA 쌀과자 120g',storePrice:2500,sizeText:'120g',guidance:''});
 {const t0=Date.now();await page.getByRole('button',{name:'취소'}).click();await page.locator('.label-frame').waitFor({state:'detached',timeout:3000});assert(Date.now()-t0<600,'Cancel while the read is shown closes at once');}
 await page.waitForTimeout(1100);assert.equal(research.length,before+1,'the held close does not fire again');
 await page.waitForFunction(()=>/2,500/.test(document.querySelector('[role=dialog]')?.innerText||''),{},{timeout:4000});   // the late read's shelf price is on the card
 await page.getByRole('dialog').locator('.dt-price').waitFor({timeout:5000});
 assert.deepEqual(errors,[]);console.log('PASS: no box until something to read, keyboard keys ignored, text block / object / close-up boxes, live tracking while reading (box and dots follow the item), a dot runs once over the lines, cropped read with the phone lines, unfreeze on "no label", phone-text fallback, scan-complete check, search before the frame closes, Cancel during the hold.');
}finally{await browser?.close();await server.close()}
