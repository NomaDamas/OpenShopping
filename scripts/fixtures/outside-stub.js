// A stand-in for the internet the in-app engine talks to, at the native bridge's level (src/engine-local/wire.js requests →
// replies): the AI provider's /responses (readings and web searches), SerpApi's Lens upload and search, and the shops' own product
// pages (JSON-LD prices the verify tier reads). A classic script with no imports, so it runs both in a browser page
// (scripts/local-engine-browser.mjs injects it, behind a fake window.webkit.messageHandlers.howmuchFetch) and in Node tests
// (src/engine-local/api.test.mjs). Everything it saw is in globalThis.__outsideSeen.
(function () {
  const enc = s => { const b = new TextEncoder().encode(s); let t = ''; for (const x of b) t += String.fromCharCode(x); return btoa(t); };
  const dec = b64 => { const s = atob(b64 || ''), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return new TextDecoder().decode(out); };
  const json = d => ({ status: 200, headers: { 'content-type': 'application/json' }, body: enc(JSON.stringify(d)) });
  const html = h => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: enc(h) });
  const ld = (name, price) => `<html><head><title>${name}</title><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { '@type': 'Offer', price, priceCurrency: 'KRW', availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition' } })}</script></head><body>${name} ${price.toLocaleString('en-US')}원</body></html>`;
  const NAME = 'Apple 에어팟 프로 2세대 USB-C';
  // Lens's matches: shop pages that list it (one of them confirms a lower price on its own page than Lens showed)
  const PAGES = {
    'https://www.11st.co.kr/products/3': ld(NAME, 289000),
    'https://www.himart.co.kr/goods/5': ld(NAME, 301000),
  };
  const lens = { knowledge_graph: [{ title: 'AirPods Pro (2nd generation)', subtitle: 'Earbuds' }], visual_matches: [
    { title: NAME + ' : 다나와 가격비교', link: 'https://prod.danawa.com/info/?pcode=1', source: 'danawa', price: { value: '₩329,000', extracted_value: 329000, currency: '₩' } },
    { title: '[쿠팡 단독] ' + NAME + ' | 쿠팡', link: 'https://www.coupang.com/vp/products/2', source: 'coupang', price: { value: '₩299,000', extracted_value: 299000, currency: '₩' } },
    { title: NAME, link: 'https://www.11st.co.kr/products/3', source: '11st', price: { value: '₩305,000', extracted_value: 305000, currency: '₩' } },
    { title: NAME, link: 'https://www.himart.co.kr/goods/5', source: 'himart', price: { value: '₩309,000', extracted_value: 309000, currency: '₩' } },
  ] };
  // the three quick searches, by their focus (allowed domains): comparison sites, the big malls, the open web
  const FOCUS = { compare: ['https://search.shopping.naver.com/catalog/11'], malls: ['https://www.coupang.com/vp/products/2', 'https://www.11st.co.kr/products/3'], open: ['https://www.himart.co.kr/goods/5'] };
  const searchAnswer = (offers, sources) => ({ output: [{ type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ url })) } }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ offers }) }] }], usage: { input_tokens: 10, output_tokens: 5 } });
  const SHELF = ['aisle|라면|no|mart', '오뚜기 진라면 매운맛 120g 5입|오뚜기|3980|120g 5입|100g당 663원|||0.05,0.3,0.2,0.3|food|라면', '농심 신라면 120g 5입|농심|4150|120g 5입||1+1||0.3,0.3,0.2,0.3|food|라면',
    '삼양라면 120g 5입|삼양|3680|120g 5입||||0.55,0.3,0.2,0.3|food|라면', '팔도 비빔면 130g 5입|팔도|4480|130g 5입||||0.78,0.3,0.2,0.3|food|라면'].join('\n') + '\n';
  const seen = globalThis.__outsideSeen = [];
  globalThis.__outsideStub = async function (req) {
    const u = new URL(req.url), auth = req.headers?.authorization || '';
    seen.push({ host: u.hostname, path: u.pathname, method: req.method, hasAuth: Boolean(auth), serpKey: u.searchParams.get('api_key') ? 'query' : '' });
    if (u.hostname === 'serpapi.com' && u.pathname === '/image') return json({ image_id: 'stubimg1' });
    if (u.hostname === 'serpapi.com' && u.pathname === '/search.json') return json(lens);
    if (u.hostname === 'api.openai.com') {
      if (!/^Bearer sk-/.test(auth)) return { status: 401, headers: { 'content-type': 'application/json' }, body: enc('{"error":{"message":"bad key"}}') };
      if (u.pathname.endsWith('/models')) return json({ data: [{ id: 'gpt-5.1' }] });
      const b = JSON.parse(dec(req.body)), text = b.input?.[0]?.content?.[0]?.text || '';
      await new Promise(r => setTimeout(r, 60));
      // shelf mode: one product per line (the in-app engine asks for a plain answer, no stream); the shelf tags around a + scan
      if (!b.tools && /store shelf/.test(text)) { seen.push({ host: u.hostname, path: 'shelf', stream: b.stream === true, reasoning: 'reasoning' in b }); return json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: SHELF }] }] }); }
      if (!b.tools && /shelf price tag/.test(text)) return json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ tags: [] }) }] }] });
      if (!b.tools) return json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ kind: 'product', level: 'exact', brand: 'Apple', model: 'AirPods Pro 2', koreanName: NAME, type: '이어폰', confidence: .95, category: 'electronics' }) }] }] });
      const allowed = b.tools[0]?.filters?.allowed_domains, list = FOCUS[!allowed ? 'open' : allowed.includes('coupang.com') ? 'malls' : 'compare'];
      void text;
      return json(searchAnswer(list.map((x, i) => ({ title: NAME, price: 299000 + i * 1000, url: x, seller: 's', quote: (299000 + i * 1000).toLocaleString('en-US') + '원' })), list));
    }
    if (PAGES[u.href]) return html(PAGES[u.href]);
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: enc('not found') };
  };
})();
