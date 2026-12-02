# 通用化目标架构

[桌面扩展](../docs/ARCHITECTURE.md)和[安卓工程](android/README.md)已有实现。目标是让安卓和 Windows 共用现有学习界面与收藏规则。平台负责取得原文并操作播放器或阅读窗口，安卓的真实播放覆盖仍在整机验收，Windows 宿主尚待实现。

## 平台与学习功能的边界

| 平台入口 | 平台向学习界面提供 | 平台可执行的动作 |
| --- | --- | --- |
| 安卓 YouTube | 视频标识、字幕轨道、带时间的原文、播放状态 | 搜索或打开视频，暂停、定位及回放 |
| Windows 或安卓文字选区 | 用户选中的文字，以及宿主实际提供的原句、标题或文档位置 | 打开词卡、关闭后恢复阅读焦点，有有效位置时跳回来源 |
| Windows 图片取词 | 用户框选区域的识别文字 | 将文字送入词卡，关闭后返回原窗口 |

现有[词条与来源模型](../shared/vocab.ts)区分网页和视频。原生选区需要能表达「只有选词」或「已知出处但缺少位置」。窗口标题可作来源说明，跳回原处需要有效链接、文件位置或视频时间。原文进入 Peak Distance 后，查词、翻译、去重与收藏沿用共同规则。

## 共用界面、宿主服务与存储

- **界面。** 可复用[词卡](../shared/lookupPopup.ts)、[字幕工作区](../shared/youtubeWorkspace.ts)、[主题变量](../shared/tokens.css)和[交互图标](../shared/readingIcons.ts)。安卓可用系统 WebView 加载应用内的学习界面，Windows 可用系统 WebView2 承载词卡窗口。[Android 本地界面](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content) · [Tauri 的系统 WebView](https://tauri.app/reference/webview-versions/)
- **宿主服务。** 现有词卡通过扩展 URL 加载发音页，通过扩展消息接收更新。桌面侧栏和 offscreen 翻译也依赖浏览器。安卓和 Windows 需要提供资源地址、消息传递及查询保存入口，安卓可用的常规翻译渠道仍待验证。[宿主配置](../wxt.config.ts) · [查询路由](../lib/lookupService.ts) · [翻译规格](../docs/specs/translation-learning.md)
- **数据归属。** 安卓 App 的私有存储持有学习库；内部数据库或文件的选型仍可调整。服务凭据和调用授权由受信任的宿主管理，YouTube 网页只交换字幕、播放状态与播放动作。
- **整库导出与恢复。** 宿主按桌面学习库格式写出完整文件夹，并可从该文件夹恢复到 App 内的空库。[集合文档](../lib/vault/collectionFormat.ts)、[对话与材料格式](../lib/vault/chatFormat.ts)和[目录读写](../lib/vault/fs.ts)是复用入口。内部存储可独立演进，格式兼容性以[安卓学习库验收场景](specs/learning-flows.md#安卓-app-的学习库与导出)为准。

## 安卓视频

安卓工程用本地 WebView 加载随包学习界面，并将移动 YouTube 搜索和播放器放在无私有桥的独立 WebView。应用内搜索和系统分享进入同一个视频页面，学习界面读取当前播放器的时间并向它发送暂停、跳转等动作。外部网页无权读写学习库或 AI 凭据。首版由受限的移动 YouTube 网页显示真实搜索结果。宿主识别用户选中的常规视频，交给定稿观看页；保留结果页的查询与位置供返回。全屏仍由学习宿主安排可点击字幕和播放器，复用同一个播放时钟。内嵌登录受限时，用户仍可在官方 App 的首页和订阅选片。[上游移动端实现](REUSE.md)

**搜索备选 2B，暂不执行。** 如果使用 2A 后认为结果体验不理想，可再决定是否使用官方搜索接口，由 Peak Distance 绘制结果列表，并搜索本机已有字幕。当前不接 Data API、不要求搜索 Key、不做双方案开关。切换只涉及搜索与选片，交给观看页的视频标识和起点沿用同一约定。[YouTube 搜索接口](https://developers.google.com/youtube/data/reference/rest/v3/search/list)

[桌面字幕入口](../entrypoints/youtube-inject.content.ts)匹配 `www.youtube.com`。移动端候选负责取得字幕、报告时间、执行暂停或跳转。Peak Distance 根据源字幕块和学习句决定何时暂停、跳到哪里，由一套规则控制播放器。[字幕边界与导航规则](../docs/specs/youtube-subtitles.md#逐句暂停与导航)

官方嵌入播放器支持暂停和跳转，但公开字幕选项不足以取得整轨原文。YouTube Data API 下载字幕要求拥有编辑该视频的权限。如果常看视频在 WebView 中普遍取不到字幕或对时不准，再评估安卓 Firefox 扩展。后者可利用浏览器登录环境，仍需适配移动网页和扩展接口。[播放器接口](https://developers.google.com/youtube/iframe_api_reference) · [字幕下载权限](https://developers.google.com/youtube/data/reference/rest/v3/captions/download) · [Firefox 安卓扩展](https://support.mozilla.org/en-US/kb/find-and-install-add-ons-firefox-android)

## 浏览器外的阅读窗口

Windows 候选通过全局快捷键触发，优先使用系统辅助功能接口读取选区，必要时临时复制。安卓候选通过系统 `ACTION_PROCESS_TEXT` 接收选词，以可关闭的小窗口显示词卡。扫描页在 OCR 得到文字后接入同一查询流程。是否把现成识字工具集成为一步操作，取决于实际使用频率。[选区和 OCR 候选实现](REUSE.md)
