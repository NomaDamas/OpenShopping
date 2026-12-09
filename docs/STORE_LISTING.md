# Store listing: App Store (TestFlight) and Google Play, beta 0.2.0

The 7-day beta runs against the hosted experiment server, `https://how-much.jinminseong.com`: Cloud Run behind a Cloudflare
Worker, no keys needed, per-device limits (`server/experiment.mjs`, [EXPERIMENT_GCP.md](EXPERIMENT_GCP.md)). The store builds
open that page by default. The built-in engine with the shopper's own keys stays in the app (see "Builds" at the end).

| | iPhone | Android |
|---|---|---|
| App name | HowMuch | HowMuch |
| Bundle ID / package | `org.nomadamas.howmuch` | `org.nomadamas.howmuch` |
| Version | 0.2.0 (build 202612090) | 0.2.0 (versionCode 202612090) |
| Category | Shopping | Shopping |
| Price | Free, no in-app purchases | Free, no in-app products, no ads |
| Privacy policy | https://how-much.jinminseong.com/privacy | same |
| Terms | https://how-much.jinminseong.com/terms | same |
| Support URL | https://github.com/NomaDamas/OpenShopping/issues | same (contact) |
| Languages | Korean (primary), English | Korean (default), English |

---

## Short description

Play allows 80 characters. On the App Store, use it as the subtitle (30 characters) and the promotional text.

- **KO (Play, 80):** 카메라로 비추면 인터넷 최저가와 판매처를 바로 알려 주는 쇼핑 도우미
- **KO (App Store subtitle, 30):** 비추면 바로 아는 인터넷 최저가
- **EN (Play, 80):** Point your camera at a product to see its online price and where to buy it.
- **EN (App Store subtitle, 30):** Point. See the online price.

## Full description

### KO

매장에서 마음에 드는 물건을 봤을 때, 사진을 찍고 검색창에 모델명을 옮겨 적을 필요가 없습니다. HowMuch로 비추기만 하세요.

- **비추면 끝:** 카메라에 보이는 물건을 HowMuch가 알아보고 정확한 상품 이름을 찾습니다(Google 렌즈 시각 검색과 AI).
- **인터넷 시세:** 같은 상품을 파는 온라인 쇼핑몰의 가격을 모아, 쇼핑몰 페이지에서 직접 확인한 가격부터 보여 줍니다.
- **판매처 더 보기:** 다른 판매처와 배송비를 한 번에 비교합니다.
- **말로 묻기:** "이거 더 싼 데 있어?", "둘 중 뭐가 나아?"처럼 말로 물어보세요.
- **라벨·가격표 읽기:** 성분표, 영양 정보, 진열대 가격표를 읽어 매장 가격과 인터넷 가격을 비교합니다.
- **AR 가격표(iPhone, 베타):** 찾은 가격을 실제 물건 옆에 띄웁니다.

베타 안내: 이번 베타는 7일 동안 운영되는 무료 체험입니다. 계정 없이 바로 쓸 수 있으며, 기기마다 하루 12번, 모두 60번까지
무료로 스캔할 수 있습니다. 내 AI·SerpApi 키가 있다면 설정 → 내 API 키에서 연결해 제한 없이 쓸 수 있습니다(키는 폰에만
암호화해 저장됩니다).

HowMuch는 오픈 소스입니다: https://github.com/NomaDamas/OpenShopping

### EN

Saw something you like in a shop? No need to take a photo and type the model name into a search box. Just point HowMuch at it.

- **Point and know:** HowMuch recognises what your camera sees and finds the exact product name (Google Lens visual search and AI).
- **Online prices:** it gathers the prices of online shops selling the same product, showing first the prices checked on the shop's own page.
- **More sellers:** compare other shops and shipping in one place.
- **Ask by voice:** "Is there a cheaper one?", "Which of these two is better?"
- **Labels and price tags:** reads ingredient and nutrition labels and shelf price tags, so you can compare the shop's price with the online price.
- **AR price label (iPhone, beta):** pins the price next to the real product.

About the beta: this is a free 7-day trial. No account needed. Each device gets 12 free scans a day and 60 in total. If you have
your own AI and SerpApi keys, connect them in Settings → My API keys to use it without limits (keys are stored encrypted on your
phone only).

HowMuch is open source: https://github.com/NomaDamas/OpenShopping

### Keywords (App Store, 100 characters)

- KO: `최저가,가격비교,쇼핑,카메라,시세,렌즈,가격표,판매처,할인,비교`
- EN: `price,compare,shopping,camera,lens,deal,barcode,label,scan,cheapest`

## What's new (beta 0.2.0)

- **KO:** 첫 공개 베타입니다. 계정이나 키 없이 바로 써 보세요(7일간, 기기마다 하루 12번·모두 60번 무료). 가격표 읽기가 화면 전체의
  가격표를 한 번에 읽고, 이 상품의 가격표를 글자로 맞춰 찾습니다. 내 키가 있으면 설정 → 내 API 키에서 제한 없이 쓸 수 있습니다.
- **EN:** First public beta. Try it with no account and no keys (7 days; 12 free scans a day and 60 in total per device). Price-tag
  reading now reads every tag in the frame at once and matches this product's tag by its text. With your own keys
  (Settings → My API keys) there is no limit.

TestFlight "What to Test": 아무 포장된 상품(과자, 화장품, 전자제품 상자 등)을 비추고 이름과 인터넷 가격이 나오는지, 가격표 앞에서
가격표 읽기가 맞는지, 말로 묻기가 되는지 봐 주세요. / Point at any packaged product and check the name and online price, try a
shelf price tag, and ask a question by voice.

## Privacy summary

### KO

- **계정 없음:** 가입이나 로그인 없이 씁니다(로그인은 선택).
- **카메라 사진:** 상품을 알아보기 위해 카메라 화면의 일부(상품 사진)를 SerpApi를 통해 Google 렌즈로 보내고, 가격 조사를 위해
  AI 제공자(무료 체험은 xAI, 내 키를 쓰면 내가 고른 회사)로 보냅니다. HowMuch는 사진·영상·음성을 저장하지 않습니다.
- **음성:** 말로 물을 때 휴대폰의 음성 인식이 글자로 바꾼 문장만 보냅니다.
- **위치:** 지금 있는 나라를 고르는 데만 대략적 위치를 쓰며, 위치는 기기 밖으로 보내지 않습니다.
- **사용 통계:** 익명 사용 통계(앱 실행, 스캔, 질문, 무작위 기기 식별자, IP로 추정한 국가·도시)를 PostHog로 보냅니다. 설정 →
  고급 → "사용 데이터 보내기"로 끌 수 있습니다.
- **이메일:** 출시 알림을 신청할 때 입력한 경우에만 받으며, 알림에만 쓰고 체험이 끝난 뒤 90일 안에 지웁니다.
- **내 키:** 연결한 API 키는 폰에만 암호화해 저장합니다(iPhone 키체인, Android 키 저장소).
- 모든 전송은 HTTPS로 암호화됩니다. 추적·광고 공유는 없습니다.

### EN

- **No account:** no sign-up or login needed (login is optional).
- **Camera photos:** to recognise a product, part of the camera frame (the product photo) goes to Google Lens through SerpApi,
  and to an AI provider for the price search (xAI during the free trial; with your own keys, the company you chose). HowMuch does
  not store photos, video or voice.
- **Voice:** when you ask by voice, only the text your phone's speech recognition transcribed is sent.
- **Location:** an approximate location is used only to pick the country you are in; it never leaves the phone.
- **Usage analytics:** anonymous usage analytics (app opened, scans, questions, a random device id, country / city estimated
  from the IP address) go to PostHog. Turn it off in Settings → Advanced → Send usage data.
- **Email:** only if you enter it for the launch notice; used only for that notice and deleted within 90 days after the trial.
- **Your keys:** API keys you connect are stored encrypted on your phone only (iPhone Keychain, Android Keystore).
- Everything is sent over HTTPS. No tracking, nothing shared with advertisers.

The privacy policy at https://how-much.jinminseong.com/privacy (Korean; English at `/privacy?lang=en`) covers all of the above:
Google Lens via SerpApi, the AI providers, PostHog analytics, the waitlist email and its 90-day deletion, BYOK keys, the trial's
device id / IP limits, account deletion, Cloudflare, Google Cloud, under-14s, and (added with this release, live after the next
server deploy) the app permissions: camera, microphone / speech recognition, approximate location.

## Reviewer note (App Review / Play review)

> HowMuch is a camera shopping assistant. No login or account is needed: the app opens straight to the camera.
>
> How to test:
> 1. Allow camera access when asked.
> 2. Point the camera at any packaged product (a snack box, a cosmetics bottle, an electronics box, a book) and tap it, or hold
>    still for a moment. The product name appears, then online prices from shops (Korean shops for a Korean device / region).
> 3. Optional: tap the microphone and ask "Is there a cheaper one?"; point at a shelf price tag to read it.
>
> Limits of this beta: it is a free 7-day trial (until 2026-12-16 23:59 KST) on our server's keys. Each device gets 2 scans a
> day and 4 in total, and the whole trial has a daily cap. When a limit is reached the app shows a limit screen; that is expected.
> To test without limits you can connect your own OpenAI / xAI / OpenRouter key and SerpApi key in Settings → My API keys (the
> app then runs the search on the phone with those keys). If you need more scans for review, contact us and we can raise the limit.
>
> Native features used: camera, on-device text recognition (Vision / price tags and labels), on-device subject lifting (iOS 17+),
> ARKit price labels (iPhone), speech recognition for voice questions, haptics, Keychain / Keystore for the user's own keys.
> Location (approximate) is used only to pick the country; it never leaves the device. No purchases, no ads, no tracking.
>
> Contact: https://github.com/NomaDamas/OpenShopping/issues

Korean version for the Play console if asked:

> HowMuch는 카메라 쇼핑 도우미입니다. 로그인이나 계정이 필요 없고, 앱을 열면 바로 카메라가 켜집니다. 카메라 권한을 허용한 뒤
> 포장된 상품(과자 상자, 화장품, 전자제품 상자, 책 등)을 비추고 누르거나 잠시 멈추면 상품 이름과 인터넷 가격이 나옵니다. 이
> 베타는 2026-12-16 23:59(한국 시간)까지의 7일 무료 체험이며, 기기마다 하루 12번·모두 60번 스캔할 수 있고 한도에 닿으면 안내
> 화면이 나옵니다. 제한 없이 시험하려면 설정 → 내 API 키에서 본인의 AI 키와 SerpApi 키를 연결하세요.

## Content rating

Both stores give the lowest rating with these answers (Play IARC: Everyone / PEGI 3 / GRAC 전체이용가; App Store: 4+).

**Google Play (IARC questionnaire):** category "All other app types" (not a game, not social, not a browser).

| Question | Answer |
|---|---|
| Violence, blood, fear | No |
| Sexuality, nudity | No |
| Profanity / crude humour | No |
| Controlled substances (drugs, alcohol, tobacco) | No (the app may name a product the camera sees, but does not depict, promote or sell it) |
| Gambling, simulated gambling | No |
| Users can interact or exchange content with each other | No |
| Shares the user's location with other users | No |
| Digital purchases | No |
| Unrestricted internet access / web browser | No (shop links open in the phone's browser) |
| Is the app a news or educational app | No |

**App Store (age rating):** every content item "None" / "No": cartoon or realistic violence, sexual content, nudity, profanity,
horror, medical, alcohol / tobacco / drug use, simulated gambling, contests, mature themes; unrestricted web access No
(links open in Safari); user-generated content No; messaging / chat No; advertising No; parental controls No; age assurance No.
Result 4+. (The privacy policy says the service is for ages 14 and over in Korea, per PIPA; that is a data-protection rule,
not a content rating.)

## Google Play data safety form

General answers:

| Question | Answer |
|---|---|
| Does the app collect or share any of the required user data types? | Yes |
| Is all user data encrypted in transit? | Yes (HTTPS only; the store build allows no plain-http traffic) |
| Do you provide a way for users to request that their data is deleted? | Yes: Settings → Advanced → Account → Delete account (login accounts), the waitlist email is deleted within 90 days after the trial, and any other request at https://github.com/NomaDamas/OpenShopping/issues |
| Account creation | "My app does not require an account" is wrong only if login is on; login is optional (Google / Apple). If the console asks for an account deletion URL, use https://how-much.jinminseong.com/privacy (section 5 describes deletion) |
| Data shared with third parties | No. SerpApi / Google Lens, the AI provider (xAI), PostHog, Cloudflare and Google Cloud process data on our behalf (service providers, not "sharing" in Play's terms); calls with the user's own keys are user-initiated |
| Independent security review | No |
| Families policy / ads | Not for children; no ads |

Data types (collected; none shared):

| Data type | Collected | Ephemeral | Required / optional | Purposes |
|---|---|---|---|---|
| Photos and videos → Photos (part of the camera frame) | Yes | Yes (not stored) | Required | App functionality |
| App activity → In-app search history (questions, recognised product names) | Yes | No | Required for the answer; analytics copy optional | App functionality, Analytics |
| App activity → Other user-generated content (question text) | Yes | No | Required for the answer; analytics copy optional | App functionality, Analytics |
| App activity → App interactions (app opened, scans, comparisons, link clicks) | Yes | No | Optional (on by default; Settings → Advanced → Send usage data) | Analytics |
| Location → Approximate location (country / city from the IP address, in analytics) | Yes | No | Optional (same switch) | Analytics |
| Device or other IDs (random device id; the trial's signed device cookie) | Yes | No | Required during the free trial (limits), analytics copy optional | App functionality, Fraud prevention / security, Analytics |
| Personal info → Email address (launch-notice waitlist; login email if the user logs in) | Yes | No | Optional | Developer communications, Account management |
| Personal info → Name, User IDs (only with optional Google / Apple login) | Yes | No | Optional | Account management |
| Personal info → Other info (occupation, age range, gender: only with the separate marketing consent) | Yes | No | Optional | Analytics, Advertising or marketing (HowMuch's own) |

Not collected: precise location (the device's approximate location is used on the phone only to pick the country and is never
sent), audio (speech is turned into text by the phone's speech service; HowMuch receives text only), contacts, calendar, files,
health, financial info, messages, crash logs, web browsing.

## App Store privacy ("App Privacy" in App Store Connect)

Not needed for internal TestFlight; needed before external testing goes to App Store submission. Same facts as above:
Photos (App Functionality, not linked, not tracking), Search History and Other User Content (App Functionality, Analytics, not
linked), Product Interaction (Analytics), Coarse Location (Analytics, from IP), Device ID (App Functionality, Analytics), Email
Address (Developer's Communications, App Functionality: optional), Name / User ID (only with optional login: linked to the user,
App Functionality), Other Data (occupation / age range / gender with marketing consent: Analytics). No tracking.

## Console steps

**App Store Connect**

- Bundle ID `org.nomadamas.howmuch` exists in team KZUM9M55WX (Xcode's automatic signing already made an "iOS Team
  Provisioning Profile" for it). Create the app record: My Apps → + → New App: platform iOS, name "HowMuch" (if taken:
  "HowMuch - 카메라 최저가"), primary language Korean, bundle ID `org.nomadamas.howmuch`, SKU `howmuch-ios`, full access.
- Upload the build: the archive is signed with a development profile; export / upload needs an Apple Distribution
  certificate and an App Store profile, which Xcode makes only when an Apple ID of the team is signed in (Xcode → Settings →
  Accounts) or with an App Store Connect API key. Then: Xcode → Window → Organizer → the HowMuch 0.2.0 (202612090) archive →
  Distribute App → TestFlight & App Store; or `xcodebuild -exportArchive … -exportOptionsPlist native/ios/exportOptions.plist`
  for an .ipa and Transporter to upload it.
- Export compliance is answered by the build (`ITSAppUsesNonExemptEncryption` = NO).
- TestFlight: internal testers (team members, up to 100) need no review; a public link for external testers needs Beta App
  Review (about a day): fill Test Information (the reviewer note above, contact, no sign-in required).

**Google Play Console**

- Create app: name "HowMuch", default language Korean (ko-KR), App, Free. Package `org.nomadamas.howmuch` is fixed by the
  first upload.
- Play App Signing: accept Google-managed app signing; the .aab is signed with the upload key
  (`.howmuch/android-upload.jks`, alias `howmuch-upload`; keep the file and `.howmuch/android-upload.env` backed up — losing
  them needs an upload-key reset through Play support).
- Testing → Internal testing → Create release → upload the .aab → release notes ("What's new" above) → testers (email list
  or Google Group) → the opt-in link. Internal testing has no review wait. (A new personal developer account needs a closed
  test with 12+ testers for 14 days before production; that does not block this beta.)
- App content: privacy policy URL, ads: none, app access: "All functionality is available without special access" (add the
  reviewer note), content rating (answers above), target audience 18+ or 13+ (not for children), data safety (answers above),
  government / financial / health: no.
- Store listing: short and full description above, app icon 512×512 and feature graphic 1024×500 (in `.howmuch/store/`),
  at least 2 phone screenshots (take them from the app on a phone).

## Builds

How the store builds open the hosted page: the order is the saved choice, then the build's hosted URL, then the web app built
into the app, then the development address.

- iOS: build setting `HOWMUCH_HOSTED_URL` → Info.plist `HowMuchHostedURL` (`native/ios/project.yml`): Release =
  `https://how-much.jinminseong.com`, Debug = empty. For a dev device build in Release that should behave as before, pass
  `HOWMUCH_HOSTED_URL=` to xcodebuild.
- Android: `BuildConfig.HOSTED_URL` (`native/android/app/build.gradle`): release = the hosted URL, debug = empty.
- The server-address dialog (it opens when the page fails to load, e.g. offline) has "앱 안에서 실행" (the built-in engine,
  remembered so it wins over the hosted default) and "HowMuch 베타 서버" (back to the default). Inside the hosted page the
  shopper's own keys (Settings → My API keys) run the engine on the phone through the shell's native bridge, as in the bundled app.
- The hosted page gets every bridge the shell offers: Lift, OCR (incl. the full-frame `frame` mode), haptics, voice, AR,
  country, Keychain / Keystore vault and native fetch (the vault and fetch answer only the page's origin, which is the hosted
  origin). Links to other sites open in the browser; the app never navigates away from its page.

Commands (from the repository root, after `npm run build:app`):

```sh
# iOS: archive (Release = hosted default), then export an .ipa without uploading
cd native/ios && xcodegen generate
xcodebuild -project HowMuchAR.xcodeproj -scheme HowMuch -configuration Release -destination generic/platform=iOS \
  -archivePath ../../.howmuch/store/HowMuch.xcarchive -allowProvisioningUpdates archive   # CURRENT_PROJECT_VERSION=… for the next build
xcodebuild -exportArchive -archivePath ../../.howmuch/store/HowMuch.xcarchive -exportOptionsPlist exportOptions.plist \
  -exportPath ../../.howmuch/store/ipa -allowProvisioningUpdates

# Android: signed release bundle (upload key from .howmuch/android-upload.env or the HOWMUCH_UPLOAD_* environment)
ANDROID_HOME=/opt/homebrew/share/android-commandlinetools JAVA_HOME=/opt/homebrew/opt/openjdk@17 \
  gradle -p native/android :app:bundleRelease     # → native/android/app/build/outputs/bundle/release/app-release.aab
```

Every upload needs a higher build number: `CURRENT_PROJECT_VERSION` (iOS) and `versionCode` (Android), format `YYYYMMDDn`.
