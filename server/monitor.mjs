// Localhost-only live monitor for background observation memory & deduplication.
// Never exposed on public hosts — served strictly on loopback (127.0.0.1:8787/monitor).

const TTL_MS = 45 * 60 * 1000;
const normKey = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function createObserveMonitor() {
  const items = new Map();
  const events = [];
  let aisle = '';
  let dedupCount = 0;

  const prune = (now = Date.now()) => {
    const cutoff = now - TTL_MS;
    for (const [k, v] of items) if ((v.seenAt || 0) < cutoff) items.delete(k);
  };

  function record(mode, out, latencyMs = 0) {
    const now = Date.now();
    prune(now);
    const list = Array.isArray(out?.items) ? out.items : [];
    if (out?.aisle) aisle = out.aisle;
    let merged = 0;
    for (const it of list) {
      const key = normKey(it?.name);
      if (!key) continue;
      const prev = items.get(key);
      if (prev) {
        merged++;
        dedupCount++;
        items.set(key, {
          ...prev,
          aisle: out.aisle || it.subcategory || prev.aisle || '',
          storePrice: it.storePrice ?? prev.storePrice ?? null,
          storePriceText: it.storePriceText || prev.storePriceText || '',
          sizeText: it.sizeText || prev.sizeText || '',
          unitPrice: it.unitPrice ?? prev.unitPrice ?? null,
          unitLabel: it.unitLabel || prev.unitLabel || '',
          thumbColor: it.thumbColor || prev.thumbColor || '',
          seenAt: now,
          seenCount: (prev.seenCount || 1) + 1,
        });
      } else {
        items.set(key, {
          id: 'obs-' + (items.size + 1),
          key,
          name: it.name,
          aisle: out.aisle || it.subcategory || '',
          storePrice: it.storePrice ?? null,
          storePriceText: it.storePriceText || '',
          sizeText: it.sizeText || '',
          unitPrice: it.unitPrice ?? null,
          unitLabel: it.unitLabel || '',
          thumbColor: it.thumbColor || '',
          seenAt: now,
          seenCount: 1,
        });
      }
    }
    if (items.size > 30) {
      const oldest = [...items.entries()].sort((a, b) => (a[1].seenAt || 0) - (b[1].seenAt || 0));
      while (items.size > 30 && oldest.length) items.delete(oldest.shift()[0]);
    }
    events.unshift({
      at: new Date(now).toISOString(),
      mode: mode || 'background',
      aisle: out?.aisle || '',
      extracted: mode === 'label' ? (out?.hasLabel ? 1 : 0) : list.length,
      merged,
      latencyMs: Math.round(latencyMs),
      summary: mode === 'label'
        ? [out?.modelHint, out?.storePrice ? `₩${out.storePrice}` : '', out?.sizeText].filter(Boolean).join(' · ') || 'no-label'
        : list.map(x => x.name).slice(0, 4).join(', ') || 'empty',
    });
    if (events.length > 40) events.length = 40;
  }

  function snapshot() {
    const now = Date.now();
    prune(now);
    const list = [...items.values()]
      .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))
      .map(x => ({ ...x, ttlLeftMin: Math.max(0, Math.round((TTL_MS - (now - x.seenAt)) / 60000)) }));
    return { aisle, count: list.length, dedupCount, updatedAt: new Date(now).toISOString(), items: list, events: events.slice(0, 25) };
  }

  function clear() {
    items.clear();
    events.length = 0;
    aisle = '';
    dedupCount = 0;
    devices.clear();
  }

  // Phones that opted in (memory dashboard → "Mac 대시보드에 실시간 공유") push their real memory here.
  const devices = new Map();
  const s = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').trim().slice(0, n) : '';
  const n = v => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) < 1e10 ? Number(v) : null;
  const img = (v, max) => typeof v === 'string' && v.length <= max && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '';
  const unit01 = v => Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : 0;
  function syncDevice(owner, body = {}) {
    const now = Date.now();
    for (const [k, v] of devices) if (now - v.at > 3 * 3600e3) devices.delete(k);
    const list = (Array.isArray(body.items) ? body.items : []).slice(-50).map(x => ({
      id: s(x?.id, 40), name: s(x?.name, 100), aisle: s(x?.aisle, 40), storePrice: n(x?.storePrice), storePriceText: s(x?.storePriceText, 30), sizeText: s(x?.sizeText, 50),
      onlinePriceText: s(x?.onlinePriceText, 40), origin: s(x?.origin, 40), grade: s(x?.grade, 30), ingredients: s(x?.ingredients, 300), from: s(x?.from, 12),
      unitLabel: s(x?.unitLabel, 40), thumbColor: s(x?.thumbColor, 16), thumb: img(x?.thumb, 30000), seenAt: Number.isFinite(Number(x?.seenAt)) && Number(x.seenAt) > 1.5e12 && Number(x.seenAt) < 4e12 ? Number(x.seenAt) : null, seenCount: n(x?.seenCount) || 1,
    })).filter(x => x.name);
    const scenes = (Array.isArray(body.scenes) ? body.scenes : []).slice(0, 6).map(sc => ({ at: Number(sc?.at) > 1.5e12 && Number(sc.at) < 4e12 ? Number(sc.at) : now, aisle: s(sc?.aisle, 40), img: img(sc?.img, 90000),
      boxes: (Array.isArray(sc?.boxes) ? sc.boxes : []).slice(0, 10).map(b => ({ name: s(b?.name, 60), box: { x: unit01(b?.box?.x), y: unit01(b?.box?.y), width: unit01(b?.box?.width), height: unit01(b?.box?.height) } })) })).filter(sc => sc.img);
    const pulse = body.pulse && typeof body.pulse === 'object' ? { state: ['looking', 'done', 'none', 'idle'].includes(body.pulse.state) ? body.pulse.state : 'idle', found: n(body.pulse.found) || 0, at: Number(body.pulse.at) > 1.5e12 && Number(body.pulse.at) < 4e12 ? Number(body.pulse.at) : now } : null;
    devices.set(String(owner).slice(0, 80), { label: s(body.device, 40) || 'phone', aisle: s(body.aisle, 40), dedupCount: n(body.dedupCount) || 0, region: s(body.region, 4), items: list, scenes, pulse, at: now });
    while (devices.size > 12) devices.delete(devices.keys().next().value);
    return { ok: true, items: list.length };
  }
  const deviceSnapshot = () => { const now = Date.now(); return [...devices.entries()].sort((a, b) => b[1].at - a[1].at).map(([k, v]) => ({ id: k.replace(/^v-/, '').slice(0, 8), ...v,
    items: v.items.map(x => ({ ...x, ttlLeftMin: x.seenAt ? Math.max(0, Math.round((TTL_MS - (now - x.seenAt)) / 60000)) : null })), syncedAgoSec: Math.round((now - v.at) / 1000) })); };

  return { record, snapshot: () => ({ ...snapshot(), devices: deviceSnapshot() }), clear, syncDevice };
}

export const MONITOR_HTML = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HowMuch Memory Monitor</title>
<style>
  :root{color-scheme:dark;--bg:#0c0f1e;--card:rgba(255,255,255,.05);--line:rgba(255,255,255,.12);--fg:#eef2ff;--muted:#9aa3c7;--iris:linear-gradient(115deg,#7ee8ff,#a99bff 34%,#ff9fd6 68%,#ffd48a)}
  *{box-sizing:border-box}body{margin:0;background:radial-gradient(at 20% 0%,#2a2452,#0c0f1e 55%) fixed;color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo",sans-serif;padding:24px}
  .wrap{max-width:1180px;margin:0 auto;display:grid;gap:18px}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  h1{margin:0;font-size:20px;display:flex;align-items:center;gap:10px}
  .logo{width:28px;height:28px;border-radius:9px;background:var(--iris)}
  h2{margin:0 0 10px;font-size:14px;color:var(--muted);letter-spacing:.3px}
  button{background:rgba(255,255,255,.08);color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:8px 14px;cursor:pointer;font-weight:600}
  .live{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:14px;background:var(--card);border:1px solid var(--line)}
  .beacon{width:10px;height:10px;border-radius:50%;background:#556;flex:none}
  .beacon.on{background:#8fe9ff;box-shadow:0 0 0 0 rgba(143,233,255,.7);animation:ping 1.2s infinite}
  @keyframes ping{70%{box-shadow:0 0 0 12px rgba(143,233,255,0)}100%{box-shadow:0 0 0 0 rgba(143,233,255,0)}}
  .muted{color:var(--muted)}
  .scenes{display:flex;gap:12px;overflow-x:auto;padding-bottom:6px}
  .scene{flex:none;width:300px;margin:0}
  .scene .img{position:relative;border-radius:14px;overflow:hidden;border:1px solid var(--line);background:#000}
  .scene img{display:block;width:100%}
  .scene svg{position:absolute;inset:0;width:100%;height:100%}
  .scene rect{fill:rgba(169,155,255,.12);stroke:#a99bff;stroke-width:.006;vector-effect:non-scaling-stroke}
  .scene .tag{position:absolute;transform:translateY(-100%);max-width:48%;padding:1px 6px;border-radius:6px;background:#a99bff;color:#0b1020;font-size:11px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .scene figcaption{font-size:12px;color:var(--muted);margin-top:4px}
  .scene.new .img{outline:2px solid #8fe9ff}
  table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;font-size:13px}
  th,td{padding:8px 10px;text-align:left;border-bottom:1px solid var(--line);vertical-align:middle}
  th{color:var(--muted);font-weight:700;font-size:12px;cursor:pointer;user-select:none;white-space:nowrap}
  tbody tr.row{cursor:pointer}tbody tr.row:hover{background:rgba(255,255,255,.05)}
  tr.row.open{background:rgba(169,155,255,.12)}
  td.ph img,td.ph i{display:block;width:44px;height:44px;border-radius:10px;object-fit:cover;background:rgba(255,255,255,.08)}
  .num{font-variant-numeric:tabular-nums;white-space:nowrap}
  .ttl{width:70px;height:5px;border-radius:9px;background:rgba(255,255,255,.12);overflow:hidden}.ttl i{display:block;height:100%;background:var(--iris)}
  .src{font-size:11px;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.1)}
  tr.detail td{background:rgba(0,0,0,.25)}
  .det{display:grid;grid-template-columns:220px 1fr;gap:16px;align-items:start}
  .det img{width:220px;border-radius:14px;border:1px solid var(--line);background:#000}
  dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:5px 14px;font-size:12.5px}
  dt{color:var(--muted);font-family:ui-monospace,SFMono-Regular,monospace}dd{margin:0;word-break:break-word;font-weight:600}
  .log{display:grid;gap:4px;font-size:12px;font-family:ui-monospace,SFMono-Regular,monospace;max-height:220px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px}
  .empty{padding:18px;border:1px dashed var(--line);border-radius:14px;color:var(--muted)}
</style></head><body><div class="wrap">
<header><h1><span class="logo"></span>HowMuch 백그라운드 기억</h1><div><button id="clear">기억 비우기</button></div></header>
<div class="live"><span class="beacon" id="beacon"></span><span id="liveText" class="muted">폰 연결 대기 중 · 앱 설정 → 고급 설정 → "백그라운드 기억을 Mac에서 보기"를 켜세요</span></div>
<section><h2>방금 본 장면 (실시간)</h2><div class="scenes" id="scenes"></div></section>
<section><h2 id="memTitle">기억한 상품</h2><table><thead><tr><th></th><th data-k="name">상품</th><th data-k="storePrice">매장가</th><th data-k="unitLabel">단가</th><th data-k="sizeText">용량</th><th data-k="aisle">코너</th><th data-k="seenCount">본 횟수</th><th data-k="seenAt">마지막</th><th data-k="ttlLeftMin">남은 시간</th><th>출처</th></tr></thead><tbody id="rows"></tbody></table></section>
<section><h2>서버 관측 로그</h2><div class="log" id="log"></div></section>
</div>
<script>
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let openId=null, sortKey='seenAt', sortDir=-1, lastScene=0, data=null;
const ago=t=>{if(!t)return '—';const s=Math.max(0,Math.round((Date.now()-t)/1000));return s<60?s+'초 전':Math.round(s/60)+'분 전'};
document.querySelectorAll('th[data-k]').forEach(th=>th.onclick=()=>{const k=th.dataset.k;sortDir=sortKey===k?-sortDir:-1;sortKey=k;render()});
$('clear').onclick=async()=>{await fetch('/api/observe/clear',{method:'POST'});openId=null;tick()};
function render(){
  if(!data)return;const dev=data.devices?.[0];
  const p=dev?.pulse, looking=p&&p.state==='looking'&&Date.now()-p.at<20000;
  $('beacon').className='beacon'+(dev&&dev.syncedAgoSec<90?' on':'');
  $('liveText').innerHTML=dev?(looking?'📡 <b>지금 장면을 보는 중…</b>':'마지막 관측 '+esc(ago(p?.at))+(p&&p.state==='done'?' · '+p.found+'개 인식':p&&p.state==='none'?' · 인식된 상품 없음':''))+' <span class="muted">· '+esc(dev.label)+' · 코너 '+esc(dev.aisle||'—')+' · 동기화 '+dev.syncedAgoSec+'초 전</span>':$('liveText').innerHTML;
  const scenes=dev?.scenes||[];
  $('scenes').innerHTML=scenes.length?scenes.map((sc,i)=>'<figure class="scene'+(i===0&&sc.at>lastScene&&lastScene?' new':'')+'"><div class="img"><img src="'+sc.img+'"><svg viewBox="0 0 1 1" preserveAspectRatio="none">'+sc.boxes.map(b=>'<rect x="'+b.box.x+'" y="'+b.box.y+'" width="'+b.box.width+'" height="'+b.box.height+'" rx=".01"/>').join('')+'</svg>'+sc.boxes.map(b=>'<span class="tag" style="left:'+(b.box.x*100)+'%;top:'+(b.box.y*100)+'%">'+esc(b.name)+'</span>').join('')+'</div><figcaption>'+esc(ago(sc.at))+' · '+esc(sc.aisle||'—')+' · '+sc.boxes.length+'개 인식</figcaption></figure>').join(''):'<div class="empty">아직 받은 장면이 없어요.</div>';
  if(scenes[0])lastScene=Math.max(lastScene,scenes[0].at);
  const items=[...(dev?.items||[])].sort((a,b)=>{const x=a[sortKey]??'',y=b[sortKey]??'';return (x>y?1:x<y?-1:0)*sortDir});
  $('memTitle').textContent='기억한 상품 '+items.length+' / 50';
  $('rows').innerHTML=items.length?items.map(m=>{
    const row='<tr class="row'+(openId===m.id?' open':'')+'" data-id="'+esc(m.id)+'"><td class="ph">'+(m.thumb?'<img src="'+m.thumb+'">':'<i></i>')+'</td><td><b>'+esc(m.name)+'</b></td><td class="num">'+esc(m.storePriceText||'—')+'</td><td class="num">'+esc(m.unitLabel||'—')+'</td><td>'+esc(m.sizeText||'—')+'</td><td>'+esc(m.aisle||'—')+'</td><td class="num">'+(m.seenCount||1)+'</td><td class="num">'+esc(ago(m.seenAt))+'</td><td><div class="ttl"><i style="width:'+((m.ttlLeftMin??0)/45*100)+'%"></i></div><span class="muted num">'+(m.ttlLeftMin??'—')+'분</span></td><td><span class="src">'+(m.from==='card'?'카드':'관측')+'</span></td></tr>';
    if(openId!==m.id)return row;
    const kv=Object.entries(m).filter(([k])=>k!=='thumb').map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(typeof v==='object'?JSON.stringify(v):v===''||v==null?'—':v)+'</dd>').join('');
    return row+'<tr class="detail"><td colspan="10"><div class="det">'+(m.thumb?'<img src="'+m.thumb+'">':'<div class="empty">사진 없음</div>')+'<dl>'+kv+'</dl></div></td></tr>';
  }).join(''):'<tr><td colspan="10" class="muted" style="padding:18px">아직 기억한 상품이 없어요.</td></tr>';
  document.querySelectorAll('tr.row').forEach(tr=>tr.onclick=()=>{openId=openId===tr.dataset.id?null:tr.dataset.id;render()});
  $('log').innerHTML=(data.events||[]).map(e=>'<div>'+esc(e.at.slice(11,19))+' · '+esc(e.mode)+' · '+e.latencyMs+'ms · '+esc(e.summary)+'</div>').join('')||'<span class="muted">—</span>';
}
async function tick(){try{data=await (await fetch('/api/observe/debug',{cache:'no-store'})).json();render()}catch{}}
tick();setInterval(tick,1500);
</script></body></html>`;
