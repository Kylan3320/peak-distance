# Peak Distance 安卓

当前 0.13 APK 负责接收收藏与已完成的问答、复习、回源、Obsidian 格式导出与恢复。Firefox 里的查词、常规和 AI 翻译、引用提问由扩展直接处理。APK 里已有的服务配置仅用于在 APK 内主动发起的对话。[双端交付与验收](../specs/android-v1-handoff.md) · [数据归属](../ARCHITECTURE.md)

安装扩展及首次配对见[安卓 Firefox 安装指南](../firefox/README.md)。在设置中复制配对码后，接收服务仅在本机运行，每次最长两小时，可从通知或设置停止。重新进入「去 Firefox 学习」可再次启动。

## 下一版对话原型

[对话与权限规格](../specs/android-agent-chat.md)和[分类备份规格](../specs/learning-flows.md#安卓-app-的学习库与导出)描述新版目标。在仓库根目录运行 `node universal/demos/apk/build.mjs --agent`，打开 `.output/apk-agent-demo/index.html` 评审对话、设置与操作反馈。正式交付物是安卓 APK，数据、服务调用和升级行为以规格及真机验收为准。新版使用固定网页和讲义示例，支持选择本机的小型 CSV 或文本文件，生图和语音用样图及转写模拟。接入真实服务后的文件类型、音频延迟和用量需另行验收。

提交 `7555d02` 的 demo 仍复用旧生词本的分类横线，配对由本地模拟状态驱动。这两处以[安卓选中样式](../../docs/DESIGN.md#安卓-apk-的选中与焦点)和[首次连通规格](../specs/learning-flows.md#apk-的首次配对与日常接收)为准。

### 0.13 已交付界面

在仓库根目录运行 `node universal/demos/apk/build.mjs`，打开 `.output/apk-interface-demo/index.html` 对照 0.13 界面。实际安装与验收记录见[0.13 交接](../specs/android-v1-handoff.md)。

## 本地构建

需要 Node.js、JDK 17、Android SDK Platform 35 与 Build Tools 35.0.0。在仓库根目录执行 `npm ci`，令 `ANDROID_HOME` 指向 SDK，然后在本目录执行以下命令。

```powershell
.\gradlew.bat assembleDebug
.\gradlew.bat assembleRelease
.\sign-local.ps1
```

调试包位于 `app/build/outputs/apk/debug/app-debug.apk`。签名后的自用安装包位于 `app/build/outputs/apk/release/PeakDistance.apk`。签名脚本在当前 Windows 用户的 `.android/peak-distance-personal` 目录持有升级所需的签名密钥，签名口令由该 Windows 用户的 DPAPI 保护。调试与发布构建使用不同签名，日常覆盖升级应持续使用同一发布签名。应用私有数据随卸载删除，换机可先导出学习库。

## 实现与验收

在仓库根目录运行以下定向检查。界面测试使用受控输入，库测试检查覆盖升级、来源、导出与桌面读回。原生接收测试使用 `ANDROID_HOME` 与空闲安卓测试设备，可用 `ANDROID_SERIAL` 指定模拟器。Firefox 的实站流程见[交付验收](../specs/android-v1-handoff.md)。

```powershell
node universal/android/tests/watch-check.mjs
node universal/android/tests/library-check.mjs
node universal/android/tests/firefox-receiver-check.mjs
```

### 历史 · 内嵌播放候选包

2026-12-03 的签名包在 Android 14 模拟器上已确认：无续看记录时打开实际 YouTube 游客首页，点「返回学习页」可使用本地导航。在真实搜索结果中选择视频并返回，仍能看到原结果；点 YouTube 图标回到站点首页时也只有一排底栏。

2026-12-02 的本地签名候选包 SHA-256 为 `c5310681965414ced1c675a5c6d7c8106a266192e1e1536cd47fe0f5242c2759`。Android 14 模拟器已验证安装与冷启动、首页、空生词本、服务配置、对话入口、从移动 YouTube 搜索点选非内置视频并返回原结果页。系统分享 Intent 可冷启动同一观看页。另一台 Android 14 模拟器验证了系统文件夹导出、恢复、桌面读取和同签名更新后的数据保留。

最终验收仍缺正常播放环境。所测非内置视频 [How do solar panels work?](https://www.youtube.com/watch?v=xKxrkht7CpY) 的真实播放器返回 `LOGIN_REQUIRED`，时间停在 0 秒，无可读取的字幕轨。同一网络的普通未登录浏览器可独立复现。真实人工／自动字幕随画面、句末暂停、点词收藏再回到原片以及全屏／锁屏播放状态，须在能正常播放 YouTube 的设备上确认。真实 AI 服务商成功答复还需使用者配置自己的 Key。受控回归和模拟服务仅覆盖对应逻辑。
