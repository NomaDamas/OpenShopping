// /privacy and /terms (docs/SEGMENTS-LOGIN.md §6): plain pages in Korean (default) and English (?lang=en), served by the core
// server to anyone (also to browsers on the app-only public host). Contact: HOWMUCH_CONTACT_EMAIL, else the project's issue page.
const UPDATED = '2026-12-09';
const ISSUES = 'https://github.com/NomaDamas/OpenShopping/issues';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const contactOf = env => /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(env.HOWMUCH_CONTACT_EMAIL || '') ? env.HOWMUCH_CONTACT_EMAIL : '';

function page(lang, title, body, other) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · HowMuch</title>
<style>:root{color-scheme:dark}body{margin:0;background:#0d0f1a;color:#e9ebf3;font:16px/1.65 -apple-system,system-ui,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 20px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px}p,li{color:#c9ccd8}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #2a2e40;padding:8px;text-align:left;vertical-align:top}th{color:#fff;background:#161a2a}
a{color:#8fb4ff}.meta{color:#8a8fa3;font-size:14px}nav{margin-bottom:24px;font-size:14px}nav a{margin-right:14px}</style></head>
<body><main><nav><a href="/privacy?lang=${lang}">${lang === 'en' ? 'Privacy' : '개인정보 처리방침'}</a><a href="/terms?lang=${lang}">${lang === 'en' ? 'Terms' : '이용약관'}</a><a href="${other.href}">${other.label}</a></nav>
<h1>${esc(title)}</h1><p class="meta">${lang === 'en' ? 'Last updated' : '시행일'}: ${UPDATED}</p>${body}</main></body></html>`;
}

function privacyKo(contact) {
  const reach = contact ? `이메일 <a href="mailto:${esc(contact)}">${esc(contact)}</a> 또는 <a href="${ISSUES}">${ISSUES}</a>` : `<a href="${ISSUES}">${ISSUES}</a>`;
  return `<p>HowMuch(이하 "서비스")는 카메라로 비춘 상품의 가격과 정보를 알려 주는 쇼핑 도우미입니다. 서비스는 「개인정보 보호법」에 따라 이용자의 개인정보를 다음과 같이 처리합니다.</p>
<h2>1. 수집하는 항목</h2><table><tr><th>구분</th><th>항목</th><th>수집 시점</th></tr>
<tr><td>필수 (서비스 이용)</td><td>카메라 화면의 일부(인식하려는 상품 이미지), 질문 문장(음성은 기기에서 글자로 바뀐 뒤 전송), 앱 언어·국가 설정</td><td>상품을 인식하거나 질문할 때</td></tr>
<tr><td>선택 (사용 데이터)</td><td>사용 이벤트(앱 실행, 스캔, 질문, 비교, 링크 클릭 등), 질문 문장, 인식된 상품 이름·브랜드·카테고리, 기기 종류, 접속 IP에서 추정한 대략적 위치(국가·도시), 무작위 기기 식별자</td><td>"사용 데이터 보내기"가 켜져 있을 때 (설정 → 고급)</td></tr>
<tr><td>선택 (마케팅 동의)</td><td>직업, 연령대, 성별(선택), 사용 기록에서 추정한 관심사(자주 보는 카테고리, 주로 쓰는 매장 유형, 쇼핑 성향)</td><td>첫 화면 또는 설정에서 동의했을 때</td></tr>
<tr><td>선택 (로그인)</td><td>로그인 제공자(Google·Apple)의 이용자 식별자, 이메일, 이름</td><td>로그인할 때</td></tr>
<tr><td>무료 체험 (내 키 없이 쓸 때)</td><td>서버가 만든 무작위 기기 식별자(서명된 쿠키), 접속 IP 주소(IPv6는 앞 64비트만)와 그날 쓴 무료 스캔 수</td><td>무료 체험 기간에 내 키 없이 스캔할 때</td></tr>
<tr><td>선택 (출시 알림 대기자)</td><td>이메일, "유료로 쓰겠다" 선택 여부, 본 가격(월 4,900원), 신청한 화면</td><td>출시 알림을 신청하고 동의했을 때</td></tr></table>
<p>사진·영상·음성 녹음은 저장하지 않으며, 분석 도구로 보내지 않습니다. 이메일과 이름은 로그인 계정 관리에만 쓰고 분석 도구로 보내지 않습니다.</p>
<p>앱(iPhone·Android)의 권한: 카메라(상품 인식), 마이크·음성 인식(말로 묻기 — 휴대폰의 음성 인식 기능(Apple·Google)이 글자로 바꾼 문장만 HowMuch로 보냄, 녹음은 저장하지 않음), 대략적 위치(지금 있는 나라를 고르는 데만 쓰며, 위치 자체는 기기 밖으로 보내지 않음). 모두 쓸 때만 묻고, 거부해도 나머지 기능은 쓸 수 있습니다.</p>
<p><strong>출시 알림 대기자:</strong> 신청한 이메일은 HowMuch 출시(와 가격이 정해졌다는) 알림을 보내는 데에만 쓰고, 서비스 서버의 별도 파일(운영자만 읽을 수 있음)에만 저장합니다. 분석 도구·광고·제3자에게 보내지 않고, 로그에 남기지 않습니다. 무료 체험이 끝난 뒤 90일 안에 지웁니다. 그 전에 지우길 원하면 아래 연락처로 요청하세요.</p>
<p><strong>내 API 키(BYOK):</strong> 이용자가 연결한 AI 모델 키와 SerpApi 키는 이용자의 폰에만 암호화해서 저장됩니다(iPhone 키체인, Android 키 저장소, 웹은 브라우저의 암호화 저장소). 키는 그 키가 필요한 요청(가격 조사, 판매처, 라벨·진열대 읽기, 추천)에만 HTTPS로 함께 보내지고, 서버는 그 요청을 처리하는 데에만 쓰며 저장·기록·캐시하지 않고 계정에 동기화하거나 분석 도구·오류 보고에 보내지 않습니다. "확인"을 누르면 키가 맞는지 보려고 해당 회사에 아주 작은 호출을 한 번 합니다. 키로 생긴 사용 요금은 이용자와 그 회사 사이의 일입니다. 설정 → 내 API 키에서 언제든 지울 수 있습니다.</p>
<h2>2. 이용 목적</h2><ul><li>서비스 제공: 상품 인식, 가격·판매처 조사, 질문 답변, 비교</li><li>서비스 개선을 위한 통계 분석(사용 데이터를 켠 경우)</li>
<li>HowMuch 자체 마케팅(광고·콘텐츠)의 대상과 소재를 정하는 데 활용 — <strong>별도의 선택 동의</strong>를 한 경우에만. 광고 플랫폼이나 제3자에게 개인정보를 제공하지 않습니다.</li><li>로그인 계정 관리(로그인한 경우)</li><li>무료 체험의 사용 한도 관리와 남용 방지(기기 식별자·IP 주소)</li><li>출시 알림 발송(대기자 명단을 신청한 경우에만)</li></ul>
<h2>3. 보유 기간</h2><ul><li>계정 정보: 계정을 삭제할 때까지(삭제 즉시 파기)</li><li>무료 체험 한도 기록(기기 식별자·IP 주소별 스캔 수): 체험이 끝난 뒤 30일 안에 파기</li><li>출시 알림 대기자 이메일: 체험이 끝난 뒤 90일 안에 파기</li><li>사용 데이터·분석 기록: 수집일로부터 1년</li><li>상품 이미지·질문의 처리용 사본: 답변을 만든 뒤 보관하지 않음(일시적 캐시 제외)</li></ul>
<h2>4. 처리 위탁 및 국외 이전</h2><table><tr><th>받는 곳</th><th>항목</th><th>목적</th><th>국가</th></tr>
<tr><td>PostHog Inc.</td><td>사용 데이터(선택), 마케팅 동의 시 직업·연령대·성별·추정 관심사</td><td>사용 통계 분석</td><td>미국</td></tr>
<tr><td>AI 모델 제공자(이용자가 고른 회사: OpenAI, xAI, OpenRouter 등)</td><td>상품 이미지, 질문 문장 — 이용자 본인의 키로 호출</td><td>상품 인식과 답변 생성(광고에 쓰이지 않음)</td><td>미국 등</td></tr>
<tr><td>SerpApi, LLC → Google LLC (Google 렌즈)</td><td>상품 사진(+ 주변을 잘라 낸 사진 또는 라벨 근접 사진) — 이용자 본인의 키로 호출</td><td>사진으로 상품 이름 찾기(시각 검색)</td><td>미국</td></tr>
<tr><td>Cloudflare, Inc.</td><td>접속 정보(IP 등)</td><td>네트워크 전송·보안, 무료 체험의 자동화 방지 확인(Turnstile, 켠 경우)</td><td>미국 등</td></tr>
<tr><td>Google LLC (Google Cloud)</td><td>서비스 서버 운영 중 처리되는 위 정보, 무료 체험 한도 기록, 출시 알림 대기자 이메일(운영자 전용 저장소)</td><td>서버 호스팅·저장</td><td>한국·미국 등</td></tr>
<tr><td>X.AI Corp. (무료 체험)</td><td>상품 이미지, 질문 문장 — 무료 체험 중 서비스의 키로 호출</td><td>상품 인식과 답변 생성(광고에 쓰이지 않음)</td><td>미국</td></tr></table>
<p>Google 렌즈 시각 검색: 이용자가 입력한 자신의 SerpApi 키(또는 서비스의 키)로 상품 사진을 SerpApi에 업로드하고, SerpApi가 Google 렌즈로 검색합니다. SerpApi의 업로드 주소는 10분 뒤 만료되며, HowMuch는 이 사진을 보관하거나 공개 주소로 내보내지 않습니다. 운영자가 임시 공개 주소 방식을 켠 경우에만 사진이 HowMuch 서버 메모리에 추측할 수 없는 주소로 놓였다가 2분 안에(또는 3번 읽히거나 검색이 끝나면) 삭제됩니다. SerpApi 키는 그 요청에만 쓰고 저장하거나 기록하지 않습니다.</p>
<p>이전 방법: 서비스 이용 시 네트워크를 통해 전송. 보유 기간은 위 3과 같습니다. 이전을 원하지 않으면 사용 데이터·마케팅 동의를 끄거나 서비스 이용을 중단할 수 있습니다(상품 인식에는 AI 모델 처리가 필요합니다).</p>
<h2>5. 동의 철회와 삭제</h2><ul><li>사용 데이터: 설정 → 고급 → "사용 데이터 보내기"를 끄면 즉시 전송이 멈춥니다.</li><li>마케팅 동의: 설정 → 고급 → "마케팅 활용 동의"를 끄면 직업·연령대·성별·추정 관심사를 더 보내지 않고, 계정에 저장된 직업·연령대·성별도 지웁니다(로그인 계정에는 동의한 동안만 저장합니다).</li>
<li>계정 삭제: 설정 → 고급 → 계정 → "계정 삭제". 계정 정보와 로그인 세션을 즉시 지웁니다. 앱을 쓸 수 없는 경우 ${reach}로 요청할 수 있습니다.</li>
<li>열람·정정·삭제·처리정지 요구는 위 연락처로 할 수 있으며, 지체 없이 처리합니다.</li></ul>
<h2>6. 만 14세 미만</h2><p>서비스는 만 14세 이상을 위한 서비스입니다. 만 14세 미만 아동의 개인정보를 알고 수집하지 않으며, 확인되면 지체 없이 파기합니다.</p>
<h2>7. 안전성 확보 조치</h2><p>전송 구간 암호화(HTTPS), 로그인 세션 토큰은 해시로만 저장, 접근 권한 최소화.</p>
<h2>8. 추적 및 맞춤형 광고</h2><p>다른 회사의 앱·웹사이트에서의 활동을 추적하지 않고, 광고 플랫폼과 데이터를 공유하지 않습니다.</p>
<h2>9. 개인정보 보호책임자·문의</h2><p>${reach}</p>
<h2>10. 변경</h2><p>이 방침이 바뀌면 시행 7일 전(중요한 변경은 30일 전)에 앱 또는 이 페이지에서 알립니다.</p>`;
}
function privacyEn(contact) {
  const reach = contact ? `email <a href="mailto:${esc(contact)}">${esc(contact)}</a> or <a href="${ISSUES}">${ISSUES}</a>` : `<a href="${ISSUES}">${ISSUES}</a>`;
  return `<p>HowMuch ("the service") is a shopping assistant that tells you the price of and facts about a product you point your camera at. This policy explains what personal information we process and why.</p>
<h2>1. What we collect</h2><table><tr><th>Kind</th><th>Items</th><th>When</th></tr>
<tr><td>Required (the service)</td><td>Part of the camera view (the product you want identified), your question text (voice is turned into text on the device first), app language and country settings</td><td>When you scan or ask</td></tr>
<tr><td>Optional (usage data)</td><td>Usage events (app opened, scans, questions, comparisons, shop link clicks…), question text, recognised product names / brands / categories, device type, approximate location (country / city) derived from the IP address, a random device id</td><td>While "Send usage data" is on (Settings → Advanced)</td></tr>
<tr><td>Optional (marketing consent)</td><td>Job, age range, gender (optional), interests inferred from usage (categories you look at most, the kind of store you use, shopping style)</td><td>When you consent on the first screen or in Settings</td></tr>
<tr><td>Optional (login)</td><td>Your user id at the login provider (Google, Apple), email, name</td><td>When you log in</td></tr>
<tr><td>Free trial (without your own keys)</td><td>A random device id made by our server (a signed cookie), your IP address (for IPv6 only the first 64 bits) and the number of free scans used that day</td><td>When you scan without your own keys during the free trial</td></tr>
<tr><td>Optional (launch waitlist)</td><td>Email, whether you chose "I'd pay", the price shown (₩4,900 a month), the screen you signed up from</td><td>When you join the waitlist and consent</td></tr></table>
<p>We do not store photos, video or voice recordings and never send them to analytics. Email and name are used only for your account and are never sent to analytics.</p>
<p>App permissions (iPhone and Android): camera (recognising products), microphone and speech recognition (asking by voice — only the text transcribed by the phone's speech service (Apple / Google) is sent to HowMuch; no recording is kept), approximate location (only to pick the country you are in; the location itself never leaves the phone). Each is asked for only when used; the rest of the app works if you decline.</p>
<p><strong>Launch waitlist:</strong> the email you give is used only to tell you when HowMuch launches (and its price is set). It is kept only in a separate file on the service's server that only the operator can read — never sent to analytics, ad platforms or anyone else, and never written to logs. It is deleted within 90 days after the free trial ends; ask at the contact below to have it deleted sooner.</p>
<p><strong>Your own API keys (BYOK):</strong> the AI model key and SerpApi key you connect are stored only on your phone, encrypted (iPhone Keychain, Android Keystore, or the browser's encrypted storage on the web). A key is sent over HTTPS only with the requests that need it (price research, sellers, label and shelf reading, picks); the server uses it for that request only and never stores, logs or caches it, syncs it to an account, or sends it to analytics or error reports. "Check" makes one tiny call to the provider to see whether the key works. Charges for using your key are between you and that provider. You can remove your keys at any time in Settings → My API keys.</p>
<h2>2. Why</h2><ul><li>To provide the service: product recognition, price and shop research, answers, comparisons</li><li>Usage statistics to improve the service (if usage data is on)</li>
<li>To shape HowMuch's own marketing (ads and content) — only with your <strong>separate, optional consent</strong>. We do not give personal information to ad platforms or other third parties.</li><li>Account management (if you log in)</li><li>Keeping the free trial within its limits and preventing abuse (device id, IP address)</li><li>Sending the launch notice (only if you joined the waitlist)</li></ul>
<h2>3. How long</h2><ul><li>Account: until you delete it (erased immediately)</li><li>Free-trial limit records (scans per device id and IP address): deleted within 30 days after the trial ends</li><li>Waitlist emails: deleted within 90 days after the trial ends</li><li>Usage data and analytics records: 1 year from collection</li><li>Product images and questions: not kept after the answer is made (apart from short-lived caches)</li></ul>
<h2>4. Processors and international transfer</h2><table><tr><th>Recipient</th><th>Items</th><th>Purpose</th><th>Country</th></tr>
<tr><td>PostHog Inc.</td><td>Usage data (optional); with marketing consent job, age range, gender and inferred interests</td><td>Usage analytics</td><td>USA</td></tr>
<tr><td>AI model provider you choose (OpenAI, xAI, OpenRouter…)</td><td>Product images, question text — called with your own key</td><td>Recognition and answers (not used for ads)</td><td>USA and others</td></tr>
<tr><td>SerpApi, LLC → Google LLC (Google Lens)</td><td>Product photo (the area around the + or a label close-up) — called with your own key</td><td>Finding the product's name from the photo (visual search)</td><td>USA</td></tr>
<tr><td>Cloudflare, Inc.</td><td>Connection data (IP address etc.)</td><td>Network delivery and security; the free trial's bot check (Turnstile, when on)</td><td>USA and others</td></tr>
<tr><td>Google LLC (Google Cloud)</td><td>The information above while our server processes it, free-trial limit records, waitlist emails (operator-only storage)</td><td>Server hosting and storage</td><td>Korea, USA and others</td></tr>
<tr><td>X.AI Corp. (free trial)</td><td>Product images, question text — called with the service's key during the free trial</td><td>Recognition and answers (not used for ads)</td><td>USA</td></tr></table>
<p>Google Lens visual search: the product photo is uploaded to SerpApi with your own SerpApi key (or the service's key) and SerpApi searches it with Google Lens. SerpApi's upload link expires after 10 minutes; HowMuch does not keep the photo or give it a public address. Only if the operator turns on the temporary public link does the photo sit in the HowMuch server's memory under an unguessable address, deleted within 2 minutes (or after 3 reads, or when the search is done). Your SerpApi key is used for that request only and is never stored or logged.</p>
<h2>5. Withdrawing consent and deletion</h2><ul><li>Usage data: Settings → Advanced → turn off "Send usage data"; sending stops at once.</li><li>Marketing: Settings → Advanced → turn off "Marketing consent"; job, age range, gender and inferred interests are no longer sent, and the job, age range and gender saved on your account are cleared (an account keeps them only while you consent).</li>
<li>Delete your account: Settings → Advanced → Account → "Delete account". Your account and sessions are erased immediately. If you cannot use the app, ${reach}.</li>
<li>You may ask to see, correct, delete or stop processing your information at the contact above.</li></ul>
<h2>6. Age</h2><p>HowMuch is for people aged 14 and over. We do not knowingly collect information from children under 14 and delete it when we learn of it.</p>
<h2>7. Security</h2><p>HTTPS in transit; login session tokens are stored only as hashes; least-privilege access.</p>
<h2>8. Tracking</h2><p>We do not track you across other companies' apps or websites and do not share data with ad platforms.</p>
<h2>9. Contact</h2><p>${reach}</p>
<h2>10. Changes</h2><p>We announce changes in the app or on this page 7 days before they apply (30 days for important changes).</p>`;
}
function termsKo(contact) {
  return `<h2>1. 서비스</h2><p>HowMuch는 카메라로 비춘 상품을 인식하고, AI가 웹에서 찾은 가격·판매처·정보를 보여 주는 서비스입니다. 가격과 정보는 참고용이며 실제 판매처의 가격·재고와 다를 수 있습니다. 구매 결정과 거래는 이용자와 판매처 사이의 일입니다.</p>
<h2>2. 이용 자격</h2><p>만 14세 이상만 이용할 수 있습니다. 로그인은 선택이며 로그인 없이도 이용할 수 있습니다.</p>
<h2>3. 계정</h2><p>로그인하면 해당 제공자 계정으로 HowMuch 계정이 만들어집니다. 설정 → 고급 → 계정에서 언제든 로그아웃하거나 계정을 삭제할 수 있습니다.</p>
<h2>4. 금지 행위</h2><ul><li>서비스나 서버를 자동화된 방법으로 대량 호출하거나 우회하는 행위</li><li>타인의 권리를 침해하거나 법령을 위반하는 촬영·이용</li><li>서비스의 정상 운영을 방해하는 행위</li></ul>
<h2>5. 책임의 한계</h2><p>서비스는 "있는 그대로" 제공됩니다. AI가 만든 결과의 정확성을 보장하지 않으며, 법이 허용하는 범위에서 결과 이용으로 생긴 손해에 책임지지 않습니다.</p>
<h2>6. 변경과 중단</h2><p>서비스 내용은 바뀌거나 중단될 수 있습니다. 약관이 바뀌면 시행 7일 전(이용자에게 불리한 변경은 30일 전)에 알립니다.</p>
<h2>7. 개인정보</h2><p><a href="/privacy?lang=ko">개인정보 처리방침</a>을 따릅니다.</p>
<h2>8. 문의</h2><p>${contact ? `<a href="mailto:${esc(contact)}">${esc(contact)}</a> · ` : ''}<a href="${ISSUES}">${ISSUES}</a></p>
<h2>9. 준거법</h2><p>대한민국 법을 따르며, 분쟁은 민사소송법상 관할 법원에서 해결합니다.</p>`;
}
function termsEn(contact) {
  return `<h2>1. The service</h2><p>HowMuch recognises a product you point your camera at and shows prices, shops and facts that an AI found on the web. Prices and facts are for reference and may differ from a shop's actual price or stock. Purchases are between you and the shop.</p>
<h2>2. Who may use it</h2><p>You must be 14 or older. Login is optional; you can use HowMuch without it.</p>
<h2>3. Accounts</h2><p>Logging in creates a HowMuch account linked to that provider account. You can log out or delete the account at any time in Settings → Advanced → Account.</p>
<h2>4. Not allowed</h2><ul><li>Automated bulk use of the service or its servers, or bypassing its limits</li><li>Filming or using it in ways that break the law or others' rights</li><li>Disrupting the service</li></ul>
<h2>5. Liability</h2><p>The service is provided "as is". We do not guarantee that AI results are accurate and, as far as the law allows, are not liable for losses from using them.</p>
<h2>6. Changes</h2><p>The service may change or stop. We announce changes to these terms 7 days before they apply (30 days if they are less favourable to you).</p>
<h2>7. Privacy</h2><p>See the <a href="/privacy?lang=en">privacy policy</a>.</p>
<h2>8. Contact</h2><p>${contact ? `<a href="mailto:${esc(contact)}">${esc(contact)}</a> · ` : ''}<a href="${ISSUES}">${ISSUES}</a></p>
<h2>9. Law</h2><p>These terms are governed by the laws of the Republic of Korea.</p>`;
}

/** The page for /privacy or /terms, or null. lang: 'en' or anything else (Korean). */
export function legalPage(path, lang = 'ko', env = process.env) {
  const en = lang === 'en', contact = contactOf(env);
  if (path === '/privacy') return page(en ? 'en' : 'ko', en ? 'Privacy policy' : '개인정보 처리방침', en ? privacyEn(contact) : privacyKo(contact), { href: en ? '/privacy?lang=ko' : '/privacy?lang=en', label: en ? '한국어' : 'English' });
  if (path === '/terms') return page(en ? 'en' : 'ko', en ? 'Terms of service' : '이용약관', en ? termsEn(contact) : termsKo(contact), { href: en ? '/terms?lang=ko' : '/terms?lang=en', label: en ? '한국어' : 'English' });
  return null;
}
export const LEGAL_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600', vary: 'accept-language', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
/** Serves /privacy and /terms; true when it did. */
export function serveLegal(req, res, env = process.env) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let url; try { url = new URL(req.url, 'http://x'); } catch { return false; }   // a malformed request line (GET //) is not ours, and never throws
  const lang = url.searchParams.get('lang') || (/^en/i.test(req.headers['accept-language'] || '') ? 'en' : 'ko');
  const html = legalPage(url.pathname, lang, env); if (!html) return false;
  res.writeHead(200, LEGAL_HEADERS); res.end(req.method === 'HEAD' ? undefined : html); return true;
}
