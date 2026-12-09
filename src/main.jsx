import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ScanLine,Settings,Camera,List,Compass,Sparkles,Pause,Play,Keyboard,Crosshair,ScanBarcode} from 'lucide-react';
import Pairing from './Pairing.jsx';
import {previewTemplate,captureMaskedSignature} from './lib/xr-target.js';
import WorldAnchorButton from './WorldAnchorButton.jsx';
import {summarizeCard,spatialHandoff,unitLabelOf,setUnitDefaults} from './lib/price-card.js';
import {formatPrice,formatMoney,parsePreferredUnit,systemOfPreferred} from './lib/units.js';
import {haptic} from './lib/haptic.js';
import {nativeArAvailable,startNativeAr,stopNativeAr,nativeArActive,pinNative,unpinNative,isPinnedNative,pinnedIds} from './lib/native-ar.js';
import {unitOpts,unitBody,setUnitsPref,useUnitPrefs,searchRegion,defaultSites,getSitePrefs,setSitePrefs,effectiveRegion,getRegionPref} from './lib/unit-prefs.js';
import {parseSiteCommand,applySiteCommand} from './lib/site-commands.js';
setUnitDefaults(unitOpts);
initAnalytics({context:()=>({lang:getLang(),region:effectiveRegion()}),props:{scan_mode:'single'}});   // product analytics (docs/ANALYTICS.md); a no-op without VITE_POSTHOG_KEY
queueMicrotask(()=>void bootAccount());   // first-launch onboarding, a login coming back, the saved session (docs/SEGMENTS-LOGIN.md)
installNativeFetch();   // the iPhone / Android shells' native HTTP bridge as globalThis.howmuchNativeFetch (src/lib/native-fetch.js)
void refreshExperiment();   // the free-trial experiment (src/lib/experiment.js): free scans left for a keyless visitor; {on:false} elsewhere
void loadKeys();   // the shopper's own API keys (BYOK, src/lib/byok.js): from the phone's vault into memory (keysReady() at once)
const apiBody=b=>JSON.stringify(withByok(b));   // a model request's body with the shopper's keys (research, sellers, observe, decide)
// WebKit throws NotFoundError from pointer capture for some touches; one throw used to stop the mic from starting. Capture is a nicety, never a blocker.
for(const k of ['setPointerCapture','releasePointerCapture']){const f=typeof Element!=='undefined'&&Element.prototype[k];if(f)Element.prototype[k]=function(id){try{return f.call(this,id)}catch{/* pointer already gone */}}}
import {HttpResearchProvider,HttpTrackProvider,HttpSegmentationProvider,HttpDecideProvider,providerConfig} from './lib/providers';
import {loadKeys,keysReady,keysLoaded,withByok,needKeys,noteByokError,byokCodeOfError,useKeys,openKeys} from './lib/byok.js';
import {apiFetch,noSegmenter} from './lib/engine-client.js';
import {installNativeFetch} from './lib/native-fetch.js';
import KeysHost,{EngineNotice} from './Keys.jsx';
import ExperimentHost,{TrialCounter} from './Experiment.jsx';
import {refreshExperiment,experimentReady,trialMode,blockedKind,showLimit,limitOf,ensureVerified,scanCompleted} from './lib/experiment.js';
import {normalizePolygon,readStroke,screenToMediaSelection} from './lib/geometry.js';
import {snapshot,cutout,toScreen,overlap,distance,clamp} from './lib/camera-scene.js';
import {createSteadyHold,sampleSteadySignature,sampleMotionSignature} from './lib/steady-hold.js';
import {sameName,lookOf,lookSim,LOOK_ALIKE} from './lib/same-product.js';
import {comparePrice} from './lib/compare-price.js';
import {recordAnonymousEvent} from './lib/telemetry.js';
import {trackPreview} from './lib/preview-track.js';
import GhostLayer from './GhostLayer.jsx';
import {lift,liftAvailable} from './lib/native-lift.js';
import {ocrAvailable,readLines,readFrame} from './lib/native-ocr.js';
import {startTagRead,requestFields,decideTag,tagThumb,tagSize} from './lib/scan-tags.js';
import {matchTag,unionBox,hasPrice} from './lib/price-tag.js';
import {smoothContoursPath} from './lib/smooth-path.js';
import {createVoiceController} from './lib/voice.js';
import {parseModeCommand,isChooseQuestion,parseOptionCommand,parseCartCommand,VOICE_WORDS} from './lib/voice-commands.js';
import {cart,buildLine,cartAddEvent,FRESH_MS,CART_KEY} from './lib/cart.js';
import {CartButton,CartSheet} from './Cart.jsx';
import {RulesSheet} from './Rules.jsx';
import {parseRulesCommand,applyRulesCommand} from './lib/my-rules.js';
import {getRules,setRules} from './lib/rules-store.js';
import {termName} from './lib/rules-text.js';
import {optionView,optionComparePrice,choiceOf,sameOption,rememberPick,rememberedPick} from './lib/options.js';
import {extractCriteria,cleanCriteria,criteriaKeys,mergeCriteria,withoutCriterion,needsResearch,criterionId} from './lib/criteria.js';
import {criterionText} from './lib/criteria-view.js';
import {speakText,stopSpeaking} from './lib/speak.js';
import EdgeAura from './EdgeAura.jsx';
import { Halo, InnerHaze } from './Glow.jsx';
import {gyroSupported,needsGyroPermission,requestGyro} from './lib/gyro-world.js';
import './app.css';
import {t,useLang,locale,speechLocale,getLang} from './lib/i18n.js';
import {track,analytics,initAnalytics,setTrackContext,researchSummary,decisionSummary,classifyQuestion} from './lib/analytics.js';
import {bootAccount} from './lib/account.js';
import {topCategory,topSubcategory} from './lib/segments.js';
import {useAccount} from './lib/account.js';
import {DemoLayer} from './Demo.jsx';
import OnboardingHost from './Onboarding.jsx';
import {dataUrlBytes,shrinkForLens,LENS_MAX_BYTES} from './lib/lens.js';
import {Sheet,Dock,Tag,Detail,ItemsSheet,ManualUnitSheet,SitesSheet,ShelfPanel,SettingsSheet,AskBar,ScanDots,CountryPrompts,CountrySheet,dual,imageSearchOn,googleKey,nameOf,stateText,priceOf,cartable,verdictOfJob,verdictOfRow} from './ui.jsx';
import {country,useCountry,onCountryEvent,convertWith,parseCountryCommand,supported as shopSearch,marketOf} from './lib/country.js';
import {setConverter,homeCompare,currencyName,toParticle,countryName} from './lib/price-card.js';
// Two countries (src/lib/country.js): country codes only in analytics; home-currency values computed in code from the ECB table.
onCountryEvent((name,props)=>track(name,props));
setConverter((value,currency)=>country.toHome(value,currency));

// The research agents read the pictures at a few hundred pixels anyway; sending camera-sized images only adds upload and vision time.
// The object's part of a frame (box in 0..1, margin as a share of the box), for the label read.
const LABEL_FAST_MS=1200,LABEL_SETTLE_MAX_MS=900;   // label scan: how long the server read gets before a clearly read name finishes the scan
const cropRect=(b,m=.12)=>{const x0=Math.max(0,b.x-b.width*m),y0=Math.max(0,b.y-b.height*m),x1=Math.min(1,b.x+b.width*(1+m)),y1=Math.min(1,b.y+b.height*(1+m));return {x:x0,y:y0,w:x1-x0,h:y1-y0}};
const cropCanvas=(c,r)=>{const W=c.width,H=c.height,o=document.createElement('canvas');o.width=Math.max(1,Math.round(r.w*W));o.height=Math.max(1,Math.round(r.h*H));o.getContext('2d').drawImage(c,r.x*W,r.y*H,o.width,o.height,0,0,o.width,o.height);return o};
// The label frame on screen: the object's box clipped to the visible camera area (below the top bar, above the cancel button).
const fitLabelBox=b=>{const x0=Math.max(.02,b.x),y0=Math.max(.08,b.y),x1=Math.min(.98,b.x+b.width),y1=Math.min(.86,b.y+b.height);const w=Math.max(.2,x1-x0),h=Math.max(.12,y1-y0);return {x:Math.min(x0,.98-w),y:Math.min(y0,.86-h),width:w,height:h}};
// Where the label is: the phone's text lines (frame coordinates) grouped into blocks (lines close to each other); the block
// with the most letters is the label. Lines without a word of 2+ letters / digits (a keyboard's keys) do not count. When that
// block sits on the object the cut-out found, the box is the object; otherwise the text block itself (with a margin); with no
// legible text, the object alone. -> { box, lines } (box null: nothing to show yet).
function labelRegion(all,obj,whole=false){
 const lines=all.filter(l=>[l?.x,l?.y,l?.w,l?.h].every(Number.isFinite)&&/[\p{L}\p{N}]{2,}/u.test(String(l.t||'')));
 const letters=l=>(String(l.t).match(/[\p{L}\p{N}]/gu)||[]).length;
 if(whole&&lines.length){const x0=Math.min(...lines.map(l=>l.x)),y0=Math.min(...lines.map(l=>l.y)),x1=Math.max(...lines.map(l=>l.x+l.w)),y1=Math.max(...lines.map(l=>l.y+l.h));return {box:{x:x0,y:y0,width:x1-x0,height:y1-y0},lines,whole:true}}   // ingredients: the whole panel (a list and a table side by side)
 const n=lines.length,parent=lines.map((_,i)=>i),root=i=>parent[i]===i?i:(parent[i]=root(parent[i]));
 const near=(a,b)=>{const gy=Math.max(a.h,b.h)*1.6,gx=.06;return a.x-gx<b.x+b.w&&b.x-gx<a.x+a.w&&a.y-gy<b.y+b.h&&b.y-gy<a.y+a.h};
 for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(near(lines[i],lines[j]))parent[root(i)]=root(j);
 const groups=new Map();lines.forEach((l,i)=>{const r=root(i);groups.set(r,[...(groups.get(r)||[]),l])});
 const best=[...groups.values()].sort((a,b)=>b.reduce((k,l)=>k+letters(l),0)-a.reduce((k,l)=>k+letters(l),0))[0]||[];
 const inObj=l=>obj&&l.x+l.w/2>=obj.x-.03&&l.x+l.w/2<=obj.x+obj.width+.03&&l.y+l.h/2>=obj.y-.03&&l.y+l.h/2<=obj.y+obj.height+.03;
 const onObj=lines.filter(inObj);if(obj&&onObj.reduce((k,l)=>k+letters(l),0)>=4)return {box:obj,lines:onObj};   // legible text on the item in front wins over a bigger sign or keyboard behind it
 if(best.length&&obj&&best.filter(inObj).reduce((k,l)=>k+letters(l),0)>=best.reduce((k,l)=>k+letters(l),0)/2)return {box:obj,lines:lines.filter(inObj)};
 if(best.length){const x0=Math.min(...best.map(l=>l.x)),y0=Math.min(...best.map(l=>l.y)),x1=Math.max(...best.map(l=>l.x+l.w)),y1=Math.max(...best.map(l=>l.y+l.h)),mx=Math.max(.04,(x1-x0)*.08),my=Math.max(.03,(y1-y0)*.15);
  return {box:{x:Math.max(0,x0-mx),y:Math.max(0,y0-my),width:Math.min(1,x1+mx)-Math.max(0,x0-mx),height:Math.min(1,y1+my)-Math.max(0,y0-my)},lines:best}}
 return {box:obj||null,lines:[]};
}
// The product name as the phone read it: the two largest lines on the item (big print = brand / title), top to bottom.
const PRICE_OR_SIZE=/^(?:[\s\d.,:/x×*~₩$€£¥%+-]|원|won|krw|usd|eur|円|元|kg|mg|ml|g|l|oz|lb|개|입|매|장|정|ea|pcs?)+$/iu;   // a price or a size alone is not a name
const bestPrintedName=lines=>[...lines].filter(l=>/\p{L}/u.test(l.t||'')&&!(/\d/.test(l.t)&&PRICE_OR_SIZE.test(String(l.t).trim()))).sort((a,b)=>b.h-a.h).slice(0,2).sort((a,b)=>a.y-b.y).map(l=>String(l.t).trim()).join(' ').slice(0,60);
const shrinkCanvas=(c,max)=>{const k=Math.min(1,max/Math.max(c.width,c.height));if(k>=1)return c;const o=document.createElement('canvas');o.width=Math.round(c.width*k);o.height=Math.round(c.height*k);o.getContext('2d').drawImage(c,0,0,o.width,o.height);return o};
const shrinkDataUrl=(url,max)=>new Promise(res=>{const i=new Image();i.onload=()=>{try{const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;c.getContext('2d').drawImage(i,0,0);const out=shrinkCanvas(c,max);res(out===c?url:out.toDataURL('image/png'))}catch{res(url)}};i.onerror=()=>res(url);i.src=url});
const MIN_AREA=.003; // below ~0.3% of the frame a selection is a sliver (a cable, an edge), not an object
const MAX_JOBS=4,MAX_ITEMS=12,MEMORY_MAX=90;   // background memory: up to 50 items, searched when a question needs them
// AbortSignal.any is missing before iOS 17.4 / Safari 17.4: without this a label read throws and the card stays in 'identifying'.
const anySignal=list=>{if(typeof AbortSignal.any==='function')return AbortSignal.any(list);const c=new AbortController();for(const sg of list){if(sg.aborted){c.abort(sg.reason);break}sg.addEventListener('abort',()=>c.abort(sg.reason),{once:true})}return c.signal};
// Compare the captured scene to the original mask's interior samples, not its
// bounding rectangle. A look-alike or textureless lost target cannot regain a price by IoU alone.
function appearanceCost(ref,frame,s){
 if(!ref?.pts?.length)return Infinity;
 const c=document.createElement('canvas');c.width=160;c.height=Math.max(1,Math.round(frame.height*160/frame.width));
 const ctx=c.getContext('2d');ctx.drawImage(frame,0,0,c.width,c.height);const d=ctx.getImageData(0,0,c.width,c.height).data;
 const e=ref.pts.map(([u,v,r,g,b])=>{const x=Math.min(c.width-1,Math.max(0,Math.floor((s.x+(u+.5)*s.width)*c.width))),y=Math.min(c.height-1,Math.max(0,Math.floor((s.y+(v+.5)*s.height)*c.height))),k=4*(y*c.width+x);return(Math.abs(d[k]-r)+Math.abs(d[k+1]-g)+Math.abs(d[k+2]-b))/3}).sort((a,b)=>a-b);
 return e[Math.floor(e.length*.65)];
}
// Crop a small thumbnail and estimate a simple dominant color label ("초록", "빨강", ...) for voice compare ("아까 본 초록색 거").
function cropBoxInfo(source, box) {
  if (!source || !box) return { thumb: '', color: '' };
  try {
    const sx = Math.max(0, Math.floor(box.x * source.width)), sy = Math.max(0, Math.floor(box.y * source.height));
    const sw = Math.max(12, Math.min(source.width - sx, Math.ceil(box.width * source.width)));
    const sh = Math.max(12, Math.min(source.height - sy, Math.ceil(box.height * source.height)));
    const c = document.createElement('canvas');
    const k = Math.min(1, 140 / Math.max(sw, sh));
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    const ctx = c.getContext('2d');
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const data = ctx.getImageData(Math.floor(c.width * .2), Math.floor(c.height * .2), Math.max(1, Math.floor(c.width * .6)), Math.max(1, Math.floor(c.height * .6))).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 16) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
    let color = '';
    if (n) {
      r /= n; g /= n; b /= n;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      if (d < 22) color = mx > 185 ? '흰색' : mx < 70 ? '검정' : '회색';
      else if (r >= g && r >= b) color = g > 140 && b < 110 ? '노랑' : b > 125 ? '보라' : '빨강';
      else if (g >= r && g >= b) color = '초록';
      else color = r > 125 ? '보라' : '파랑';
    }
    return { thumb: c.toDataURL('image/jpeg', .75), color };
  } catch { return { thumb: '', color: '' }; }
}
const boxToPoly = b => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }];
/** The phone's own engine has no SAM server (it needs a GPU): a tap without the phone's cut-out (iOS Lift) takes the box around
 *  the tap, a drawing its bounding box, a frame selection itself. */
const boxSelection = input => {
 const s = input.selection, st = input.stroke, p = input.point || { x: .5, y: .5 };
 let b;
 if (s) b = { x: s.x, y: s.y, width: s.width, height: s.height };
 else if (st?.length) { const xs = st.map(q => q.x), ys = st.map(q => q.y), x0 = clamp(Math.min(...xs), 0, 1), y0 = clamp(Math.min(...ys), 0, 1); b = { x: x0, y: y0, width: clamp(Math.max(...xs) - x0, .05, 1 - x0), height: clamp(Math.max(...ys) - y0, .05, 1 - y0) }; }
 else { const bw = .28, bh = .24; b = { x: clamp(p.x - bw / 2, .02, 1 - bw - .02), y: clamp(p.y - bh / 2, .02, 1 - bh - .02), width: bw, height: bh }; }
 return { ...b, polygon: boxToPoly(b) };
};
const canCapture=video=>!!(video?.videoWidth&&video.videoHeight&&video.readyState>=2&&video.srcObject?.getVideoTracks().some(t=>t.readyState==='live'&&t.enabled&&!t.muted));
const person=s=>/^(person|human|사람)$/i.test(String(s.kind||s.category||s.label||s.type||'').trim())||s.isPerson===true;
function funPref(){try{return localStorage.getItem('howmuch-fun')!=='off'}catch{return true}}
// AR mode (Beta) needs a cut-out: the iPhone app's own (Lift) or a segmentation server. A build without one (the hosted web link:
// VITE_HOWMUCH_NO_AR=1) hides it, and a saved choice falls back to the frame style.
export const arAllowed=()=>liftAvailable()||import.meta.env?.VITE_HOWMUCH_NO_AR!=='1';
function skinPref(){try{return arAllowed()&&localStorage.getItem('howmuch-skin')==='ar'?'ar':'frame'}catch{return 'frame'}}
function fontPref(){try{const f=localStorage.getItem('howmuch-font');return f==='s'||f==='l'?f:'m'}catch{return 'm'}}
function glassesPref(){try{if(/[?&](glasses=1|mode=glasses)\b/i.test(location.search))return true;return localStorage.getItem('howmuch-glasses')==='1'}catch{return false}}
function note(event){recordAnonymousEvent(event);try{
 const key='howmuch-usage-v1', day=new Date().toLocaleDateString('sv-SE'), prev=JSON.parse(localStorage.getItem(key)||'{}'), days=prev.days||{};
 days[day]=(days[day]||0)+1;localStorage.setItem(key,JSON.stringify({days:Object.fromEntries(Object.entries(days).slice(-31)),scans:(prev.scans||0)+(event.outcome==='success'?1:0)}));
 }catch{}}
function App(){
 const v=useRef(null),stage=useRef(null),pen=useRef(null),stream=useRef(null),alive=useRef(true),cameraJob=useRef(0);
 const segmentController=useRef(null),ignored=useRef([]);
 useLang();
 const [list,setList]=useState(false),[gyro,setGyro]=useState(false),[filter,setFilter]=useState(null),gate=false;   // the GitHub star prompt is deprecated for now
 useEffect(()=>{if(gyroSupported()&&!needsGyroPermission())setGyro(true)},[]);
 const motionAsked=useRef(false);
 // iOS only grants motion access from a tap: ask on the first tap anywhere, so spatial memory is on without hunting for a button.
 function askMotion(){try{if(!motionAsked.current&&typeof DeviceMotionEvent!=='undefined'&&typeof DeviceMotionEvent.requestPermission==='function')void DeviceMotionEvent.requestPermission().catch(()=>{})}catch{}if(motionAsked.current||gyro||!needsGyroPermission())return;motionAsked.current=true;requestGyro().then(ok=>{if(ok)setGyro(true)})}
 async function toggleGyro(){if(gyro){setGyro(false);return}setGyro(await requestGyro());}
 const jobs=useRef(new Map()),epoch=useRef(0),sequence=useRef(0),gesture=useRef(null),fade=useRef(),hold=useRef(),since=useRef(0);
 const [items,redraw]=useState([]),[size,setSize]=useState({width:1,height:1}),[ready,setReady]=useState(false);
 const [cameraError,setCameraError]=useState(''),[hint,setHint]=useState(''),[settings,setSettings]=useState(false),[pair,setPair]=useState(false),[fun,setFun]=useState(funPref),[fontSize,setFontSizeState]=useState(fontPref),[skin,setSkinState]=useState(skinPref),[glasses,setGlassesState]=useState(glassesPref),[scanMode,setScanModeState]=useState('single'),[modeFlash,setModeFlash]=useState(null),[shelfItems,setShelfItems]=useState([]),[shelfChips,setShelfChips]=useState(null),[shelfReading,setShelfReading]=useState(false),[shelfSel,setShelfSel]=useState([]),[dockCollapsed,setDockCollapsed]=useState(false),[cardHidden,setCardHidden]=useState(false),[typing,setTyping]=useState(false),[memPulse,setMemPulse]=useState(null),[memScenes,setMemScenes]=useState([]),[dedupCount,setDedupCount]=useState(0),[attachedIds,setAttachedIds]=useState([]),[manualTargetId,setManualTargetId]=useState(null),[manualField,setManualField]=useState('price'),[captureSheet,setCaptureSheet]=useState(null),[sitesOpen,setSitesOpen]=useState(false),[zoom,setZoom]=useState(1),[snapping,setSnapping]=useState(false),[detail,setDetail]=useState(null),[activeId,setActiveId]=useState(null);
 const [rulesOpen,setRulesOpen]=useState(false);   // Settings → 내 규칙 (src/Rules.jsx)
 const shelfItemsRef=useRef([]);shelfItemsRef.current=shelfItems;   // names already listed are sent along, so the next read lists new products
 const setFontSize=next=>{if(!['s','m','l'].includes(next))return;try{localStorage.setItem('howmuch-font',next)}catch{}setFontSizeState(next)};
 // AR mode (Beta): price tags are pinned to where the products are in the room by default (motion sensors keep them in place when
 // you turn away and back). Turning AR on is a tap, so iOS can be asked for motion access right here.
 const setSkin=next=>{if(next!=='frame'&&next!=='ar')return;if(next==='ar'&&!arAllowed())return;if(next==='ar')track('feature_used',{feature:'ar_mode'});try{localStorage.setItem('howmuch-skin',next)}catch{}setSkinState(next);if(next==='ar'&&gyroSupported())void requestGyro().then(ok=>{if(ok)setGyro(true)})};
 const setGlasses=next=>{const on=Boolean(next);if(on)track('feature_used',{feature:'glasses_mode'});try{localStorage.setItem('howmuch-glasses',on?'1':'0')}catch{}setGlassesState(on);if(on)setSkin('frame');else stopSpeaking()};
 const glassesRef=useRef(glasses);glassesRef.current=glasses;
 const speechUnlocked=useRef(false);
 // Scan modes: 'single' (the + crosshair, one product, online research), 'shelf' (whole view, reads every shelf tag for an
 // offline comparison in the store), 'off' (auto-scan paused). The background memory keeps running in every mode.
 const autoPaused=scanMode==='off';
 const scanModeRef=useRef(scanMode);scanModeRef.current=scanMode;setTrackContext({scan_mode:scanMode});const prevModeRef=useRef('single');
 const autoPausedRef=useRef(autoPaused);autoPausedRef.current=autoPaused;
 const MODES=['single','shelf','off'];
 const setScanMode=next=>{const cur=scanModeRef.current;if(next===cur)return;if(handsRef.current){handsRef.current.skip=handsRef.current.down>0;handsRef.current.until=0}if(cur!=='off')prevModeRef.current=cur;scanModeRef.current=next;autoPausedRef.current=next==='off';setScanModeState(next);
  haptic(next==='off'?'pause':cur==='off'?'resume':'tick');track('feature_used',{feature:next==='shelf'?'shelf_mode':'mode_switch',from:cur,to:next});setModeFlash({mode:next,at:Date.now()});setHint(t('mode.hint.'+next));if(next!=='shelf'){setShelfChips(null)}};
 const cycleMode=(dir=1)=>{const i=MODES.indexOf(scanModeRef.current);setScanMode(MODES[(i+dir+MODES.length)%MODES.length])};
 useEffect(()=>{if(!modeFlash)return;const id=setTimeout(()=>setModeFlash(null),900);return()=>clearTimeout(id)},[modeFlash]);
 // One toggle for the pause button, long-press on the camera and shaking the phone: a distinct haptic for pause and for resume.
 // Shake: pause ↔ the mode you were in.
 const toggleAutoPause=()=>setScanMode(scanModeRef.current==='off'?prevModeRef.current:'off');
 const toggleAutoPauseRef=useRef(toggleAutoPause);toggleAutoPauseRef.current=toggleAutoPause;
 const askWrapRef=useRef(null),draggingRef=useRef(false),attachedRef=useRef([]);
 const setDragging=React.useCallback(on=>{draggingRef.current=Boolean(on)},[]);attachedRef.current=attachedIds;
 const zoomRef=useRef(1),hwZoomRef=useRef(null),pinchRef=useRef(null);zoomRef.current=zoom;
 // Visual Intelligence: shelf decision, quiet background observation memory, snap-frame animation, live voice, and arm-fatigue freeze state.
 const [decision,setDecision]=useState(null),[decideBusy,setDecideBusy]=useState(false),[decidePhase,setDecidePhase]=useState('scanning'),[altIdx,setAltIdx]=useState(0);
 const [pickedHistory,setPickedHistory]=useState([]);
 const [observedMemory,setObservedMemory]=useState([]),[currentAisle,setCurrentAisle]=useState('');
 const observedMemoryRef=useRef([]);observedMemoryRef.current=observedMemory;
 const [lockPct,setLockPct]=useState(0),[snapAnim,setSnapAnim]=useState(null),snapIdRef=useRef(0);
 const [voiceListening,setVoiceListening]=useState(false),[voiceText,setVoiceText]=useState(''),[voiceLevel,setVoiceLevel]=useState(0);
 const [pickPos,setPickPos]=useState(null);
 const decideController=useRef(null),pickStop=useRef(null),pickSegController=useRef(null),lastCaptureRef=useRef(null),voiceRef=useRef(null),snapTimers=useRef([]),decisionOpenRef=useRef(false),listeningRef=useRef(false),modalOpenRef=useRef(false),skinRef=useRef(skin);
 decisionOpenRef.current=Boolean(decision||decideBusy);const decisionModeRef=useRef('');decisionModeRef.current=decision?.mode||'';const decideBusyRef=useRef(false);decideBusyRef.current=Boolean(decideBusy);const decisionBusyNow=()=>decideBusyRef.current;
 listeningRef.current=voiceListening;
 const acct=useAccount(),{onboarding}=acct,demoOn=acct.obStage==='demo';   // the onboarding pages and the demo hold scans and background reads
 // The onboarding demo (src/Demo.jsx, docs/ONBOARDING-V5.md): a 14-second script on the real UI over the live camera, local data
 // only. While demoOn, this layout effect (it runs before the demo's own effects) sets the user's state aside and gives the demo
 // a clear screen; its cleanup removes what the demo made and puts it all back — symmetric, so StrictMode / remounts stay sound.
 const sizeRef=useRef(size);sizeRef.current=size;
 useEffect(()=>{document.documentElement.classList.toggle('demo-on',demoOn)},[demoOn]);
 const demoMode=m=>{scanModeRef.current=m;autoPausedRef.current=m==='off';setScanModeState(m)};
 const shelfReset=()=>{setShelfItems([]);setShelfSel([]);setShelfChips(null);setShelfAisle('');shelfSeenRef.current=new Set();shelfSessionRef.current={aisle:'',pending:'',lastAt:0,cleared:true}};
 useLayoutEffect(()=>{
  if(!demoOn)return;
  // work in flight stops: a pending pick / snap, voice, and research still running (its card would never finish)
  segmentController.current?.abort();segmentController.current=null;pickSegController.current?.abort();pickSegController.current=null;
  for(const id of snapTimers.current)clearTimeout(id);snapTimers.current=[];setSnapAnim(null);
  voiceRef.current?.cancel();setVoiceListening(false);setVoiceText('');
  for(const o of [...jobs.current.values()])if(['segmenting','identifying','loading'].includes(o.phase))drop(o);
  const snap={mode:scanModeRef.current,skin:skinRef.current,jobs:[...jobs.current.entries()],activeId,
   shelf:{items:shelfItemsRef.current,sel:shelfSel,chips:shelfChips,aisle:shelfAisle,seen:shelfSeenRef.current,session:shelfSessionRef.current}};
  jobs.current.clear();shelfReset();
  setSettings(false);setList(false);setSitesOpen(false);setPair(false);setManualTargetId(null);setDetail(null);setDockCollapsed(false);setCardHidden(false);setFilter(null);setSkinState('frame');demoMode('single');closeDecision();sync();
  return()=>{
   jobs.current.clear();for(const [id,o] of snap.jobs)jobs.current.set(id,o);sync();
   closeDecision();setActiveId(snap.activeId??null);setLockPct(0);setSnapAnim(null);setModeFlash(null);
   const sh=snap.shelf;setShelfItems(sh.items);setShelfSel(sh.sel);setShelfChips(sh.chips);setShelfAisle(sh.aisle);shelfSeenRef.current=sh.seen;shelfSessionRef.current=sh.session;
   demoMode(snap.mode||'single');setSkinState(snap.skin||'frame');
   const html=document.documentElement;html.classList.add('demo-back');setTimeout(()=>html.classList.remove('demo-back'),450);   // the app's own dock fades back in
  };
 },[demoOn]);   // eslint-disable-line react-hooks/exhaustive-deps
 const demoApi=useRef(null);
 if(!demoApi.current)demoApi.current={
  size:()=>sizeRef.current,newId:()=>++sequence.current,addJob:o=>{jobs.current.set(o.id,o);sync()},history:()=>historyRef.current,unitLabel:(p,sz)=>unitLabelOf(p,sz),
  set:{lockPct:v=>setLockPct(v),snapAnim:v=>setSnapAnim(v),activeId:v=>setActiveId(v),decision:v=>setDecision(v),scanMode:m=>demoMode(m),modeFlash:v=>setModeFlash(v),shelfItems:v=>setShelfItems(v),shelfAisle:v=>setShelfAisle(v)}};   // arrows: some setters are declared further down
  const keysUi=useKeys();   // Settings → My API keys (src/Keys.jsx) counts as an open sheet
  // keys connected (or changed) while cards wait with "connect your keys": those searches run now with the same pictures
  const keySig=keysUi.keys?.apiKey?keysUi.keys.provider+'|'+keysUi.keys.model+'|'+keysUi.keys.apiKey.length+keysUi.keys.apiKey.slice(-4):'',lastKeySig=useRef(keySig);
  useEffect(()=>{if(keySig&&keySig!==lastKeySig.current){for(const o of jobs.current.values())if(o.phase==='needKeys'&&o.original)void research(o,null)}lastKeySig.current=keySig},[keySig]);   // eslint-disable-line react-hooks/exhaustive-deps
 const cs=useCountry(),[countryOpen,setCountryOpen]=useState(null);   // the two countries (src/lib/country.js); the country list: {kind:'current'|'residence', back: reopen Settings}
 modalOpenRef.current=Boolean(keysUi.sheet||detail||list||settings||pair||sitesOpen||rulesOpen||manualTargetId||captureSheet||onboarding||countryOpen||cs.picker);
 // Using the phone is the pause (no button): touching the screen — swiping or dragging cards, tapping / drawing to pick — stops
 // automatic scans (+, shelf, memory) until ~4.5 s after the last touch; an open view (detail, comparison, a sheet, the keyboard)
 // keeps them stopped until it closes. The camera itself stays on. The mode button and mode gestures don't count.
 // A spoken command shows in the ask bar while it runs (working animation), then a short done tick.
 // which language the mic listens in, visible on the page (the iPhone app's layout log prints the page classes: voice diagnosis)
useEffect(()=>{void country.start();try{document.documentElement.classList.add('speech-'+speechLocale(effectiveRegion()),'region-'+effectiveRegion(),'pref-'+getRegionPref(),'dev-'+String(navigator.languages?.[0]||navigator.language||'none').toLowerCase())}catch{}},[]);
 // Why automatic scanning is held right now — shown under the + / on the shelf view so the shopper knows it is waiting:
 // moving (motion sensor), hands on the screen (resumes ~4.5 s after the last touch), or a result / sheet open (until closed).
 // Shown only after it lasts 0.6 s, so a brief moment doesn't flash text.
 const [scanBlock,setScanBlock]=useState(null);
 useEffect(()=>{let since=0,cur=null,shown=null;const id=setInterval(()=>{
   const why=scanModeRef.current==='off'||captureRef.current!=null||document.hidden?null:phoneMoving()?'moving':handsBusy()?'touch':viewBusy()?'view':null;
   const now=performance.now();if(why!==cur){cur=why;since=now}
   const show=why&&now-since>=600?why:null;
   {const m=motionRef.current,h=document.documentElement;[...h.classList].filter(c=>c.startsWith('mv-')).forEach(c=>h.classList.remove(c));h.classList.add('mv-'+Math.round(m.rot)+'dps-'+Math.round(m.lin*10)/10+'ms2')}   // motion values for diagnosis (layout log)
   if(show!==shown){shown=show;setScanBlock(show);const h=document.documentElement;h.classList.remove('scan-moving','scan-touch','scan-view','scan-ok');h.classList.add('scan-'+(show||'ok'))}
  },200);return()=>clearInterval(id)},[]);
 const [voiceCmd,setVoiceCmd]=useState(null);
 useEffect(()=>{if(!voiceCmd)return;
  if(voiceCmd.done){const id=setTimeout(()=>setVoiceCmd(c=>c===voiceCmd?null:c),900);return()=>clearTimeout(id)}
  const id=setInterval(()=>{if(!decisionBusyNow()&&Date.now()-voiceCmd.at>1100)setVoiceCmd(c=>c===voiceCmd?{...c,done:true}:c);else if(Date.now()-voiceCmd.at>90000)setVoiceCmd(null)},200);return()=>clearInterval(id)},[voiceCmd]);
 const handsRef=useRef({down:0,downAt:0,until:0,skip:false});
 const handsBusy=()=>{const h=handsRef.current,now=performance.now();if(h.down>0&&now-h.downAt>15000)h.down=0;return h.down>0||now<h.until};
 // Views that hold scanning: the price comparison, the agent working on a question, detail / sheets / label scan, the keyboard.
 // An answer or pick card does not (after a typed or spoken question scanning goes on).
 const viewBusy=()=>decideBusyRef.current||decisionModeRef.current==='compare'||modalOpenRef.current||captureRef.current!=null||document.documentElement.classList.contains('kb-open');
 const scanHeld=()=>handsBusy()||viewBusy();
 useEffect(()=>{
  const ctl=e=>e.target?.closest?.('.mode-btn');
  const down=e=>{if(ctl(e))return;const h=handsRef.current;h.down++;h.downAt=performance.now()};
  const up=()=>{const h=handsRef.current;if(h.down<=0)return;h.down--;if(h.skip){h.skip=false;h.until=0;return}h.until=performance.now()+4500};
  const scroll=e=>{if(e.target?.closest?.('.dock,.strip,.card-deck,.shelf-panel'))handsRef.current.until=performance.now()+4500};
  addEventListener('pointerdown',down,true);addEventListener('pointerup',up,true);addEventListener('pointercancel',up,true);document.addEventListener('scroll',scroll,true);
  return()=>{removeEventListener('pointerdown',down,true);removeEventListener('pointerup',up,true);removeEventListener('pointercancel',up,true);document.removeEventListener('scroll',scroll,true)};
 },[]);
 skinRef.current=skin;

 const spatial=useRef(false),captureRef=useRef(null),sheetRef=useRef(null);sheetRef.current=detail;
 const [captureId,setCaptureId]=useState(null);
 const funRef=useRef(funPref());
 const mint=()=>({price:(1+Math.floor(Math.random()*9999))*1000,vibe:'person.vibe'+Math.floor(Math.random()*6)});
 function enableFun(value){try{localStorage.setItem('howmuch-fun',value?'on':'off')}catch{}funRef.current=value;setFun(value);for(const o of jobs.current.values()){if(o.phase==='person')o.coins=value?(o.coins??mint()):null;}sync()}
 const sync=()=>{if(alive.current)redraw(Array.from(jobs.current.values(),o=>({...o})))};
 useEffect(()=>{if(!ready)return;let last=canCapture(v.current);
   const timer=setInterval(()=>{const next=canCapture(v.current);if(next!==last){last=next;sync()}},150);
   return()=>clearInterval(timer)},[ready]);
 function wipe(){clearTimeout(hold.current);clearTimeout(fade.current);gesture.current=null;const c=pen.current;if(c){c.getContext('2d').clearRect(0,0,c.width,c.height);c.classList.remove('fade')}}
 // ── Same product, one card (rules in lib/same-product.js) ───────────────────────────────────────────────────────────────
 const researchName=o=>o.result?.identity?.model?[o.result.identity.brand,o.result.identity.model].filter(Boolean).join(' '):'';
 function twinOf(o){
  for(const x of jobs.current.values()){
   if(x===o||['error','person'].includes(x.phase))continue;
   const alike=Boolean(o.look&&x.look&&lookSim(o.look,x.look)>=LOOK_ALIKE);
   if(o.key&&x.key){if(sameName(o.key,x.key,alike))return x;continue}
   const a=researchName(o),b=researchName(x);if(a&&b&&sameName(a,b,alike))return x;
  }
  return null;
 }
 function mergeInto(o,twin,read){
  if(!jobs.current.has(o.id)||!jobs.current.has(twin.id))return;
  if(o.result&&!twin.result){const t=o;o=twin;twin=t}   // keep the card whose research has finished; drop the one still loading
  if(read)for(const [f,v] of [['originCountry',read.origin],['grade',read.grade],['ingredients',read.ingredients],['sizeText',read.sizeText]])if(v&&!twin[f])twin[f]=v;
  if(read&&Object.keys(read.nutrition||{}).length&&!twin.nutrition)twin.nutrition=read.nutrition;
  for(const f of ['storePrice','sizeText','unitLabel','originCountry','grade','ingredients','nutrition','optionPick'])if(twin[f]==null&&o[f]!=null)twin[f]=o[f];
  if(read?.storePrice&&twin.storePrice==null){twin.storePrice=read.storePrice;if(read.sizeText&&!twin.sizeText)twin.sizeText=read.sizeText;if(twin.storePrice&&twin.sizeText)twin.unitLabel=unitLabelOf(twin.storePrice,twin.sizeText)}
  if(!twin.key&&o.key)twin.key=o.key;
  twin.seenCount=(twin.seenCount||1)+1;twin.bumpAt=Date.now();
  track('card_merged',{by:o.key&&twin.key?'key':o.look&&twin.look&&lookSim(o.look,twin.look)>=LOOK_ALIKE?'photo+name':'name'});
  unpinNative(o.id);drop(o);setActiveId(twin.id);setFilter(null);haptic('tick');setHint(t('hint.same',{name:nameOf(twin)}));sync();
 }
 function drop(o){stopTrack(o);o.controller?.abort();jobs.current.delete(o.id);if(detail===o.id)setDetail(null);sync()}
 // Options (size, colour, count — lib/options.js): the shopper's pick sets the card's price everywhere (card, detail, compare,
 // dock) without a new search, and is remembered for the same product (identity key) on this device. An open comparison with
 // this card is worked out again with the new price.
 const optionKey=o=>o?.key||normKey(researchName(o)||'');
 function pickOption(id,opt,source){
  const o=jobs.current.get(id),v=o&&optionView(o);if(!v?.offer||!opt)return false;
  o.optionPick=choiceOf(v.offer,opt,source);rememberPick(optionKey(o),opt.name);
  track('feature_used',{feature:'option_pick',source});haptic('tick');setHint(t('option.picked',{name:opt.name}));sync();
  const sides=decision?.mode==='compare'?(decision.compare?.items||[decision.compare?.left,decision.compare?.right]).filter(Boolean).map(x=>String(x.id)):[];
  if(sides.length>=2&&sides.includes('j-'+id))setTimeout(()=>askDecisionRef.current(decision?.question||'',sides),60);
  return true;
 }
 // Cart (lib/cart.js, issue #101): the exact product, the option shown on the card (picked by tap / voice / automatically) and
 // its trusted sellers, cheapest first; the shopper buys on the shops' own pages. A card whose price depends on an option nobody
 // picked asks for the option first (its detail opens with the chips).
 const [cartOpen,setCartOpen]=useState(false);
 function openCart(via='button'){setDetail(null);setCartOpen(true);track('cart_open',{via,lines:cart.state().lines.filter(l=>!l.bought).length})}
 function cartLine(o,source){
  if(!cartable(o))return {error:'item'};
  const v=optionView(o);
  if(v?.options?.length&&!v.choice)return {error:'option'};
  return buildLine({key:optionKey(o),name:nameOf(o),option:v?.choice?.name||v?.fixed||'',offers:[...(o.result?.offers||[]),...(Array.isArray(o.sellers)?o.sellers:[])],currency:o.result?.representative?.currency||o.result?.estimate?.currency||unitOpts().currency,source});
 }
 function addToCart(ids,source,byVoice=false){
  const list=ids.map(id=>jobs.current.get(id)).filter(Boolean);let added=0,last='',err='';
  for(const o of list){const l=cartLine(o,source);if(l.error){err=err||l.error;continue}cart.add(l);added++;last=l.name;track('cart_add',cartAddEvent(l,source))}
  const say=added>1?t('cart.addedN',{n:added}):added?t('cart.added',{name:last}):t(err==='option'?'cart.needOption':err==='seller'?'cart.noSeller':'cart.needItem');
  if(added)haptic('success');else if(err==='option'&&list.length===1){setActiveId(list[0].id);setDetail(list[0].id)}
  setHint(say);
  if(byVoice||glassesRef.current){if(voiceRef.current?.isActive())voiceRef.current.speak(say,txt=>speakText(txt,locale()));else speakText(say,locale())}
  return added;
 }
 // Before checkout: an old line's fresh offers — the card's own research when it is fresher than 30 min (no new search),
 // else the seller search for that product. null: not checked (another country's money now, or the search failed).
 async function cartOffers(line,signal){
  if(line.currency!==unitOpts().currency)return null;
  const card=line.key?[...jobs.current.values()].find(o=>o.result&&!busyPhase(o.phase)&&optionKey(o)===line.key):null;
  const at=Date.parse(card?.result?.completedAt||'')||0;
  if(card&&Date.now()-at<FRESH_MS)return [...(card.result.offers||[]),...(Array.isArray(card.sellers)?card.sellers:[])];
  const s=line.sellers.find(x=>x.url===line.pick)||line.sellers[0];
  const res=await apiFetch(providerConfig().observeEndpoint.replace(/observe$/,'sellers'),{method:'POST',headers:{'content-type':'application/json'},body:apiBody({name:line.name,price:s.price,locale:locale(),...unitBody()}),signal:signal?anySignal([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000)});
  if(!res.ok)return null;const d=await res.json();return Array.isArray(d?.offers)?d.offers:null;
 }
 useEffect(()=>{const f=e=>{if(e.key===CART_KEY)cart.reload()};window.addEventListener('storage',f);return()=>window.removeEventListener('storage',f)},[]);
 function cancelJob(id){const o=jobs.current.get(id);if(!o)return;analytics.cardRemoved(id);unpinNative(id);if(o.position)ignored.current=[...ignored.current.slice(-7),o.position];since.current=performance.now();drop(o);setHint(t('hint.cancelled'));}
 // AR mode in the iOS app: the AR engine owns the camera and shares its frames (both the page and the AR pins use the camera).
 const startCamera=async()=>{const id=++cameraJob.current;setCameraError('');sceneBreak('reset',false);try{
  const shared=skinRef.current==='ar'&&nativeArAvailable()?startNativeAr({reset:()=>sync()}):null;
  if(!shared)stopNativeAr();
  if(!shared&&!navigator.mediaDevices?.getUserMedia)throw Error(t('cam.https'));
 const s=shared||await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960},frameRate:{ideal:20}},audio:false});   // ideal 20fps reduces mobile heat without OverconstrainedError on fixed-fps webcams
  if(id!==cameraJob.current||!alive.current){s.getTracks().forEach(t=>t.stop());return}
  stream.current?.getTracks().forEach(t=>t.stop());stream.current=s;v.current.srcObject=s;await v.current.play();if(alive.current)setReady(true);
 }catch(e){if(alive.current&&id===cameraJob.current)track('error',{where:'camera',message:e.name||e.message}),setCameraError(e.name==='NotAllowedError'?t(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!/HowMuchApp/.test(navigator.userAgent)?'exp.cam.ios':/Android/.test(navigator.userAgent)&&!/HowMuchApp/.test(navigator.userAgent)?'exp.cam.android':'cam.denied'):e.message||t('cam.error'))}};
 const busyPhase=ph=>['segmenting','identifying','loading'].includes(ph);
 // Opening a card's detail counts as having looked at it: its status dot goes away for good (even if it searches again).
 // Automatic first: the one option that fits what the card knows (label size, label text, name), else the option picked for
 // this product before. Checked again when the options' offer, the options or what the card knows change: an automatic pick
 // gives way to a later label size or a cheaper shop; the shopper's own pick (tap / voice) is never overridden.
 useEffect(()=>{let changed=false;for(const o of jobs.current.values()){
  if((o.optionPick&&o.optionPick.source!=='auto')||busyPhase(o.phase))continue;const v=optionView(o);if(!v?.offer){if(o.optionPick){o.optionPick=null;changed=true}continue}
  const sig=v.offer.url+'|'+v.options.map(x=>x.name).join('|')+'|'+(o.sizeText||'')+'|'+(o.label||'');if(o.optionSeen===sig)continue;o.optionSeen=sig;
  let next=v.choice,remembered=false;
  if(!next){const kept=rememberedPick(optionKey(o)),again=kept?v.options.find(x=>sameOption(x.name,kept)):null;if(again){next=choiceOf(v.offer,again,'auto');remembered=true}}
  const was=o.optionPick?.name||'';o.optionPick=next||null;changed=true;
  if(next&&!sameOption(next.name,was))track('feature_used',{feature:'option_pick',source:'auto',...(remembered?{remembered:true}:{})});
 }if(changed)sync()},[items]);
 useEffect(()=>{detailOpenRef.current=detail??null;if(detail==null)return;track('feature_used',{feature:'detail_open'});const o=jobs.current.get(detail);if(o&&o.result&&o.phase!=='person')void findSellers(o);   // opening the detail finds the sellers (once per product name)
  if(o&&!o.seen){o.seen=true;sync()}},[detail]);
 useEffect(()=>{alive.current=true;note({mode:'unified',outcome:'session'});return()=>{alive.current=false;stopNativeAr();++epoch.current;++cameraJob.current;wipe();stream.current?.getTracks().forEach(t=>t.stop());segmentController.current?.abort();decideController.current?.abort();pickStop.current?.();voiceRef.current?.cancel();for(const o of jobs.current.values()){stopTrack(o);o.controller?.abort()}}},[]);
 useEffect(()=>{if(!gate&&alive.current&&!stream.current)void startCamera()},[gate]);
 // AR mode: if the shared camera stops sending frames (e.g. back from the background), restart it.
 useEffect(()=>{if(skin!=='ar'||!nativeArAvailable())return;let last=-1,still=0;
  const id=setInterval(()=>{if(document.hidden||!nativeArActive())return;const n=globalThis.__howmuchArFrames||0;still=n===last?still+1:0;last=n;if(still>=2){still=0;void startCamera()}},1500);
  return()=>clearInterval(id)},[skin]);
 // Switching AR mode on or off swaps the camera source (shared AR camera in the app ↔ the normal camera).
 const skinStarted=useRef(skin);
 useEffect(()=>{if(skinStarted.current===skin)return;skinStarted.current=skin;if(stream.current&&nativeArAvailable())void startCamera()},[skin]);
 // Priced products get a 3D pin at their real place (AR mode in the app); cancelled ones lose it.
 useEffect(()=>{
  if(!nativeArActive()||!v.current?.videoWidth)return;
  for(const o of items){
   if(!o.position||o.phase==='person'||busyPhase(o.phase))continue;
   const price=priceOf(o,fun);if(!price)continue;
   const sc=toScreen(o.position,size,v.current);pinNative(o.id,clamp(sc.x+sc.width/2),clamp(sc.y+sc.height*.35),`${Array.from(nameOf(o)).slice(0,16).join('')} · ${price}`);
  }
  for(const id of pinnedIds())if(!items.some(o=>String(o.id)===id))unpinNative(id);
 },[items]);
 useLayoutEffect(()=>{const ro=new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));ro.observe(stage.current);return()=>ro.disconnect()},[]);
 // The shelf price tags of a + scan (src/lib/scan-tags.js): read by the phone or by the engine; the one that is this product's
 // (its text: the packaging filters, the name decides, a tie goes by position) puts its price on the card, "매장 · 온라인".
 function tagsArrived(o,info){if(!o||jobs.current.get(o.id)!==o)return;o.tagInfo={...o.tagInfo,...info,packaging:info.packaging||o.tagInfo?.packaging||[]};settleTags(o,o.result);}
 function settleTags(o,r){
  const info=o.tagInfo;if(!info||!Array.isArray(info.tags))return;
  const name=r?.identity?.model?[r.identity.brand,r.identity.model].filter(Boolean).join(' '):(r?.candidates?.[0]?.name||''),online=r?comparePrice(r).price:null;
  let d=decideTag({tags:info.tags,name,printed:[...(o.printedLines||[]),...(info.packaging||[])],box:o.tagCtx?.box||o.selection,online});
  // before the answer: the engine's own match (it knew Lens's name) for tags it read
  if(!r&&!d.match.confident&&info.matched>=0&&info.tags[info.matched]){const tag=info.tags[info.matched];d={match:{confident:true,index:info.matched,tag},tag,show:true,reason:''}}
  if(d.show){o.storeTag=d.tag;o.storePrice=d.tag.price;o.storeCurrency=unitOpts().currency;o.storeFrom='tag';const sz=tagSize(d.tag);if(sz)o.sizeText=sz;o.unitLabel=o.sizeText?unitLabelOf(o.storePrice,o.sizeText):'';
   if(!o.tagAnimated&&o.tagCtx&&(!o.tagThumb||o.tagThumb.for!==d.tag)){const th=tagThumb(o.tagCtx,d.tag.box);o.tagThumb=th?{...th,for:d.tag,at:Date.now()}:null}}
  else if(o.storeFrom==='tag'){o.storePrice=null;o.storeTag=null;o.storeFrom='';o.unitLabel='';o.tagThumb=null}
  o.tagReason=d.reason;sync();
 }
 const scanTagSummary=(o,r)=>{const info=o.tagInfo,rt=r?.tags,ctx=o.tagCtx;
  return {name_ms:o.nameMs??null,first_price_ms:o.firstPriceMs??null,lens_bytes:o.lensInfo?.bytes||0,lens_union:Boolean(o.lensInfo?.union),lens_q:Boolean(o.lensInfo?.q),
   tag_source:info?.source||rt?.source||(ctx?.active?(ctx.hasOcr?'device':'server'):'none'),tag_count:(info?.tags||rt?.list||[]).length,tag_matched:Boolean(o.storeTag),tag_ms:info?.ms??rt?.ms??null,
   store_price_shown:o.storeFrom==='tag'&&Number(o.storePrice)>0,name_corrected_by_tag:Boolean(rt?.nameCorrected||r?.lens?.tag_corrected)}};
 const research=async(o,source,labelDataUrl,modelHint)=>{
   const live=()=>jobs.current.get(o.id)===o&&alive.current;
   const start=performance.now(); o.phase='identifying'; o.error=null; o.result=null; o.plainResult=null; o.reused=null; o.refreshing=false; o.reusedMs=null; o.home=null; o.activity=[]; o.sellers=null; o.sellersFor=null; o.sellersLoading=false;
   if(modelHint)o.candidate={name:modelHint,confidence:1}; else if(labelDataUrl)o.candidate=o.label?{name:o.label,confidence:.9}:null;
   // The name as printed on the item (label read, original script) goes with the photo: research searches it and checks it against
   // the picture. A name the shopper typed replaces it. The romanized identity key (o.key) is only for matching cards.
   const labelText=!modelHint&&o.label?String(o.label).trim().slice(0,160):'';
   sync();
   let sent=null;   // the request as sent (kept on the card also when a refresh fails and the reused answer stays)
   const onPhase=e=>{if(!live())return;
     // The same product verified within the last hours (same country): its answer shows at once with its age ("12분 전 확인") while
     // the research runs again; the new answer replaces it (the card updates when it differs).
     if(e.phase==='reused'){if(o.result||!e.result)return;const r=e.result;o.result=r;o.reused={at:Date.now()-1000*(r.reuse?.ageSec||0)};o.refreshing=true;o.reusedMs=Math.round(performance.now()-start);o.preliminary=null;o.phase=r.status||'complete';
      if(r.identity?.model)o.candidate={name:[r.identity.brand,r.identity.model].filter(Boolean).join(' '),confidence:r.identity.confidence||.9};else if(r.candidates?.[0]?.name)o.candidate={name:r.candidates[0].name,confidence:r.candidates[0].confidence||.7};sync()}
     else if(o.refreshing){if(e.phase==='tags'&&Array.isArray(e.tags)){tagsArrived(o,{source:e.source==='device'?'device':'server',tags:e.tags,ms:e.ms,matched:e.matched});return}if(e.phase==='progress'){o.activity=Array.isArray(e.activity)?e.activity.slice(-8):[...(o.activity||[]),e.step].filter(Boolean).slice(-8);sync()}}   // the reused answer stays on screen while it is refreshed
     else if(e.phase==='researching'){o.phase='loading';o.candidate=e.candidate||o.candidate;if(e.candidate&&o.nameMs==null)o.nameMs=Math.round(performance.now()-(o.capturedAt||start));sync()}
     else if(e.phase==='preliminary'){o.preliminary={price:e.price,count:e.count,currency:e.currency||unitOpts().currency};if(o.firstPriceMs==null)o.firstPriceMs=Math.round(performance.now()-(o.capturedAt||start));sync()}
     else if(e.phase==='tags'){if(Array.isArray(e.tags))tagsArrived(o,{source:e.source==='device'?'device':'server',tags:e.tags,ms:e.ms,matched:e.matched})}   // the shelf tags the engine read in the frame
     else if(e.phase==='progress'){o.activity=Array.isArray(e.activity)?e.activity.slice(-8):[...(o.activity||[]),e.step].filter(Boolean).slice(-8);if(o.phase==='identifying')o.phase='loading';sync()}};
   try{
    // every search: the current country's shops and currency, with the shopper's residence and conversion choice (country.js);
    // a re-search (label, typed model) keeps the pictures but takes today's country context
    const pics=o.original ? (({region,currency,unitSystem,sites,extraRegions,overseas,residence,residenceCurrency,convert,locale,criteria,printedName,tags,tagMs,tagFrameDataUrl,lensQ,lensDataUrl,...p})=>p)(o.original) : {imageDataUrl:shrinkCanvas(source,768).toDataURL('image/jpeg',.8),cutoutDataUrl:await shrinkDataUrl(o.selection.cutoutDataUrl||cutout(source,o.selection),512),selection:{x:o.selection.x,y:o.selection.y,width:o.selection.width,height:o.selection.height,polygon:o.selection.polygon}};
    await country.beforeSearch();   // first scan with only the time zone: at most ~1.5 s for coarse GPS (data-only eSIMs keep the home time zone)
    if(!live())return;
    // no online shop search in this country: "tag reading + conversion" — the card asks for the price tag instead
    // the shopper's own keys are needed and missing (BYOK): "connect your keys" on the card, no request
    await keysReady();if(!live())return;
    if(needKeys()){o.original=pics.imageDataUrl?{...pics,locale:locale()}:o.original;o.phase='needKeys';o.byokCode='byok_required';o.activity=[];sync();track('research_failed',{reason:'byok_required',latency_ms:0});return}
    // the free trial (no keys of their own): its limit screen instead of a doomed request; Turnstile once before the first scan
    await experimentReady();if(!live())return;
    if(trialMode()){const k=blockedKind();if(k){o.original=pics.imageDataUrl?{...pics,locale:locale()}:o.original;o.phase='needKeys';o.byokCode='experiment_limit';o.limitKind=k;o.activity=[];sync();track('research_failed',{reason:'experiment_limit',latency_ms:0});showLimit(k);return}
     if(!await ensureVerified()){if(live()){o.phase='error';o.error=t('exp.verifyFail');sync()}return}if(!live())return}
    if(!country.state().supported){o.original=pics.imageDataUrl?{...pics,locale:locale()}:o.original;o.lastRequest=o.original;o.phase='tagOnly';o.activity=[];sync();return}
    const request={...pics,locale:locale(),...unitBody(),...(needsResearch(o.criteria)?{criteria:cleanCriteria(o.criteria)}:{})};   // a card's criteria that need facts go with a re-search (#94)
    // Google Lens takes at most 500 KB (src/lib/lens.js): a larger cut-out also goes as a small JPEG copy for it.
    if(!request.lensDataUrl&&dataUrlBytes(request.cutoutDataUrl)>LENS_MAX_BYTES){const l=await shrinkForLens(request.cutoutDataUrl);if(l)request.lensDataUrl=l;if(!live())return}
    // The text printed on the item, read by the phone (iPhone app, ~0.2 s, never more than 0.5 s): sent with the first search as
    // exact printed lines — the identifying models and the search agents use them as the name / brand / model as printed.
    if(!modelHint&&!o.printedLines&&source&&o.selection&&ocrAvailable()){let lines=null,closeUp=null;
     try{closeUp=shrinkCanvas(cropCanvas(source,cropRect({x:o.selection.x,y:o.selection.y,width:o.selection.width,height:o.selection.height},.08)),960);   // one crop, read and sent as it is
      lines=await Promise.race([readLines(closeUp).catch(()=>null),new Promise(r=>setTimeout(()=>r(null),500))])}catch{lines=null}   // optional: a failed read never stops the search
     if(!live()||o.controller.signal.aborted)return;   // cancelled or replaced while the phone read
     o.printedLines=(lines?.lines||[]).filter(l=>/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(String(l.t||''))).sort((a,b)=>(a.y-b.y)||(a.x-b.x)).map(l=>String(l.t).trim().slice(0,80)).slice(0,16);
     // The largest print (the label scan's rule): the product's name as the phone reads it. With it the server asks one model to
     // name the product instead of three, and starts the price search with this name at once.
     const big=bestPrintedName((lines?.lines||[]).filter(l=>typeof l?.t==='string')).trim().slice(0,80);o.printedName=(big.match(/\p{L}/gu)||[]).length>=4?big:'';
     // Same mechanism as the label scan: when the item carries legible text, that sharp close-up of the item (up to 960 px) goes
     // with the first search as the label picture — the identifying models read the print from it instead of the small cut-out.
     if(closeUp?.width>0&&closeUp?.height>0&&(o.printedLines.join('').match(/[\p{L}\p{N}]/gu)||[]).length>=4){try{o.autoLabel=closeUp.toDataURL('image/jpeg',.85)}catch{o.autoLabel=null}}}
    if(!modelHint&&o.printedLines?.length&&!request.printedLines)request.printedLines=o.printedLines;
    if(!modelHint&&!labelDataUrl&&!labelText&&o.printedName)request.printedName=o.printedName;   // a name the shopper typed (or a label scan's own read) replaces what was read
    if(labelDataUrl)o.autoLabel=null;   // a label scan's own picture replaces the automatic close-up
    // Shelf price tags (src/lib/scan-tags.js), first search only: the phone's tags when it has read them by now (never waited for),
    // else the downscaled frame for the engine's one tag-reading call; the small Lens picture (product + tag when the packaging
    // already names the tag) and Lens's text query.
    const tc=!o.original&&!modelHint&&!labelDataUrl&&!labelText?o.tagCtx:null;
    if(tc){const rf=requestFields(tc,{printed:o.printedLines||[]});Object.assign(request,rf.fields);o.lensInfo={bytes:rf.lensBytes,union:rf.lensUnion,q:Boolean(rf.lensQ)};
     if(o.storeFrom==='label'){o.storePrice=null;o.storeFrom='';o.unitLabel=''}}   // a guess of "the tag below" gives way to the matched tag
    const autoLabel=!labelDataUrl&&!modelHint&&!labelText&&o.autoLabel?o.autoLabel:null;   // only for the first search (and its retry), never with a typed name or a read label name
    sent=request;if(!o.lastRequest)o.lastRequest=request;   // a criteria search or home comparison asked while this runs (a reused answer on screen) has the pictures
    const r=await new HttpResearchProvider(providerConfig().researchEndpoint,providerConfig().jobsEndpoint).research({...request,...((labelDataUrl||autoLabel)&&{labelDataUrl:labelDataUrl||autoLabel}),...(modelHint&&{modelHint}),...(labelText&&{labelText}),...(imageSearchOn()&&{imageSearch:true,...(googleKey()&&{googleKey:googleKey()})})},o.controller.signal,onPhase);
    o.original=(r.status==='followup_required'||r.pricingMode==='type_estimate')?request:null;o.lastRequest=request;o.autoLabel=null;   // used once   // kept so "exact search with label" works for every card
    if(!live())return;
    const candidate=r.candidates?.[0];
    if(!(candidate&&person(candidate))&&!['no_result','error','research_unavailable'].includes(r.status))void scanCompleted({name:r.identity?.model?[r.identity.brand,r.identity.model].filter(Boolean).join(' '):candidate?.name||'',category:r.identity?.category||candidate?.category||''});   // the experiment's scan_completed (hashed product_key)
    if(o.firstPriceMs==null&&comparePrice(r).price)o.firstPriceMs=Math.round(performance.now()-(o.capturedAt||start));
    if(r.tags?.list&&!o.tagInfo)o.tagInfo={source:r.tags.source,tags:r.tags.list,ms:r.tags.ms,matched:r.tags.matched};   // tags read by the engine after the last phase
    settleTags(o,r);o.tagCtx?.release?.();   // the result's name decides which tag is this product's; its online price bounds the tag's (0.3×–3×)
    track('research_completed',{...researchSummary(r),...scanTagSummary(o,r),...(o.reusedMs!=null&&{reused_ms:o.reusedMs}),reused_final:Boolean(r.reuse),product:r.identity?.model?[r.identity.brand,r.identity.model].filter(Boolean).join(' '):candidate?.name||'',product_key:o.key||'',label_text:Boolean(labelText),latency_ms:Math.round(performance.now()-start),current_region:request.region||'',residence_region:request.residence||'',converted:Boolean(request.convert),criteria:criteriaKeys(request.criteria)});
    if(candidate&&person(candidate)){o.phase='person';o.result=null;o.coins=funRef.current?mint():null}
    else{o.result=r;o.refreshing=false;o.reused=r.reuse?{at:Date.now()-1000*r.reuse.ageSec}:null;o.optionPick=null;o.optionSeen='';o.phase=r.status||'complete';if(r.identity?.model)o.candidate={name:[r.identity.brand,r.identity.model].filter(Boolean).join(' '),confidence:r.identity.confidence||.9};else if(candidate?.name)o.candidate={name:candidate.name,confidence:candidate.confidence||.7};const twin=twinOf(o);if(twin){mergeInto(o,twin);return}}
    o.busyTries=0;note({mode:'unified',outcome:o.phase==='complete'||o.phase==='completed'?'success':o.phase,sourceCount:r.offers.length,latencyMs:Math.round(performance.now()-start)});sync();
    if(glassesRef.current&&o.phase!=='person'){const pr=summarizeCard(r).price;if(pr)speakText(`${nameOf(o)}, ${pr}`,locale())}
    if(o.phase!=='person'&&needsResearch(o.criteria)&&!request.criteria)void searchWithCriteria(o);   // criteria asked during a reuse refresh: searched on the fresh answer
    if(o.phase!=='person'&&detailOpenRef.current===o.id)void findSellers(o);   // sellers only for a product whose detail is open (owner, 2026-12-09: the automatic list was ~70 % of the inference cost)
   }catch(e){if(live()&&o.refreshing&&o.result)settleTags(o,o.result);o.tagCtx?.release?.();if(live()&&o.refreshing&&o.result){o.refreshing=false;o.phase=o.result.status||'complete';o.lastRequest=sent||o.lastRequest;o.autoLabel=null;sync();if(!o.controller.signal.aborted&&detailOpenRef.current===o.id)void findSellers(o);return}   // the refresh failed: the reused answer (with its age) stays
    const lim=limitOf(e);   // the free trial's limit: its screen (never an error), the card waits for keys like "connect your keys"
    if(live()&&lim){track('research_failed',{reason:'experiment_limit',latency_ms:Math.round(performance.now()-start)});o.phase='needKeys';o.byokCode='experiment_limit';o.limitKind=lim.kind;if(!o.original&&sent?.imageDataUrl)o.original=sent;sync();showLimit(lim.kind,lim.resetAt);return}
    if(live()&&e?.code==='experiment_verify'){if(!o.verifyRetried){o.verifyRetried=true;if(await ensureVerified({force:true})){if(live())void research(o,source,labelDataUrl,modelHint);return}}if(live()){o.phase='error';o.error=t('exp.verifyFail');sync()}return}
    // The server is full right now (too many searches at once): the card says "waiting" and tries again by itself, a little later
    // each time (about 2 minutes in all) — never a failed search. Nothing was counted for a refused try.
    if(live()&&e?.busy){const n=o.busyTries=(o.busyTries||0)+1;
     if(n<=8){o.phase='identifying';o.waiting=true;o.error=null;sync();setTimeout(()=>{if(!live()||!o.waiting)return;o.waiting=false;void research(o,source,labelDataUrl,modelHint)},Math.min(20000,1500*n));return}
     track('research_failed',{reason:'busy',latency_ms:Math.round(performance.now()-start)});o.waiting=false;o.busyTries=0;o.phase='error';o.error=t('busy.research');sync();return}
    const bc=byokCodeOfError(e);   // keys missing or refused: "connect your keys" (not a failed search)
    if(live()&&bc){noteByokError(bc);track('research_failed',{reason:bc,latency_ms:Math.round(performance.now()-start)});o.phase='needKeys';o.byokCode=bc;if(!o.original&&sent?.imageDataUrl)o.original=sent;sync();return}
    if(live()){track('research_failed',{reason:String(e.message||'').slice(0,160),latency_ms:Math.round(performance.now()-start)});o.phase='error';o.error=e.message;sync()}}
 };
 // Sellers after the price (async): comparison sites (Danawa…) fill their seller lists in the browser, so the agent searches the
 // shops themselves for the same product and brings back their product pages: every seller it can find, not only registered ones.
 const detailOpenRef=useRef(null);   // the job whose detail is open: only it gets a sellers search
 async function findSellers(o,asked=false){
  const r=o.result,name=r?.identity?.model?[r.identity.brand,r.identity.model].filter(Boolean).join(' '):(r?.candidates?.[0]?.name||o.candidate?.name||'');
  if(!name||name===t('card.object')||o.sellersFor===name)return;
  // the free trial: a seller list uses a free scan, so it runs only when the shopper asks for it (the detail's button)
  if(trialMode()&&!asked){if(!o.sellersAsk){o.sellersAsk=true;sync()}return}
  if(trialMode()){o.sellersAsk=false;const k=blockedKind();if(k){sync();showLimit(k,null,'sellers');return}}
  o.sellersFor=name;o.sellers=[];o.sellersLoading=true;sync();   // another product: the last one's shops go (they streamed in by merging)
  const price=r?.representative?.min||r?.estimate?.min||undefined;
  // Streamed: each batch of shops shows as soon as the server has it (the list grows; "finding sellers · n" stays until done).
  const mine=()=>jobs.current.get(o.id)===o&&o.sellersFor===name;
  try{
   const {readSellers,mergeSellers}=await import('./lib/research-stream.js');
   const res=await apiFetch(providerConfig().observeEndpoint.replace(/observe$/,'sellers'),{method:'POST',headers:{'content-type':'application/json',accept:'application/x-ndjson'},body:apiBody({name,price,category:r?.identity?.category||'',subcategory:r?.identity?.subcategory||'',locale:locale(),...unitBody(),stream:true}),signal:anySignal([o.controller.signal,AbortSignal.timeout(65000)])});
   if(res.status===401){const c=byokCodeOfError({code:(await res.json().catch(()=>null))?.error});if(c)noteByokError(c)}   // keys missing / refused: the keys row says so
   if(res.status===429){const lim=limitOf(await res.json().catch(()=>null));if(lim&&mine()){o.sellersFor=null;showLimit(lim.kind,lim.resetAt,'sellers')}}   // the free trial's limit: its screen
   if(res.ok&&trialMode())setTimeout(()=>void refreshExperiment(),1500);   // the counter after a seller list
   if(res.ok)await readSellers(res,batch=>{if(!mine())return;o.sellers=mergeSellers(o.sellers,batch);sync()});
  }catch{}finally{if(mine()){if(!Array.isArray(o.sellers))o.sellers=[];o.sellersLoading=false;sync()}}
 }
 // The shopper's criteria on a card (#94: "리뷰 좋은 걸로", "무설탕인 거", "배송 빠른 곳"): kept on the card as chips; the listings are
 // re-ranked in code at once (criteria-view.js). Criteria that need facts only research brings (rating, delivery, ingredients,
 // origin, a used price…) search the same product again with them — the agents look for listings that satisfy them and
 // report the evidence; the shown price stays until the answer is in. Code-only criteria (가성비, 큰 용량, 예산, 무료배송) add no agent.
 function applyCriteria(o,crit,via='text'){
  if(!o||!crit?.length)return;
  const before=researchSig(o.criteria);
  o.criteria=mergeCriteria(o.criteria,crit);setActiveId(o.id);setCardHidden(false);setDockCollapsed(false);
  track('feature_used',{feature:'criteria_apply',via,criteria:criteriaKeys(o.criteria)});
  restorePlain(o);sync();
  // only criteria that need facts search again, and only when they changed (a budget added to "리뷰 좋은" is ranked in code)
  if(researchSig(o.criteria)&&(researchSig(o.criteria)!==before||o.criteriaFailed))void searchWithCriteria(o);   // a failed one may be asked again
  else if(!researchSig(o.criteria)&&o.critController){o.critController.abort();o.critController=null;o.criteriaBusy=false;o.criteriaFailed=false}   // "새 제품으로" after "중고로": the used search in flight stops
  const say=t('crit.applied',{c:o.criteria.map(c=>criterionText(c,unitOpts().currency)).join(', ')});
  if(via==='voice'||glassesRef.current){if(voiceRef.current?.isActive())voiceRef.current.speak(say,txt=>speakText(txt,locale()));else speakText(say,locale())}
 }
 function removeCriterion(id,c){
  const o=jobs.current.get(id);if(!o)return;
  o.criteria=withoutCriterion(o.criteria,c);track('feature_used',{feature:'criteria_remove',criterion:c.key});
  // the search was for the old set: a set that no longer needs research stops it (cost), else its evidence still ranks
  if(!needsResearch(o.criteria)){o.critController?.abort();o.critController=null;o.criteriaBusy=false;o.criteriaFailed=false}
  restorePlain(o);sync();
 }
 const researchSig=list=>cleanCriteria(list).filter(c=>needsResearch([c])).map(criterionId).join('|');
 // A used-price answer replaced the card's listings; without "중고" (removed, or "새 제품" asked) the card's own new-price
 // listings come back — never a used price shown as the card's price without the chip.
 function restorePlain(o){
  if(!o.plainResult||o.result?.representative?.condition!=='used'&&!o.result?.offers?.every(x=>x.condition==='used'))return;
  if(cleanCriteria(o.criteria).some(c=>c.key==='condition'&&c.value==='used'))return;
  o.result=o.plainResult;o.plainResult=null;o.optionPick=null;o.optionSeen='';
 }
 async function searchWithCriteria(o){
  const base=o.lastRequest||o.original;if(!base)return;   // no pictures kept: ranked in code only
  o.critController?.abort();const ac=new AbortController();o.critController=ac;o.criteriaBusy=true;o.criteriaFailed=false;sync();
  const crit=cleanCriteria(o.criteria),start=performance.now(),prev=o.result;
  try{
   const pics=(({region,currency,unitSystem,sites,extraRegions,overseas,residence,residenceCurrency,convert,locale,criteria,printedName,printedLines,labelText,...p})=>p)(base);   // the confirmed name goes as modelHint: the phone's raw read stays out
   const r=await new HttpResearchProvider(providerConfig().researchEndpoint,providerConfig().jobsEndpoint).research({...pics,locale:locale(),...unitBody(),modelHint:nameOf(o),criteria:crit},anySignal([o.controller.signal,ac.signal]),()=>{});
   if(o.critController!==ac||jobs.current.get(o.id)!==o||o.result!==prev)return;
   track('research_completed',{...researchSummary(r),product:nameOf(o),product_key:o.key||'',latency_ms:Math.round(performance.now()-start),current_region:unitBody().region||'',criteria:criteriaKeys(crit),via:'criteria'});
   // a priced answer replaces the listings (with their evidence); otherwise what it found about the criteria is added
   if(r.offers?.length&&['complete','completed','partial'].includes(r.status)){if(!o.plainResult)o.plainResult=prev;o.result=r;o.optionPick=null;o.optionSeen=''}   // the plain answer is kept to come back to (restorePlain)
   else o.result={...prev,...(r.alternatives?{alternatives:r.alternatives}:{}),...(r.usedNotFound?{usedNotFound:true}:{}),criteria:crit};
  }catch(e){if(o.critController===ac&&!ac.signal.aborted&&!o.controller.signal.aborted&&jobs.current.get(o.id)===o){o.criteriaFailed=true;track('research_failed',{reason:String(e.message||'').slice(0,160),via:'criteria'})}}
  finally{if(o.critController===ac){o.critController=null;o.criteriaBusy=false;if(jobs.current.get(o.id)===o)sync()}}
 }
 // "한국이랑 비교해줘" / the detail's button: the same product searched in the shopper's RESIDENCE (its shops, its currency).
 // A price only when the answer is the same exact model; direct-import listings are kept but labelled; verdict at 10 % or more.
 async function compareHome(o,via='button'){
  const c=country.state();
  if(!o||!c.residence||!shopSearch(c.residence))return;
  const base=o.lastRequest||o.original;if(!base)return;
  track('compare_home_requested',{current:c.current,residence:c.residence,via});
  const prev=o.result,token={};o.homeToken=token;   // a newer search or comparison of this card makes this one stale
  o.home={status:'loading',residence:c.residence};sync();
  const fxP=country.loadFx();
  try{
   const pics=(({region,currency,unitSystem,sites,extraRegions,overseas,residence,residenceCurrency,convert,locale,criteria,printedName,printedLines,labelText,...p})=>p)(base);   // the confirmed name goes as modelHint: the phone's raw read stays out
   const {extraRegions,overseas,...ctx}=unitBody();
   const r=await new HttpResearchProvider(providerConfig().researchEndpoint,providerConfig().jobsEndpoint).research({...pics,locale:locale(),...ctx,region:c.residence,currency:c.residenceCurrency,sites:getSitePrefs(marketOf(c.residence)),modelHint:nameOf(o)},o.controller.signal,()=>{});
   const fx=await fxP;
   if(o.homeToken!==token||o.result!==prev||jobs.current.get(o.id)!==o)return;
   o.home={status:'done',residence:c.residence,view:homeCompare(o.result,r,{residence:c.residence,residenceCurrency:c.residenceCurrency,convert:(v,from,to)=>convertWith(fx,v,from,to),sameProduct:(a,b)=>!a||!b||sameName(a,b,true)})};
  }catch{if(o.homeToken!==token||o.result!==prev)return;o.home={status:'done',residence:c.residence,view:{status:'none'}}}
  if(jobs.current.get(o.id)===o)sync();
 }
 function refineModel(id,text){const o=jobs.current.get(id);if(o)o.labelScanToken=Symbol('edit');const hint=String(text||'').trim().slice(0,240);   // free product info: the agent reads it with the photo
if(!o?.original||!hint)return;o.candidate={name:hint,confidence:1};sync();void research(o,null,undefined,hint)}
 // Label / price-tag capture remembers the screen it was started from; Cancel (and a successful read) goes back there:
 // the item detail, the comparison (re-run with the new price), or the plain camera. The scan screen also offers typing
 // ("Type price · size" for a tag, "Type the model" for a label) as a sheet over it; cancelling that sheet returns to the scan.
 const labelReturnRef=useRef(null),capturePurposeRef=useRef('label'),captureTargetRef=useRef(null),captureSheetRef=useRef(null);captureSheetRef.current=captureSheet;
 const [capturePurpose,setCapturePurpose]=useState('label'),[labelReading,setLabelReading]=useState(false),[ocrLines,setOcrLines]=useState(null),[labelResult,setLabelResult]=useState(''),[labelDone,setLabelDone]=useState(false);
 const openCompareIds=()=>decision?.mode==='compare'?(decision.compare?.items||[decision.compare?.left,decision.compare?.right]).filter(Boolean).map(x=>String(x.id)).filter(Boolean):[];
 const currentScreen=()=>{const ids=openCompareIds();if(ids.length>=2)return {kind:'compare',decision,ids,question:decision?.question||'',basis:compareBasisRef.current};if(detail!=null)return {kind:'detail',id:detail};return null};
 // purpose: 'label' — one label / price-tag photo reads everything printed (model, price, size, origin, grade, ingredients if visible);
 // 'ingredients' — the ingredients / nutrition panel. Typing (model name, price, size in one sheet) is an option on the scan screen.
 const CAPTURE_HINT={label:'hint.label',ingredients:'hint.ingredients'};
 function startCapture(cid,purpose){if(needKeys()){setHint(t('keys.need'));openKeys(true);return}   // a label read needs the shopper's keys too
  purpose=purpose==='ingredients'?'ingredients':'label';track('feature_used',{feature:purpose==='ingredients'?'ingredients_scan':'label_scan'});labelReturnRef.current=currentScreen();capturePurposeRef.current=purpose;setCapturePurpose(purpose);closeDecision();segmentController.current?.abort();captureRef.current=cid;setCaptureId(cid);setCaptureSheet(null);setDetail(null);setHint(t(CAPTURE_HINT[purpose]||'hint.label'))}
 function beginLabel(o,purpose='label'){if(!o)return;if(!o.original&&o.lastRequest)o.original=o.lastRequest;if(!o.original&&o.selection?.cutoutDataUrl)o.original={imageDataUrl:o.selection.cutoutDataUrl,cutoutDataUrl:o.selection.cutoutDataUrl,selection:{x:o.selection.x,y:o.selection.y,width:o.selection.width,height:o.selection.height,polygon:o.selection.polygon},locale:locale(),...unitBody()};if(!o.original)return;startCapture(o.id,purpose)}
 function scanTagForHistoryId(histId,purpose='label'){
  const s=String(histId||'');
  if(s.startsWith('j-')){const job=jobs.current.get(Number(s.slice(2)));if(job){beginLabel(job,purpose);return}}
  if(s)startCapture('m:'+s,purpose);   // a background-memory item: the tag read updates that item, not the active card
 }
 const restoreScreen=(ret,changed)=>{
  if(ret?.kind==='compare'){setDecision(ret.decision);compareBasisRef.current=ret.basis||{};if(changed)setTimeout(()=>askDecisionRef.current(ret.question,ret.ids),120);return true}
  if(ret?.kind==='detail'){if(jobs.current.has(ret.id))setDetail(ret.id);return true}
  return false;
 };
 function finishCapture(changed){clearTimeout(labelHoldRef.current?.timer);labelHoldRef.current=null;labelFrozenRef.current=false;const ret=labelReturnRef.current;labelReturnRef.current=null;captureRef.current=null;captureTargetRef.current=null;setCaptureId(null);setCaptureSheet(null);setHint('');return restoreScreen(ret,changed)}
 // What a label / tag / ingredients read adds to a card. ingredientsNeeded: this product has a panel worth scanning that was not readable yet.
 function applyLabel(o,meta){
  if(meta.storePrice){o.storePrice=meta.storePrice;o.storeCurrency=unitOpts().currency}if(meta.sizeText)o.sizeText=meta.sizeText;if(meta.origin)o.originCountry=meta.origin;if(meta.grade)o.grade=meta.grade;
  if(meta.ingredients){o.ingredients=meta.ingredients;o.ingredientsCut=Boolean(meta.ingredientsCut)}if(Object.keys(meta.nutrition||{}).length)o.nutrition=meta.nutrition;if(meta.category)o.labelCategory=meta.category;   // "내 규칙" reads the ingredients and the category (lib/my-rules.js)
  if(meta.hasIngredients||o.ingredients)o.needsIngredients=false;else if(meta.ingredientsNeeded)o.needsIngredients=true;
  if(o.storePrice&&o.sizeText)o.unitLabel=unitLabelOf(o.storePrice,o.sizeText);sync();
 }
 // holdMs: keep the scan frame (the read text highlighted) on screen that long after the work has started — the price search
 // no longer waits for that animation.
 const labelHoldRef=useRef(null),labelFrozenRef=useRef(false);   // the result being shown before the frame closes; box tracking paused meanwhile
 function endLabel(send,autoDataUrl,autoHint,meta,holdMs=0){
   if(labelHoldRef.current){finishCapture(labelHoldRef.current.changed);return}   // Cancel while the read is shown: it is already applied
   const cid=captureRef.current;
   const close=changed=>{if(holdMs>0){labelFrozenRef.current=true;labelHoldRef.current={changed,timer:setTimeout(()=>{if(captureRef.current===cid)finishCapture(changed)},holdMs)}}else finishCapture(changed)};
   if(typeof cid==='string'&&cid.startsWith('m:')){
    const mid=cid.slice(2);
    if(meta)setObservedMemory(prev=>prev.map(x=>{if(String(x.id)!==mid)return x;const sp=meta.storePrice??x.storePrice,st=meta.sizeText||x.sizeText;return {...x,storePrice:sp,storePriceText:sp?formatPrice(sp,unitOpts().currency):x.storePriceText,sizeText:st,unitLabel:sp&&st?unitLabelOf(sp,st):x.unitLabel,origin:meta.origin||x.origin,grade:meta.grade||x.grade,ingredients:meta.ingredients||x.ingredients,ingredientsCut:meta.ingredients?Boolean(meta.ingredientsCut):x.ingredientsCut,category:meta.category||x.category,nutrition:Object.keys(meta.nutrition||{}).length?meta.nutrition:x.nutrition}}));
    close(Boolean(meta));return;
   }
   const o=jobs.current.get(cid);
   if(!o){finishCapture(false);return}
   o.labelScanToken=Symbol('scan');   // a later read of an earlier scan never lands on this one
   if(meta)applyLabel(o,meta);
   const purpose=capturePurposeRef.current;
   const read=String(autoHint||'').trim().slice(0,160);
   if(read&&purpose!=='ingredients'){o.label=read;o.candidate={name:read,confidence:1};sync();}
   const shot=purpose!=='ingredients'&&send&&(autoDataUrl||canCapture(v.current))?(autoDataUrl||snapZoomed().toDataURL('image/jpeg',.90)):null;   // an ingredients panel does not re-run the price search
   if(shot)void research(o,null,shot);   // the label's name goes as labelText (read off the item), not as a typed hint
   close(Boolean(meta));
 }
 // Label scan (owner, 2026-12-08): no box at first. A box appears around what looks like a label — the printed text the phone
 // reads (its biggest group of lines), or the object it sits on (the phone's cut-out / the server's segmenter) when the text is
 // on it, or the object alone before any text is legible. The camera stays live (owner: "the screen must not stop"): while the
 // legible frame is read, the box keeps following the object / text block in real time, and a dot runs once over each line,
 // left to right — drawn inside the box, so it moves with the item. A found label plays the scan-complete check.
 const [labelBox,setLabelBox]=useState(null);
 const labelSelRef=useRef(null),lookDoneRef=useRef(0),lookNowRef=useRef(null);   // lookDone: when the cut-out last answered; lookNow: ask it at once   // the object's box (frame coordinates), from the cut-out
 useEffect(()=>{
  labelSelRef.current=null;
  if(captureId==null||!ready||capturePurpose!=='label')return;
  let off=false,busyBox=false,lastSam=0;
  const look=async()=>{
   if(off||busyBox||!canCapture(v.current))return;busyBox=true;
   try{
    const src=shrinkCanvas(snapZoomed(),480);let sel=null;
    if(liftAvailable()){const r=await lift(src,{point:{x:.5,y:.5},anySize:true}).catch(()=>null);sel=r?.selection||null}
    else if(!noSegmenter()&&performance.now()-lastSam>1600){lastSam=performance.now();const seg=await new HttpSegmentationProvider(providerConfig().segmentationEndpoint).segment({imageDataUrl:src.toDataURL('image/jpeg',.7),point:{x:.5,y:.5},boxOnly:true,signal:AbortSignal.timeout(3000)}).catch(()=>null);sel=seg?.selections?.[0]||null}
    else return;
    if(off)return;
    labelSelRef.current=sel&&sel.width*sel.height>=MIN_AREA?(sel.width*sel.height>.8?{x:.02,y:.02,width:.96,height:.96}:{x:sel.x,y:sel.y,width:sel.width,height:sel.height}):null;
   }finally{busyBox=false;lookDoneRef.current=performance.now()}
  };
  lookNowRef.current=look;look();const id=setInterval(look,450);
  return()=>{off=true;clearInterval(id);labelSelRef.current=null};
 },[captureId,ready,capturePurpose]);
 useEffect(()=>{
  if(captureId==null||!ready)return;
  let lastLines=[],phoneTries=0,region=null,found0=null,legibleSince=0;
  let cancelled=false,lastSent=performance.now()-3500;   // without legible text: a first read after 2.5 s, then every 6 s
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const vid=()=>v.current;
  const toScr=b=>{const vd=vid();return vd?.videoWidth?toScreen({...b,polygon:boxToPoly(b)},size,vd):b};
  const screenLines=lines=>lines.map(l=>{const sc=toScr({x:l.x,y:l.y,width:l.w,height:l.h});const x0=clamp(sc.x-.006,0,1),y0=clamp(sc.y-.004,0,1),x1=clamp(sc.x+sc.width+.006,0,1),y1=clamp(sc.y+sc.height+.004,0,1);return {t:String(l.t).trim(),x:x0,y:y0,w:x1-x0,h:y1-y0}}).filter(l=>l.w>.01&&l.h>.004).slice(0,12);   // clipped to the screen; lines off screen are not drawn
  const showBox=b=>setLabelBox(b?fitLabelBox(toScr(b)):null);
  const loop=async()=>{
   await wait(200);
   while(!cancelled){
    if(captureSheetRef.current||!canCapture(v.current)){legibleSince=0;await wait(300);continue}   // paused while the typing sheet is open
    const frame=snapZoomed();
    let legible=false;
    if(ocrAvailable()){
     const rd=await readLines(shrinkCanvas(frame,960));if(cancelled)return;
     const onScreen=(rd?.lines||[]).filter(l=>{const sc=toScr({x:l.x,y:l.y,width:l.w,height:l.h}),cx=sc.x+sc.width/2,cy=sc.y+sc.height/2;return cx>=0&&cx<=1&&cy>=0&&cy<=1});   // the camera view is cropped at the sides: text the shopper cannot see never counts
     const found=labelRegion(onScreen,labelSelRef.current,capturePurposeRef.current==='ingredients');found0=found;region=found.box;lastLines=found.lines;showBox(region);
     legible=(found.lines.map(l=>l.t).join('').match(/[\p{L}\p{N}]/gu)||[]).length>=4;
     if(!legible)legibleSince=0;else if(!legibleSince){legibleSince=performance.now();void lookNowRef.current?.()}
     if(legible&&liftAvailable()&&lookDoneRef.current<legibleSince+1&&performance.now()-legibleSince<LABEL_SETTLE_MAX_MS){await wait(80);continue}   // the phone first checks which item the text is on (a sign behind must not win); at most 0.9 s
     if(!legible&&performance.now()-lastSent<6000){await wait(rd?150:300);continue}   // nothing legible yet (still ask the server every 6 s)
    }else{region=labelSelRef.current;found0=null;lastLines=[];showBox(region);if(performance.now()-lastSent<6000){await wait(250);continue}}
    // read this frame; the camera stays live and the box keeps tracking the item; the dot runs over the lines, inside the box
    lastSent=performance.now();setLabelReading(true);
    {const bs=region?fitLabelBox(toScr(region)):null,list=bs?screenLines(lastLines).map(l=>({...l,x:(l.x-bs.x)/bs.width,y:(l.y-bs.y)/bs.height,w:l.w/bs.width,h:l.h/bs.height})).filter(l=>l.x>-.05&&l.x<1&&l.y>-.05&&l.y<1):[];setOcrLines(list.length?{at:Date.now(),list}:null)}   // line positions relative to the box
    setHint(t(legible?'hint.labelHeld':'hint.label'));
    let tracking=true;const track1=async()=>{while(tracking&&!cancelled){await wait(250);if(!tracking||cancelled||!canCapture(v.current))break;   // the box follows the item while it is read
      if(ocrAvailable()){const rd=await readLines(shrinkCanvas(snapZoomed(),720));if(!tracking||cancelled)break;const live=(rd?.lines||[]).filter(l=>{const sc=toScr({x:l.x,y:l.y,width:l.w,height:l.h}),cx=sc.x+sc.width/2,cy=sc.y+sc.height/2;return cx>=0&&cx<=1&&cy>=0&&cy<=1});const f=labelRegion(live,labelSelRef.current,capturePurposeRef.current==='ingredients');if(f.box)showBox(f.box)}
      else if(labelSelRef.current)showBox(labelSelRef.current)}};
    void track1();
    try{
     const rect=region&&!found0?.whole&&region.width*region.height>=.04&&region.width*region.height<.8?cropRect(region):null,crop=rect?cropCanvas(frame,rect):frame,inCrop=l=>rect?{x:(l.x-rect.x)/rect.w,y:(l.y-rect.y)/rect.h,w:l.w/rect.w,h:l.h/rect.h}:{x:l.x,y:l.y,w:l.w,h:l.h};
     const labelUrl=shrinkCanvas(crop,960).toDataURL('image/jpeg',.88);
     // Fast path (owner: "scan label is too slow"): the server read takes ~4 s. When the phone already reads the name clearly,
     // the scan completes after {LABEL_FAST_MS} ms with the phone's text and the label picture (the price search starts), and the
     // server's fuller read (price, size, origin, ingredients) is added to the card when it arrives.
     const cidAtRead=captureRef.current,fastName=capturePurposeRef.current==='label'?bestPrintedName(lastLines):'',fastOk=legible&&(fastName.match(/\p{L}/gu)||[]).length>=4;
     const readP=apiFetch(providerConfig().observeEndpoint,{method:'POST',headers:{'content-type':'application/json'},body:apiBody({mode:capturePurposeRef.current==='ingredients'?'ingredients':'label',frameDataUrl:labelUrl,locale:locale(),...unitBody(),...(lastLines.length?{ocr:lastLines.slice(0,24).map(l=>({t:String(l.t).trim().slice(0,80),...inCrop(l)}))}:{})}),signal:AbortSignal.timeout(9500)}).then(r=>r.ok?r.json():r.status===401?r.json().then(b=>({__error:401,byok:byokCodeOfError({code:b?.error})}),()=>({__error:401})):r.status===429?r.json().then(b=>({__error:429,limit:limitOf(b)}),()=>({__error:429})):{__error:r.status}).catch(()=>({__error:'network'}));   // a server / network error is not "no label"
     let d=fastOk?await Promise.race([readP.then(x=>x?.__error?wait(Math.max(0,LABEL_FAST_MS-(performance.now()-lastSent))).then(()=>'fast'):x),wait(LABEL_FAST_MS).then(()=>'fast')]):await readP;
     if(cancelled)return;
     if(d?.limit){showLimit(d.limit.kind,d.limit.resetAt,'label');endLabel(false);return}   // the free trial's limit
     if(d?.byok){noteByokError(d.byok);setHint(t(d.byok==='byok_invalid'?'keys.need.invalid':d.byok==='byok_quota'?'keys.need.quota':'keys.need'));endLabel(false);openKeys(true);return}   // keys missing / refused: no retry loop
     if(d?.__error){track('label_read_error',{status:String(d.__error)});setHint(t('hint.label'));legibleSince=0;await wait(600);continue}   // try again quietly; the shopper did nothing wrong
     let lateToken=null;
     if(d==='fast'){
      const t0=lastSent;void readP.then(late=>{track('label_read_late',{found:Boolean(late?.hasLabel),latency_ms:Math.round(performance.now()-t0)});if(!late?.hasLabel||late.__error||typeof cidAtRead!=='number')return;const o=jobs.current.get(cidAtRead);if(o&&o.labelScanToken===lateToken)applyLabel(o,late)});   // the fuller read lands on the card later — only on the scan that asked for it
      d={hasLabel:true,modelHint:fastName,viaPhone:true,fast:true};
     }
     const phoneText=capturePurposeRef.current==='label'?bestPrintedName(lastLines):'';
     if(d&&!d.hasLabel&&(phoneText.match(/\p{L}/gu)||[]).length>=4&&++phoneTries>=2)d={...d,hasLabel:true,modelHint:phoneText,viaPhone:true};   // only a real "no label" answer counts (not a server error): the phone reads it, the model keeps saying no label
     track('label_read',{via_phone:Boolean(d?.viaPhone),fast:Boolean(d?.fast),ocr_lines:lastLines.length,region:region?(labelSelRef.current&&region===labelSelRef.current?'object':'text'):'none',purpose:capturePurposeRef.current==='ingredients'?'ingredients':'label',found:Boolean(d?.hasLabel),latency_ms:Math.round(performance.now()-lastSent),category:d?.category||'',subcategory:d?.subcategory||'',cropped:crop!==frame});
     if(d?.hasLabel){
      // scan complete: the check and the name on the still; the price search starts at once and the frame stays a moment
      const readTxt=[d.modelHint,d.storePrice?dual(formatPrice(d.storePrice,unitOpts().currency)):'',d.sizeText].filter(Boolean).join(' · ')||(d.ingredients?String(d.ingredients).slice(0,40):'');
      tracking=false;setLabelDone(true);if(readTxt)setLabelResult(readTxt);
      setHint(d.modelHint?t('hint.labelFound',{text:d.modelHint}):'');endLabel(true,labelUrl,d.modelHint||undefined,d,readTxt?900:0);if(d.fast&&typeof cidAtRead==='number')lateToken=jobs.current.get(cidAtRead)?.labelScanToken??null;return}
     setHint(t('hint.labelAgain'));   // not readable: live again, ask to show it again
    }catch{}finally{tracking=false;if(!cancelled&&!labelHoldRef.current){setLabelReading(false);setOcrLines(null);if(!region)setLabelBox(null)}}
    legibleSince=0;await wait(800);   // a moment to move the item before the next read (the object box refreshes meanwhile)
   }
  };
  void loop();
  return()=>{cancelled=true;setLabelReading(false);setOcrLines(null);setLabelResult('');setLabelDone(false);setLabelBox(null)};
 },[captureId,ready]);
 // Camera pinch-to-zoom (1.0x - 4.5x): uses hardware optical/digital track zoom when exposed, otherwise clean digital preview + cropped snapshot. Never zooms the web page UI.
 const applyCameraZoom=next=>{
  const z=Math.max(1,Math.min(4.5,Math.round(next*20)/20));
  zoomRef.current=z;setZoom(z);
  const track=stream.current?.getVideoTracks?.()[0];
  if(track?.getCapabilities){
   try{
    const caps=track.getCapabilities();
    if(caps?.zoom){
     const hz=Math.max(caps.zoom.min,Math.min(caps.zoom.max,caps.zoom.min+(z-1)*(caps.zoom.max-caps.zoom.min)/3.5));
     hwZoomRef.current=true;
     void track.applyConstraints({advanced:[{zoom:hz}]}).catch(()=>{hwZoomRef.current=false});
     return;
    }
   }catch{}
  }
  hwZoomRef.current=false;
  if(skinRef.current!=='frame'){zoomRef.current=1;setZoom(1);}   // AR mode: hardware zoom only, overlays assume an unscaled preview
 };
 useEffect(()=>{
  const block=e=>e.preventDefault();
  document.addEventListener('gesturestart',block,{passive:false});
  document.addEventListener('gesturechange',block,{passive:false});
  return()=>{document.removeEventListener('gesturestart',block);document.removeEventListener('gesturechange',block)};
 },[]);
 const snapZoomed=()=>snapshot(v.current,hwZoomRef.current?1:zoomRef.current);
 // Keyboard: the camera stays full-screen and never resizes. --kb (keyboard height) lifts only the ask bar, its attached chips
 // and open sheets above the keyboard. The iOS app sends the exact height (`howmuch-kb`); browsers use visualViewport; on
 // Android the WebView itself shrinks (adjustResize), seen as a drop in innerHeight. While typing, the dock folds to one line.
 useEffect(()=>{
  const root=document.documentElement,vv=window.visualViewport;let nativeH=null,tallest=window.innerHeight;
  const focused=()=>/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName||'');
  const apply=h=>{h=Math.max(0,Math.round(h));root.style.setProperty('--kb',h+'px');tallest=Math.max(tallest,window.innerHeight);const on=focused()&&(h>60||tallest-window.innerHeight>120);root.classList.toggle('kb-open',on);setTyping(on)};
  const fromViewport=()=>{if(window.scrollY||window.scrollX)window.scrollTo(0,0);if(nativeH!=null){apply(nativeH);return}apply(vv&&focused()?window.innerHeight-vv.height-vv.offsetTop:0)};
  const onNative=e=>{nativeH=Number(e.detail?.h)||0;if(!nativeH){window.scrollTo(0,0)}apply(nativeH)};
  const onFocusChange=()=>setTimeout(fromViewport,60);
  const onVis=()=>{if(!document.hidden){window.scrollTo(0,0);setTimeout(fromViewport,120)}};
  fromViewport();
  window.addEventListener('howmuch-kb',onNative);vv?.addEventListener('resize',fromViewport);vv?.addEventListener('scroll',fromViewport);window.addEventListener('resize',fromViewport);
  document.addEventListener('focusin',onFocusChange);document.addEventListener('focusout',onFocusChange);document.addEventListener('visibilitychange',onVis);window.addEventListener('pageshow',onVis);
  return()=>{window.removeEventListener('howmuch-kb',onNative);vv?.removeEventListener('resize',fromViewport);vv?.removeEventListener('scroll',fromViewport);window.removeEventListener('resize',fromViewport);document.removeEventListener('focusin',onFocusChange);document.removeEventListener('focusout',onFocusChange);document.removeEventListener('visibilitychange',onVis);window.removeEventListener('pageshow',onVis);root.style.removeProperty('--kb');root.classList.remove('kb-open')};
 },[]);
 // The dock sits right above the ask bar whatever its height (attached order chips, multi-line text).
 useEffect(()=>{const el=askWrapRef.current;if(!el||typeof ResizeObserver==='undefined')return;const set=()=>document.documentElement.style.setProperty('--ask-h',Math.round(el.getBoundingClientRect().height)+'px');set();const ro=new ResizeObserver(set);ro.observe(el);return()=>ro.disconnect()},[captureId]);
 // Phone movement from the motion sensor (see onMotion below): while moving, nothing is scanned automatically.
 const MOVE_ROT=35,MOVE_ACC=1.2,MOVE_CALM_MS=700;
 const motionRef=useRef({ok:false,movingUntil:0,rot:0,lin:0});
 const phoneMoving=()=>performance.now()<motionRef.current.movingUntil;
 // Shake phone (native iOS `howmuch-shake` event OR Web `devicemotion` accelerometer peak) to toggle Auto-Scan Lock.
 useEffect(()=>{
  let lastShake=0;
  // One shake toggles once (iOS reports a long shake as two, 1.5–2 s apart: it paused and resumed at once). Shelf mode is used
  // by sweeping the phone along the shelf, which iOS also reports as shakes (owner's phone: shelf → pause → shelf … every 2 s
  // while scanning a shelf), so shakes don't pause it there; the mode button, a long press or "일시정지" do.
  const toggleLock=()=>{
   const now=performance.now();if(now-lastShake<2500)return;lastShake=now;
   if(scanModeRef.current==='shelf'){shelfDiag().shakes_ignored++;return}
   track('feature_used',{feature:'shake_pause',trigger:'shake'});
   toggleAutoPauseRef.current();
  };
  const onMotion=e=>{
   const a=e.accelerationIncludingGravity||e.acceleration;if(!a)return;
   const mag=Math.hypot(a.x||0,a.y||0,a.z||0);
   if(mag>25)toggleLock();
   // Moving: turning the phone (> MOVE_ROT °/s) or carrying it while walking (> MOVE_ACC m/s², gravity removed). Automatic scans
   // wait until it has been calm for MOVE_CALM_MS — the camera image can't tell (a plain floor looks the same while you walk).
   const r=e.rotationRate,l=e.acceleration,rot=r?Math.hypot(r.alpha||0,r.beta||0,r.gamma||0):0,lin=l?Math.hypot(l.x||0,l.y||0,l.z||0):0,m=motionRef.current;
   if(r||l){if(!m.ok){m.ok=true;document.documentElement.classList.add('motion-ok')}m.rot=Math.max(rot,m.rot*.8);m.lin=Math.max(lin,m.lin*.8);if(rot>MOVE_ROT||lin>MOVE_ACC)m.movingUntil=performance.now()+MOVE_CALM_MS}
  };
  // iPhone app: the app sends the phone's movement itself (no permission prompt); browsers use devicemotion above.
  const onAppMotion=e=>{const d=e.detail||{},m=motionRef.current;if(!m.ok){m.ok=true;document.documentElement.classList.add('motion-ok')}m.rot=Math.max(+d.rot||0,m.rot*.8);m.lin=Math.max(+d.lin||0,m.lin*.8);if(d.rot>MOVE_ROT||d.lin>MOVE_ACC)m.movingUntil=performance.now()+MOVE_CALM_MS};
  window.addEventListener('howmuch-shake',toggleLock);
  window.addEventListener('devicemotion',onMotion);
  window.addEventListener('howmuch-motion',onAppMotion);
  return()=>{window.removeEventListener('howmuch-shake',toggleLock);window.removeEventListener('devicemotion',onMotion);window.removeEventListener('howmuch-motion',onAppMotion)};
 },[]);
 function pauseForSpatial(){spatial.current=true;++cameraJob.current;segmentController.current?.abort();setReady(false);stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;if(v.current)v.current.srcObject=null}
 function resumeFromSpatial(){spatial.current=false;if(alive.current)void startCamera()}
 const trackApi=useMemo(()=>new HttpTrackProvider(providerConfig().trackEndpoint),[]);
 function stopTrack(o){o.stop?.();if(o.trackSid){const sid=o.trackSid;o.trackSid=null;o.trackReady=false;void trackApi.end(sid)}}
 // The scene is gone (lens covered, dark, camera switched or turned around, app came back from the background): nothing may stay on screen.
 // Tracks stop, outlines go, and only a fresh look at the picture may bring an object back (appearance must match). Lost memory of where it was is dropped too
 // unless the phone's own motion sensors can still place it ('cut' with sensors).
 const blindRef=useRef(false),segBackoff=useRef(0);
 function sceneBreak(kind,sensors){
  if(kind==='recovered'){blindRef.current=false;for(const o of jobs.current.values())if(!o.position)o.refineNeeded=true;return}   // look again at once; only a matching appearance brings an outline back
  if(kind==='blind')blindRef.current=true;
  const wipe=kind!=='cut'||!sensors;
  for(const o of jobs.current.values()){
   if(kind==='cut'&&o.position&&performance.now()-(o.nativeAt||0)<300){o.nativeCheck=0;continue}   // the phone cuts this object out in every frame and will check its look in the next one
   stopTrack(o);o.position=null;o.visibility='lost';o.lostAt=performance.now();o.refineNeeded=kind!=='blind';o.ghostCenter=null;o.refinedAt=performance.now();
   if(wipe){o.screenRings=null;o.screenCenter=null;o.worldDir=null;o.worldRings=null;}
  }
  sync();
 }
 // Back from the background: iOS hands the camera back after an interruption and the preview can come back smaller with black
 // bars above and below. Open the camera afresh (a new stream renders full screen again).
 useEffect(()=>{let hiddenAt=0;const back=()=>{if(document.hidden){hiddenAt=performance.now();return}sceneBreak('reset',false);if(hiddenAt&&performance.now()-hiddenAt>600&&stream.current&&!nativeArActive()&&alive.current)void startCamera();hiddenAt=0};document.addEventListener('visibilitychange',back);return()=>document.removeEventListener('visibilitychange',back)},[]);
 function startServerTrack(o,s,source){
  if(o.trackSid){const old=o.trackSid;void trackApi.end(old)}
  const sid=o.trackSid=(crypto.randomUUID?.()||String(Date.now())+Math.random().toString(16).slice(2)),k=Math.min(1,480/Math.max(source.width,source.height));
  const c=document.createElement('canvas');c.width=Math.round(source.width*k);c.height=Math.round(source.height*k);c.getContext('2d').drawImage(source,0,0,c.width,c.height);
  o.trackReady=false;o.trackLive=0;
  void trackApi.start(sid,c.toDataURL('image/jpeg',.7),s.contours?.length?s.contours:[s.polygon]).then(r=>{if(jobs.current.get(o.id)===o&&o.trackSid===sid)o.trackReady=!!r?.ok&&!r.busy}).catch(()=>{});
 }
 function localTrack(o,s,frame){return trackPreview(v.current,s,next=>{if(jobs.current.get(o.id)!==o)return;
   if(!next){if(o.trackReady&&performance.now()-o.trackLive<900)return;o.lostAt ||= performance.now();if(canCapture(v.current))o.refineNeeded=true;o.position=null;o.visibility='lost';sync();return;}
   o.lostAt=0;o.visibility='tracking';if(!o.trackReady&&overlap(o.reference.selection,next)<.74)o.refineNeeded=true;
   o.position=next;sync();},frame)}
 function bindTrack(o,s,source){o.reference={frame:source,selection:s};o.lostAt=0;if(!o.template)o.template=previewTemplate(source,s);
  if(!o.signaturePending&&!o.signature&&!person(s)){
   o.signaturePending=true;
   void captureMaskedSignature(s.cutoutDataUrl||cutout(source,s),s,s.width*source.width/(s.height*source.height))
    .then(t=>{if(t&&jobs.current.get(o.id)===o){o.signature=t;sync()}}).catch(()=>{}).finally(()=>{o.signaturePending=false});
  }o.stop?.();o.selection=s;o.position=s;o.refineNeeded=false;
  o.nativeMiss=0;o.nativeCheck=0;
  if(liftAvailable()&&!o.nativeOff){o.stop=null;return}   // followed on the phone (see the effect below)
  o.stop=localTrack(o,s,source);startServerTrack(o,s,source);
 }
 // Finished prices that are out of view only sit in the dock and cost nothing, so they do not count against the limit of objects
 // being followed or researched; the oldest of them makes room when the dock is full.
 // 'busy': 4 searches are already running (wait quietly when scanning automatically). 'ok': room made if needed — a full dock (12)
 // moves its oldest finished card into the background memory (kept for "compare with earlier"), it is not lost.
 function makeRoom(){const all=[...jobs.current.values()],idle=all.filter(o=>!o.position&&!['segmenting','identifying','loading'].includes(o.phase));
  if(all.length-idle.length>=MAX_JOBS)return 'busy';if(all.length>=MAX_ITEMS){if(!idle[0])return 'busy';retireToMemory(idle[0]);drop(idle[0])}return 'ok'}
 function retireToMemory(o){
  const name=nameOf(o);if(!name||o.phase==='person'||name===t('card.object'))return;
  const d=summarizeCard(o.result),item={id:'obs-'+(++sequence.current),name,aisle:o.aisle||'',thumbColor:o.thumbColor||'',storePrice:o.storePrice,storePriceText:o.storePrice?formatPrice(o.storePrice,unitOpts().currency):'',sizeText:o.sizeText||'',unitLabel:o.unitLabel||'',onlinePriceText:priceOf(o,funRef.current)||d.price||'',origin:o.originCountry||'',grade:o.grade||'',ingredients:o.ingredients||'',seenAt:Date.now(),seenCount:1,from:'card',thumb:''};
  setObservedMemory(prev=>trimMemory([...prev.filter(x=>normKey(x.name)!==normKey(name)&&!(o.key&&x.key===o.key)),{...item,key:o.key||'',from:'card'}]));
  const url=o.selection?.cutoutDataUrl;if(url)void shrinkDataUrl(url,140).then(th=>setObservedMemory(prev=>prev.map(x=>x.id===item.id?{...x,thumb:th}:x)));
 }
 async function discover(input={},refresh=null){
   if(spatial.current||captureRef.current!=null||sheetRef.current!=null||!canCapture(v.current)||!ready)return;
   const current=epoch.current,manual=!!(input.point||input.selection||input.stroke),isPick=manual&&!refresh;
   if(isPick)since.current=performance.now()+8000;
   if(isPick&&makeRoom()!=='ok'){setHint(t('hint.max'));return}
   const controller=new AbortController(),source=snapshot(v.current);
   const reserved=isPick?{id:++sequence.current,manual:true,controller,phase:'segmenting',position:null,origin:input.point||(input.selection?{x:input.selection.x+input.selection.width/2,y:input.selection.y+input.selection.height/2}:input.stroke?.[0]||null)}:null;
   if(reserved){jobs.current.set(reserved.id,reserved);sync()}
   else{segmentController.current?.abort();segmentController.current=controller}
   const previous=new Map([...jobs.current.values()].filter(o=>o.position).map(o=>[o.id,o.position]));if(!refresh)setHint(t('hint.finding'));
   try{
    const near=isPick&&input.point&&liftAvailable()?await lift(source,{point:input.point}):null;   // the phone answers a tap at once; SAM takes over when things are lumped together
    const local=!near?.selection&&noSegmenter()?boxSelection(input):null;
    const r=near?.selection?{selections:[{...near.selection,cutoutDataUrl:cutout(source,near.selection)}]}:local?{selections:[{...local,cutoutDataUrl:cutout(source,local)}]}:await new HttpSegmentationProvider(providerConfig().segmentationEndpoint).segment({imageDataUrl:source.toDataURL('image/jpeg',.85),...input,signal:controller.signal});
    if(controller.signal.aborted||current!==epoch.current||!alive.current)return;
    const raw=(r.selections??(r.selection?[r.selection]:[])).filter(s=>s.polygon?.length>=3),found=raw.filter(s=>s.width*s.height>=MIN_AREA).slice(0,manual?1:4);
    const claimed=new Set();
    let reseedHit=false;
    for(const s of found){
     // A dismissed location suppresses new automatic jobs, never a refresh
     // of another live job, even when their selections overlap completely.
     if(!manual&&!refresh&&ignored.current.some(p=>overlap(p,s)>.55))continue;
     if(refresh){
       if(jobs.current.get(refresh.id)!==refresh)continue;
       const orig=previous.get(refresh.id),now=refresh.position;
       const stillTracked=orig&&now&&overlap(orig,s)>.38&&overlap(now,s)>.38;
       const cost=appearanceCost(refresh.template,source,s);
       if((stillTracked ? !refresh.template||cost<32 : cost<(refresh.reseed?30:16)) &&
          !Array.from(jobs.current.values()).some(other=>other!==refresh&&other.position&&overlap(other.position,s)>.45&&appearanceCost(other.template,source,s)<=cost+4)){
          bindTrack(refresh,s,source);refresh.reseed=false;refresh.ghostMiss=0;reseedHit=true;sync();
       }continue;
     }
     const matches=isPick?[]:Array.from(jobs.current.values()).filter(o=>!claimed.has(o.id)&&o.position&&previous.has(o.id)&&(!refresh||o===refresh)&&person(o.selection)===person(s))
       .map(o=>({o,score:overlap(previous.get(o.id),s)})).filter(m=>m.score>.55).sort((a,b)=>b.score-a.score);
     if(matches.length&&(!matches[1]||matches[0].score-matches[1].score>.12)){
       const {o}=matches[0];claimed.add(o.id);if(overlap(o.position,s)>.50&&(!o.template||appearanceCost(o.template,source,s)<32)){bindTrack(o,s,source);sync()}continue;
     }
     if(refresh||matches.length)continue;
     // An automatic refresh may finish while a visible track briefly loses
     // lock. Reuse a lost track only with positive, unambiguous appearance.
     if(!isPick){const lost=[...jobs.current.values()].filter(o=>!o.position&&o.template&&!claimed.has(o.id))
       .map(o=>({o,cost:appearanceCost(o.template,source,s)})).filter(x=>x.cost<22).sort((a,b)=>a.cost-b.cost);   // looser after a turn: lighting and angle change the look
       if(lost.length){if(!lost[1]||lost[1].cost-lost[0].cost>5){claimed.add(lost[0].o.id);bindTrack(lost[0].o,s,source);sync()}continue;}}
     if(!reserved && makeRoom()!=='ok')continue;
     const o=reserved||{id:++sequence.current,controller:new AbortController()};Object.assign(o,{selection:s,position:s,phase:person(s)?'person':'loading',coins:person(s)&&funRef.current?mint():null});
     jobs.current.set(o.id,o);claimed.add(o.id);bindTrack(o,s,source);
     if(o.phase!=='person')analytics.scanStarted(o.id,!isPick?'auto':input.point?'tap':'draw',scanModeRef.current);
     sync();if(o.phase!=='person')void research(o,source);
    }
    // A pin that points at the wrong place (the phone moved, so the direction no longer matches) is forgotten after two misses.
    if(refresh?.reseed&&!reseedHit&&(refresh.ghostMiss=(refresh.ghostMiss||0)+1)>=2){refresh.reseed=false;refresh.ghostMiss=0;refresh.worldDir=null;refresh.worldRings=null;refresh.screenRings=null;refresh.ghostCenter=null;sync()}
    if(reserved&&!found.length){reserved.phase='error';reserved.error=t('seg.none');sync()}
    if(!refresh)setHint(found.length?'':raw.length?t('hint.tooSmall'):t('hint.notFound'));
   }catch(e){if(!controller.signal.aborted&&current===epoch.current){if(!e.busy)track('error',{where:'segment',message:e.message});if(e.busy){segBackoff.current=performance.now()+12000;if(!refresh)setHint(t('seg.busy'))}else setHint(e.message||t('seg.fail'));if(reserved){reserved.phase='error';reserved.error=e.busy?t('seg.busy'):e.message;sync()}}}finally{if(segmentController.current===controller)segmentController.current=null}
 }
 useEffect(()=>{if(!ready)return;
    let cursor=0;
    const timer=setInterval(()=>{if(gesture.current||document.hidden||blindRef.current||performance.now()<segBackoff.current||segmentController.current||spatial.current||decisionOpenRef.current||!canCapture(v.current))return;
     const now=performance.now();
     const candidates=Array.from(jobs.current.values()).filter(o=>o.reference&&(o.refineNeeded||(!o.position&&now-(o.refinedAt||0)>(o.ghostCenter?1500:4000))));
     if(!candidates.length)return;
     const o=candidates[cursor++%candidates.length],s=o.reference.selection;
     const previousImageDataUrl=o.reference.frame.toDataURL('image/jpeg',.72);
     o.refineNeeded=false;o.refinedAt=now;
     if(!o.position&&o.ghostCenter){   // turned, rolled, flipped: the gyro says where the object is, so segment right there
      const m=inMedia({x:o.ghostCenter.x,y:o.ghostCenter.y,width:0,height:0});o.reseed=true;void discover({point:{x:m.x,y:m.y}},o);return}
     void discover({propagation:{previousImageDataUrl,selection:{x:s.x,y:s.y,width:s.width,height:s.height,polygon:s.polygon,contours:s.contours}}},o);
    },1200);return()=>clearInterval(timer);
 },[ready]);
 // Following on the phone: the object is cut out again in every frame (no server, no memory). The instance that overlaps the last
 // outline is the same object as long as its size and, twice a second, its look agree. No answer for a while: it was never usable
 // here -> the server follows it; it was -> the object left, its outline goes and the re-cut loop looks for it.
 useEffect(()=>{if(!ready||!liftAvailable())return;
  const c=document.createElement('canvas');let on=true,running=false,turn=0;
  const step=async()=>{
   const vid=v.current,live=[...jobs.current.values()].filter(o=>o.position&&o.reference&&!o.nativeOff&&!['segmenting'].includes(o.phase));
  if(!live.length||document.hidden||blindRef.current||modalOpenRef.current||spatial.current||!canCapture(vid))return;
   const o=live[turn++%live.length],k=Math.min(1,480/Math.max(vid.videoWidth,vid.videoHeight)),w=Math.round(vid.videoWidth*k),h=Math.round(vid.videoHeight*k);
   if(c.width!==w||c.height!==h){c.width=w;c.height=h}c.getContext('2d').drawImage(vid,0,0,w,h);
   const from=o.position,r=await lift(c,{prev:from});
   if(!on||jobs.current.get(o.id)!==o||o.position!==from||r.reason==='busy')return;
   const now=performance.now();let ok=!!r.selection;
   if(ok&&now-(o.nativeCheck||0)>500){o.nativeCheck=now;ok=!o.template||appearanceCost(o.template,c,r.selection)<38}
   if(ok){o.nativeMiss=0;o.nativeAt=now;o.nativeHits=(o.nativeHits||0)+1;o.lostAt=0;o.visibility='tracking';o.refineNeeded=false;o.position={...from,...r.selection};sync();return}
   if(++o.nativeMiss<3)return;
   if((o.nativeHits||0)<5){o.nativeOff=true;const f=snapshot(vid);o.stop=localTrack(o,from,f);startServerTrack(o,from,f);return}
   o.lostAt=now;o.position=null;o.visibility='lost';o.refineNeeded=true;o.nativeHits=0;sync();
  };
 const timer=setInterval(()=>{if(running)return;running=true;step().catch(()=>{}).finally(()=>{running=false})},100);
  return()=>{on=false;clearInterval(timer)}
 },[ready]);
 // Live following: while an object is selected, its picture goes to the server's video object segmentation (SAM 2 with
 // memory) a few times per second and the answer replaces the local template tracker's guess. Frames are skipped when
 // the server is busy; when the server loses the object the local tracker and the SAM refresh take over as before.
 useEffect(()=>{if(!ready)return;
  const c=document.createElement('canvas');let alive2=true;
  const apply=(o,sel)=>{
   if(jobs.current.get(o.id)!==o)return;
   const next={...(o.position||o.selection),x:sel.x,y:sel.y,width:sel.width,height:sel.height,polygon:sel.polygon,contours:sel.contours};
   if(next.width*next.height<MIN_AREA)return;
   o.trackLive=performance.now();o.lostAt=0;o.visibility='tracking';o.refineNeeded=false;o.position=next;
   o.stop?.();o.stop=localTrack(o,next);sync();
  };
  const tick=()=>{
  if(!alive2||document.hidden||blindRef.current||modalOpenRef.current||!canCapture(v.current)||spatial.current)return;
   const vid=v.current,k=Math.min(1,480/Math.max(vid.videoWidth,vid.videoHeight));
   const w=Math.round(vid.videoWidth*k),h=Math.round(vid.videoHeight*k);
   for(const o of jobs.current.values()){
    if(!o.trackSid||!o.trackReady||o.trackBusy)continue;
    if(c.width!==w||c.height!==h){c.width=w;c.height=h}
    c.getContext('2d').drawImage(vid,0,0,w,h);
    const sid=o.trackSid;o.trackBusy=true;
    void trackApi.step(sid,c.toDataURL('image/jpeg',.7)).then(r=>{
     if(jobs.current.get(o.id)!==o||o.trackSid!==sid)return;
     if(r.busy)return;
     if(r.tracked&&r.selection){o.serverMiss=0;apply(o,r.selection)}
     else{o.trackReady=false;o.trackLive=0;   // lost on the server
      // two misses in a row = the object really left: stop drawing it and let the normal re-cut interval try later instead of hammering the server
      o.serverMiss=(o.serverMiss||0)+1;if(o.serverMiss>=2){o.stop?.();o.stop=null;o.lostAt ||= performance.now();o.position=null;o.visibility='lost';o.refineNeeded=false;o.refinedAt=performance.now();sync()}else{o.refineNeeded=true}}
    }).catch(()=>{o.trackReady=false}).finally(()=>{o.trackBusy=false});
    break;   // one frame per tick; objects take turns, so the server never gets a burst
   }
  };
 const timer=setInterval(tick,140);return()=>{alive2=false;clearInterval(timer)};
 },[ready]);
 // Default skin ("frame"): center '+' crosshair locks on after 1.3 s steady hold -> corner-bracket grid scan -> snaps still crop -> flies smoothly into bottom Dock card (zero tracking trail!).
 // Optional Beta skin ("ar"): full silhouette cut-out + live tracking after a 2 s steady hold (AR mode, Beta).
 async function snapFrameBox(opts = {}) { setSnapping(true); try { return await snapFrameBoxInner(opts); } finally { setSnapping(false); } }
 async function snapFrameBoxInner({ point: pt, box: drawnBox, manual = false } = {}) {
  if (spatial.current || captureRef.current != null || modalOpenRef.current || !canCapture(v.current) || !ready) return false;
  if (makeRoom() !== 'ok') { if (manual) setHint(t('hint.max')); return false; }   // automatic scans wait quietly while 4 searches run
  const source = snapZoomed();
  // Convert default center crosshair (50%, 44% screen) into exact video media coordinates.
  const centerPt = pt || (() => { const m = inMedia({ x: 0.5, y: 0.44, width: 0, height: 0 }); return { x: clamp(m.x), y: clamp(m.y) }; })();
  let box = drawnBox || null;
  // 1) Fast tight box via iOS on-device Vision Lift (~25 ms) if clean & not merged with neighbors.
  let liftEmpty = false;
  if (!box && liftAvailable()) {
   // anySize: a product held close fills the view — that is the normal case, not "nothing there".
   const near = await lift(source, { point: centerPt, anySize: true }).catch(() => null);
   // Only a clear "nothing in front" stops an automatic scan. Too big, lumped with neighbours, busy, a cold first call or an
   // error all mean "don't know" — the scan goes on with a box around the + (it used to stop silently: the ring filled, nothing).
   liftEmpty = !near?.selection && ['none', 'not_there'].includes(near?.reason);
   if (near?.selection && near.selection.width * near.selection.height <= 0.72) {
    box = { x: near.selection.x, y: near.selection.y, width: near.selection.width, height: near.selection.height };
   }
  }
  // Automatic scans need something under the +: when the phone's own object finder clearly sees nothing (bare floor), nothing is taken.
  if (!box && !manual && liftEmpty) { setHint(t('hint.nothingHere')); return false; }
  // 2) Tight object box via SAM 2.1 boxOnly on the Mac segmenter (~0.8 s warm) when on-device Lift is unavailable or merged — iOS, Android and Web.
  if (!box && !noSegmenter() && performance.now() >= segBackoff.current) {
   try {
    const seg = await new HttpSegmentationProvider(providerConfig().segmentationEndpoint).segment({
     imageDataUrl: shrinkCanvas(source, 640).toDataURL('image/jpeg', 0.8),
     point: centerPt,
     boxOnly: true,
     signal: AbortSignal.timeout(4500),
    });
    const hit = seg?.selections?.[0];
    if (hit && hit.width * hit.height >= MIN_AREA && hit.width * hit.height <= 0.72) {
     box = { x: hit.x, y: hit.y, width: hit.width, height: hit.height };
    }
   } catch { segBackoff.current = performance.now() + 30000; }   // segmenter unreachable: don't wait 4.5 s on every snap
  }
  // 3) Fallback: compact tight box around the target point (never a giant wide square). Automatic snaps only get here when the
  // phone's object finder saw something (or there is none on this device).
  if (!box) {
   const bw = 0.28, bh = 0.24;
   box = { x: clamp(centerPt.x - bw / 2, 0.04, 1 - bw - 0.04), y: clamp(centerPt.y - bh / 2, 0.06, 1 - bh - 0.06), width: bw, height: bh };
  }
  const poly = boxToPoly(box);
  const { thumb, color } = cropBoxInfo(source, box);
  const fullCrop = (() => {
   try {
    const sx = Math.max(0, Math.floor(box.x * source.width)), sy = Math.max(0, Math.floor(box.y * source.height));
    const sw = Math.max(24, Math.min(source.width - sx, Math.ceil(box.width * source.width)));
    const sh = Math.max(24, Math.min(source.height - sy, Math.ceil(box.height * source.height)));
    const c = document.createElement('canvas');
    const k = Math.min(1, 512 / Math.max(sw, sh));
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    c.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
   } catch { return thumb; }
  })();
  const screenBox = v.current?.videoWidth ? toScreen({ ...box, polygon: poly }, size, v.current) : box;
  const flyTo = b => { const cx = (b.x + b.width / 2) * size.width, cy = (b.y + b.height / 2) * size.height; return { dx: Math.round(52 - cx), dy: Math.round((size.height - 122) - cy) }; };
  const { dx: flyDx, dy: flyDy } = flyTo(screenBox);
  snapTimers.current.forEach(clearTimeout);
  const snapId = Date.now(), animAt = performance.now(); snapIdRef.current = snapId;
  setSnapAnim({ id: snapId, box: screenBox, img: thumb, phase: 'scan', dx: flyDx, dy: flyDy });
  snapTimers.current = [
   setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? { ...cur, phase: 'fly' } : cur), 420),
   setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? null : cur), 900),
  ];
  // The shelf price tags around it (src/lib/scan-tags.js): the phone reads the whole frame now (iPhone app); a tag it matches to the
  // packaging in time joins the animation (amber outline ~120 ms after the box, a thin line, both become one rounded box that
  // flies to the card; ≤ 600 ms in all). Later, or read by the server (web), it shows on the card's thumbnail instead.
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let job = null;
  const tagCtx = startTagRead({ source, box, ocr: ocrAvailable(), readFrame, onDevice: d => {
   if (!job) return;
   const el = performance.now() - animAt, m = !reduced && el <= 250 && d.tags.length ? matchTag(d.tags, { printed: d.packaging, productBox: box }) : null;
   if (m?.confident && v.current?.videoWidth && snapIdRef.current === snapId) {   // a newer scan's animation is never touched
    const tagScreen = toScreen({ ...m.tag.box, polygon: boxToPoly(m.tag.box) }, size, v.current), uni = unionBox(screenBox, tagScreen), fly = flyTo(uni);
    const tagT = Math.max(120, el), mergeT = tagT + 130, flyT = Math.min(480, Math.max(400, mergeT + 110)), at = x => Math.max(0, x - (performance.now() - animAt));
    snapTimers.current.forEach(clearTimeout); job.tagAnimated = true;
    snapTimers.current = [
     setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? { ...cur, phase: 'tag', tag: tagScreen, quick: true } : cur), at(tagT)),
     setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? { ...cur, phase: 'merge', box: uni, dx: fly.dx, dy: fly.dy } : cur), at(mergeT)),
     setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? { ...cur, phase: 'fly merged' } : cur), at(flyT)),
     setTimeout(() => setSnapAnim(cur => cur?.id === snapId ? null : cur), at(600)),
    ];
   }
   tagsArrived(job, { source: 'device', tags: d.tags, ms: d.ms, packaging: d.packaging });
  } });
  // The product plus what is around it — its shelf price tag usually sits just below — so the label read sees both.
  const tagCrop = (() => {
   try {
    const x0 = Math.max(0, box.x - box.width * .25), x1 = Math.min(1, box.x + box.width * 1.25), y0 = Math.max(0, box.y - box.height * .08), y1 = Math.min(1, box.y + box.height * 1.6);
    const sx = Math.floor(x0 * source.width), sy = Math.floor(y0 * source.height), sw = Math.max(24, Math.ceil((x1 - x0) * source.width)), sh = Math.max(24, Math.ceil((y1 - y0) * source.height));
    const k = Math.min(1, 900 / Math.max(sw, sh)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    c.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
   } catch { return fullCrop; }
  })();
  const sel = { ...box, polygon: poly, cutoutDataUrl: fullCrop };
  const o = { id: ++sequence.current, manual: true, controller: new AbortController(), selection: sel, position: null, phase: 'identifying', thumbColor: color, aisle: currentAisle, look: lookOf(source, box), auto: !manual, tagCtx, capturedAt: animAt };
  job = o;
  // Same product again? A card that looks alike holds the research until the name is read (no money spent on a duplicate).
  const lookAlike = [...jobs.current.values()].find(x => x !== o && x.look && lookSim(x.look, o.look) >= LOOK_ALIKE && !['error', 'person'].includes(x.phase));
  jobs.current.set(o.id, o);
  analytics.scanStarted(o.id, manual ? (drawnBox !== undefined ? 'draw' : 'tap') : 'auto', scanModeRef.current);
  // Capture sparse masked signature so WebXR / ARKit Spatial View works for Frame Snap items too.
  void captureMaskedSignature(fullCrop, sel, box.width * source.width / Math.max(1, box.height * source.height))
   .then(sig => { if (sig && jobs.current.get(o.id) === o) { o.signature = sig; sync(); } }).catch(() => {});
  setActiveId(o.id); setFilter(null); setDockCollapsed(false); setHint('');
  sync();
  // Zero-toggle hybrid: read any printed store sticker (price / weight / 100g unit / origin / model) in parallel with online research.
  if (!needKeys()) void apiFetch(providerConfig().observeEndpoint, {
   method: 'POST', headers: { 'content-type': 'application/json' },
   body: apiBody({ mode: 'label', frameDataUrl: tagCrop, locale: locale(), ...unitBody() }),
   signal: anySignal([o.controller.signal, AbortSignal.timeout(7500)]),
  }).then(r => r.ok ? r.json() : null).then(d => {
   if (jobs.current.get(o.id) !== o || !alive.current) return;
   if (d?.key) o.key = d.key;
   if (d?.hasLabel && String(d.modelHint || '').trim()) o.label = String(d.modelHint).trim().slice(0, 160);   // as printed: research searches it (a held research gets it now)
   const twin = twinOf(o);
   if (twin) { mergeInto(o, twin, d); return; }
   if (lookAlike && !o.researching) { o.researching = true; void research(o, source); }   // a different product after all: research now
   if (!d?.hasLabel) return;
   // The store price of a + scan comes from the shelf tag matched by its text (src/lib/price-tag.js), never from a guess of
   // "the tag below": this read's price counts only when no tag reading runs for the scan (e.g. a country without shop search).
   const tagRun = o.tagCtx?.active;
   if (d.storePrice && !tagRun && o.storeFrom !== 'tag') { o.storePrice = d.storePrice; o.storeCurrency = unitOpts().currency; o.storeFrom = 'label'; }   // the tag's money: the country it was read in
   if (d.sizeText) o.sizeText = d.sizeText;
   if (o.storePrice && o.sizeText) o.unitLabel = unitLabelOf(o.storePrice, o.sizeText);
   if (d.origin) o.originCountry = d.origin;
   if (d.grade) o.grade = d.grade;
   if (d.ingredients) { o.ingredients = d.ingredients; o.ingredientsCut = Boolean(d.ingredientsCut); }
   if (d.category) o.labelCategory = d.category;
   if (Object.keys(d.nutrition || {}).length) o.nutrition = d.nutrition;
   o.needsIngredients = !o.ingredients && Boolean(d.ingredientsNeeded);
   if (d.modelHint && !o.result?.identity?.model) o.candidate = { name: d.modelHint, confidence: 0.9 };
   sync();
  }).catch(() => { if (lookAlike && !o.researching && jobs.current.get(o.id) === o) { o.researching = true; void research(o, source); } });
  if (!lookAlike || needKeys()) { o.researching = true; void research(o, source); }   // no keys: the card says so at once (no tag read ran)
  return true;
 }
 const snapFrameBoxRef = useRef(snapFrameBox); snapFrameBoxRef.current = snapFrameBox;

 // Wake the phone's object finder once the camera runs: its first answer after launch is slow (the model loads), and the first
 // + scan should not pay for that.
 useEffect(()=>{if(!ready||!liftAvailable())return;const id=setTimeout(()=>{if(canCapture(v.current))void lift(shrinkCanvas(snapZoomed(),480),{point:{x:.5,y:.44},anySize:true}).catch(()=>null)},400);return()=>clearTimeout(id)},[ready]);
 useEffect(()=>{if(!ready)return;
  const buffer=document.createElement('canvas');buffer.width=16;buffer.height=12;
  const steady=createSteadyHold({holdMs:1300,showAfterMs:180});
  let busy=false,ended=false,nextAt=0,lastManualSince=since.current;
  const timer=setInterval(async()=>{
   if(ended||document.hidden||scanModeRef.current!=='single'||draggingRef.current||attachedRef.current.length>0||blindRef.current||listeningRef.current||scanHeld()||phoneMoving()||!canCapture(v.current)){setLockPct(0);steady.reset(performance.now());return;}   // hands on the screen or a view open: no automatic scan
   const now=performance.now();
   if(since.current!==lastManualSince){lastManualSince=since.current;steady.reset(Math.max(now,since.current));setLockPct(0);return;}
   const sig=sampleSteadySignature(v.current,buffer);
   const st=steady.update(sig,now);
   if(st.moved){ignored.current=[];nextAt=0;}
   if(skinRef.current==='frame'){
    if(busy||now<nextAt){setLockPct(0);return;}
    setLockPct(st.pct);
    if(st.locked){
     busy=true;setLockPct(0);
     let started=false;
     try{started=await snapFrameBoxRef.current({manual:false})!==false}finally{busy=false;nextAt=performance.now()+(started?2800:900)}
     if(!started)steady.delay(0,performance.now());   // nothing was taken: the ring can fill again without moving the phone
    }
    return;
   }
   setLockPct(0);
   if(now<segBackoff.current)return;
   if(!busy&&!segmentController.current&&![...jobs.current.values()].some(o=>o.phase==='segmenting')&&st.heldMs>=2000&&now>=nextAt){busy=true;try{await discover()}finally{busy=false;nextAt=performance.now()+7000}}
  },110);return()=>{ended=true;clearInterval(timer)}},[ready]);

 // Normalize product name for robust deduplication ("2080 치약" == "2080치약").
 const normKey=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
 const runObserveOnce=async()=>{
  if(!canCapture(v.current)||!keysLoaded()||needKeys()||trialMode())return;   // the free trial never spends on background memory (the server refuses it too)   // the background memory needs the shopper's keys too (and waits for the vault)
  setMemPulse({state:'looking',at:Date.now()});let found=0;   // the Mac monitor shows "looking now…" live
  try{
   const frame=shrinkCanvas(snapZoomed(),768),frameDataUrl=frame.toDataURL('image/jpeg',.72);
   const r=await apiFetch(providerConfig().observeEndpoint,{method:'POST',headers:{'content-type':'application/json'},body:apiBody({frameDataUrl,locale:locale(),...unitBody()}),signal:AbortSignal.timeout(15000)});
   if(!r.ok)return;
   const d=await r.json();
   if(d?.aisle)setCurrentAisle(d.aisle);
   if(Array.isArray(d?.items)&&d.items.length){
    found=d.items.length;
    const ts=Date.now(),cutoff=ts-HISTORY_TTL_MS;
    let mergedNow=0;
    // A photo of each remembered item, cropped from the frame it was seen in, and the scene itself with boxes (dashboard proof).
    const crop=b=>{if(!b||!(b.width>0)||!(b.height>0))return '';try{const W=frame.width,H=frame.height,px=b.width*.08,py=b.height*.08,x=Math.max(0,b.x-px),y=Math.max(0,b.y-py),w=Math.min(1-x,b.width+2*px),h=Math.min(1-y,b.height+2*py),c=document.createElement('canvas'),k=Math.min(1,112/Math.max(w*W,h*H));c.width=Math.max(8,Math.round(w*W*k));c.height=Math.max(8,Math.round(h*H*k));c.getContext('2d').drawImage(frame,x*W,y*H,w*W,h*H,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.7)}catch{return ''}};
    setMemScenes(prev=>[{at:ts,aisle:d.aisle||'',img:shrinkCanvas(frame,360).toDataURL('image/jpeg',.6),boxes:d.items.filter(i=>i.box).slice(0,10).map(i=>({name:i.name,box:i.box}))},...prev].slice(0,6));
    setObservedMemory(prev=>{
     const kept=prev.filter(memAlive);
     for(const it of d.items){
      const key=normKey(it.name);if(!key)continue;
      const idx=kept.findIndex(x=>(it.key&&x.key&&sameName(it.key,x.key))||normKey(x.name)===key);   // same identity key (any angle) or same name
      if(idx>=0){
       mergedNow++;
       kept[idx]={...kept[idx],key:kept[idx].key||it.key||'',thumb:crop(it.box)||kept[idx].thumb||'',aisle:d.aisle||it.subcategory||kept[idx].aisle,category:it.category||kept[idx].category||'',subcategory:it.subcategory||kept[idx].subcategory||'',thumbColor:it.thumbColor||kept[idx].thumbColor,storePrice:it.storePrice??kept[idx].storePrice,storePriceText:it.storePriceText||kept[idx].storePriceText,sizeText:it.sizeText||kept[idx].sizeText,unitPrice:it.unitPrice??kept[idx].unitPrice,unitLabel:it.unitLabel||kept[idx].unitLabel,seenAt:ts,seenCount:(kept[idx].seenCount||1)+1};
      }else{
       kept.push({id:'obs-'+(++sequence.current),key:it.key||'',from:'observe',thumb:crop(it.box),name:it.name,aisle:d.aisle||it.subcategory||'',category:it.category||'',subcategory:it.subcategory||'',thumbColor:it.thumbColor||'',storePrice:it.storePrice,storePriceText:it.storePriceText,sizeText:it.sizeText,unitPrice:it.unitPrice,unitLabel:it.unitLabel,seenAt:ts,seenCount:1});
      }
     }
     return trimMemory(kept);
    });
    if(mergedNow)setDedupCount(c=>c+mergedNow);
    track('memory_read',{category:topCategory(d.items),subcategory:topSubcategory(d.items),store_type:d.store_type||'',items:d.items.length,merged:d.items.filter(it=>observedMemoryRef.current.some(x=>(it.key&&x.key&&sameName(it.key,x.key))||normKey(x.name)===normKey(it.name))).length});
   }
  }catch{}finally{setMemPulse({state:found?'done':'none',found,at:Date.now()})}
 };
 const runObserveRef=useRef(runObserveOnce);runObserveRef.current=runObserveOnce;

 // Shelf mode reader (video, no shutter): the camera runs at 30-60 fps, but only a few frames are read.
 //  · ~8× a second a 16×12 thumbnail says how much the view moved: while panning nothing is read;
 //  · once the view has settled (~0.4 s) the sharpest recent frame becomes a keyframe — if it shows something new (it differs
 //    from every keyframe already read on this shelf); a still view is read once;
 //  · each keyframe is read as two overlapping halves by the vision model (two keyframes in flight, so panning keeps going),
 //    products read in both halves are one row, rows merge by barcode / name, and already-listed names are sent along.
 // A shelf session ends when the aisle changes (two keyframes in a row) or after 90 s without reading; its rows stay in memory.
 useEffect(()=>{if(!ready||scanMode!=='shelf')return;
  const buf=document.createElement('canvas');buf.width=64;buf.height=48;const oldBuf=document.createElement('canvas');oldBuf.width=16;oldBuf.height=12;   // motion: area-averaged 16×12 (oldBuf: the former direct 16×12, for shelf_diag only)
  const sharpCv=document.createElement('canvas');sharpCv.width=96;sharpCv.height=72;const sceneCv=document.createElement('canvas');sceneCv.width=24;sceneCv.height=18;
  let ended=false,prev=null,still=0,peak=0,inFlight=0,seq=0;const sent=[];
  shelfSessionRef.current.startedAt=performance.now();shelfSessionRef.current.firstTagAt=null;   // shelf_session_first_tag_ms: from entering shelf mode to the first priced tag
  const dist=(a,b)=>{let d=0;for(let i=0;i<a.length;i++)d+=Math.abs(a[i]-b[i]);return d/a.length};
  // focus measure: variance of the Laplacian on the middle of the view (blurred frames score low)
  const sharpness=()=>{try{const vid=v.current,ctx=sharpCv.getContext('2d',{willReadFrequently:true}),W=96,H=72;ctx.drawImage(vid,vid.videoWidth*.25,vid.videoHeight*.25,vid.videoWidth*.5,vid.videoHeight*.5,0,0,W,H);
   const d=ctx.getImageData(0,0,W,H).data,g=new Float32Array(W*H);for(let i=0;i<W*H;i++)g[i]=d[i*4]*.299+d[i*4+1]*.587+d[i*4+2]*.114;
   let sum=0,sq=0,n=0;for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x,l=4*g[i]-g[i-1]-g[i+1]-g[i-W]-g[i+W];sum+=l;sq+=l*l;n++}return sq/n-(sum/n)**2}catch{return 0}};
  const noteAisle=(aisle,hasItems)=>{const s=shelfSessionRef.current,now=Date.now(),words=x=>new Set(String(x||'').toLowerCase().split(/[\s·/,&]+/).filter(Boolean));
   const same=(x,y)=>{const A=words(x);return [...words(y)].some(w=>A.has(w))};
   if(hasItems&&s.lastAt&&now-s.lastAt>90000)startSession(aisle);
   else if(hasItems&&aisle&&s.aisle&&!same(aisle,s.aisle)){if(s.pending&&same(aisle,s.pending))startSession(aisle);else s.pending=aisle}
   else{s.pending='';if(aisle&&!s.aisle)s.aisle=aisle}
   if(hasItems)s.lastAt=now;setShelfAisle(s.aisle)};
  const startSession=aisle=>{shelfSessionRef.current={aisle,pending:'',lastAt:Date.now(),startedAt:shelfSessionRef.current.startedAt,firstTagAt:shelfSessionRef.current.firstTagAt};sent.length=0;shelfSeenRef.current.clear();setShelfItems([]);setShelfSel([])};
  let ocrChain=Promise.resolve();const ocrOne=cv=>(ocrChain=ocrChain.then(()=>readLines(cv),()=>readLines(cv)));   // one picture at a time, also across two keyframes in flight
  const forget=scene=>{const i=sent.indexOf(scene);if(i>=0)sent.splice(i,1)};   // a read that failed is tried again (not "already read")
  const readKeyframe=async(key,scene)=>{
   if(!keysLoaded())return;if(needKeys()){setHint(t('keys.need'));return}   // no keys while this server needs them: the hint, never a refused request per frame
   inFlight++;setShelfReading(true);setShelfShot(Date.now());const readAt=performance.now();shelfDiag().keyframes++;let failed=0,stage='frame';
   try{
     const frame=snapZoomed(),tiles=shelfTiles(frame);shelfDiag().frame=frame.width+'x'+frame.height;
     // iPhone app: read each tile's text and barcodes on the phone first. Tiles whose price tags were all read before are not sent
     // again (cache by tag text / barcode); the rest go to the model with the exact OCR text. One tile at a time: the phone's
     // reader takes one picture at once and answers "busy" to the next (both at once left the second tile without OCR).
     stage='ocr';const reads=[];for(const tl of tiles){if(ended)break;reads.push(ocrAvailable()?await ocrOne(tl.canvas):null)}
     if(ended){shelfDiag().reads_dropped++;return}
     if(ocrAvailable())shelfDiag().ocr_null+=reads.filter(x=>!x).length;
     const keysOf=rd=>rd?[...rd.lines.filter(l=>hasPrice(l.t)||/\d[\d,.]{2,}\s*(円|元)/.test(l.t)).map(l=>normKey(l.t)),...rd.barcodes.map(b=>'bc'+b.code)]:[];   // the tag reader's price rule (src/lib/price-tag.js)
     stage='fetch';
     const parts=await Promise.all(tiles.map((tl,i)=>{const keys=keysOf(reads[i]);if(keys.length&&keys.every(k=>shelfSeenRef.current.has(k))){shelfDiag().tiles_cached++;return null}
      shelfDiag().tiles_sent++;
      const fail=why=>{failed++;shelfDiag().tiles_failed++;shelfDiag().error=String(why).slice(0,120);return null};   // visible in shelf_diag (and shelf_read.tiles_failed), not swallowed
      return apiFetch(providerConfig().observeEndpoint,{method:'POST',headers:{'content-type':'application/json'},body:apiBody({mode:'shelf',frameDataUrl:tl.url,...(reads[i]?{ocr:[...reads[i].lines,...reads[i].barcodes.map(b=>({t:'barcode '+b.code,x:b.x,y:b.y,w:b.w,h:b.h}))]}:{}),known:shelfItemsRef.current.slice(0,40).map(x=>x.name),locale:locale(),...unitBody()}),signal:AbortSignal.timeout(25000)}).then(r=>r.ok?r.json():fail('http_'+r.status)).then(d=>{if(d?.items?.length)keys.forEach(k=>shelfSeenRef.current.add(k));return d}).catch(e=>fail(`fetch ${e?.name||''}: ${e?.message||e}`))}));
     if(ended){shelfDiag().reads_dropped++;return}   // the mode changed while reading (e.g. a pause): this keyframe's rows are not shown
     stage='merge';
     noteAisle(parts.find(p=>p?.aisle)?.aisle||'',parts.some(p=>p?.items?.length));
     const d={aisle:parts.find(p=>p?.aisle)?.aisle||'',people:parts.some(p=>p?.people)};
     const raw=parts.flatMap((p,i)=>(p?.items||[]).map(it=>({...it,tile:i,box:it.box?{x:tiles[i].x+it.box.x*tiles[i].w,y:tiles[i].y+it.box.y*tiles[i].h,width:it.box.width*tiles[i].w,height:it.box.height*tiles[i].h}:null}))).filter(x=>x.name);
     // The two halves overlap: a product read in both (often named in different scripts, "Cass Fresh" / "카스 프레시") is one row.
     const aisleKeys=new Set(String(d.aisle||'').split(/[·/,&]+/).map(normKey).filter(Boolean).concat(normKey(d.aisle)));   // a row named like the aisle ("주류") is not a product
     const firstTag=parts.map(p=>p?.timing?.first_tag_ms).filter(Number.isFinite),allTags=Math.round(performance.now()-readAt);
     if(raw.some(x=>x.storePrice)&&shelfSessionRef.current.firstTagAt==null)shelfSessionRef.current.firstTagAt=Math.round(performance.now()-(shelfSessionRef.current.startedAt??readAt));
     const got=[];track('shelf_read',{items:raw.length,priced:raw.filter(x=>x.storePrice).length,latency_ms:allTags,shelf_first_tag_ms:firstTag.length?Math.min(...firstTag):null,shelf_all_tags_ms:allTags,shelf_session_first_tag_ms:shelfSessionRef.current.firstTagAt??null,shelf_streamed:parts.some(p=>p?.timing?.streamed===true),aisle:d.aisle,category:topCategory(raw),subcategory:topSubcategory(raw),store_type:parts.find(p=>p?.store_type)?.store_type||'',...(failed?{tiles_failed:failed}:{})});if(failed&&!parts.some(Boolean)){shelfDiag().reads_failed++;forget(scene)}else shelfDiag().reads_ok++;for(const it of raw){if(aisleKeys.has(normKey(it.name)))continue;const j=got.findIndex(g=>g.tile!==it.tile&&shelfSame(g.box,it.box));if(j<0)got.push(it);else if(!got[j].storePrice&&it.storePrice)got[j]={...it};}
     if(got.length){
      const ts=Date.now();
      // the same barcode or the same name is one product
      setShelfItems(prev=>{const next=[...prev];for(const it of got){const k=normKey(it.name);if(!k)continue;const i=next.findIndex(x=>(it.barcode&&x.barcode===it.barcode)||normKey(x.name)===k);const row={...(i>=0?next[i]:{id:'sh-'+(++seq)+'-'+ts%100000}),...Object.fromEntries(Object.entries(it).filter(([,v])=>v!==null&&v!=='')),seenAt:ts,...(i<0?{addedAt:ts}:{})};if(i>=0)next[i]=row;else next.push(row)}return next.slice(-60)});
      if(v.current?.videoWidth&&dist(sampleMotionSignature(v.current,buf),key)<12)setShelfChips({at:ts,list:got.filter(x=>x.box).map(x=>{const sc=toScreen({...x.box,polygon:boxToPoly(x.box)},size,v.current);return {name:x.name,price:x.storePriceText,unit:x.unitLabel,x:clamp(sc.x+sc.width/2,.06,.94),y:clamp(sc.y+sc.height*.15,.1,.8)}})});
      if(!d.people)setObservedMemory(prev=>{const kept=[...prev];for(const it of got){const k=normKey(it.name);const i=kept.findIndex(x=>normKey(x.name)===k);const m={name:it.name,storePrice:it.storePrice,storePriceText:it.storePriceText,sizeText:it.sizeText,unitPrice:it.unitPrice,unitLabel:it.unitLabel,aisle:d.aisle||'',category:it.category||'',seenAt:ts,from:'shelf'};if(i>=0){const o=kept[i];kept[i]={...o,name:o.name||m.name,storePrice:m.storePrice??o.storePrice,storePriceText:m.storePriceText||o.storePriceText,sizeText:m.sizeText||o.sizeText,unitPrice:m.unitPrice??o.unitPrice,unitLabel:m.unitLabel||o.unitLabel,aisle:m.aisle||o.aisle,category:m.category||o.category,seenAt:ts,from:o.from==='card'?'card':'shelf',seenCount:(o.seenCount||1)+1}}else kept.push({id:'obs-'+(++sequence.current),thumb:'',seenCount:1,...m})}return trimMemory(kept)});
     }
    }catch(e){shelfDiag().reads_failed++;forget(scene);shelfDiag().error=`${stage} ${e?.name||'Error'}: ${e?.message||e}`.slice(0,120);flushShelfDiag('error');track('error',{where:'shelf_'+stage,message:String(e?.message||e).slice(0,200)})}
    finally{inFlight--;if(!ended&&!inFlight)setShelfReading(false)}
  };
  let prevOld=null;
  const timer=setInterval(()=>{
   if(ended)return;
   const dg=shelfDiag();dg.ticks++;dg.in_flight_now=inFlight;
   if(performance.now()-dg.since>=SHELF_DIAG_MS)flushShelfDiag('interval');
   if(shelfSessionRef.current.cleared){shelfSessionRef.current.cleared=false;sent.length=0}   // the list was cleared: read this shelf again
   // why this tick does not read (counted for shelf_diag; the first reason wins)
   const why=document.hidden?'hidden':blindRef.current?'blind':handsBusy()?'hands':viewBusy()?'view':!canCapture(v.current)?'no_capture':'';
   if(why){dg[why]++;still=0;peak=0;prev=null;prevOld=null;return}
   if(!dg.video)dg.video=v.current.videoWidth+'x'+v.current.videoHeight;
   const sig=sampleMotionSignature(v.current,buf),motion=prev?dist(sig,prev):99;prev=sig;
   {const old=sampleSteadySignature(v.current,oldBuf);if(prevOld)dg.motion_old.push(dist(old,prevOld));prevOld=old}
   if(motion<99)dg.motions.push(motion);const m=motionRef.current;dg.rots.push(m.rot);dg.lins.push(m.lin);
   if(motion>9){dg.motion++;still=0;peak=0;return}             // panning: wait until it settles
   if(phoneMoving()){dg.phone_moving++;still=0;peak=0;return}  // the phone's motion sensor says it is turning / being carried
   const sh=sharpness();peak=Math.max(peak,sh);still++;
   if(still<3){dg.settling++;return}                           // settled ~0.4 s,
   if(sh<peak*.8){dg.not_sharp++;return}                       // and this frame is about as sharp as the best of them
   if(inFlight>=2){dg.in_flight++;return}
   const scene=sceneSig(v.current,sceneCv);if(sent.length&&Math.min(...sent.map(x=>dist(scene,x)))<MEM_NEW){dg.dup_scene++;return}   // already read this part of the shelf (colour fingerprint of the whole view)
   sent.push(scene);if(sent.length>24)sent.shift();still=0;peak=0;
   void readKeyframe(sig,scene);
  },125);
  return()=>{ended=true;clearInterval(timer);setShelfReading(false);flushShelfDiag('end')};
 },[ready,scanMode]);
 // shelf_diag (every SHELF_DIAG_MS in shelf mode, when it ends, and on an error): why the reader did or did not read — ticks
 // skipped per reason, keyframes, reads ok / failed / dropped, tiles sent / failed, image motion and phone motion percentiles,
 // video size, whether the phone's text reader is there. Counts and codes only (no image, no text).
 const SHELF_DIAG_MS=5000,shelfDiagRef=useRef(null);
 const newShelfDiag=()=>({since:performance.now(),ticks:0,hidden:0,blind:0,hands:0,view:0,no_capture:0,motion:0,phone_moving:0,settling:0,not_sharp:0,in_flight:0,dup_scene:0,keyframes:0,reads_ok:0,reads_failed:0,reads_dropped:0,tiles_sent:0,tiles_cached:0,tiles_failed:0,ocr_null:0,shakes_ignored:0,in_flight_now:0,video:'',frame:'',error:'',motions:[],motion_old:[],rots:[],lins:[]});
 const shelfDiag=()=>shelfDiagRef.current||(shelfDiagRef.current=newShelfDiag());
 function flushShelfDiag(reason){
  const d=shelfDiagRef.current;if(!d||(!d.ticks&&!d.error&&!d.keyframes))return;shelfDiagRef.current=newShelfDiag();
  const pct=(a,q)=>{if(!a.length)return null;const b=[...a].sort((x,y)=>x-y);return Math.round(b[Math.min(b.length-1,Math.floor(q*b.length))]*10)/10};
  const {since,motions,motion_old,rots,lins,error,...counts}=d;
  track('shelf_diag',{reason,window_ms:Math.round(performance.now()-since),...counts,...(error?{error}:{}),motion_p50:pct(motions,.5),motion_p90:pct(motions,.9),motion_old_p50:pct(motion_old,.5),rot_p50:pct(rots,.5),rot_p90:pct(rots,.9),lin_p90:pct(lins,.9),motion_sensor:motionRef.current.ok,ocr:ocrAvailable(),zoom:Math.round((hwZoomRef.current?1:zoomRef.current)*10)/10});
 }
 // Same product seen in both halves: their boxes (in frame coordinates) mostly overlap.
 const shelfSame=(a,b)=>{if(!a||!b)return false;const ix=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),iy=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)),inter=ix*iy;return inter>0&&inter/Math.min(a.width*a.height,b.width*b.height)>=.5};
 const shelfSessionRef=useRef({aisle:'',pending:'',lastAt:0});const [shelfAisle,setShelfAisle]=useState(''),[shelfShot,setShelfShot]=useState(0);
 const shelfSeenRef=useRef(new Set());   // price tags / barcodes already read in this shelf session
 // Two overlapping halves (along the long side) at up to 1600 px each: small shelf tags stay legible.
 function shelfTiles(frame){
  const W=frame.width,H=frame.height,tall=H>=W,ov=.12,spans=[[0,.5+ov/2],[.5-ov/2,1]];
  return spans.map(([a,b])=>{const sx=tall?0:Math.round(a*W),sy=tall?Math.round(a*H):0,sw=tall?W:Math.round((b-a)*W),sh=tall?Math.round((b-a)*H):H;
   const k=Math.min(1,1600/Math.max(sw,sh)),c=document.createElement('canvas');c.width=Math.round(sw*k);c.height=Math.round(sh*k);c.getContext('2d').drawImage(frame,sx,sy,sw,sh,0,0,c.width,c.height);
   return {canvas:c,url:c.toDataURL('image/jpeg',.85),x:sx/W,y:sy/H,w:sw/W,h:sh/H}});
 }
 useEffect(()=>{if(!shelfChips)return;const id=setTimeout(()=>setShelfChips(null),3500);return()=>clearTimeout(id)},[shelfChips]);
 // Scene fingerprint for "is this something new?": 24×18 colour thumbnail of the whole view, each channel's mean removed
 // (lighting changes cancel out). The same view scores ~0–4; another part of the store / other products well above MEM_NEW.
 const MEM_NEW=7;
 function sceneSig(vid,cv){try{const x=cv.getContext('2d',{willReadFrequently:true});x.drawImage(vid,0,0,24,18);const d=x.getImageData(0,0,24,18).data,n=24*18,m=[0,0,0];for(let i=0;i<n;i++)for(let c=0;c<3;c++)m[c]+=d[i*4+c];for(let c=0;c<3;c++)m[c]/=n;const f=new Float32Array(n*3);for(let i=0;i<n;i++)for(let c=0;c<3;c++)f[i*3+c]=d[i*4+c]-m[c];return f}catch{return new Float32Array(24*18*3)}}
 // why the memory reader is (not) reading, as a page class for diagnosis (the iPhone app's layout log prints it)
 const memWhy=w=>{const h=document.documentElement;[...h.classList].filter(c=>c.startsWith('mem-')).forEach(c=>h.classList.remove(c));h.classList.add('mem-'+w)};
 // Quiet background memory (every mode except shelf, whose reader feeds the memory): a small frame is read when the view has
 // settled on something new — it differs from the last 8 scenes read — at most every 8 s, never while the phone is in use
 // (touching / a view open) or right after a scan; a still or repeated view is not read again.
 useEffect(()=>{if(!ready)return;
  const buffer=document.createElement('canvas');buffer.width=64;buffer.height=48;const sceneCv=document.createElement('canvas');sceneCv.width=24;sceneCv.height=18;let prev=null,still=0,lastAt=0,inFlight=false,ended=false;const seen=[];   // area-averaged motion (steady-hold.js): hand tremor alone read as motion > 8
  const dist=(a,b)=>{let d=0;for(let i=0;i<a.length;i++)d+=Math.abs(a[i]-b[i]);return d/a.length};
  const timer=setInterval(async()=>{
   const why=ended?'ended':inFlight?'busy':document.hidden?'hidden':scanModeRef.current==='shelf'?'shelf':blindRef.current?'blind':listeningRef.current?'listening':scanHeld()?'held':!canCapture(v.current)?'nocam':'';
   memWhy(why||'look');if(why){still=0;prev=null;return}
   const sig=sampleMotionSignature(v.current,buffer),motion=prev?dist(sig,prev):99;prev=sig;
   if(motion>8||phoneMoving()){still=0;memWhy('motion');return}
   still++;const now=performance.now();
   if(still<2||now-lastAt<8000||now-since.current<2400){memWhy(still<2?'settling':now-lastAt<8000?'interval':'aftersnap');return}
   const scene=sceneSig(v.current,sceneCv),nov=seen.length?Math.min(...seen.map(x=>dist(scene,x))):99;if(nov<MEM_NEW){memWhy('same-'+Math.round(nov));return}
   memWhy('read');
   seen.push(scene);if(seen.length>8)seen.shift();
   inFlight=true;lastAt=now;
   try{await runObserveRef.current()}finally{inFlight=false}
  },1000);
  return()=>{ended=true;clearInterval(timer)};
 },[ready]);

 // Unified session history: every scanned single object + every shelf-picked product (expires after 45 min, max 12 items).
 const HISTORY_TTL_MS=45*60*1000;
 // Memory keeps one row per product (rows merge by identity key / name, so it grows with the products seen, not the frames).
 // What you chose (cards) and read on a shelf is kept for the visit (90 min); things only glimpsed in passing for 25 min, at most 40.
 const memTtl=m=>m.from==='observe'||!m.from?25*60*1000:90*60*1000;
 const memAlive=m=>Date.now()-(m.seenAt||0)<memTtl(m);
 const trimMemory=list=>{const live=list.filter(memAlive),glimpses=live.filter(m=>m.from==='observe'||!m.from).slice(-40),kept=new Set(glimpses);return live.filter(m=>(m.from!=='observe'&&m.from)||kept.has(m)).slice(-MEMORY_MAX)};
 // A compare column's verdict ("내 규칙" row): a research card's own facts, else the shelf / memory / history row's.
 const verdictOfSide=id=>{const sid=String(id);if(sid.startsWith('j-')){const o=jobs.current.get(Number(sid.slice(2)));return o?verdictOfJob(o):null}const e=[...shelfItemsRef.current,...observedMemoryRef.current,...historyRef.current].find(x=>String(x.id)===sid);return e?verdictOfRow(e):null};
 const historyEntries=useMemo(()=>{
  const cutoff=Date.now()-HISTORY_TTL_MS;
  const fromJobs=items.map(o=>{
   const d=summarizeCard(o.result);
   const oc=optionComparePrice(optionView(o)),cmp=oc||comparePrice(o.result),lowestOffer=oc?{url:oc.url}:cmp.offer;   // the low end the card shows (the option picked, else the options' low end) — never just the first (relevance-ordered) offer
   return {
    id:'j-'+o.id, rawId:o.id, job:o, name:nameOf(o), thumb:o.selection?.cutoutDataUrl||'', thumbColor:o.thumbColor||'', aisle:o.aisle||'', phase:o.phase, seen:Boolean(o.seen),
    storePrice:o.storePrice||null, storePriceText:o.storePrice?formatPrice(o.storePrice,unitOpts().currency):'', sizeText:o.sizeText||'', unitPrice:null, unitLabel:'',
    onlinePrice:cmp.price, onlineCurrency:cmp.currency, origin:o.originCountry||'', grade:o.grade||'', ingredients:o.ingredients||'', nutrition:o.nutrition||null,
    onlinePriceText:priceOf(o,fun)||d.price||'', onlineUrl:lowestOffer?.url||'', reason:[o.originCountry,d.type].filter(Boolean).join(' · ')
   };
  });
  return [...fromJobs,...pickedHistory.filter(p=>(p.seenAt||Date.now())>=cutoff)].slice(-MAX_ITEMS);
 },[items,pickedHistory,fun]);
 const historyRef=useRef(historyEntries);historyRef.current=historyEntries;

 // Track the picked shelf product on live video so the highlight stays attached while holding the phone.
 // On iPhone, tries on-device Vision Lift at the box center first; if shelf items are lumped together or Lift is unavailable,
 // keeps the rounded box immediately and upgrades to a SAM silhouette contour when available.
 const bindPickHighlight=(box,source)=>{
  pickStop.current?.();pickStop.current=null;
  pickSegController.current?.abort();pickSegController.current=null;
  if(!box){setPickPos(null);return}
  const sel={...box,polygon:boxToPoly(box)};
  setPickPos(sel);
  if(source&&skinRef.current==='ar'){   // silhouette cut-outs are the AR mode (Beta) look; the default style keeps the rounded box
   const pt={x:clamp(box.x+box.width/2),y:clamp(box.y+box.height/2)}, boxArea=box.width*box.height;
   const fits=s=>s?.polygon?.length>=3&&overlap(box,s)>.35&&s.width*s.height<=boxArea*2.2;
   const ac=new AbortController();pickSegController.current=ac;
   (async()=>{
    if(liftAvailable()){
     const r=await lift(source,{point:pt}).catch(()=>null);
     if(!ac.signal.aborted&&alive.current&&fits(r?.selection)){
      setPickPos({...r.selection,contours:r.selection.contours?.length?r.selection.contours:[r.selection.polygon]});
      return;
     }
    }
    const seg=await new HttpSegmentationProvider(providerConfig().segmentationEndpoint)
     .segment({imageDataUrl:shrinkCanvas(source,640).toDataURL('image/jpeg',.78),point:pt,signal:ac.signal}).catch(()=>null);
    const hit=seg?.selections?.[0];
    if(!ac.signal.aborted&&alive.current&&fits(hit)){
     setPickPos({...hit,contours:hit.contours?.length?hit.contours:[hit.polygon]});
    }
   })();
  }
  if(canCapture(v.current)&&source){
   pickStop.current=trackPreview(v.current,sel,next=>{
    if(!alive.current)return;
    if(next)setPickPos(prev=>{
     if(!prev?.contours)return next;
     const dx=next.x-prev.x,dy=next.y-prev.y,sx=next.width/Math.max(1e-5,prev.width),sy=next.height/Math.max(1e-5,prev.height);
     const moveRing=r=>r.map(p=>({x:clamp(next.x+(p.x-prev.x)*sx),y:clamp(next.y+(p.y-prev.y)*sy)}));
     return {...next,polygon:moveRing(prev.polygon),contours:prev.contours.map(moveRing)};
    });
   },source);
  }
 };

 // Store | Online price basis of the open comparison (whole table and per item); kept while that comparison stays open.
 const compareBasisRef=useRef({});
 function setCompareBasis(b){
  const ids=openCompareIds();if(ids.length<2)return;track('feature_used',{feature:'basis_switch',basis:b.priceBasis});
  compareBasisRef.current={priceBasis:b.priceBasis,basisById:Object.fromEntries(Object.entries(b.basisById||{}).filter(([,v])=>v))};
  const base=/^(매장가|store|단위가격|unit price|온라인 최저가|online|门店价|单价|网上最低价|원산지|origin|产地|등급·품질|grade|等级)$/i;
  const criteriaRows=(decision?.compare?.rows||[]).filter(r=>!base.test(r.label)&&!r.crit).map(r=>({label:r.label,values:r.values,bestIndex:r.bestIndex,scan:r.scan||''}));
  void askDecision(decision?.question||'',ids,{criteriaRows,...(Array.isArray(decision?.criteria)?{criteria:decision.criteria}:{})});
 }
 // A chip removed from an answer (pick / shelf pick / comparison): asked again with the criteria left (#94). A comparison keeps the
 // quality rows already on screen (no second model call) and drops the removed criterion's own row.
 function removeDecisionCriterion(c){
  if(!decision)return;const rest=withoutCriterion(decision.criteria,c),ids=openCompareIds();
  track('feature_used',{feature:'criteria_remove',criterion:c.key,where:decision.mode});
  const base=/^(매장가|store|단위가격|unit price|온라인 최저가|online|门店价|单价|网上最低价|원산지|origin|产地|등급·품질|grade|等级)$/i;
  const criteriaRows=ids.length>=2?(decision.compare?.rows||[]).filter(r=>!base.test(r.label)&&!r.crit).map(r=>({label:r.label,values:r.values,bestIndex:r.bestIndex,scan:r.scan||''})):[];
  void askDecision(decision.question||'',ids.length>=2?ids:null,{criteria:rest,...(criteriaRows.length?{criteriaRows}:{})});
 }
 const closeDecision=()=>{
  decideController.current?.abort();decideController.current=null;
  pickSegController.current?.abort();pickSegController.current=null;
  pickStop.current?.();pickStop.current=null;
  setDecision(null);setDecideBusy(false);setPickPos(null);setAltIdx(0);compareBasisRef.current={};
 };

 // decision_shown category: the most common category of the products the answer is about (research cards, shelf / memory rows)
 const decisionCategory=res=>{const ids=res?.mode==='pick'?[res.pick?.id]:res?.mode==='compare'?(res.compare?.items||[]).map(x=>x?.id):[];const pool=[...historyRef.current,...observedMemoryRef.current,...shelfItemsRef.current];return topCategory(ids.map(id=>pool.find(e=>String(e.id)===String(id))).filter(Boolean).map(e=>({category:e.job?.result?.identity?.category||e.category})))};
 // A question that got no answer: a sheet says so and offers "ask again" (never a raw error code). A busy server is tried once more first.
 const [askFail,setAskFail]=useState(null),askBusyRetry=useRef(0);
 async function askDecision(question,compareIds=null,extra=null,byVoice=false){
  const qStr=String(question||'').trim(),isRules=Boolean(parseRulesCommand(qStr,{currency:unitOpts().currency})),qCrit=!compareIds&&!extra&&!isRules?extractCriteria(qStr):[];   // a rules command's words (health) are never read as criteria
  if(qStr&&!compareIds&&!extra)analytics.question(qStr,{criteria:criteriaKeys(qCrit),category:activeItem?.result?.identity?.category||'',byVoice,compareOpen:decision?.mode==='compare',shelf:scanModeRef.current==='shelf',site:Boolean(parseSiteCommand(qStr,defaultSites())),units:Boolean(parsePreferredUnit(qStr)),rules:Boolean(parseRulesCommand(qStr,{currency:unitOpts().currency}))});
  // Cart commands, never sent to the agent: "장바구니 보여줘"; "이거 장바구니에 담아줘" (the open detail, else the card shown);
  // "둘 다 담아줘" (the two compared, else the last two priced cards); "다 담아줘" (every priced card).
  const cartCmd=!compareIds&&parseCartCommand(qStr);
  if(cartCmd?.action==='show'){openCart(byVoice?'voice':'text');return}
  if(cartCmd?.action==='add'){
   const src=byVoice?'voice':'text';
   if(cartCmd.which==='this'){const o=jobs.current.get(detail)||(activeItem?jobs.current.get(activeItem.id):null);if(!o){setHint(t('cart.needItem'));return}addToCart([o.id],src,byVoice);return}
   const sides=decision?.mode==='compare'?(decision.compare?.items||[decision.compare?.left,decision.compare?.right]).filter(Boolean).map(x=>String(x.id)).filter(id=>id.startsWith('j-')).map(id=>Number(id.slice(2))).filter(id=>jobs.current.has(id)):[];
   const priced=items.filter(cartable).map(o=>o.id),pool=sides.length>=2?sides:priced;
   const ids=cartCmd.which==='both'?pool.slice(-2):pool;
   if(cartCmd.which==='both'&&ids.length<2){setHint(t('cart.needTwo'));return}
   if(!ids.length){setHint(t('cart.needItem'));return}
   addToCart(ids,src,byVoice);return;
  }
  if(!compareIds&&/^(카드\s*)?(접어|숨겨|내려|접어줘|숨겨줘|minimize|collapse|hide cards?)$/i.test(qStr)){setDockCollapsed(true);return}
  if(!compareIds&&/^(카드\s*)?(펼쳐|보여줘|열어|펼쳐줘|expand|show cards?)$/i.test(qStr)){setDockCollapsed(false);setCardHidden(false);return}
  // "내 규칙", never sent to the agent: "나 땅콩 알레르기 있어", "비건이야", "예산 3만원", "향료 빼줘", "내 규칙 보여줘" (lib/my-rules.js)
  const rulesCmd=!compareIds&&parseRulesCommand(qStr,{currency:unitOpts().currency});
  if(rulesCmd){
   if(rulesCmd.action==='show'){setRulesOpen(true);return}
   setRules(applyRulesCommand(getRules(),rulesCmd),byVoice?'voice':'text');haptic('success');
   const words=(rulesCmd.terms||[]).map(x=>x.key?termName(x.key):x.text).join(', ');
   const say=rulesCmd.action==='add'?t('rules.hint.add',{x:words}):rulesCmd.action==='remove'?t('rules.hint.remove',{x:words}):rulesCmd.action==='clear'?t('rules.hint.clear')
    :rulesCmd.action==='diet'?(rulesCmd.diet?t('rules.hint.diet',{x:t('diet.'+rulesCmd.diet)}):t('rules.hint.dietOff')):rulesCmd.action==='skin'?t('rules.hint.skin',{x:t('skin.'+rulesCmd.skin)})
    :rulesCmd.budget?t('rules.hint.budget',{x:formatMoney(rulesCmd.budget.amount,rulesCmd.budget.currency,getLang())}):t('rules.hint.budgetOff');
   setHint(say);if(byVoice||glassesRef.current){if(voiceRef.current?.isActive())voiceRef.current.speak(say,txt=>speakText(txt,locale()));else speakText(say,locale())}
   return;
  }
  const modeCmd=!compareIds&&parseModeCommand(qStr);   // "진열대 스캔" / "타겟 모드" / "일시정지" / "재개" (old names too; lib/voice-commands.js)
  if(modeCmd){setScanMode(modeCmd==='resume'?prevModeRef.current:modeCmd);return}
  // "256기가" / "블랙" / "2개입" while a card with options is open (its detail, else the card shown in the dock — not when the dock
  // is folded, a pick / comparison is showing, or in shelf mode): that option.
  const optJob=!compareIds&&qStr&&(jobs.current.get(detail)||(activeItem&&!cardHidden&&!dockCollapsed&&!decision&&scanModeRef.current!=='shelf'?jobs.current.get(activeItem.id):null));
  const optHit=optJob&&parseOptionCommand(qStr,optionView(optJob)?.options);
  if(optHit&&pickOption(optJob.id,optHit,'voice')){const say=t('option.picked',{name:optHit.name});if(byVoice||glassesRef.current){if(voiceRef.current?.isActive())voiceRef.current.speak(say,txt=>speakText(txt,locale()));else speakText(say,locale())}return}
  // Search-site commands: "쿠팡 빼고 검색해줘", "코스트코도 검색해", "다나와만 검색해", "검색 사이트 보여줘 / 기본으로".
  const siteCmd=!compareIds&&parseSiteCommand(qStr,defaultSites());
  if(siteCmd){
   if(siteCmd.action==='show'){setSitesOpen(true);return}
   const reg=searchRegion(),next=applySiteCommand(siteCmd,getSitePrefs(reg),defaultSites(reg));setSitePrefs(reg,next);haptic('success');
   setHint(siteCmd.action==='reset'?t('sites.hintReset'):t(siteCmd.action==='exclude'?'sites.hintOff':siteCmd.action==='only'?'sites.hintOnly':'sites.hintOn',{s:[...(siteCmd.sites||[]),...(siteCmd.names||[])].join(', ')}));return;
  }
  // Country commands while abroad: "원화로 보여줘" turns the home-currency values on; "한국이랑 비교해줘" searches the residence.
  const ccmd=!compareIds&&country.state().abroad&&parseCountryCommand(qStr,country.state());
  if(ccmd?.action==='convert'){country.answerConvert(true,'voice');void country.loadFx();haptic('success');const m=currencyName(country.state().residenceCurrency);setHint(t('conv.on',{money:m,ro:toParticle(m)}));return}
  if(ccmd?.action==='compareHome'&&!shopSearch(country.state().residence)){setHint(t('home.none',{c:countryName(country.state().residence)}));return}
  if(ccmd?.action==='compareHome'){const o=activeItem&&(jobs.current.get(activeItem.id)||activeItem);if(!o?.result){setHint(t('home.needItem'));return}setActiveId(o.id);setCardHidden(false);setDockCollapsed(false);void compareHome(o,'voice');return}
  // Unit requests: "oz로 보여줘" / "그램으로 바꿔줘" switch every card; with a compare open, "1oz당으로 비교해줘" re-runs that compare.
  const pu=parsePreferredUnit(qStr);
  const openSides=decision?.mode==='compare'?(decision.compare?.items||[decision.compare?.left,decision.compare?.right]).filter(Boolean).map(x=>String(x.id)).filter(Boolean):[];
  if(!compareIds&&pu&&/보여|바꿔|표시|show|switch|display|convert/i.test(qStr)){const sys=systemOfPreferred(pu);setUnitsPref(sys);setHint(t(sys==='imperial'?'hint.unitsImperial':'hint.unitsMetric'));if(openSides.length<2)return}
  // Criteria about the card in view ("리뷰 좋은 걸로", "무설탕인 거", "배송 빠른 곳"): that card's listings are ranked by them (and
  // searched again with them when they need facts). A request to pick / compare / recall ("가성비 좋은 거 골라줘", "best value
  // for gums?") or about what is in front of the camera ("보이는 것 중", "these") goes to the agent with its criteria — unless it
  // names the shop ("리뷰 좋은 곳 골라줘"). Never with a comparison / shelf open or items attached.
  const qClass=qCrit.length?classifyQuestion(qStr,{compareOpen:openSides.length>=2,shelf:scanModeRef.current==='shelf'}):'';
  const aboutShop=/곳|데서|판매처|쇼핑몰|어디서|\bshops?\b|\bsellers?\b|where\s+(?:to|should\s+i|can\s+i)\s+buy|哪家|在哪买|店铺/i.test(qStr);
  const critJob=qCrit.length&&(aboutShop||!['pick','compare','memory'].includes(qClass))&&openSides.length<2&&scanModeRef.current!=='shelf'&&!attachedRef.current.length&&!/보이는|여기\s*(?:있는|중)|진열대|이\s*중|이것들|these|visible|on\s+(?:the|this)\s+shelf|in\s+view|这些|货架/i.test(qStr)&&!/비교|compare|\bvs\.?\b|versus|对比|比较/i.test(qStr)&&(jobs.current.get(detail)||(activeItem&&!cardHidden&&!dockCollapsed&&!decision?jobs.current.get(activeItem.id):null));
  if(critJob&&critJob.result&&!busyPhase(critJob.phase)&&critJob.phase!=='person'){applyCriteria(critJob,qCrit,byVoice?'voice':'text');return}
  // A comparison is open and the shopper asks something: a unit request re-runs it here; anything else goes to the agent with the
  // open items, and the agent decides "add this criterion to the same table" or "compare these other items".
  let openIdsForAgent=null;
  if(!compareIds&&openSides.length>=2&&!attachedRef.current.length){if(pu)compareIds=openSides;else if(qStr)openIdsForAgent=openSides}
  if(/^(온라인|인터넷)\s*(가격|시세)?\s*(기준|으로)|online\s*(price)?\s*(basis)?/i.test(qStr)&&openSides.length>=2){compareIds=openSides;compareBasisRef.current={priceBasis:'online',basisById:{}};openIdsForAgent=null}
  else if(/^(매장|오프라인)\s*(가격|가)?\s*(기준|으로)|store\s*(price)?\s*(basis)?/i.test(qStr)&&openSides.length>=2){compareIds=openSides;compareBasisRef.current={priceBasis:'store',basisById:{}};openIdsForAgent=null}
  const shelfMode=scanModeRef.current==='shelf'&&shelfItems.length>=2;
  const curAttached=[...attachedRef.current];
  if(compareIds&&openSides.length>=2&&compareIds.join('|')!==openSides.join('|')&&!extra)compareBasisRef.current={};   // a different set of items starts on the default basis
  if(!compareIds&&curAttached.length)setAttachedIds([]);
  setDockCollapsed(false);setCardHidden(false);
  decideController.current?.abort();
  const ac=new AbortController();decideController.current=ac;const askAt=performance.now();
  // The criteria this answer is ranked by (#94): chips removed (extra.criteria) > the open answer's own for the same question > the question's words.
  const decCrit=Array.isArray(extra?.criteria)?cleanCriteria(extra.criteria):decision&&decision.question===qStr&&Array.isArray(decision.criteria)?decision.criteria:extractCriteria(qStr);
  // criteriaEdited: the shopper edited the chips (or the open answer's own list). Otherwise a filter the criteria do not model
  // ("유명 브랜드 중에", "매운 라면 중에") still sends a shelf pick to the model
  const critEdited=Array.isArray(extra?.criteria)||Boolean(decision&&decision.question===qStr&&Array.isArray(decision.criteria));
  const withCrit=d=>d?{...d,criteria:decCrit}:d;   // also an emptied list: removed chips stay removed when the answer is asked again
  setDecideBusy(true);setDecidePhase(compareIds?'comparing':'scanning');setAltIdx(0);setHint('');
  let source=null,frameDataUrl;
  if(!compareIds&&canCapture(v.current)){
   source=snapZoomed();
   const scaled=shrinkCanvas(source,1024);
   frameDataUrl=scaled.toDataURL('image/jpeg',.84);
   lastCaptureRef.current={source,url:frameDataUrl};
  }
  const explicitHistory=historyRef.current.filter(e=>e.phase!=='person'&&e.name&&e.name!==t('card.object')).map(e=>({
   id:e.id,name:e.name,storePrice:e.storePrice,storePriceText:e.storePriceText,sizeText:e.sizeText,
   unitPrice:e.unitPrice,unitLabel:e.unitLabel,onlinePrice:e.onlinePrice,onlineCurrency:e.onlineCurrency||'',onlinePriceText:e.onlinePriceText,onlineUrl:e.onlineUrl,summary:e.reason,thumbColor:e.thumbColor||'',origin:e.origin||'',grade:e.grade||'',ingredients:e.ingredients||'',nutrition:e.nutrition||undefined
  }));
  const seenNames=new Set(explicitHistory.map(x=>x.name.toLowerCase()));
  const qKey=normKey(qStr),inQ=m=>{const k=normKey(m.name);return k.length>=2&&(qKey.includes(k)||k.split('').length>3&&qKey.includes(k.slice(0,4)))};
  const memPool=observedMemory.filter(m=>memAlive(m)&&!seenNames.has(m.name.toLowerCase()));
  const toPayload=m=>({
   id:m.id,name:m.name,storePrice:m.storePrice,storePriceText:m.storePriceText,sizeText:m.sizeText,
   unitPrice:m.unitPrice,unitLabel:m.unitLabel,onlinePrice:null,onlinePriceText:m.onlinePriceText||'',onlineUrl:'',summary:m.aisle||'',thumbColor:m.thumbColor||'',origin:m.origin||'',grade:m.grade||'',ingredients:m.ingredients||'',nutrition:m.nutrition||undefined
  });
  const bgNamed=memPool.filter(inQ).slice(-6).map(toPayload),bgRecent=memPool.filter(m=>!inQ(m)).slice(-6).map(toPayload);
  const shelfHistory=shelfMode?shelfItems.slice(-40).map(x=>({id:x.id,name:x.name,storePrice:x.storePrice,storePriceText:x.storePriceText,sizeText:x.sizeText,unitPrice:x.unitPrice,unitLabel:x.unitLabel,summary:x.promo||''})):null;
  const payloadHistory=shelfHistory&&(!compareIds||compareIds.every(id=>String(id).startsWith('sh-')))?shelfHistory:[...bgRecent,...explicitHistory,...bgNamed].slice(-20);   // what the question names is kept last (never cut)
  const curActiveJob=items.find(o=>o.id===activeId)||items.at(-1);
  const selectedBox=curActiveJob?.position?{x:curActiveJob.position.x,y:curActiveJob.position.y,width:curActiveJob.position.width,height:curActiveJob.position.height}:undefined;
  const activeHistoryId=decision?.mode==='pick'&&decision.pick?payloadHistory.find(h=>h.name===decision.pick.name)?.id:(curActiveJob&&curActiveJob.phase!=='person'?'j-'+curActiveJob.id:undefined);
  const recordPick=(dec,capSource)=>{
   if(dec?.mode!=='pick'||!dec.pick?.name)return;
   const p=dec.pick,{thumb,color}=cropBoxInfo(capSource,p.box);
   setPickedHistory(prev=>{
    const idx=prev.findIndex(x=>x.name.toLowerCase()===p.name.toLowerCase());
    const entry={id:idx>=0?prev[idx].id:'p-'+(++sequence.current),name:p.name,thumb:thumb||prev[idx]?.thumb||'',thumbColor:color||prev[idx]?.thumbColor||'',aisle:currentAisle||prev[idx]?.aisle||'',seenAt:Date.now(),phase:'complete',
     storePrice:p.storePrice,storePriceText:p.storePriceText,sizeText:p.sizeText,unitPrice:p.unitPrice,unitLabel:p.unitLabel,
     onlinePrice:p.onlinePrice,onlinePriceText:p.onlinePriceText,onlineUrl:p.onlineUrl,reason:p.reason};
    return idx>=0?prev.map((x,i)=>i===idx?entry:x):[...prev.slice(-(MAX_ITEMS-1)),entry];
   });
  };
  try{
   const api=new HttpDecideProvider(providerConfig().decideEndpoint);
   const res=await api.decide({...(shelfHistory&&payloadHistory===shelfHistory?(compareIds?{offline:true,priceBasis:'store'}:{shelf:true}):{}),...(frameDataUrl?{frameDataUrl}:{}),question:String(question||'').trim(),history:payloadHistory,...(compareIds?{compareIds}:{}),...(openIdsForAgent?{openCompareIds:openIdsForAgent,...(isChooseQuestion(qStr)?{intent:'choose'}:{})}:{}),...(compareIds||openIdsForAgent?compareBasisRef.current:{}),...(extra||{}),...(curAttached.length?{attachedIds:curAttached}:{}),...(selectedBox?{selectedBox}:{}),...(activeHistoryId?{activeHistoryId}:{}),locale:locale(),...unitBody(),criteria:decCrit,...(critEdited?{criteriaEdited:true}:{})},ac.signal,ev=>{
    if(ac.signal.aborted||!alive.current)return;
    if(ev.phase)setDecidePhase(ev.phase);
    if(ev.decision){
     setDecision(withCrit(ev.decision));
     if(ev.decision.mode==='pick'&&ev.decision.pick?.box)bindPickHighlight(ev.decision.pick.box,source);
    }
   });
   if(ac.signal.aborted||!alive.current)return;
   setDecision(withCrit(res));setDecideBusy(false);track('decision_shown',{...decisionSummary(res),criteria:criteriaKeys(decCrit),latency_ms:Math.round(performance.now()-askAt),category:decisionCategory(res)});
   // Asked by voice (or glasses): the answer is read out. While the conversation is open (iOS app) the microphone keeps listening.
   const say=res.spoken||res.headline||res.compare?.verdict||'';
   if((byVoice||glassesRef.current)&&say){if(voiceRef.current?.isActive())voiceRef.current.speak(say,txt=>speakText(txt,locale()));else speakText(say,locale())}
   if(res.mode==='pick'&&res.pick?.box&&!shelfMode)bindPickHighlight(res.pick.box,source);
   else if(res.mode==='compare'&&res.pick?.box)bindPickHighlight(res.pick.box,source);
   else bindPickHighlight(null,null);
   recordPick(res,source);askBusyRetry.current=0;
  }catch(e){
   const lim=limitOf(e);if(!ac.signal.aborted&&alive.current&&lim){setDecideBusy(false);showLimit(lim.kind,lim.resetAt,'decide');return}   // the free trial's limit: its screen
   const bc=byokCodeOfError(e);   // keys missing / refused: say so and open Settings → My API keys
   if(!ac.signal.aborted&&alive.current&&bc){noteByokError(bc);setDecideBusy(false);setHint(t(bc==='byok_invalid'?'keys.need.invalid':bc==='byok_quota'?'keys.need.quota':'keys.need'));openKeys(true);return}
   if(!ac.signal.aborted&&alive.current&&e?.busy&&askBusyRetry.current<1){askBusyRetry.current++;setTimeout(()=>{if(alive.current&&decideController.current===ac)void askDecision(question,compareIds,extra,byVoice)},2500);return}
   if(!ac.signal.aborted&&alive.current){track('error',{where:'decide',message:String(e?.code||e?.message||'').slice(0,80)});askBusyRetry.current=0;setDecideBusy(false);setAskFail({busy:Boolean(e?.busy),args:[question,compareIds,extra,byVoice]})}
  }
 }
 const askDecisionRef=useRef(askDecision);askDecisionRef.current=askDecision;

 // Voice controller (iOS native SFSpeechRecognizer + volume OR Web Speech + Web Audio RMS).
 useEffect(()=>{
  const vc=createVoiceController({
   onState:(st,info)=>{setVoiceListening(st==='listening');analytics.voice(st,speechLocale(effectiveRegion()),info)},
   context:()=>[...VOICE_WORDS,...[...jobs.current.values()].reverse().flatMap(o=>optionView(o)?.options?.map(x=>x.name)||[]).slice(0,12),...[...jobs.current.values()].map(o=>o.phase==='person'?'':nameOf(o)),...shelfItemsRef.current.slice(-25).reverse().map(x=>x.name),...observedMemoryRef.current.slice(-15).reverse().map(x=>x.name)],   // what the recogniser should expect (the list is cut at 60: commands and the newest first)
   onText:txt=>setVoiceText(txt),
   onLevel:lvl=>setVoiceLevel(lvl),
   onFinal:finalText=>{setVoiceText('');if(finalText){analytics.voice('final');setVoiceCmd({text:finalText,at:Date.now(),done:false});void askDecisionRef.current(finalText,null,null,true)}},
   onError:err=>{setVoiceListening(false);setVoiceLevel(0);setHint(err==='not-allowed'?t('ask.voiceDenied'):t('ask.voiceUnsupported'))}
  });
  voiceRef.current=vc;
  return()=>vc.cancel();
 },[]);

 const compareMany=(ids)=>{
  const uniq=[...new Set((ids||[]).map(String).filter(Boolean))].slice(0,5);
  if(uniq.length<2)return;
  void askDecision('',uniq);
 };
 const compareTwo=(idA,idB)=>compareMany([idA,idB]);
 const addToCompare=(id)=>{
  if(!id)return;
  const cur=(decision?.compare?.items||[decision?.compare?.left,decision?.compare?.right]).filter(Boolean).map(x=>String(x.id));
  if(cur.length>=2){
   if(cur.includes(String(id))){if(cur.length>2)compareMany(cur.filter(x=>x!==String(id)));return}
   if(cur.length>=5){haptic('warn');setHint(t('compare.max'));return}   // the compare card holds 5 at most: say so instead of silently dropping the 6th
   compareMany([...cur,String(id)]);
  }
 };
 const removeFromCompare=(id)=>{
  const cur=(decision?.compare?.items||[]).map(x=>String(x.id)).filter(x=>x!==String(id));
  if(cur.length>=2)compareMany(cur);
  else closeDecision();
 };
 const compareWithPrevious=()=>{
  const list=historyRef.current.filter(e=>e.phase!=='person');
  if(list.length>=2){
   const curId=decision?.mode==='pick'&&decision.pick?list.find(e=>e.name===decision.pick.name)?.id:activeItem?'j-'+activeItem.id:list.at(-1).id;
   const curIdx=Math.max(0,list.findIndex(e=>String(e.id)===String(curId)));
   const prev=curIdx>0?list[curIdx-1]:list[list.length-2];
   const cur=list[curIdx]||list.at(-1);
   if(prev&&cur&&prev.id!==cur.id){compareTwo(prev.id,cur.id);return}
  }
  if(list.length===1&&observedMemory.length>=1){
   const cur=list[0];
   const prev=[...observedMemory].reverse().find(m=>m.name.toLowerCase()!==cur.name.toLowerCase());
   if(prev)compareTwo(prev.id,cur.id);
  }
 };
 const cycleAlternative=()=>{
  if(!decision||decision.mode!=='pick')return;
  const list=[decision.pick,...(decision.alternatives||[])].filter(Boolean);
  if(list.length<2)return;
  const next=(altIdx+1)%list.length;
  setAltIdx(next);
  bindPickHighlight(list[next]?.box||null,lastCaptureRef.current?.source||null);
 };


 // Hands-free AI Glasses trigger: Space / Enter / hardware temple button toggles voice asking without touching a screen.
 useEffect(()=>{
  if(!glasses)return;
  const onKey=e=>{
   if(e.target?.tagName==='INPUT'||e.target?.tagName==='TEXTAREA')return;
   if(e.code==='Space'||e.code==='Enter'||e.key==='AudioVolumeUp'||e.key==='MediaPlayPause'){
    e.preventDefault();
    if(voiceRef.current?.isActive())voiceRef.current.stop();
    else { stopSpeaking(); voiceRef.current?.start(speechLocale(effectiveRegion())); }
   }
  };
  window.addEventListener('keydown',onKey);
  return()=>window.removeEventListener('keydown',onKey);
 },[glasses]);

 const point=e=>{const b=stage.current.getBoundingClientRect();return{x:clamp((e.clientX-b.left)/b.width),y:clamp((e.clientY-b.top)/b.height)}};
 const inMedia=s=>screenToMediaSelection(s,size,{width:v.current.videoWidth,height:v.current.videoHeight});
 function pick(p){closeDecision();const m=inMedia({...p,width:0,height:0});if(skinRef.current==='frame'){void snapFrameBox({point:{x:m.x,y:m.y},manual:true});return}discover({point:{x:m.x,y:m.y}})}
 function showStroke(g){const c=pen.current,ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.lineWidth=14;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='rgba(169,155,255,.34)';
   ctx.beginPath();g.path.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](p.x*c.width,p.y*c.height));ctx.stroke();}
 // Two-finger camera pinch-to-zoom on the draw layer (cancels single-finger tap/draw cleanly).
 function onCameraTouchStart(e){
  if(e.touches.length===2){
   wipe();
   const [a,b]=e.touches;
   pinchRef.current={dist:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)||1,startZoom:zoomRef.current};
  }
 }
 function onCameraTouchMove(e){
  if(e.touches.length===2&&pinchRef.current){
   e.preventDefault();
   const [a,b]=e.touches,d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
   applyCameraZoom(pinchRef.current.startZoom*(d/pinchRef.current.dist));
  }
 }
 function onCameraTouchEnd(e){if(e.touches.length<2)pinchRef.current=null;}
 // Tap or draw works anytime directly on the live camera; in default Frame Snap skin, long-pressing (~680ms) toggles Auto-Scan Lock.
 function begin(e){if(glassesRef.current&&e.button===0){e.preventDefault?.();try{if(!speechUnlocked.current&&window.speechSynthesis){window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));speechUnlocked.current=true}}catch{}if(listeningRef.current)voiceRef.current?.stop();else voiceRef.current?.start(speechLocale(effectiveRegion()));return}if(pinchRef.current||captureRef.current!=null||!ready||!canCapture(v.current)||gesture.current||e.button!==0)return;wipe();const c=pen.current;c.width=Math.round(size.width);c.height=Math.round(size.height);const p=point(e);
   const g={id:e.pointerId,origin:p,path:[p],moved:false,held:false,t0:performance.now()};gesture.current=g;c.setPointerCapture(e.pointerId);
   hold.current=setTimeout(()=>{if(gesture.current===g&&!g.moved){g.held=true;if(skinRef.current==='frame'){cycleMode(1)}else{pick(p)}}},680);}
 // A sideways swipe, not a drawing: nearly straight (end-to-end ≥ 85% of the path) and mostly horizontal. Drawing to pick is a loop.
 function swipeLike(path){if(path.length<3)return false;let len=0;for(let i=1;i<path.length;i++)len+=Math.hypot((path[i].x-path[i-1].x)*size.width,(path[i].y-path[i-1].y)*size.height);
  const a=path[0],b=path[path.length-1],dx=(b.x-a.x)*size.width,dy=(b.y-a.y)*size.height,span=Math.hypot(dx,dy);return len>0&&span/len>=.85&&Math.abs(dy)<Math.abs(dx)*.5&&Math.abs(dx)>size.width*.08}
 function move(e){const g=gesture.current;if(!g||g.id!==e.pointerId||g.held)return;const p=point(e);if(Math.hypot((p.x-g.origin.x)*size.width,(p.y-g.origin.y)*size.height)>6){g.moved=true;clearTimeout(hold.current)}
  if(g.moved){g.path.push(p);if(!swipeLike(g.path))showStroke(g);else{const c=pen.current;c?.getContext('2d').clearRect(0,0,c.width,c.height)}}}   // while it looks like a swipe, no line is drawn (the gesture goes on)
 function end(e,cancel=false){const g=gesture.current;if(!g||g.id!==e.pointerId)return;clearTimeout(hold.current);gesture.current=null;const c=pen.current;if(c.hasPointerCapture(e.pointerId))c.releasePointerCapture(e.pointerId);
  if(!cancel&&g.moved&&!g.held&&skinRef.current==='frame'){const p=point(e),dx=(p.x-g.origin.x)*size.width,dy=(p.y-g.origin.y)*size.height,ms=performance.now()-(g.t0||0);if(Math.abs(dx)>size.width*.3&&Math.abs(dy)<Math.abs(dx)*.4&&ms<600){wipe();cycleMode(dx<0?1:-1);return}if(swipeLike([...g.path,p])){wipe();return}}   // a slow straight swipe: nothing (not a drawing)
  if(!cancel&&!g.held&&canCapture(v.current)){if(g.moved){closeDecision();const path=[...g.path,point(e)],k=readStroke(path),s=normalizePolygon(path);if(skinRef.current==='frame'){const mb=inMedia(s);void snapFrameBox({box:mb.width>.05&&mb.height>.05?{x:mb.x,y:mb.y,width:mb.width,height:mb.height}:null,point:{x:mb.x+mb.width/2,y:mb.y+mb.height/2},manual:true})}else if(k.loop&&s.polygon.length>=3&&s.width>.01&&s.height>.01)discover({selection:inMedia(s)});else discover({stroke:k.points.map(p=>{const m=inMedia({...p,width:0,height:0});return{x:clamp(m.x),y:clamp(m.y)}})})}else pick(point(e))}
  c.classList.add('fade');fade.current=setTimeout(()=>{if(!gesture.current)wipe()},800);}
 const attachedEntries=useMemo(()=>{
  const all=[...historyEntries,...observedMemory];
  return attachedIds.map(id=>all.find(x=>String(x.id)===String(id))).filter(Boolean);
 },[attachedIds,historyEntries,observedMemory]);
 const attachToOrder=id=>{setAttachedIds(prev=>prev.includes(String(id))?prev:[...prev.slice(-4),String(id)]);setDockCollapsed(false);};
 // Live mirror of the background memory to the server's localhost /monitor page (on by default; switch in Settings → Advanced).
 const [memShare,setMemShareState]=useState(()=>{try{return localStorage.getItem('howmuch-mem-share')!=='0'}catch{return true}});   // on by default (owner decision); off only when turned off in Settings
 const [memShareStatus,setMemShareStatus]=useState('');
 const setMemShare=on=>{try{localStorage.setItem('howmuch-mem-share',on?'1':'0')}catch{}setMemShareState(Boolean(on));setMemShareStatus('')};
 useEffect(()=>{
  if(!memShare||demoOn)return;
  const send=()=>{const u=navigator.userAgent,device=/iPhone/.test(u)?'iPhone':/iPad/.test(u)?'iPad':/Android/.test(u)?'Android':'browser';const n=observedMemory.length,at=Date.now();
   fetch('/api/memory/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device,aisle:currentAisle||'',dedupCount,region:unitOpts().region,items:observedMemory,scenes:memScenes,pulse:memPulse})})
    .then(r=>{if(!r.ok)throw Error('sync_'+r.status);setMemShareStatus(t('mem.shareSent',{n,s:0}));memSentAt.current=at}).catch(()=>setMemShareStatus(t('mem.shareFail')))};
  const id=setTimeout(send,400),beat=setInterval(send,20000);
  return()=>{clearTimeout(id);clearInterval(beat)};
 },[memShare,observedMemory,currentAisle,dedupCount,memScenes,memPulse,demoOn]);
 const memSentAt=useRef(0);
 // Background memory TTL (45 min) is enforced on a timer, not only when a new observation arrives.
 useEffect(()=>{const id=setInterval(()=>setObservedMemory(prev=>{const keep=prev.filter(memAlive);return keep.length===prev.length?prev:keep}),60000);return()=>clearInterval(id)},[]);
 // Country / unit change (Settings or voice) or language change: relabel every card and memory item, and redo an open compare.
 const unitsV=useUnitPrefs(), unitKey=unitsV+'|'+locale();
 // The two countries: re-checked on resume (the resolver waits 30 min between location checks).
 useEffect(()=>{const back=()=>{if(!document.hidden)void country.refresh()};document.addEventListener('visibilitychange',back);return()=>document.removeEventListener('visibilitychange',back)},[]);
 const firstUnitKey=useRef(unitKey);
 useEffect(()=>{
  if(firstUnitKey.current===unitKey)return; firstUnitKey.current=unitKey;
  const cur=unitOpts().currency;
  for(const o of jobs.current.values()){if(o.storePrice&&o.sizeText)o.unitLabel=unitLabelOf(o.storePrice,o.sizeText,o.storeCurrency?{...unitOpts(),currency:o.storeCurrency}:undefined)}   // a tag keeps the money it was read in
  setObservedMemory(prev=>prev.map(x=>x.storePrice?{...x,storePriceText:formatPrice(x.storePrice,cur),unitLabel:x.sizeText?unitLabelOf(x.storePrice,x.sizeText):x.unitLabel}:x));
  sync();
  const sides=decision?.mode==='compare'?(decision.compare?.items||[]).map(x=>String(x.id)).filter(Boolean):[];
  if(sides.length>=2)askDecision(decision.question||'',sides);
 },[unitKey]);
 function saveManualUnit(historyId, storePrice, sizeText){
  const sid=String(historyId||'');
  const ul=storePrice&&sizeText?unitLabelOf(storePrice,sizeText):'';
  if(sid.startsWith('j-')){
   const jid=Number(sid.slice(2));
   const o=jobs.current.get(jid);
   if(o){
    if(storePrice){o.storePrice=storePrice;o.storeCurrency=unitOpts().currency}   // the tag's money: the country it was read in
    if(sizeText)o.sizeText=sizeText;
    if(ul)o.unitLabel=ul;
    sync();
   }
  }else{
   setObservedMemory(prev=>prev.map(m=>String(m.id)===sid?{...m,storePrice:storePrice??m.storePrice,storePriceText:storePrice?formatPrice(storePrice,unitOpts().currency):m.storePriceText,sizeText:sizeText||m.sizeText,unitLabel:ul||m.unitLabel}:m));
  }
  const curSides=decision?.mode==='compare'?(decision.compare?.items||[decision.compare?.left,decision.compare?.right]).filter(Boolean).map(s=>String(s.id)):[];
  if(curSides.length>=2&&curSides.includes(sid))setTimeout(()=>askDecision(decision?.question||'',curSides),60);
 }
 const manualTarget=useMemo(()=>{
  if(!manualTargetId)return null;
  const hit=[...historyEntries,...observedMemory].find(x=>String(x.id)===String(manualTargetId));
  if(hit)return hit;
  const side=(decision?.compare?.items||labelReturnRef.current?.decision?.compare?.items||[]).find(x=>String(x.id)===String(manualTargetId));   // an item known only to the comparison
  return side?{id:side.id,name:side.name}:null;
 },[manualTargetId,historyEntries,observedMemory,decision]);

 const newest=items.at(-1)?.id??0;useEffect(()=>{const o=items.at(-1),now=items.find(x=>x.id===activeId);if(o&&(o.manual||!now||!now.position)){setActiveId(o.id);setCardHidden(false);setFilter(null)}},[newest]);   // what the user picked takes the dock; an automatic find does not push away the card being read
 const activeItem=items.find(o=>o.id===activeId)||items.at(-1);
 const visible=[];if(canCapture(v.current))for(const o of items){if(!o.position)continue;const s=toScreen(o.position,size,v.current);if(s.x+s.width<=0||s.x>=1||s.y+s.height<=0||s.y>=1)continue;
visible.push({o,s});}
 const xrCards=items.filter(o=>o.signature&&o.phase!=='person').map(o=>{
  const d=summarizeCard(o.result);
  return {id:o.id,target:o.signature,title:nameOf(o),price:stateText(o)||d.label||d.price};
 });
 const selected=items.find(o=>o.id===detail);
 const isCapturing=captureId!=null;
 const shown=filter==null?visible:visible.filter(x=>x.o.id===filter);
 const pickScreen=pickPos&&v.current?.videoWidth?toScreen(pickPos,size,v.current):null;
 const pickList=decision?.mode==='pick'?[decision.pick,...(decision.alternatives||[])].filter(Boolean):[];
 const pickShown=decision?.mode==='pick'?(pickList[altIdx]||decision.pick):decision?.pick;
 const altDots=decision?.mode==='pick'&&v.current?.videoWidth?pickList.map((item,i)=>({item,i,s:item.box?toScreen({...item.box,polygon:boxToPoly(item.box)},size,v.current):null})).filter(x=>x.i!==altIdx&&x.s):[];
 const anyWorking=decideBusy||items.some(o=>['segmenting','identifying','loading'].includes(o.phase));
 const segmentingJob=items.find(o=>o.phase==='segmenting');
 const scanActive=Boolean(segmentingJob||(decideBusy&&!decision));
 const auraState=voiceListening?'listening':anyWorking?'working':'idle';
 const docked=!isCapturing&&(scanMode==='shelf'||!!activeItem||decideBusy||!!decision||historyEntries.length>=2);   // shelf panel: hints move to the top
 const pill=cameraError||hint||(ready&&items.length===0&&!decision&&!decideBusy&&!voiceListening?(autoPaused?t('hint.autoPaused'):scanMode==='shelf'?'':glasses?t('glasses.hint'):skin==='frame'?t('hint.crosshair'):t('hint.auto')):'');
 return <main className={'app'+(glasses?' glasses-app':'')} data-font={fontSize}><section className={'camera'+(docked?' docked':'')+(glasses?' glasses':'')} ref={stage} aria-label={t('cam.label')} onClickCapture={askMotion} onContextMenu={e=>e.preventDefault()}>
   <video ref={v} playsInline muted autoPlay style={!hwZoomRef.current&&zoom>1.01?{transform:`scale(${zoom})`}:undefined}/>
   {demoOn&&<DemoLayer api={demoApi.current}/>}
   <div className="shade"/>
   <EdgeAura state={auraState} amp={voiceLevel}/>
   {zoom>1.04&&<button className="zoom-pill" aria-label={t('zoom.reset')} onClick={()=>applyCameraZoom(1)}>{zoom.toFixed(1)}×</button>}
   {(skin==='frame'||demoOn)&&(ready||demoOn)&&scanMode==='single'&&!isCapturing&&!decision&&!voiceListening&&(
    <div className={'crosshair'+(lockPct>0?' locking':'')+(snapping?' snapping':'')+(scanBlock&&!demoOn?' held':'')} aria-hidden="true">
     {snapping&&lockPct===0&&<svg viewBox="0 0 48 48" className="ch-snap"><circle className="ch-fg" cx="24" cy="24" r="20"/></svg>}
     {lockPct>0&&<svg viewBox="0 0 48 48"><circle className="ch-fg" cx="24" cy="24" r="20" style={{strokeDashoffset:(125.66*(1-lockPct/100)).toFixed(1)}}/></svg>}
     <i className="ch-plus"/>
    </div>
   )}
   {snapAnim?.tag&&(()=>{const p=snapAnim.box,t=snapAnim.tag,merged=/merge|fly/.test(snapAnim.phase),below=t.y>=p.y+p.height/2;   // the matched shelf tag: amber outline + a thin line to the product, then one box
    return <><svg className={'snap-link'+(merged?' gone':'')} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><line x1={p.x+p.width/2} y1={below?p.y+p.height:p.y} x2={t.x+t.width/2} y2={below?t.y:t.y+t.height}/></svg>
     <div className={'snap-tag'+(merged?' gone':'')} style={{left:t.x*100+'%',top:t.y*100+'%',width:t.width*100+'%',height:t.height*100+'%'}} aria-hidden="true"/></>})()}
   {snapAnim&&(
    <div className={'snap-frame '+snapAnim.phase+(snapAnim.quick?' quick':'')} style={{left:snapAnim.box.x*100+'%',top:snapAnim.box.y*100+'%',width:snapAnim.box.width*100+'%',height:snapAnim.box.height*100+'%','--fly-dx':(snapAnim.dx||0)+'px','--fly-dy':(snapAnim.dy||260)+'px'}} aria-hidden="true">
     {snapAnim.img&&<img className="snap-img" src={snapAnim.img} alt=""/>}
     <div className="snap-grid"/><div className="snap-beam"/><div className="snap-flash"/>
     <i className="corner tl"/><i className="corner tr"/><i className="corner bl"/><i className="corner br"/>
    </div>
   )}
   <canvas ref={pen} className={'draw-layer'+(!isCapturing?' enabled':'')} aria-label={t('cam.draw')} onTouchStart={onCameraTouchStart} onTouchMove={onCameraTouchMove} onTouchEnd={onCameraTouchEnd} onTouchCancel={onCameraTouchEnd} onPointerDown={begin} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)}/>
   <div className="topbar"><b className="brand"><i><ScanLine size={18}/></i>HowMuch</b><div className="actions">
    <button className={'icon-btn mode-btn '+scanMode} aria-label={t('mode.btn',{m:t('mode.name.'+scanMode)})} onClick={()=>cycleMode(1)}>{scanMode==='single'?<Crosshair size={19}/>:scanMode==='shelf'?<ScanBarcode size={19}/>:<Pause size={18}/>}</button>
    {skin==='ar'&&gyroSupported()&&<button className={'icon-btn '+(gyro?'on':'')} aria-label="Spatial memory" aria-pressed={gyro} onClick={toggleGyro}><Compass size={20}/></button>}
    {xrCards.length>0&&<WorldAnchorButton compact objects={xrCards} onSessionStart={pauseForSpatial} onSessionEnd={resumeFromSpatial}/>}
    <CartButton onOpen={()=>openCart('button')}/>
    <button className="icon-btn" aria-label={t('sheet.items')} onClick={()=>setList(true)}><List size={20}/>{items.length>0&&<b>{items.length}</b>}</button>
    <button className="icon-btn" aria-label={t('sheet.settings')} onClick={()=>setSettings(true)}><Settings size={20}/></button>
   </div></div>
   {cameraError&&<button className="retry" onClick={startCamera}><Camera size={16}/>{t('cam.retry')}</button>}
   {scanActive&&!isCapturing&&(
    <div className={'ar-scan'+(segmentingJob?.origin?' local':' full')} style={segmentingJob?.origin?{'--ox':(segmentingJob.origin.x*100).toFixed(1)+'%','--oy':(segmentingJob.origin.y*100).toFixed(1)+'%'}:undefined} aria-hidden="true">
     <div className="ar-grid"/><div className="ar-beam"/>
    </div>
   )}
   <svg className="contours cutout-outline glow" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
    <defs>
     <linearGradient id="revealGrad" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#fff"/><stop offset=".72" stopColor="#fff"/><stop offset="1" stopColor="#000"/></linearGradient>
     <linearGradient id="scanGrad" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#5ce1e6" stopOpacity="0"/><stop offset=".45" stopColor="#b48cff" stopOpacity=".22"/><stop offset=".86" stopColor="#7cf4ff" stopOpacity=".72"/><stop offset=".95" stopColor="#ffffff" stopOpacity=".95"/><stop offset="1" stopColor="#ff9fd6" stopOpacity="0"/></linearGradient>
     <pattern id="arMesh" width="0.024" height="0.016" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0.024" y2="0" stroke="#9beeff" strokeOpacity=".24" strokeWidth="0.0014"/><line x1="0" y1="0" x2="0" y2="0.016" stroke="#b184ff" strokeOpacity=".24" strokeWidth="0.0014"/></pattern>
    </defs>
    {!decision&&shown.map(({o,s})=>{const d=smoothContoursPath(s.contours?.length?s.contours:[s.polygon]);const span=Math.max(.08,s.width*1.35);const activeScan=['identifying','loading','segmenting',undefined,null].includes(o.phase);return <g key={o.id} className={'glow-wrap'+(!activeScan?' settle':'')}><clipPath id={'cp'+o.id}><path d={d}/></clipPath>
     {/* Holographic AR scan wave: sweeps across the silhouette, revealing the mesh and neon edge glow behind the leading beam */}
     <mask id={'rv'+o.id} maskUnits="userSpaceOnUse" x="-2" y="0" width="5" height="1"><g className="glow-reveal" style={{'--rv':span}}><rect x="-2" y="0" width={s.x-span+2} height="1" fill="#fff"/><rect x={s.x-span} y="0" width={span} height="1" fill="url(#revealGrad)"/></g></mask>
     <g mask={'url(#rv'+o.id+')'}>
     <path className="glow-fill" fillRule="evenodd" d={d}/>
     <g clipPath={'url(#cp'+o.id+')'}>
      {activeScan&&<rect x={s.x} y={s.y} width={s.width} height={s.height} fill="url(#arMesh)" className="ar-sil-mesh"/>}
      <InnerHaze d={d}/>
      <rect className="glow-sweep" x={s.x-s.width*.45} y={s.y} width={s.width*.55} height={s.height} fill="url(#scanGrad)"/>
     </g>
     <Halo d={d}/></g></g>})}
    {pickScreen?.contours?.length>0&&!isCapturing&&!decision?.pendingWinner&&(()=>{const d=smoothContoursPath(pickScreen.contours);const span=Math.max(.08,pickScreen.width*1.35);return <g key="pick-sil" className="glow-wrap pick-sil"><clipPath id="cp-pick"><path d={d}/></clipPath><mask id="rv-pick" maskUnits="userSpaceOnUse" x="-2" y="0" width="5" height="1"><g className="glow-reveal" style={{'--rv':span}}><rect x="-2" y="0" width={pickScreen.x-span+2} height="1" fill="#fff"/><rect x={pickScreen.x-span} y="0" width={span} height="1" fill="url(#revealGrad)"/></g></mask><g mask="url(#rv-pick)"><path className="glow-fill" fillRule="evenodd" d={d}/><g clipPath="url(#cp-pick)"><rect x={pickScreen.x} y={pickScreen.y} width={pickScreen.width} height={pickScreen.height} fill="url(#arMesh)" className="ar-sil-mesh"/><InnerHaze d={d}/><rect className="glow-sweep" x={pickScreen.x-pickScreen.width*.45} y={pickScreen.y} width={pickScreen.width*.55} height={pickScreen.height} fill="url(#scanGrad)"/></g><Halo d={d}/></g></g>})()}
   </svg>
   {pickScreen&&pickShown&&!isCapturing&&!decision?.pendingWinner&&(
    <div className={'pick-highlight'+(pickScreen.contours?.length?' silhouette':'')} style={{left:pickScreen.x*100+'%',top:pickScreen.y*100+'%',width:pickScreen.width*100+'%',height:pickScreen.height*100+'%'}} aria-hidden="true">
     {!pickScreen.contours?.length&&<span className="pick-beam"/>}
     <span className="pick-badge"><Sparkles size={12}/>{decision?.pendingWinner?t('decide.pending'):altIdx===0?t('decide.badge'):t('decide.altBadge',{n:altIdx+1})}{pickShown.unitLabel?' · '+pickShown.unitLabel:pickShown.storePriceText?' · '+pickShown.storePriceText:''}</span>
    </div>
   )}
   {!isCapturing&&altDots.map(({item,i,s})=>(
    <button key={i+item.name} className="alt-dot" style={{left:(s.x+s.width/2)*100+'%',top:(s.y+s.height/2)*100+'%'}} aria-label={item.name} title={item.name} onClick={()=>{setAltIdx(i);bindPickHighlight(item.box,lastCaptureRef.current?.source||null)}}><i/></button>
   ))}
   <GhostLayer enabled={gyro&&!decision&&!nativeArActive()} jobs={jobs} video={v} size={size} filter={filter} label={o=>nameOf(o)} onBreak={sceneBreak}/>
   {!isCapturing&&!decision&&shown.filter(({o})=>!isPinnedNative(o.id)).map(({o,s})=><Tag key={o.id} o={o} fun={fun} active={o.id===activeItem?.id} x={clamp(s.x+s.width/2,.08,.92)*size.width} y={clamp(s.y+s.height/2,.12,.7)*size.height} open={()=>{setActiveId(o.id);setDetail(o.id)}}/>)}
   {modeFlash&&<div key={modeFlash.at} className="mode-flash" aria-live="polite">{t('mode.name.'+modeFlash.mode)}</div>}
   {scanMode==='shelf'&&!isCapturing&&<div className={'shelf-scan'+(shelfReading?' reading':'')} aria-hidden="true"><div className="ar-grid"/><div className="ar-beam"/>{shelfShot>0&&<div key={shelfShot} className="shelf-shot"><i/><i/><i/><i/></div>}</div>}
   {scanMode==='shelf'&&!isCapturing&&shelfChips?.list.map((c,i)=><div key={shelfChips.at+'-'+i} className={'shelf-chip'+(decision?.pick?.name===c.name?' pick':'')} style={{left:c.x*100+'%',top:c.y*100+'%'}}><b>{dual(c.price)||'—'}</b>{c.unit&&<small>{c.unit}</small>}</div>)}
   {scanMode==='shelf'&&!isCapturing&&decision?.mode!=='compare'&&<div className="dock shelf-dock"><ShelfPanel items={shelfItems} aisle={shelfAisle} reading={shelfReading} decision={decision} busy={decideBusy} selected={shelfSel} onRemoveCriterion={removeDecisionCriterion} onToggle={id=>setShelfSel(p=>p.includes(id)?p.filter(x=>x!==id):[...p,id].slice(-5))} onAsk={q=>askDecision(q)} onCompare={ids=>{setShelfSel([]);void askDecision('',ids)}} onClear={()=>{setShelfItems([]);setShelfSel([]);shelfSeenRef.current=new Set();shelfSessionRef.current={aisle:'',pending:'',lastAt:0,cleared:true};setShelfAisle('');closeDecision()}}/></div>}
   {!isCapturing&&(scanMode!=='shelf'||decision?.mode==='compare')&&<Dock items={items} historyEntries={historyEntries} active={activeItem} filter={filter} setFilter={setFilter} showAllBtn={skin==='ar'} collapsed={dockCollapsed} setCollapsed={setDockCollapsed} cardHidden={cardHidden} typing={typing} onSelectJob={id=>{setActiveId(id);setCardHidden(false);setFilter(null)}} fun={fun} cancel={cancelJob} open={setDetail} onAddCart={(id,src)=>addToCart([id],src)} decision={decision} decideBusy={decideBusy} decidePhase={decidePhase} altIdx={altIdx} onNextAlt={cycleAlternative} onCompare={compareTwo} onAddCompare={addToCompare} onRemoveCompare={removeFromCompare} onAttachOrder={attachToOrder} onCompareBasis={setCompareBasis} onScanIngredients={id=>beginLabel(jobs.current.get(id),'ingredients')} verdictOf={verdictOfSide} onAddInfo={(side,purpose='label')=>{captureTargetRef.current={id:String(side.id),field:side.needsPrice?'price':side.needsSize?'size':'model'};scanTagForHistoryId(side.id,purpose)}} askWrapRef={askWrapRef} onDraggingChange={setDragging} onCloseDecision={closeDecision} onRemoveCriterion={removeCriterion} onRemoveDecisionCriterion={removeDecisionCriterion} choose={e=>{if(decision?.mode==='compare'){addToCompare(e.id);return}if(e.job){closeDecision();if(skin==='frame'&&activeItem?.id===e.job.id){setCardHidden(h=>!h);return}setCardHidden(false);setActiveId(e.job.id);setFilter(skin==='ar'&&activeItem?.id===e.job.id&&filter!==e.job.id&&e.job.position?e.job.id:null)}else if(decision?.mode==='pick'){const idx=[decision.pick,...(decision.alternatives||[])].findIndex(x=>x?.name===e.name);if(idx>=0){setAltIdx(idx);bindPickHighlight(decision.alternatives?.[idx-1]?.box||decision.pick?.box,lastCaptureRef.current?.source)}}}}/>}
   {scanBlock==='touch'&&!isCapturing&&!onboarding&&<div className={'scan-held-note '+scanMode} role="status">{t('held.touch')}</div>}   {/* moving: only the dimmed + (a note there was distracting) */}
   {scanBlock==='view'&&!isCapturing&&!detail&&!onboarding&&<div className={'scan-held-note view '+scanMode} role="status">{t('held.view')}</div>}
   {pill&&!isCapturing&&!onboarding&&<div className="hint" role="status">{pill}</div>}   {/* no hint pill during onboarding (its pages and the demo guide) */}
   {!isCapturing&&!glasses&&!onboarding&&!demoOn&&!(scanMode==='shelf'&&pill)&&<div className="country-bar"><TrialCounter/><CountryPrompts onPick={kind=>setCountryOpen({kind,via:'ask'})}/></div>}   {/* no country chip: the country is in Settings; only one-line banners when needed */}
   {isCapturing&&hint&&<div className="hint" role="status">{hint}</div>}
   {isCapturing&&labelBox&&<div className={'label-frame tracked'+(labelDone?' done':labelReading?' reading':'')} style={{left:labelBox.x*100+'%',top:labelBox.y*100+'%',width:labelBox.width*100+'%',height:labelBox.height*100+'%',right:'auto'}} aria-hidden="true"><i className="corner tl"/><i className="corner tr"/><i className="corner bl"/><i className="corner br"/><div className="snap-grid"/><div className="snap-beam"/>{!labelDone&&<ScanDots lines={ocrLines?.list} at={ocrLines?.at}/>}{labelDone&&<svg className="label-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27 l8 8 l15 -17"/></svg>}{labelResult&&<div className="label-result">{labelResult}</div>}{labelReading&&!labelDone&&<div className="label-working"><span>{t('ask.working')}<span className="wdots"><i>.</i><i>.</i><i>.</i></span></span></div>}</div>}   {/* scanning: the beam always passes; while the photo is read it speeds up over a shimmering grid */}
   {isCapturing?<nav aria-label={t('label.aria')}><button onClick={()=>endLabel(false)}>{t('label.cancel')}</button></nav>:<AskBar wrapRef={askWrapRef} listening={voiceListening} voiceText={voiceText} command={voiceCmd} busy={decideBusy} hasHistory={historyEntries.length>=1||observedMemory.length>=1} attached={attachedEntries} onRemoveAttach={id=>setAttachedIds(prev=>prev.filter(x=>x!==String(id)))} onSubmit={q=>askDecision(q)} onVoiceStart={()=>voiceRef.current?.start(speechLocale(effectiveRegion()))} onVoiceStop={()=>voiceRef.current?.stop()}/>}
   {glasses&&<button className="glasses-exit" onClick={()=>setGlasses(false)}>{t('glasses.exit')}</button>}
  </section>
  {list&&<ItemsSheet items={items} fun={fun} close={()=>setList(false)} open={id=>{setList(false);setDetail(id)}} cancel={cancelJob}/>}
  {sitesOpen&&<SitesSheet close={()=>setSitesOpen(false)}/>}
  {rulesOpen&&<RulesSheet close={()=>setRulesOpen(false)}/>}
  {cartOpen&&<CartSheet close={()=>setCartOpen(false)} recheck={cartOffers}/>}
  {manualTarget&&<ManualUnitSheet target={manualTarget} field={manualField} close={()=>{setManualTargetId(null);setCaptureSheet(null);if(captureRef.current==null){const r=labelReturnRef.current;labelReturnRef.current=null;restoreScreen(r,false)}}} onSave={(id,p,sz,info)=>{const sid=String(id);if(p||sz)saveManualUnit(id,p,sz);setManualTargetId(null);finishCapture(Boolean(p||sz));
    if(info){if(sid.startsWith('j-'))refineModel(Number(sid.slice(2)),info);else setObservedMemory(prev=>prev.map(m=>String(m.id)===sid?{...m,note:info}:m))}}}/>}
  <KeysHost/>
  <EngineNotice/>
  <ExperimentHost/>
  {askFail&&<Sheet label={t('ask.fail.title')} onClose={()=>setAskFail(null)}><div className="exp-sheet ask-fail" role="alertdialog">
   <h2>{t('ask.fail.title')}</h2><p>{askFail.busy?t('ask.fail.busy'):t('ask.fail.line')}</p>
   <button className="primary big" onClick={()=>{const a=askFail.args;setAskFail(null);void askDecision(...a)}}>{t('ask.retry')}</button>
   <button className="exp-close" onClick={()=>setAskFail(null)}>{t('ask.close')}</button></div></Sheet>}
  {countryOpen&&<CountrySheet kind={countryOpen.kind} via={countryOpen.via} close={()=>{const back=countryOpen.back;setCountryOpen(null);if(back)setSettings(true)}}/>}
  {!onboarding&&!demoOn&&cs.picker&&<CountrySheet blocking/>}
  {settings&&<SettingsSheet close={()=>setSettings(false)} fun={fun} setFun={enableFun} fontSize={fontSize} setFontSize={setFontSize} skin={skin} setSkin={setSkin} glasses={glasses} setGlasses={setGlasses} onOpenSites={()=>{setSettings(false);setSitesOpen(true)}} onOpenRules={()=>{setSettings(false);setRulesOpen(true)}} onOpenCountry={kind=>{setSettings(false);setCountryOpen({kind,back:true})}} memShare={memShare} setMemShare={setMemShare} memShareStatus={memShareStatus} pair={()=>{setSettings(false);setPair(true)}}/>}
  <Pairing open={pair} onClose={()=>setPair(false)}/>
  <OnboardingHost/>
  {selected&&<Detail o={selected} fun={fun} arMode={skin==='ar'} onSellers={()=>{const j=jobs.current.get(selected.id);if(j)void findSellers(j,true)}} onCompareHome={()=>void compareHome(jobs.current.get(selected.id)||selected,'button')} beginLabel={purpose=>beginLabel(jobs.current.get(selected.id),purpose||'label')} onType={()=>{const id=selected.id;labelReturnRef.current={kind:'detail',id};captureTargetRef.current=null;setDetail(null);setManualField('model');setManualTargetId('j-'+id);setCaptureSheet('manual')}} click={()=>note({mode:'unified',outcome:'source_click',sourceClicks:1})} onOption={pickOption} onRemoveCriterion={removeCriterion} onAddCart={(id,src)=>addToCart([id],src)} onEditRules={()=>{setDetail(null);setRulesOpen(true)}} pause={pauseForSpatial} resume={resumeFromSpatial} close={()=>setDetail(null)}/>}
  </main>
}
createRoot(document.getElementById('root')).render(<App/>);
