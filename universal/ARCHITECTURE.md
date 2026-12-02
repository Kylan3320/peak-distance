# 通用化架构

当前可运行的实现是[桌面浏览器扩展](../docs/ARCHITECTURE.md)。本页描述目标架构。已确定沿用插件的学习体验。安卓播放器、Windows 取词方式和本机存储的具体接法要由原型验证。

## 内容如何进入词卡

| 平台负责取得什么 | 交给 Peak Distance 做什么 | 平台负责怎样返回 |
| --- | --- | --- |
| 安卓视频提供视频标识、轨道、带时间的字幕和播放状态 | 按现有规则形成学习句、显示双语、点词查义，将词条连同当前原句和时间保存 | 根据字幕位置暂停、跳转或回放 |
| Windows 或安卓阅读软件提供用户选中的文字，部分软件还提供附近原句或文档位置 | 词走查词流程，句段走翻译流程，沿用已有的收藏和复习语义 | 关闭词卡回到原阅读位置。再次打开来源取决于是否取得有效定位 |
| Windows OCR 提供框选区域的识别文字 | 允许核对原文，再送入同一查询与收藏流程 | 关闭后回原窗口 |

现有[词条与来源模型](../shared/vocab.ts)区分网页和视频。新增第三种来源时应能表达「只收到选词」。窗口标题可帮助回忆出处，只有实际取得的链接、文件位置或视频时间才用于跳回。视频已有的轨道身份、原句和去重规则可以复用。

## 学习界面与本机能力

- **优先复用现有 UI 源码。** [词卡](../shared/lookupPopup.ts)、[字幕工作区](../shared/youtubeWorkspace.ts)、[主题变量](../shared/tokens.css)和[交互图标](../shared/readingIcons.ts)已有实现。安卓应用可用系统 WebView 加载打包在应用内的这套界面。Windows 词卡可由使用系统 WebView2 的轻量窗口承载。手机适配首先处理触控、窄屏与系统返回。参考 [Android 加载本地界面](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)和 [Tauri 的系统 WebView](https://tauri.app/reference/webview-versions/)。
- **先接通一张词卡。** 词卡目前依赖扩展 URL 加载发音页，也通过扩展消息接收更新。保留现有显示与收藏逻辑，在实际调用处接入宿主提供的资源、查询和保存操作。浏览器侧栏、后台消息和 offscreen 翻译能力由桌面扩展提供。安卓翻译先验证现有常规渠道。详见[宿主配置](../wxt.config.ts)、[查询路由](../lib/lookupService.ts)和[翻译规格](../docs/specs/translation-learning.md)。
- **学习数据由 Peak Distance 持有。** 原型先验证本机保存、重开恢复、按来源回看。现有[学习库规范](../docs/specs/vault-collections-sync.md)描述同一电脑的目录共享。手机收藏如何到电脑复习仍待选择。手动传递或自动同步对存储和冲突处理有不同要求。学习界面在应用自有页面读写收藏与设置，YouTube 页面只提供字幕和播放信息、接收播放动作。服务凭据与调用授权留在受信任的应用环境。

## 安卓视频

优先验证 Android WebView 中的移动版 YouTube。直接搜索和接收分享最终进入同一个视频页面。带起始时间的链接可请求定位，无时间参数时按普通视频打开。这样可以借用 YouTube 自己的播放界面，并把双语字幕和学习操作放在视频下方。进入全屏时，字幕能否跟随播放器需要单独验证。

当前[桌面字幕入口](../entrypoints/youtube-inject.content.ts)匹配 `www.youtube.com`。安卓首选从 [DualSub Replay](REUSE.md)取移动页面的字幕接入与播放控制，沿用 Peak Distance 对源块、学习句和收藏的解释。上游负责取得字幕、报告时间并执行跳转，暂停和重播的目标由同一套学习规则决定，避免两个计时器分别控制播放器。桌面规则中，逐句暂停跟随源字幕块末，上一句／下一句按学习句导航，共用源块时可跳到同一块首。见[逐句暂停与导航](../docs/specs/youtube-subtitles.md#逐句暂停与导航)。

**选型依据。** 官方嵌入播放器可以暂停或跳转，公开的字幕选项不足以读取整条带时间的原文。YouTube Data API 下载字幕还要求拥有编辑该视频的权限。移动网页方案能否覆盖常看视频，以真机结果决定。若内嵌网页成为主要阻碍，再评估安卓 Firefox 中的移动扩展。它能利用浏览器登录环境，但仍需适配移动页面与扩展能力。[播放器文档](https://developers.google.com/youtube/iframe_api_reference) · [字幕下载权限](https://developers.google.com/youtube/data/reference/rest/v3/captions/download) · [Firefox 安卓扩展](https://support.mozilla.org/en-US/kb/find-and-install-add-ons-firefox-android)

## 浏览器外的文章

Windows 候选实现由全局快捷键触发，优先通过系统辅助功能接口读当前选区，必要时借用一次复制。检测到剪贴板已被用户更新时应保留新内容。安卓入口通过系统 `ACTION_PROCESS_TEXT` 接收选区，用可关闭的小窗口承载同一词卡。宿主仅提供一个词时也能查词，无法定位来源时仍能回看已保存内容。扫描页在识别出文字后接入这条流程。外部实现与适用边界见[开源复用清单](REUSE.md)。
