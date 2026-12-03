# Peak Distance 安卓

正式 APK 保存手机学习库与使用数据，并提供可调用工具的独立对话。Firefox 网页内的查词、翻译和引用提问由扩展处理。配置连接、使用模型和本机权限的规则见[安卓对话规格](../specs/android-agent-chat.md)，收藏与对话的导出界限见[分类备份](../specs/learning-flows.md#安卓-app-的学习库与导出)。

打开「设置 → Firefox 扩展 → 连接与配对」完成首次连接。复制配对码后，首次认证成功前会保留指引。停止接收保留配对，撤销会使旧配对码失效。安装扩展及首次配对见[安卓 Firefox 安装指南](../firefox/README.md)。在设置中复制配对码后，接收服务仅在本机运行，每次最长两小时，可从通知或设置停止。重新进入「去 Firefox 学习」可再次启动。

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
npx tsx universal/android/tests/agent-provider-check.ts
node universal/android/tests/firefox-receiver-check.mjs
```

### 本次手机安装与验证

2026-12-03 的签名 APK 已在已授权的 2211133C 上覆盖原安装。手机与本地产物的 SHA-256 均为 `2b4f85f12e3d1c7404b680ad110b9abb492b3423b9a9023e623acd189960377d`。冷启动进入学习库，首次安装时间保留。正式界面受控回归验证了引用、取消、单次切换和历史重开；库检查验证了分类恢复、旧库迁移及附件读写。Android 模拟器另验了首次连通和系统录音权限的拒绝路径。

真机用已配置的 OpenAI 发送公开搜索时连接超时。同机独立 HTTPS 检查在 TCP 连接阶段超时。此安装尚缺可用网络上的真实搜索引用及可打断语音通话验收，三家服务商的受控协议检查与真机账号实测分别记录。

### 历史 · 内嵌播放候选包

2026-12-03 的签名包在 Android 14 模拟器上已确认：无续看记录时打开实际 YouTube 游客首页，点「返回学习页」可使用本地导航。在真实搜索结果中选择视频并返回，仍能看到原结果；点 YouTube 图标回到站点首页时也只有一排底栏。

2026-12-02 的本地签名候选包 SHA-256 为 `c5310681965414ced1c675a5c6d7c8106a266192e1e1536cd47fe0f5242c2759`。Android 14 模拟器已验证安装与冷启动、首页、空生词本、服务配置、对话入口、从移动 YouTube 搜索点选非内置视频并返回原结果页。系统分享 Intent 可冷启动同一观看页。另一台 Android 14 模拟器验证了系统文件夹导出、恢复、桌面读取和同签名更新后的数据保留。

最终验收仍缺正常播放环境。所测非内置视频 [How do solar panels work?](https://www.youtube.com/watch?v=xKxrkht7CpY) 的真实播放器返回 `LOGIN_REQUIRED`，时间停在 0 秒，无可读取的字幕轨。同一网络的普通未登录浏览器可独立复现。真实人工／自动字幕随画面、句末暂停、点词收藏再回到原片以及全屏／锁屏播放状态，须在能正常播放 YouTube 的设备上确认。真实 AI 服务商成功答复还需使用者配置自己的 Key。受控回归和模拟服务仅覆盖对应逻辑。
