# Peak Distance · 安卓 Firefox

在安卓 Firefox 中看 YouTube、读文章或 X 时，扩展直接查词、翻译和回答问题。支持 Android Firefox 142 及以上。同步收藏和对话时再配对 [Peak Distance APK](../android/README.md)。

## 安装与更新

**长期使用。** 将 Mozilla 签名的 XPI 保存到手机。在 Firefox「设置 → 关于 Firefox」快速点标志五次，返回设置，选择「从文件安装扩展」，安装签名包。更新使用同一扩展 ID。重启 Firefox 后在扩展管理器中核对加载，已有配对可在「手机学习库」查看。自用签名包可从[开发者版本管理页](https://addons.mozilla.org/en-US/developers/addon/868c7a814ab649429e3e/versions)取得。[Mozilla 安装指南](https://extensionworkshop.com/documentation/publish/install-self-distributed/)

**临时调试。** 需要 Node.js、Python 3 和 Android SDK Platform Tools。先在仓库根目录运行 `npm ci`。在手机开启 USB 调试和 Firefox「通过 USB 远程调试」，连接并授权后，从仓库根目录运行 `.\universal\firefox\install-dev.ps1`。可用 `-Adb` 指定 adb 路径、`-Device` 选设备。调试时先保存编辑内容及送出待同步收藏，Firefox 重启后临时安装失效。[Mozilla 调试指南](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)

## 配对和同步

1. 在 APK 的「设置 → Firefox 扩展 → 连接与配对 → 管理配对」复制配对码，允许接收通知。
2. 在 Firefox 的「扩展 → Peak Distance → 设置 → 服务与同步 → 手机学习库」点「配对」，粘贴配对码并连接。
3. 在网页或视频收藏一项，到 APK 查看记录及出处。书签带时钟表示待同步，入库后变为实心。

以后可从 APK 点「去 Firefox 学习」启动接收。离线收藏恢复连通后会补送，也可在 Firefox 的「手机学习库」点「立即同步」。单条被拒绝时，页面书签提示失败原因，点重试会补送原操作。暂停接收、撤销和重连见[配对规则](../specs/learning-flows.md#apk-的首次配对与日常接收)。

## 查译与 AI

常规查词和翻译可直接使用。在字幕列表选择的译源对当前标签页的这支视频生效，刷新后保留，换视频后使用默认译源。需要 AI 时，在「服务与同步 → AI 服务」为 Firefox 单独配置服务商、模型和 Key，并按需选择默认译源或选区翻译模式。启用 AI 功能会向所选服务商发送该次请求所需的材料、问题和对话上下文。[Firefox 扩展数据权限](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)

## 构建与签名

安装项目依赖后，从仓库根目录运行 `node universal/firefox/build.mjs`，输出为 `.output/firefox-android/extension/` 和同目录的未签名 XPI。要制作长期自用包，配置 [AMO 凭据](https://addons.mozilla.org/developers/addon/api/key/)对应的 `WEB_EXT_API_KEY` 和 `WEB_EXT_API_SECRET`，运行 `.\universal\firefox\sign-unlisted.ps1`，签名件输出至 `.output/firefox-android/signed/`。

## 选用检查

按[开发验收](../../docs/DEVELOPMENT.md#开发验收)在仓库根目录选用。

| 改动涉及 | 检查入口 |
| --- | --- |
| 词典、翻译和 AI 请求 | `node universal/firefox/tests/learning-check.mjs` |
| 待同步队列、归档与重试 | `node universal/firefox/tests/outbox.mjs` |
| 文章和 X 的选区与收藏 | `node universal/firefox/tests/content-check.mjs article` |
| 视频字幕、译源和播放 | `node universal/firefox/tests/content-check.mjs video` |
| 扩展设置表单、服务商和配对 | `node universal/firefox/tests/content-check.mjs settings` |
| 页面词汇标记 | `node universal/firefox/tests/marks-check.mjs` |

真实播放器、签名包安装和跨端闭环见[安卓首版准出验收](https://github.com/Kylan3320/peak-distance/issues/20)。
