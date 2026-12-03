# Peak Distance 安卓 APK

APK 管理手机学习库和独立对话。[安卓 Firefox](../firefox/README.md)负责网页内的学习和首次配对。行为约定见[对话与权限](../specs/android-agent-chat.md)和[学习数据与备份](../specs/learning-flows.md#安卓-app-的学习库与导出)。

## 构建与更新

需要 Node.js、JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0。在仓库根目录运行 `npm ci`，设置 `ANDROID_HOME`，然后进入本目录。

- 调试用 `.\gradlew.bat assembleDebug`，产物为 `app/build/outputs/apk/debug/app-debug.apk`。
- 自用更新用 `.\gradlew.bat assembleRelease`，再运行 `.\sign-local.ps1`，产物为 `app/build/outputs/apk/release/PeakDistance.apk`。签名脚本使用当前 Windows 用户的 `.android/peak-distance-personal` 密钥。

更新时用 `adb devices` 确认目标手机已授权，以同签名执行 `adb -s <设备序列号> install -r app/build/outputs/apk/release/PeakDistance.apk`。打开 APK 核对启动及受影响的功能。覆盖安装保留学习数据和配置。换机或卸载前可先[分类备份](../specs/learning-flows.md#安卓-app-的学习库与导出)。

## 选用检查

按[开发验收](../../docs/DEVELOPMENT.md#开发验收)在仓库根目录选用。界面回归可临时构建 Web 界面，交付 APK 时可通过 `PD_CHECK_APK` 指向本次安装包，直接检查包内界面。真机能验证原生桥接、权限和实际服务。

| 改动涉及 | 检查入口 |
| --- | --- |
| APK 启动、配对、连接设置、生词本、备份界面、旧对话迁移、任务路由、回答操作或语音布局 | `node universal/android/tests/watch-check.mjs <场景>`，依次对应 `startup`、`pairing`、`services`、`notebook`、`backup`、`legacy`、`routing`、`answers`、`voice`。可指定多个场景，省略时覆盖全部。 |
| 学习记录、来源、数据升级或备份 | `node universal/android/tests/library-check.mjs` |
| 服务商请求、工具与权限 | `npx tsx universal/android/tests/agent-provider-check.ts` |
| APK 原生接收 | `node universal/android/tests/firefox-receiver-check.mjs`。需要空闲测试设备，可用 `ANDROID_SERIAL` 指定。 |

实站与覆盖升级的待验项见[安卓首版准出验收](https://github.com/Kylan3320/peak-distance/issues/20)，APK 真实搜索和通话见[独立对话实测](https://github.com/Kylan3320/peak-distance/issues/21)。

## 界面演示

在仓库根目录运行以下命令，将对应输出目录作为静态站点的根目录。

| 用途 | 命令 | 入口 |
| --- | --- | --- |
| 预览当前 APK 界面 | `node universal/demos/apk/build.mjs` | `.output/apk-interface-demo/index.html` |
| 用示例数据体验对话和设置 | `node universal/demos/apk/build.mjs --agent` | `.output/apk-agent-demo/index.html` |

示例版也提供 `notebook.html`、`sources.html`、`error.html` 和 `services.html`，分别预览生词本编辑、回答来源与分支、错误恢复和服务商设置。
