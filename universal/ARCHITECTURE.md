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
- **宿主服务。** 现有词卡通过扩展 URL 加载发音页，通过扩展消息接收更新。桌面侧栏和 offscreen 翻译也依赖浏览器。安卓和 Windows 需要提供资源地址、消息传递及查询保存入口，安卓可用的常规翻译渠道仍待验证。[宿主配置](../wxt.config.ts) · [查询路由](../lib/lookupService.ts) · [翻译规格](../docs/specs/translation-learning.md)
- **数据归属。** 安卓 App 的私有存储持有学习库；内部数据库或文件的选型仍可调整。服务凭据和调用授权由受信任的宿主管理，YouTube 网页只交换字幕、播放状态与播放动作。
- **整库导出与恢复。** 宿主按桌面学习库格式写出完整文件夹，并可从该文件夹恢复到 App 内的空库。[集合文档](../lib/vault/collectionFormat.ts)、[对话与材料格式](../lib/vault/chatFormat.ts)和[目录读写](../lib/vault/fs.ts)是复用入口。内部存储可独立演进，格式兼容性以[安卓学习库验收场景](specs/learning-flows.md#安卓-app-的学习库与导出)为准。

## 安卓 Firefox 与学习库

Firefox 持有 YouTube 登录态、页面 DOM、播放器时钟和网页选区。移动扩展复用桌面的词卡、断句、字幕翻译、词汇状态和来源模型，适配触摸、全屏、移动站和 X 的页面切换。普通网页只处理用户主动操作的可见内容。APK 持有唯一主库、服务配置和密钥，提供收藏、对话、复习、回源以及原有整库导出恢复；升级保留现有数据。分享视频或从库内回看均交给 Firefox。旧版内嵌浏览与播放仅是历史实现，后续交付不以它为入口。

用户在 APK 发起学习时启动限时本机接收服务并进入 Firefox，系统通知可结束接收。扩展后台与 APK 首次手动配对，此后只通过手机回环地址交换明确的学习操作；不得监听局域网、复制网站 Cookie、交出 AI 密钥或让网页直接调用接收端。Firefox 普通安卓扩展的原生消息支持情况见 [Mozilla 跟踪](https://bugzilla.mozilla.org/show_bug.cgi?id=1632903)。

扩展先持久化收藏意图，使用稳定的操作标识重试。同一操作只应用一次，同词新语境单独保留。APK 确认真正提交到主库后，扩展才把书签切换为已收藏状态；接收不可用或尚未提交时保持待同步状态。恢复连接后自动补送。单条内容遭主库拒绝时单列，可重试，其余条目继续送达。

本机端口在学习结束后会释放。扩展与 APK 使用配对密钥加密请求并认证回执，回执绑定当次请求。APK 主学习界面被系统销毁后结束接收并移除通知，下次从 APK 启动即可恢复。APK 的删除、学习状态、已有收藏在重访或刷新时重新读取。问答由用户显式发送，携带所选上下文，经 APK 使用当前授权配置；离线不会自动补发付费提问。协议实现见[扩展传输](firefox/wire.js)和[安卓接收端](android/app/src/main/java/io/peakdistance/mobile/FirefoxCommandServer.java)。两端的用户场景和验收以[学习规格](specs/learning-flows.md)及[交接](specs/android-v1-handoff.md)为准。

## 浏览器外的阅读窗口

Windows 候选通过全局快捷键触发，优先使用系统辅助功能接口读取选区，必要时临时复制。安卓候选通过系统 `ACTION_PROCESS_TEXT` 接收选词，以可关闭的小窗口显示词卡。扫描页在 OCR 得到文字后接入同一查询流程。是否把现成识字工具集成为一步操作，取决于实际使用频率。[选区和 OCR 候选实现](REUSE.md)
