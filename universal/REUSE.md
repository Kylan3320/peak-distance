# 开源复用清单

以下为已阅读源码或官方资料的候选项。仓库已实际移植的代码及许可保存在[项目来源记录](../docs/REFERENCES.md)。今后采用候选源码时，按[根目录约定](../AGENTS.md)在该记录中补齐上游提交、原文件、本地落点和许可声明。

## 安卓 Firefox 与手机主库

[AnkiConnect Android](https://github.com/KamWithK/AnkiconnectAndroid) 的 Yomitan → Firefox → AnkiDroid 路径可作为本机通信的对照。Peak Distance 的授权、断线补送、数据模型与确认规则由自己的[架构](ARCHITECTURE.md)定义。

## 安卓视频 · DualSub Replay（旧宿主参考）

**核对版本**为 [`e7f250a`](https://github.com/hoangkien1703/dual-sub-replay/tree/e7f250af08d33bdb932cc965b9b3da5ead235fda)，主项目为 [MIT](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/LICENSE)。

| 原文件 | 值得复用或验证的部分 |
| --- | --- |
| [YouTubeWebScripts.kt](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/app/src/main/java/com/kienhoang/dualsubreplay/ui/YouTubeWebScripts.kt) | 在移动网页里请求字幕、读取播放状态、执行暂停与区间回放。脚本依赖上游的请求参数和返回解析，移植需包含两端约定。 |
| [PageFirstCaptionProvider.kt](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/app/src/main/java/com/kienhoang/dualsubreplay/data/PageFirstCaptionProvider.kt) | 上游并行尝试网页字幕与独立获取路径。只移植网页一侧时，能覆盖哪些常看视频仍待确认。 |
| [YouTubeUrlParser.kt](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/app/src/main/java/com/kienhoang/dualsubreplay/data/YouTubeUrlParser.kt) | 可移植的独立逻辑。解析分享链接中的视频标识和起始时间。 |
| [StudyPlayback.kt](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/app/src/main/java/com/kienhoang/dualsubreplay/ui/StudyPlayback.kt) | 参考移动播放命令的延迟、用户拖动和回放处理。学习句的边界及关闭词卡后的播放行为以 Peak Distance 现有规格为准。 |

上游可直接搜索，也能接收官方 App 的分享链接。其现成应用可用作真机播放对照。作者将内嵌 Google 登录列为实验能力，登录可能被拒绝。[该版本使用说明](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/README.md)

## Windows 取词 · Translay

**核对版本**为 [`3ac08c5`](https://github.com/malusry/Translay/tree/3ac08c56a4d38ab2e4e608c1e8e27f4304c2399c)，主项目为 [MIT](https://github.com/malusry/Translay/blob/3ac08c56a4d38ab2e4e608c1e8e27f4304c2399c/LICENSE)。优先取用 Windows UI Automation 的选区读取以及复制回退和恢复逻辑。两个 Rust 模块依赖上游项目内的类型，移植时核对真实阅读软件的返回值，接到 Peak Distance 词卡所需的选区和位置即可。[选区读取](https://github.com/malusry/Translay/blob/3ac08c56a4d38ab2e4e608c1e8e27f4304c2399c/src-tauri/src/selection_service.rs) · [剪贴板处理](https://github.com/malusry/Translay/blob/3ac08c56a4d38ab2e4e608c1e8e27f4304c2399c/src-tauri/src/clipboard_service.rs)

## 安卓选词与 Windows OCR · 使用系统入口

- **安卓选词。** 直接接入系统公开的选区操作即可。Translate You 在清单中注册动作，用对话框接收文本、关闭时返回原 App，可作为行为参考。核对版本为 `d5e54f1`，项目采用 GPL‑3.0。[Android 选区接口](https://developer.android.com/reference/android/content/Intent#ACTION_PROCESS_TEXT) · [入口清单](https://github.com/you-apps/TranslateYou/blob/d5e54f1bb1661899259c26bb6dfa1d86542fc150/app/src/main/AndroidManifest.xml#L49) · [结果窗口](https://github.com/you-apps/TranslateYou/blob/d5e54f1bb1661899259c26bb6dfa1d86542fc150/app/src/main/java/com/bnyro/translate/ui/ShareActivity.kt) · [许可](https://github.com/you-apps/TranslateYou/blob/d5e54f1bb1661899259c26bb6dfa1d86542fc150/LICENSE)
- **Windows OCR。** PowerToys Text Extractor 可以直接使用，框选后识别结果进入剪贴板，识别语言取决于已安装的 OCR 语言包。其结果可作为词卡的文本输入。[微软使用说明](https://learn.microsoft.com/zh-cn/windows/powertoys/text-extractor)
