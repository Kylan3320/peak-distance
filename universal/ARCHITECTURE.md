# 通用化目标架构

[桌面扩展](../docs/ARCHITECTURE.md)和[安卓工程](android/README.md)已有实现。目标是让安卓和 Windows 共用现有学习界面与收藏规则。平台负责取得原文并操作播放器或阅读窗口，安卓 Firefox 与 APK 的联动须按首版规格验收，Windows 宿主尚待实现。

## 平台与学习功能的边界

| 平台入口 | 平台向学习界面提供 | 平台可执行的动作 |
| --- | --- | --- |
| 安卓 Firefox · YouTube | 视频标识、字幕轨道、带时间的原文、播放状态 | 搜索或打开视频，暂停、定位及回放 |
| 安卓 Firefox · 普通网页和 X | 选词、原句、语言、文章或帖子的稳定来源 | 点词、选段、定位原文、收藏及带引用提问 |
| Windows 或安卓系统文字选区 | 用户选中的文字，以及宿主实际提供的原句、标题或文档位置 | 打开词卡、关闭后恢复阅读焦点，有有效位置时跳回来源 |
| Windows 图片取词 | 用户框选区域的识别文字 | 将文字送入词卡，关闭后返回原窗口 |

现有[词条与来源模型](../shared/vocab.ts)区分网页和视频。原生选区需要能表达「只有选词」或「已知出处但缺少位置」。窗口标题可作来源说明，跳回原处需要有效链接、文件位置或视频时间。原文进入 Peak Distance 后，查词、翻译、去重与收藏沿用共同规则。

## 共用界面、宿主服务与存储

- **界面。** [桌面词卡](../shared/lookupPopup.ts)、[字幕工作区](../shared/youtubeWorkspace.ts)、[主题变量](../shared/tokens.css)和[交互图标](../shared/readingIcons.ts)提供基线。安卓 Firefox 在页面上展示学习控件；APK 的 WebView 只加载随包的学习库、对话、设置。Windows 可用系统 WebView2 承载词卡窗口。[Android 本地界面](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content) · [Tauri 的系统 WebView](https://tauri.app/reference/webview-versions/)
- **查词与翻译。** 安卓 Firefox 扩展后台复用桌面的词典、常规翻译、AI 客户端与字幕批译。内容脚本提交原文和用户选择的模式，后台直接访问对应服务。Firefox 无 Chrome offscreen 翻译能力时走共用的常规网络渠道。[Firefox 查询入口](firefox/learning.ts) · [桌面查询路由](../lib/lookupService.ts) · [翻译规则](../docs/specs/translation-learning.md)
- **数据归属。** APK 私有空间持有学习数据及独立的使用数据。Firefox 同步收藏到学习库，已完成的问答归入使用数据。Firefox 的学习偏好、服务商配置、密钥和调用授权由扩展保存。APK 内主动发起的独立对话可继续使用 APK 自己已有的配置。两端密钥各自保存，库导出、配对和普通网页均不能读取另一端的密钥。
- **APK 对话。** 新版由 APK 检查全局访问权限、按当前服务商和模型声明工具，在本机执行学习库查询；服务商负责其支持的托管工具。返回的网页出处、文件、图片和音频要作为对应类型处理。单次操作可选择其他服务商，保存的默认连接独立于当次调用。[对话与授权规格](specs/android-agent-chat.md)
- **分类备份。** 新版分别导出和恢复学习数据、使用数据。0.13 的整库文件夹是旧备份的读取入口。[集合文档](../lib/vault/collectionFormat.ts)、[对话与材料格式](../lib/vault/chatFormat.ts)和[目录读写](../lib/vault/fs.ts)是复用入口。内部存储可独立演进，格式兼容性以[安卓学习库验收场景](specs/learning-flows.md#安卓-app-的学习库与导出)为准。

## 安卓 Firefox 与学习库

Firefox 持有 YouTube 登录态、页面 DOM、播放器时钟和网页选区。用户在视频、文章和 X 中的实时查词、常规翻译、AI 翻译、引用提问均在扩展内完成，即使 APK 从未安装或已被系统冻结，也能取得可用服务的结果。普通网页只处理用户主动操作的可见内容。APK 负责已保存记录的查看、编辑、复习、回源、按类导出与恢复。分享视频或从库内回看均交给 Firefox。

APK 分别记录当前配对码、该码是否已有首次成功连通，以及本次接收服务是否在运行。首次连通须有扩展使用当前有效码通过认证、APK 成功响应的证据。首次配对可复用现有的 [Firefox 配对请求](firefox/background.js)和 [APK 的 `ping` 响应](android/app/src/main/java/io/peakdistance/mobile/FirefoxReceiver.java)。0.13 的 `paired` 仅表示本机保存了配对码；升级保留原码，下一次成功的认证请求可补记连通。连通记录随当前码保存在本机，暂停或会话到期保留，撤销时与配对码一并清除。页面状态见[首次配对与日常接收](specs/learning-flows.md#apk-的首次配对与日常接收)。

从 APK 发起学习时可启动限时接收，系统通知可结束接收。手动配对仅授权扩展通过手机回环地址提交既定的同步操作，包括读取收藏状态和词汇索引、保存词句和知识点、补全已收藏词的释义，以及归档已经完成的问答。实时查询、翻译和生成回答不经过本机端口。接收端不监听局域网，不交换网站 Cookie 或服务商密钥。[Mozilla 安卓原生消息支持情况](https://bugzilla.mozilla.org/show_bug.cgi?id=1632903)

扩展先持久化收藏意图，使用稳定的操作标识重试。同一操作只应用一次，同词新语境单独保留。APK 确认真正提交到主库后，扩展才把书签切换为已收藏状态；接收不可用或尚未提交时保持待同步状态。恢复连接后自动补送。单条内容遭主库拒绝时单列，可重试，其余条目继续送达。

本机端口在学习结束后释放。配对密钥加密请求并认证当次回执。APK 中的删除和学习状态在 Firefox 重访或刷新时重新读取。扩展就地显示回答，保存原文、问题和回答到待同步队列；同步重试只传已有内容，不再请求模型。[扩展传输](firefox/wire.js) · [安卓接收端](android/app/src/main/java/io/peakdistance/mobile/FirefoxCommandServer.java) · [学习场景](specs/learning-flows.md)

## 浏览器外的阅读窗口

Windows 候选通过全局快捷键触发，优先使用系统辅助功能接口读取选区，必要时临时复制。安卓候选通过系统 `ACTION_PROCESS_TEXT` 接收选词，以可关闭的小窗口显示词卡。扫描页在 OCR 得到文字后接入同一查询流程。是否把现成识字工具集成为一步操作，取决于实际使用频率。[选区和 OCR 候选实现](REUSE.md)
