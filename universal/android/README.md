# Peak Distance 安卓

正式 APK 保存手机学习库与使用数据，并提供可调用工具的独立对话。Firefox 网页内的查词、翻译和引用提问由扩展处理。配置连接、使用模型和本机权限的规则见[安卓对话规格](../specs/android-agent-chat.md)，收藏与对话的导出界限见[分类备份](../specs/learning-flows.md#安卓-app-的学习库与导出)。

打开「设置 → Firefox 扩展 → 连接与配对 → 管理配对」完成首次连接。复制配对码后，首次认证成功前会保留指引。停止接收保留配对，撤销会使旧配对码失效。安装扩展及首次配对见[安卓 Firefox 安装指南](../firefox/README.md)。在设置中复制配对码后，接收服务仅在本机运行，每次最长两小时，可从通知或设置停止。重新进入「去 Firefox 学习」可再次启动。

## 下一版对话原型

在仓库根目录运行 `node universal/demos/apk/build.mjs --agent`，打开 `.output/apk-agent-demo/index.html` 可体验输入框和语音入口。同目录的 `notebook.html` 可试三类条目的单击编辑、长按多选和批量保存，`sources.html` 可试引用、重新生成与会话分支，`error.html` 可试更换密钥后的恢复流程，`services.html` 直达服务商设置。评审密钥可填写任意测试值。

原型用固定回答、网页、讲义和样图展示交互，支持打开本机小型 CSV 或文本文件。语音优先使用浏览器已安装的中文本地识别，其他环境可点「试用示例」体验轮流发言。正式 APK 的服务能力和数据边界见[安卓对话规格](../specs/android-agent-chat.md)与[分类备份规格](../specs/learning-flows.md#安卓-app-的学习库与导出)。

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

2026-12-03 21:12 在 2211133C 上同签名覆盖安装 0.13 并冷启动，首次安装时间保留。手机与本地签名 APK 的 SHA-256 均为 `fc73cc09fa488a21aa9a4d50920975363783a19f87c103533ff4ad7718cc0fa0`。真机已核对默认语言的展开与选中样式，以及首次连接前后的配对页。连通后显示绿点和「接收收藏」「管理配对」两行，进入管理可复制配对码或撤销配对。

签名包内的正式界面在 320、390、430 像素宽度下均通过语音状态与控制组居中检查，包内已排除原型的示例入口。受控回归覆盖静音、打断、空通话、回答版本、分支、来源、错误恢复和单次切换。可设置 `PD_CHECK_APK` 为签名包路径，然后运行 `node universal/android/tests/watch-check.mjs` 复验发布产物。

前一个版本在此手机上的 OpenAI 搜索曾遇到连接超时。本次更新验证了安装和界面；真实账号的联网搜索和语音通话仍需在可用网络下实测。

### 历史 · 内嵌播放候选包

2026-12-03 的签名包在 Android 14 模拟器上已确认：无续看记录时打开实际 YouTube 游客首页，点「返回学习页」可使用本地导航。在真实搜索结果中选择视频并返回，仍能看到原结果；点 YouTube 图标回到站点首页时也只有一排底栏。

2026-12-02 的本地签名候选包 SHA-256 为 `c5310681965414ced1c675a5c6d7c8106a266192e1e1536cd47fe0f5242c2759`。Android 14 模拟器已验证安装与冷启动、首页、空生词本、服务配置、对话入口、从移动 YouTube 搜索点选非内置视频并返回原结果页。系统分享 Intent 可冷启动同一观看页。另一台 Android 14 模拟器验证了系统文件夹导出、恢复、桌面读取和同签名更新后的数据保留。

最终验收仍缺正常播放环境。所测非内置视频 [How do solar panels work?](https://www.youtube.com/watch?v=xKxrkht7CpY) 的真实播放器返回 `LOGIN_REQUIRED`，时间停在 0 秒，无可读取的字幕轨。同一网络的普通未登录浏览器可独立复现。真实人工／自动字幕随画面、句末暂停、点词收藏再回到原片以及全屏／锁屏播放状态，须在能正常播放 YouTube 的设备上确认。真实 AI 服务商成功答复还需使用者配置自己的 Key。受控回归和模拟服务仅覆盖对应逻辑。
