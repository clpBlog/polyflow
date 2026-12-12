# PolyFlow × PolyULife｜紅磡校園導覽與學習工作台接入申請

## A proposal for campus navigation and study support in PolyULife

**申請團隊 / Applicant**　PolyFlow Student Innovation Team · Open-Source PolyU Student Project

**呈交 / For consideration by**　香港理工大學資訊科技處（Information Technology Services Office, ITS）、學務長及學生事務處（Dean of Students / Student Affairs Office）、教務處（Academic Registry）與知識轉移及創業處（Knowledge Transfer and Entrepreneurship Office, KTEO）

**申請事項 / Decision requested**　請委任一位 PolyULife 技術聯絡人及一位迎新內容聯絡人，批准在校內測試環境進行兩星期、毋須學生帳戶的試點。 / Please nominate a PolyULife technical lead and an orientation content lead, and approve a two-week, account-free pilot in a University test environment.

**現場演示 / Interactive exhibit**　從示例課表點選 PQ703，再試試四季地圖、地點相冊、校史故事與成績試算。相冊收錄《紅磡漫遊》的四張遊戲截圖。演示使用公開地圖及模擬學習資料。 / Select PQ703 in the sample timetable, then explore the seasonal map, four screenshots from the Hung Hom Tour game, building histories and a grade scenario. The exhibit uses public map data and fictional study records. [開啟手機演示 / Open the phone demo](../showcase-site/polyulife-pitch.html)

**開啟方式 / Opening the exhibit**　路演時可將 HTML 下載到電腦，以支援 WebGL 2 的現代瀏覽器直接開啟，離線版隨檔附有同一場景、地圖及遊戲截圖。從專案提供 HTTP 預覽時，頁面直接載入專案的場景檔與校園 JSON。 / For a presentation, download the HTML and open it in a modern WebGL 2 browser. The standalone exhibit includes the scene, map and screenshots for offline use. When served from the project over HTTP, it loads the project’s live scene modules and campus JSON.

## 一｜項目願景與痛點互補 · Executive summary

新生從 PolyULife 讀到下節課在 PQ703，接着需要決定從哪一座核心筒上樓。課後看到一項即將截止的作業，又需要找到講義並預留溫習時間。PolyULife 已提供入校二維碼、個人上課及考試時間表、Room Finder、校園地圖、通知與校園服務入口。我們建議從「下一節課」和「迎新導覽」兩個現有使用情境切入，將課室代碼、校園空間與課後行動連起來。[理大 PolyULife 服務](https://www.polyu.edu.hk/its/it-services/polyu-student-mobile-app--polyulife/) · [入校二維碼](https://www.polyu.edu.hk/its/news-and-events/its-enewsletter/get-connected/2024-aug/02-access-campus-with-polyulife-student-mobile-app-or-polyu-staff-mobile-app/)

A new student can see PQ703 on the timetable and still be unsure which core to enter. Later, an approaching assignment leaves the student to find the right lecture and make time to study. PolyULife already provides campus-entry QR codes, class and exam timetables, Room Finder, a campus map, notifications and service links. PolyFlow would let students continue from those familiar entry points to a building, a relevant reading or a study session. [PolyULife service description](https://www.polyu.edu.hk/its/it-services/polyu-student-mobile-app--polyulife/) · [Campus access](https://www.polyu.edu.hk/its/news-and-events/its-enewsletter/get-connected/2024-aug/02-access-campus-with-polyulife-student-mobile-app-or-polyu-staff-mobile-app/)

理大另設 POLY:U:WAY，提供建議步行路線、距離及所需時間。我們建議在課表內先顯示目的地的外觀與翼樓位置，需要逐段指引時轉往該服務。 / PolyU’s existing POLY:U:WAY service supplies walking directions, distances and journey times. We propose showing the destination wing in the timetable context and offering a hand-off to that service for detailed directions. [校園尋路服務 / Campus Wayfinding Service](https://www.polyu.edu.hk/its/it-services/campus-wayfinding-service/)

| 學生場景 / Student journey | 擬接入的體驗及效益 / Proposed experience and benefit |
| --- | --- |
| **從課表到課室 / Timetable to classroom** | 實時渲染紅磡校園，解析 BC201、PQ703、Y302 的翼樓或樓座代碼，將鏡頭帶到相應建築，讓學生辨認核心筒、連廊及出入口。PQ703 定位到蒙民偉樓 PQ 翼，可由 P 核心筒前往 7 樓。Y302 定位到李兆基樓。精確室內路段、升降機及無障礙入口須由校方核實。 / The live 3D scene resolves the wing or block in BC201, PQ703 and Y302. The camera frames the building and shows its relationship to cores, footbridges and entrances. PQ703 frames the Mong Man Wai Building, with Core P serving the room on the seventh floor. Y302 selects the Lee Shau Kee Building. Indoor segments, lift access and accessible entrances require campus verification. [PQ703 校方場地資料 / University venue reference](https://www.polyu.edu.hk/comp/-/media/department/comp/events/research-seminar/2019/09/research_seminar_20190911.pdf) |
| **從認路到認識校園 / Orientation and belonging** | 以李嘉誠樓、包玉剛圖書館、賽馬會創新樓及鍾士元樓四張示例卡開始，邀請校史、圖書館及發展部門共同編審，擴展至 24+ 棟命名建築的捐贈人與校史巡禮。打卡牆將遊戲截圖標在地圖上，讓新生與校友對照建築外觀與位置。例如圖書館於 1995 年以包玉剛爵士命名，紀念家族對理大的捐贈。 / Four sample cards introduce Li Ka Shing Tower, Pao Yue-kong Library, Jockey Club Innovation Tower and Chung Sze Yuen Building. With editorial review, the tour would grow to 24+ named buildings. Students and alumni can use the pinned game screenshots to match each landmark to its location. One stop recalls the Library’s 1995 naming in recognition of a gift from Sir Yue-kong Pao’s family. [圖書館館史 / Library history](https://www.lib.polyu.edu.hk/about-us/about-library/history) |
| **從截止日到溫習 / Deadline to revision** | Canvas 截止日期熱力時間軸顯示功課集中的日子。學生可原位精讀獲授權的講義、用 Quiz Me 閃卡自測、回看出處，再以番茄計時開始溫習。4.3 制試算器按科目考核比重推算期末所需分數。A+、A、B+ 分別對應 4.3、4.0、3.3 績點，百分比分界由科目評核安排決定。 / A Canvas deadline heatmap reveals congested days. Students open permitted handouts in place, recall concepts with Quiz Me, check the source passage and start a Pomodoro session. A weighted calculator estimates the final mark required for a target grade. A+, A and B+ carry 4.3, 4.0 and 3.3 grade points. Percentage thresholds come from the subject rubric. [理大教務規例 / Academic regulations, C1 §7](https://www.polyu.edu.hk/ar/docdrive/university-calendar/HAR-Version-for-University-Calendar.pdf) |
| **從空檔到可行的計劃 / A study plan that fits** | 全局規劃助手結合課表、截止日期與已確認的學習時段，在香港時間的可用空檔安排溫習。學生選擇建議後，系統再核對是否重疊。若截止前只餘 40 分鐘而任務需一小時，應顯示欠缺的 20 分鐘，讓學生調整。 / The planner considers classes, deadlines and existing study blocks in Hong Kong time. It proposes free slots and checks for overlaps again on confirmation. If an hour of work is due and only 40 minutes remain, it surfaces the 20-minute shortfall for the student to resolve. |

若期末考是科目最後一項考核，所需期末分數 =（目標總評百分數 − 已取得的加權分）÷ 期末比重。比重以小數表示，結果超過 100% 時顯示目標已超出可達範圍。 / If the final is the only remaining assessment, its required mark is (target overall percentage − weighted points already earned) / final assessment weight, with the weight expressed as a fraction. A result above 100% flags an unreachable target.

## 二｜資訊安全、私隱與零密碼截留 · ITSO security and privacy compliance

### 現行開源部署 / Current open-source deployment

學生可在自己的電腦或自己管理的主機上，用已登入校方服務的瀏覽器會話唯讀擷取資料。使用本機或自管儲存並關閉外部 AI 後，此路徑可在學生控制的邊界內處理資料，直接連接受權的原服務。現版另有選用的 AES-256-GCM 憑證保管模式，為需要自動重新登入的個人部署在本機加密保存憑證。這種模式在輸入和重新登入時會處理明文。課件、筆記、瀏覽器會話及匯出檔案須分別保護。現版若啟用外部 AI 或自動翻譯，選取的文字或標題可能傳給模型供應商。[開源架構](https://github.com/clpBlog/polyflow/blob/main/docs/ARCHITECTURE.md) · [安全說明](https://github.com/clpBlog/polyflow/blob/main/SECURITY.md)

Students can use a signed-in, read-only browser session on their own device or self-managed host. With local storage and external AI disabled, the connector communicates directly with the authorised source service, keeping processing under the student’s control. An optional personal-deployment mode uses AES-256-GCM to encrypt saved credentials at rest for re-authentication. That mode handles plaintext at entry and reuse. Handouts, notes, browser sessions and exports need their own storage protections. Enabling the current external AI or automatic translation features can send selected content or titles to the model provider. [Architecture](https://github.com/clpBlog/polyflow/blob/main/docs/ARCHITECTURE.md) · [Security notes](https://github.com/clpBlog/polyflow/blob/main/SECURITY.md)

### 擬議官方架構 / Proposed University deployment

**官方模組零接觸、零儲存學生明文密碼。** 首階段只載入公開素材與模擬課表。個人化階段由 PolyULife 原生端沿用校方登入，待 ITS 確認 PolyU NetID 的 OIDC 或 SAML 2.0 SSO 配置。學生只在校方身份提供者（IdP）完成登入及多重驗證。官方發佈包排除自行填密碼、個人憑證庫、瀏覽器自動登入及外部模型連接器。

**The official module would never receive or store a student’s plaintext password.** The first pilot uses public material and a fictional timetable. For personalisation, the host app would reuse University sign-in, subject to ITS confirming the supported PolyU NetID OIDC or SAML 2.0 SSO configuration. The University identity provider handles login and MFA. The official build excludes password forms, personal credential vaults, browser-login automation and external model connectors.

個人化資料的處理邊界由裝置、校內閘道與校方核准的 Canvas / Microsoft 365 租戶組成。傳輸目的地由 ITS 核准，學生團隊的服務器不在資料路徑內。 / The personalisation boundary comprises the device, campus gateway and institution-approved Canvas and Microsoft 365 tenants. ITS approves destinations. Student records do not transit a project-operated server.

| 邊界 / Boundary | 官方版本的控制及驗收 / Proposed control and evidence |
| --- | --- |
| **身份與橋接 / Identity and bridge** | OIDC 以系統認證視窗及授權碼 + PKCE 完成登入。若採 SAML 2.0，校方服務提供者驗證斷言並建立短期校內會話。兩者均由原生宿主或校內閘道隔離令牌，只交付獲准顯示的欄位。用測試帳戶檢查 WebView 儲存、網址及日誌。 / OIDC uses a system authentication session and the authorisation code flow with PKCE. With SAML, the University service provider validates the assertion and establishes a short-lived session. In either case, the native host or campus gateway retains tokens and releases only approved display fields. Inspect WebView storage, URLs and logs using test accounts. |
| **教務資料 / Timetable and Canvas** | 下節課只需時間及課室代碼。Canvas LMS 採 OAuth2 逐端點唯讀權限，先開放學生已修讀科目的作業及截止日，例如 `url:GET\|/api/v1/courses/:course_id/assignments`。講義及本人提交狀態另按功能申請。以兩個隔離測試帳戶驗證越權讀取及寫入均被拒絕。 / Timetable integration needs the time and room code. Canvas uses a scoped OAuth2 developer key limited to approved GET endpoints, initially assignments and due dates for the student’s enrolled courses. Course files and the student’s own submission status require separate justification. Two isolated test accounts verify that cross-account reads and writes are denied. [Canvas developer keys](https://developerdocs.instructure.com/services/canvas/oauth2/file.developer_keys) · [Canvas@PolyU](https://www.polyu.edu.hk/its/it-services/online-learning-platforms/) |
| **郵件 / Microsoft 365** | 迎新與截止日功能毋須郵箱權限。若另行批准郵件閱讀，由學生按需授權校方租戶的 Microsoft Graph delegated `Mail.Read`。此權限可讀取該學生郵箱，須單獨說明用途與撤銷方式，只取畫面所需欄位。排除應用程式級郵箱權限、寄信及修改。 / Orientation and deadlines require no mailbox access. A separately approved reader would request Microsoft Graph delegated `Mail.Read` only when a student enables it. That permission covers the signed-in user’s mailbox, so the notice must describe its reach and how to revoke it. The gateway selects the fields needed for the current view and excludes app-only, send and write permissions. [Microsoft Graph permissions](https://learn.microsoft.com/en-us/graph/permissions-reference#mailread) |
| **AI、相片與留存 / AI, images and retention** | 示範使用預製題卡及策展素材。實際自測只在學生選取講義摘錄後，交由裝置或經批准的校內模型處理，題卡連回來源。試點不設相片上載。個人資料預設只存於會話記憶體，登出即清除，只有公開地圖及程式資源可離線快取。 / The demo uses prepared flashcards and curated material. Live Quiz Me would process a student-selected excerpt on device or with an approved campus model, with a link back to the source. The pilot accepts no photo uploads. Personal data is session-only and cleared on logout. Public map data and code may be cached offline. |
| **問責 / Accountability** | 公開試點私隱告示說明用途、欄位、接收方、保留期、撤回及查閱更正渠道。測量只留彙總時長與完成率。校方資料負責人審定留存表及事故聯絡人。用登出、撤銷授權及離線重開測試核對私隱承諾。 / A pilot notice would identify purpose, fields, recipients, retention, withdrawal and access or correction channels. Evaluation retains aggregate durations and completion rates. Data owners approve the retention schedule and name an incident contact. Sign-out, revocation and offline-relaunch tests verify the commitments. [香港私隱專員公署 / PCPD data protection principles](https://www.pcpd.org.hk/english/education_training/individuals/public_seminars/files/PDPO_eng_2021.pdf) |

**開源與署名 / Audit and attribution.** PolyFlow 團隊自有程式碼 100% 以 MIT 開源，可交由 ITS 完整審計。交付物包括源碼、依賴與授權清單、指定版本校驗值、資料流及權限表。地圖清楚展示「© OpenStreetMap contributors」及 ODbL 1.0 連結，公開衍生資料庫依 ODbL 條款提供。相片、校徽及校方內容另行核權。 / All PolyFlow-authored code is open source under MIT and available for a full ITS audit. The handover includes source, dependency and licence inventory, release checksums, data flows and granted scopes. The map credits © OpenStreetMap contributors and links to ODbL 1.0. Publicly distributed adapted databases follow ODbL terms. Photography, University marks and supplied content require their respective permissions. [MIT](https://github.com/clpBlog/polyflow/blob/main/LICENSE) · [Vue](https://github.com/clpBlog/polyflow/blob/main/web/vendor/VUE-LICENSE) · [Three.js](https://github.com/clpBlog/polyflow/blob/main/web/vendor/THREE-LICENSE) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)

## 三｜iOS 與 Android 低侵入式接入 · Integration architecture

### 方案 A｜兩星期 H5 試點 / Option A · Two-week WebView pilot

PolyULife iOS 的 WKWebView 及 Android WebView 可載入同一個校內 HTTPS 來源的 H5 微前端。原生入口傳入語言、深淺色主題及可選的課室代碼。建議註冊 `polyulife://campus?room=PQ703`，由宿主校驗路由及課室代碼後打開場景，無法辨認則提供 Room Finder。此為待註冊的深層連結規格。主機可透過功能開關撤下入口。 / Both hosts can load one campus HTTPS origin in WKWebView on iOS or Android WebView. The host passes language, light or dark theme and an optional room code. We propose registering `polyulife://campus?room=PQ703`. The host validates the route and code, opens the scene and offers Room Finder for an unrecognised room. ITS would register the scheme and retain a feature switch to withdraw the entry point.

前端使用原生 ES Modules 及隨包的 Vue、Three.js，無需外部 CDN 或遠端圖磚。以目前檔案逐一作 gzip -9 量度，六個 3D 場景程式約 78 KiB，校園 JSON 約 32 KiB，Three.js 約 185 KiB，Vue 約 66 KiB。四項合計約 361 KiB，介面、圖片及宿主程式另計。建議預載公開素材並按版本更新，離線沿用已快取地圖，主題跟隨手機。裝置不支援 WebGL 時顯示中英文字導覽及現有校園地圖。 / Native ES modules and vendored Vue and Three.js remove runtime CDN and tile-service dependencies. Measured with gzip -9 per file, six scene modules total about 78 KiB, campus JSON 32 KiB, Three.js 185 KiB and Vue 66 KiB. Together these assets are about 361 KiB, excluding UI, images and native host code. Versioned public assets can be prefetched for offline use. The view follows the device theme. A bilingual text guide and the existing map provide a fallback on devices without WebGL. [場景源碼 / Scene source](https://github.com/clpBlog/polyflow/blob/main/web/src/campus/campusScene.js) · [地圖資料 / Map data](https://github.com/clpBlog/polyflow/blob/main/web/assets/polyu-campus.json) · [現有快取實作 / Existing cache implementation](https://github.com/clpBlog/polyflow/blob/main/web/sw.js)

### 方案 B｜先推出迎新導覽 / Option B · University-owned orientation module

將 **3D Campus & Donor Heritage Tour** 獨立交付為可嵌入的校園組件。學生事務處負責迎新路線與雙語內容，校園部門確認入口與無障礙資訊，校友與發展單位覆核命名及相片權利。ITS 掌握版本發佈與停用權。首批四站連同離線地圖可獨立上線，之後逐步擴充至 24+ 棟。學術工作台另設開關，待教務、Canvas 管理員及資料負責人逐項批准才接入個人資料。 / Package **3D Campus & Donor Heritage Tour** as a separately embeddable component. Student Affairs curates orientation routes and bilingual text, facilities staff verify entrances and accessible routes, and alumni or development staff clear naming stories and image rights. ITS controls release and withdrawal. Four initial stops and the offline map can launch together, with editorial coverage growing to 24+ named buildings. A separately enabled academic workspace can follow each data owner’s approval. [校園官方平面圖 / Official campus map](https://www.polyu.edu.hk/cdo/useful-information/campus-map/)

## 四｜試點時程與申請函 · Phased pilot roadmap and correspondence

兩周是獲准取得測試入口後的最快內部試點時程。下表各項成效均為建議驗收目標。 / Two weeks is the earliest internal trial after a test entry point becomes available. All measures below are proposed acceptance targets.

| 階段 / Phase | 分工及交付 / Owners and deliverables | 決策依據 / Decision evidence |
| --- | --- | --- |
| **第 1 週 / Week 1** | ITS 提供受控測試入口。團隊接入雙平台 WebView、公開地圖、PQ703 模擬課表及四張校史卡。學生事務處核對內容。 / ITS supplies the test entry point. The team integrates both WebViews, the public map, a fictional PQ703 class and four heritage cards. Student Affairs checks the copy. | iOS 及 Android 均可載入、切換語言和主題。逐一測試 BC201、PQ703、Y302、未知課室及斷網重開。 / Verify launch, both languages and themes, all three sample rooms, an unknown room and offline relaunch on both platforms. |
| **第 2 週 / Week 2** | 學生事務處邀請約 20 位自願參與者。以相同課室題目分組輪換試用現有 Room Finder 與 3D 導覽。ITS 審核網絡、儲存及回退行為。 / Student Affairs invites around 20 volunteers. Counterbalance Room Finder and 3D tasks with equivalent rooms. ITS inspects network traffic, storage and fallback behaviour. | 建議至少 18/20 正確指出目標樓翼，定位中位時間比現行流程縮短 20%。資料檢查須顯示零學生憑證及零校外分析請求。未達標則修訂後重測。 / Aim for at least 18 of 20 correct wing identifications and a 20% shorter median time. Require zero student credentials and zero external analytics requests in the inspection. Revise and retest if targets are missed. |
| **第 3–6 週 / Weeks 3–6** | 通過試點後，由 ITS 與學生事務處選定迎新人群，加入經審核站點。教務處與一個自願科目確認課表欄位、Canvas 測試課程及評分準則。 / After pilot review, ITS and Student Affairs select an orientation cohort and add reviewed stops. Academic Registry and one participating subject confirm timetable fields, a Canvas test course and its rubric. | 校史每張卡有校方出處與圖片使用記錄，登入、撤銷、雙帳戶隔離及唯讀權限測試全部通過，才進入個人化試行。 / Each heritage card has a source and image clearance. Sign-in, revocation, account isolation and read-only tests must pass before a personalised trial. |
| **一學期 / One semester** | 由獲批科目試行截止日、講義自測、倒推成績及無衝突時段。學生團隊提供維護文件、交接培訓及缺陷修正。 / The approved subject pilots deadlines, source-linked quizzes, grade projections and conflict-checked study blocks. The team supplies maintenance notes, handover training and fixes. | 以樣本題核對算分、來源與排程，確認已儲存時段零重疊。期末提交彙總成效與維護工時，由校方決定擴充或停用。 / Verify calculations, citations and zero overlaps in accepted test schedules. Report aggregate outcomes and maintenance hours at term end for a scale-up or withdrawal decision. |

### 可複製申請電郵 / Ready-to-send email templates

**中文郵件**

**主旨　申請 PolyULife 兩星期迎新試點：從課表一按找到 PQ703**

資訊科技處、學務長及學生事務處、知識轉移及創業處各位同事：

我們是 PolyFlow Student Innovation Team。一位新生在課表看到「PQ703」後，往往仍要弄清楚應從哪個核心筒進入。我們的雙語原型讓學生點選下一節課，即可在紅磡校園的 3D 地圖找到蒙民偉樓，並沿導覽認識包玉剛圖書館等建築的命名故事。團隊亦可現場演示，學生如何從作業截止日打開講義、自測並安排溫習時段。

我們申請在 PolyULife 校內測試環境試行兩星期。首階段只用公開地圖、策展素材及模擬課表，毋須登入或讀取真實學生資料。團隊會提交完整源碼及授權清單，並與學生事務處量度新生辨認正確樓翼的成功率及用時。往後若試行個人化服務，將另案申請校方 SSO 及逐項唯讀權限。

隨函附上雙語方案。懇請安排一次二十分鐘展示，並協助委任一位 PolyULife 技術聯絡人及一位迎新內容聯絡人。亦歡迎創業及創新項目同事建議合適的學生創新評審或導師渠道。

多謝考慮。

PolyFlow Student Innovation Team

**English email**

**Subject — Request for a two-week PolyULife orientation pilot: finding PQ703 from the timetable**

Dear Dean of Students and colleagues in Information Technology Services, Student Affairs, and Knowledge Transfer and Entrepreneurship,

A new student who sees “PQ703” on the timetable still has to work out which core to enter. Our bilingual prototype opens a 3D view of the Mong Man Wai Building from that class entry. Students can also explore the story behind Pao Yue-kong Library and other named buildings. We can demonstrate how a student would move from a deadline to a handout, a self-test and a study session.

We request a two-week trial in a PolyULife test environment. The first phase uses public maps, curated exhibits and a fictional timetable, with no sign-in or student records. Our team will provide the full source and licence inventory and work with Student Affairs to measure how accurately and quickly new students locate a wing. Personalised study tools would be the subject of a separate request for University SSO and endpoint-specific read access.

The bilingual proposal is attached. Could we arrange a 20-minute demonstration and identify one PolyULife technical contact and one orientation content lead? We would also welcome a referral to an appropriate student innovation review or mentoring programme.

Kind regards,

PolyFlow Student Innovation Team

**校方公開聯絡渠道 / University contact routes**　[資訊科技處 / ITS](https://www.polyu.edu.hk/its/about-its/contact-us/) · [學生事務處 / Student Affairs](https://www.polyu.edu.hk/en/sao/about-sao/contact-us/) · [知識轉移及創業處 / KTEO](https://www.polyu.edu.hk/kteo/entrepreneurship/)
