# Peak Distance · 安卓 Firefox

Firefox 负责实际网页、X 和 YouTube 播放。手机上的 [Peak Distance APK](../android/README.md) 持有生词本、笔记、对话和 AI 服务设置。支持 Android Firefox 正式版 142 及以上。

## 两种安装方式

**长期使用。** 需要经过 Mozilla 签名的 XPI。将签名文件保存到手机，打开 Firefox「设置 → 关于 Firefox」，快速点 Firefox 标志五次。返回设置，点「从文件安装扩展」，选择签名 XPI，核对权限并安装。不公开签名的扩展由作者自行分发。[Mozilla 从文件安装指南](https://extensionworkshop.com/documentation/publish/install-self-distributed/)

**使用本机开发包。** Windows 安装 Node.js、Android SDK Platform Tools，并在仓库根目录安装项目依赖。手机打开 Android 开发者选项中的 USB 调试，在 Firefox「设置 → 高级」打开「通过 USB 远程调试」。连接数据线并确认手机上的电脑授权。在项目根目录运行以下命令。

```powershell
node universal/firefox/build.mjs
.\universal\firefox\install-dev.ps1
```

ADB 未加入 PATH 时，用 `-Adb '完整的 adb.exe 路径'`。连接多台设备时用 `-Device` 选择手机。命令通过 Mozilla 的 web-ext 在安卓 Firefox 启动调试会话，可能重新启动浏览器，先保存正在编辑的内容。临时安装随 Firefox 重启失效。调试时请在重启前将待同步收藏送入 APK；已入库的记录保存在 APK 中。[Firefox Android 扩展调试](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)

## 首次配对

1. 安装同签名的新版 APK。在「设置 → Firefox 扩展 → 连接与配对」点「复制配对码」，允许学习期间的接收通知。
2. 在 Firefox 的扩展管理器打开「Peak Distance → 设置」，粘贴配对码，点「连接学习库」。码只在这台手机的两端使用。
3. 在文章或 X 帖子长按选择单词，点书签。在常规 YouTube 视频中打开学习控件，点字幕单词或选一段提问。书签带小时钟表示等待同步；APK 确认入库后，书签变为实心。

以后可从 APK 点「去 Firefox 学习」开始一段接收会话。也可直接打开 Firefox；未连接时收藏进入扩展待同步队列，恢复连接后自动补送，可在扩展设置点「立即同步」。AI 提问由用户明确发送。通知或 APK 设置中可停止接收；换配对码前，宜先确认待同步数量。

## 构建与检查

构建另需 Python 3。输出在仓库的 `.output/firefox-android/`，包含可供 web-ext 加载的 `extension/` 和后缀为 `-unsigned.xpi` 的自用开发包。生成签名件需另经 Mozilla 自行分发签名流程。扩展后台定向检查运行 `node universal/firefox/tests/outbox.mjs`，页面流程检查运行 `node universal/firefox/tests/content-check.mjs`。[交付验收](../specs/android-v1-handoff.md)

### 安卓 Firefox 候选版验证

2026-12-03，在 Android 14 模拟器、Firefox 161.0.1 上临时安装扩展并与签名 APK 配对。实际文章收藏保留了原句。从 X 公开帖 `jack/status/20` 收藏后，APK 来源可回到相同帖子及原文。停止接收、再从该帖子收藏，书签显示小时钟；恢复接收后自动变为实心，工具栏尺寸保持不变。本次产物 SHA-256 前八位为 XPI `0ebec8ee`、APK `585a5f7b`。

受控视频覆盖了双语、切轨、点词、逐句暂停和回放。在所测的两支真实 YouTube 视频上，游客播放器要求登录验证，未能据此确认已登录账号的播放与字幕。真实付费 AI 答复及 Mozilla 签名扩展重启后的持久安装也待实测。
