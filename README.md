# PolyFlow

**把课程、作业、课件、重点邮件和自己的待办放在一张桌面上。**

PolyFlow is a bilingual, self-hosted study planner for Canvas and Microsoft 365. Start the local demo with Node.js, or run a private workspace that you can open on your phone and computer.

## 我该用哪个版本？

| 你想怎么用 | 选哪个项目 | 手机和电脑如何共用数据 |
|---|---|---|
| 在 Windows、macOS 或 Android 上安装应用，不用搭服务器 | [PolyFlow Apps 学生版](https://github.com/clpBlog/PolyFlow-Apps) · [新手教程](https://github.com/clpBlog/PolyFlow-Apps/blob/main/docs/start-here.md) | 数据保存在各自的设备上。手机和电脑连同一私人局域网后，扫码配对即可同步个人日程和待办，也可选择同步课件笔记、自测进度等学习记录。 |
| 自己部署和维护工作台，出门也能用浏览器访问 | **PolyFlow 自部署版（本仓库）** | 手机和电脑登录自己部署的同一个 HTTPS 网址，共用待办、收藏和助手对话等数据。 |

两个项目的数据彼此独立。学生版无需连接本仓库部署的服务。iPhone 用户目前需要在 Mac 上用 Xcode 签名安装学生版，也可以用 Safari 访问自己部署的工作台。

[下载学生版 1.5.0 预发布包](https://github.com/clpBlog/PolyFlow-Apps/releases/tag/v1.5.0)，可离线体验「红磡漫游」，也可在本机管理助手的学习记忆。学生版目前适配理大 Canvas。iPhone 提供 Xcode 工程，尚未真机验证。

**Android 请保留旧版。** 新测试包以 PolyFlow Preview 独立安装，旧版数据不会自动迁移。请先[备份重要记录](https://github.com/clpBlog/PolyFlow-Apps/blob/v1.5.0/docs/start-here.md#卸载或换机前怎么备份)。

**懂代码、愿意维护服务器的同学，建议优先使用本仓库的私服版。** 两端可访问同一份工作台，请定期备份服务器并检查能否恢复。

> [!WARNING]
> **卸载学生版、清除应用数据或换机前，请先备份。** 学生版没有云端备份。手机删除应用或清除数据后，只存在这台设备上的笔记、日程、待办和作答可能永久丢失。重新登录学校账号无法找回这些个人记录。电脑卸载后可能仍留有数据，不能依赖它来恢复。**局域网同步不能代替备份。**
>
> [卸载或换机前怎么备份](https://github.com/clpBlog/PolyFlow-Apps/blob/main/docs/start-here.md#卸载或换机前怎么备份)

## 红磡漫游

[直接试玩 3D 校园](https://qinggangbao.com/campus/) · [游戏源码和发布方法](campus-game/README.md) · [校园影集](showcase-site/README.md)

点「漫步」进入草坪，再点「点击开始」就能自由行走。从「航行」登上 HH-01 直升机，可以选择「观光起飞」前往唯港荟，或选择「手动驾驶」自由飞行。点「看仪表」可查看实时航向、速度和高度。还可以用无人机拍摄校园。游戏可以独立运行，无需登录或配置 AI 服务。

要在本机试玩，请在仓库根目录运行 `python3 tools/campus_game.py`，然后用支持 WebGL 的浏览器打开 <http://127.0.0.1:4191/>。私服版可以[在工作台内添加游戏入口](deploy/systemd/README.md#私人工作台中的红磡漫游)。

## 认识 PolyFlow

**PolyFlow 第二版演示 · 49 秒**

https://github.com/user-attachments/assets/03d1073f-b4f1-418a-b605-d0b2ea93d9f5

[下载第二版视频（720p MP4，9.3 MB）](https://github.com/clpBlog/polyflow/raw/main/docs/polyflow-intro-720p.mp4) · [查看视频文件](docs/polyflow-intro-720p.mp4)

[![红磡漫游中的理大校园全景，底部可切换漫步、直升机航行和无人机](screenshots/polyu-campus-tour.jpg)](https://qinggangbao.com/campus/)

校园地图数据 © [OpenStreetMap 贡献者](https://www.openstreetmap.org/copyright)。工作台截图使用示例数据，AI 回复为模拟内容。

![今日概览中的下节课位置、待办作业、课程资料、学习提醒和考试倒数](screenshots/polyflow-desktop.png)

## 桌面测试版 · Windows 和 Mac

如果你拿到了 PolyFlow 桌面测试包，电脑上无需安装 Node.js、Python 或 Docker。桌面版沿用私人工作台界面，由你的电脑直接连接[理大 Canvas](https://canvas.polyu.edu.hk/)，无需注册 PolyFlow 账号。请使用自己的电脑账户。

1. Windows x64 用户双击文件名以 `Setup.exe` 结尾的安装包，按提示完成安装，从桌面或开始菜单打开 PolyFlow Desktop。如果使用 ZIP 便携包，请先「全部解压缩」，再双击文件夹内的 `PolyFlow.exe`。
2. Mac 用户在「关于本机」查看芯片，M 系列选 Apple Silicon，Intel 选 Intel。打开 DMG，把 PolyFlow 拖到「应用程序」，再从「应用程序」打开。使用 ZIP 时，先解压再打开 `PolyFlow.app`。
3. 在「连接与设置」的「理大 Canvas」卡片中填入 NetID 和密码，点「登录并同步」。PolyFlow 会在本机将账号和密码填入 `https://adfs.polyu.edu.hk` 的登录表单并提交一次。首次登录默认「不保存」，不用配置任何服务。想在个人电脑上记住账号和密码，可以直接选「本机明文保存」或「系统加密保存」。明文保存不依赖钥匙串，能读取本机文件或备份的人和程序都能看到密码。只有登录成功后才保存。系统加密不可用时仍可登录，不会自动改用明文。点「忘记账号密码」或断开 Canvas 可移除保存的信息。你也可以点「使用学校页面」，直接在学校表单中登录。
4. 如果登录失败或需要二次验证，卡片会显示学校页面。请核对顶部域名，按学校提示继续。验证成功后，表单会收起，课程、作业和课件链接会自动同步。你也可以跳过登录，先用待办、日程和专注计时。

**学校 Outlook 邮箱。** 在「邮件轻读」点「连接学校 Outlook」，核对顶部域名，在微软或理大页面完成验证。[理大学生使用 PolyU Connect 登录账号](https://www.polyu.edu.hk/its/students/it-services-for-new-students/?sc_lang=en)。邮箱独立登录，不使用已保存的 Canvas 密码。学校如不允许应用内登录，仍可手动粘贴邮件。

- 「扫描邮件预览」从当前列表位置开始，可选最多 30、100 或 200 条，不自动打开邮件。要读正文，点「打开 Outlook」并选中一封，返回后点「读取当前正文」。打开原邮件可能标为已读。附件和折叠内容不在采集范围内。
- 「读取重点邮件」检查当前列表的前 100 条预览，只保留能识别到旗标或高重要性的邮件。网页布局可能变化，找不到时可先在 Outlook 筛选「已标记」。
- 采集的内容存放在本机，不会自动交给 DeepSeek。断开邮箱会清除重点邮件快照。「邮件轻读」资料仍保留在电脑账户中，切换邮箱前请按需备份并清空。

桌面测试包尚未经过开发者签名和公证。若系统阻止打开，请等候正式签名版本，无需关闭系统保护。下载源码的 ZIP 不含桌面程序。

**同步与隐私。** 本版预设理大。学校如不允许在应用内登录，可以在「连接与设置」订阅 Canvas 日历，仅同步截止日期和课程活动。点击课件会打开应用内阅读器。本机直接读取当前 Canvas 账号有权查看的文件，支持 PDF 原页、Word（.docx）和 PPT（.pptx）文字及课程页面。首次读取需要登录，已缓存的资料可离线查看。外部资源和超过 35 MB 的文件可手动打开原链接。课件缓存和笔记按学校账号区分，保存在当前电脑账户下，断开连接不会删除这些文件。成绩在算分页手动同步。DeepSeek 可选，使用个人密钥并由个人承担费用。开启后会自动向 DeepSeek 发送课程、作业、课件和待办标题作翻译。主动使用邮件摘要、翻译、问答或课件自测时，相关内容也会发送。

桌面版使用本机 JSON 文件和课件缓存，无需安装 MySQL。Canvas 登录信息单独存放在应用用户目录的 `polyu-signin.json`，不会随工作台同步或导出。卸载应用会保留工作台和已保存的密码。要删除密码，请先在应用内点「忘记账号密码」。此操作不会删除已有的系统备份。学校登录状态只在本次运行期间有效。退出后仍可看已同步的记录，下次更新需重新登录。工作台不会同步到手机或项目作者的服务器。课程、算分表和待办等记录保存在当前电脑账户内，断开学校账号会移除课程快照，仍会保留算分表、待办和单独订阅的日历。个人密钥和订阅凭据使用系统加密存储保护。请勿与他人共用同一电脑账户。

<details>
<summary>维护者如何构建和分发桌面版</summary>

在 Mac 上执行 `python3 desktop/build.py` 生成三个 ZIP 包及校验值。加上 `--dmg` 可同时生成 Mac 安装映像。要为 Windows 用户生成安装程序，维护者需安装 NSIS 3，并在生成 ZIP 后运行 `python3 desktop/windows-installer.py dist/PolyFlow-1.0.9-Windows-x64.zip`，将文件名中的版本号换成实际版本。只构建 Windows x64 时也可以执行 `python3 desktop/build.py --target win32-x64`。脚本校验固定版本的 Electron 和 PDF.js 运行包，只复制应用文件。输出位于 `dist/`。桌面工作台通过应用内部协议运行，不监听 HTTP 端口，也不加载 `.env.local`。

Outlook 网页版免配置。要额外提供 Microsoft Graph 连接，需要发布者[注册 Microsoft Entra 桌面应用](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions)，选择移动和桌面应用，登记 `http://localhost` 回调并申请委托权限 `Mail.Read` 和 `offline_access`。把公开的应用 ID 填入 `desktop/main.mjs` 的 `outlookClientId` 后重新打包。不要填写客户端密钥。授权期间会临时监听本机回环地址。学校可能要求管理员批准。当前只读取重点邮件和预览。

公开分发前，请在 Windows 和 Mac 上用获准的学校账号验证登录、二次验证、同步及退出。完成 [Mac 开发者签名和公证](https://developer.apple.com/developer-id/) 及 Windows 代码签名后，重新生成 ZIP 和校验值，将它们作为 [GitHub Release 附件](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) 分发。不要上传工作区或用户资料目录。

</details>

## 从源码试用

需要 Node.js 20 或以上。Vue 已随仓库提供，默认启动直接使用本机回环地址。

```sh
git clone https://github.com/clpBlog/polyflow.git
cd polyflow
node server.mjs
```

打开 <http://127.0.0.1:4173>，先用演示数据体验「今日概览」，再点一条作业看详情。在下一次启动时使用 `DEEPSEEK_MOCK=1 node server.mjs`，还可以用模拟回答体验来源跳转和「加入待办」。macOS 用户也可双击 `启动 PolyFlow.command`。

要连接自己的学校，首次运行 `(umask 077 && cp -n .env.example .env.local)`。填写 `CANVAS_BASE_URL`，例如学校 Canvas 的实际 HTTPS 根地址，然后重启 Node 服务。在同一文件中可以修改应用名称 `APP_NAME` 和学校名称 `APP_INSTITUTION`。需要真实翻译或问答时，填写 `DEEPSEEK_API_KEY` 并关闭模拟模式。[环境变量模板](.env.example)

## 在工作台可以做什么

| | |
|---|---|
| **实时 3D 理大校园与四季天气**　基于 OpenStreetMap 真实轮廓与高度数据及 Three.js 构建红磡校园 3D 沙盘，精细还原赛马会创新楼（V 座）流线百叶与李嘉诚楼（M 座）玻璃幕墙；按红磡经纬度实时解算太阳光影，支持春夏秋冬、昼夜及冬雪/夏雨闪电天气切换，内置 10 站校园导览、全屏缩放探索，并自动识别日程课室编号（如 `PQ703`、`Y302`）在楼顶亮起下节课定位红标。 | **全局问问助手**　从任意页面按 `⌘J` 或 `Ctrl+J`，例如问「这门课有哪些讲义，这周要交什么？」或「帮我定制今天几点到几点的学习日程」。可选全部工作台、当前页面优先、学习或生活范围。回答会引用已有记录并避开已有日程冲突，生成的时间段可自由勾选加入日历，待办可一键加入清单。 |
| **工作台内课件精读、AI 自测与科目算分**　服务端 Python 直连解析并缓存 PDF、Word（`.docx`）、PPT（`.pptx`）与课程页面，支持一键生成考前自测闪卡（Quiz Me）与跨端随手笔记；内置各科真实出分同步、目标倒推与 PolyU 4.3 / 通用 4.0 学期 GPA 计算。 | **邮件轻读与沉浸式专注**　将邮件按「需要处理 / 值得关注 / 可略过」整理成简报，支持全文翻译与连续追问；顶栏内置 25/45 分钟番茄专注胶囊、科目学时统计、关键考试倒数看板、`.ics` 手机锁屏闹钟导出以及 `⌘K` 快捷动作中心。 |

| 红磡漫游 · 直升机夜航 | 问问工作台助手（`⌘J`） |
|---|---|
| ![从 HH-01 驾驶舱看夜色中的赛马会创新楼与实时仪表](screenshots/polyu-campus-night-flight.jpg) | ![问问助手根据已有日程安排复习计划](screenshots/polyflow-copilot-v2.png) |
| **课件精读与 AI 自动出题** | **成绩同步与学期 GPA 自动算分** |
| ![第 7 讲课件的自测题与答案解析](screenshots/polyflow-reader-quiz.png) | ![成绩与学分页面展示学期 GPA、课程学分和目标等级](screenshots/polyflow-grades-gpa.png) |
| **邮件轻读工作台** | **手机端 PWA** |
| ![邮件轻读中的重点邮件、三点简报和原文](screenshots/polyflow-mail-reader.png) | <img src="screenshots/polyflow-mobile.png" alt="手机首页中的雪景校园、下节课位置与底部导航" width="240"> |

[查看英文界面截图](screenshots/polyflow-inbox.png)

## 让助手接着上次的进度帮你复习

1. **保存学习记忆。** 按 `⌘J` 或 `Ctrl+J` 打开助手，输入「记住，我每次复习 25 分钟，先练错题」，或在自己发过的消息下点「记住这条」。选择学习目标、学习偏好或笔记，可关联一门课，确认后才保存。无需配置 DeepSeek 也能在「学习记忆」中新增、编辑和删除。
2. **选择提问时可用的内容。** 每条记忆默认不分享。需要个性化建议时，勾选「允许发给 DeepSeek」。课件笔记和错题有单独的共享开关，默认也关闭。提问前可取消「提问时参考已授权的学习记忆」。「待办、日程与邮件」范围不读取学习记忆。
3. **接着上次的练习提问。** 本地演示中，打开「课程资料」里的《第 8 讲：集成学习》，点「示例自测」可离线练习。配置好 DeepSeek 后，助手会按问题和课程选取相关的已授权记录。试着问「DS203 今晚只有 25 分钟，先复习什么？」

**自测进度。** 每份课件的中英文题组分开保存。每种语言只保留当前题组和每题最近一次作答。重练会更新结果，「清空作答」保留题目，换新题会替换原题组并清空作答。

**从作业找到课件。** 作业详情的「关联课件」优先列出同一课程中作业原文引用的资料。按作业内容与课件标题共同关键词推荐的资料会标为「建议阅读」，具体考查范围请核对老师的说明。

**在首页查看提醒。** 「今日概览」的「学习提醒」最多显示两条，可点回作业、课件或错题。开启「截止提醒」后，工作台会根据已同步的记录提示临近截止事项，并在有上次记录可比较时提示日期变动。错题提醒独立显示。提醒仅在工作台内展示，无需向模型分享学习记录。

私服版将记忆、课件笔记与自测进度保存在自己的服务器上，桌面版保存在本机。删除记忆或关闭共享后，旧对话里的文字仍会保留。可在助手中另行「清空对话」，这不会删除单独保存的学习记忆。[数据存储与模型请求说明](SECURITY.md)

## 选择数据来源

所有学校连接都只读。先选择可用的来源，再到「连接与设置」完成连接。学校要求重新验证时，在学校或微软的官方登录页面完成验证。

| 来源 | 适合的情形 | 可以同步 |
|---|---|---|
| 本机浏览器会话 | 电脑装有 Chrome，可在学校登录页面完成验证 | Canvas 课程、作业、提交状态、模块资料；Outlook 网页收件箱、重点邮件与日历 |
| Canvas API Token 或学校 OAuth | 学校允许个人令牌，或管理员已签发 API Developer Key | 课程、作业、提交状态与模块课件 |
| Canvas Calendar Feed | Canvas 日历提供私人订阅地址 | 截止日期与课程活动；作业要求和文件仍需其他来源 |
| Microsoft Graph | 学校允许委托授权 | 收件箱中旗标或高重要性的邮件 |
| macOS 邮件与日历 | 已在 Apple 邮件或支持 AppleScript 的旧版 Outlook 中收信 | 本机邮件和重点标记，EventKit 提供日历日程 |
| 私人服务器 Chrome | 准备常开的 Ubuntu 主机，在服务器的私人窗口登录学校 | Canvas 作业及可见模块课件、自动筛选的 Outlook 旗标与高重要性邮件，以及邮件轻读的扫描与正文读取 |
| Python 学校账号直连 | 在「连接与设置」或课件阅读弹窗填写统一认证账号（AES-256-GCM 本地加密保存） | 会话过期时由服务端 Python 自动完成 SAML / ADFS 重登并直连拉取解析 PDF、Word、PPT 课件 |

本机浏览器桥接另需 Python 3 和 Chrome。运行以下命令，重启工作台后在「连接与设置」选择浏览器登录。macOS 系统邮件连接独立使用系统工具，首次读取需要授予自动化或日历权限。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r bridge/requirements.txt
```

在服务器设置学校授权时，Canvas 应用使用回调路径 `/api/integrations/canvas/oauth/callback`，Microsoft Entra 使用 Web 回调路径 `/api/integrations/outlook/graph/callback`，两者均接在自己的完整 HTTPS 来源之后。Graph 申请委托读取权限 `Mail.Read` 及续期权限 `offline_access`。如果使用私人日历订阅，只将 Calendar Feed 交给自己的工作台。[授权与连接细节](docs/ARCHITECTURE.md)

## 在手机和电脑间共用

私人服务器为一位使用者提供双语登录页。两端登录相同网址即可共用待办、完成标记、收藏、语言偏好和助手对话。网页打开或重新获得焦点时会刷新相关状态，重新打开助手会载入已保存的对话。在「连接与设置」输入当前密码即可修改工作台账号或密码。手机可以将 HTTPS 页面添加到主屏幕。

**Docker Compose** 适合使用 Token、OAuth、订阅或接收本机推送。准备解析到自己的域名和 HTTPS 证书，以下示例使用 `planner.example.com`。

1. 首次在仓库根目录执行 `(umask 077 && cp -n .env.example .env)`。
2. 编辑 `.env`，将 `POLYFLOW_PUBLIC_ORIGIN` 设为 `https://planner.example.com`，填写至少 16 个字符的初始 `POLYFLOW_OWNER_PASSWORD`。默认账号为 `polyflow`。将示例域名替换为自己的地址，按需填写学校域名和集成凭据。
3. 启动服务并检查本机健康状态。

   ```sh
   docker compose up -d --build
   docker compose ps
   curl -fsS http://127.0.0.1:4173/healthz
   ```

4. 把 HTTPS 站点反向代理到 `127.0.0.1:4173`。使用 Nginx 时，复制仓库的站点示例，替换域名和已有证书路径，运行 `nginx -t` 后重载。浏览器打开自己的 HTTPS 地址并登录。持久化数据在 Compose 命名卷 `polyflow-data` 的 `/app/.data`。备份整个卷并妥善保管配置。[Nginx 站点示例](deploy/systemd/polyflow.nginx.example)

**Ubuntu 与 systemd** 提供独立服务账号、版本目录、Nginx 配置，以及可选的服务器 Chrome / noVNC 私人桌面。远程浏览器与工作台使用不同的系统账号，首次登录由使用者在私人桌面上完成。[Ubuntu 安装、浏览器配置与更新指南](deploy/systemd/README.md)

如果主要在 Mac 同步，可在两台机器配置相同的独立 `POLYFLOW_SYNC_KEY`，仅在 Mac 设置 `POLYFLOW_REMOTE_URL` 为工作台 HTTPS 来源。私服收到经过校验的课程或重点邮件快照后，两端即可查看。可按自己的使用方式单独启用一种来源。[数据与凭据的保存方式](SECURITY.md)

## 开发与许可

从仓库根目录运行以下检查。测试使用临时数据和模拟服务，打包工具会在临时目录解包并实际启动私人服务器，核对健康检查、未登录访问和 Vue 静态资源。

```sh
npm run check && npm test
python3 deploy/systemd/package_browser.py
```

项目代码使用 MIT 许可证。第三方组件保留自己的版权说明。[许可证](LICENSE) · [贡献指南](CONTRIBUTING.md) · [架构](docs/ARCHITECTURE.md) · [安全政策](SECURITY.md)
