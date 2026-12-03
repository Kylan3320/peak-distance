# Peak Distance · 安卓 Firefox

在安卓 Firefox 中看 YouTube、读文章或 X 时，扩展直接查词、翻译和回答问题。支持 Android Firefox 正式版 142 及以上。只有要同步到手机主学习库时才需要配对 [Peak Distance APK](../android/README.md)。

## 两种安装方式

**长期使用。** 需要经过 Mozilla 签名的 XPI。将签名文件保存到手机，打开 Firefox「设置 → 关于 Firefox」，快速点 Firefox 标志五次。返回设置，点「从文件安装扩展」，选择签名 XPI，核对权限并安装。不公开签名的扩展由作者自行分发。[Mozilla 从文件安装指南](https://extensionworkshop.com/documentation/publish/install-self-distributed/)

作者首次制作长期安装包时，在 [AMO 开发者凭据页](https://addons.mozilla.org/developers/addon/api/key/) 创建凭据，把 `WEB_EXT_API_KEY` 和 `WEB_EXT_API_SECRET` 配置到 Windows 用户环境变量，然后执行 `.\universal\firefox\sign-unlisted.ps1`。脚本向 Mozilla 提交非公开签名申请和可复现的审核源码，签名 XPI 下载到 `.output/firefox-android/signed/`。复制签名件到手机后，从文件安装一次即可；彻底退出再启动 Firefox，通过扩展列表和「连接学习库」验证安装与配对。

0.13.2 已通过 Mozilla 非公开签名，可在开发者账号的[版本管理页](https://addons.mozilla.org/en-US/developers/addon/868c7a814ab649429e3e/versions)重新下载。2026-12-03 已在 Android 15 的 Firefox 160.0.1 上覆盖安装。扩展管理器确认永久安装，原有默认服务与学习库配对均保留。

**使用本机开发包。** Windows 安装 Node.js、Android SDK Platform Tools，并在仓库根目录安装项目依赖。手机打开 Android 开发者选项中的 USB 调试，在 Firefox「设置 → 高级」打开「通过 USB 远程调试」。连接数据线并确认手机上的电脑授权。在项目根目录运行以下命令。

```powershell
.\universal\firefox\install-dev.ps1
```

ADB 未加入 PATH 时，用 `-Adb '完整的 adb.exe 路径'`。连接多台设备时用 `-Device` 选择手机。命令通过 Mozilla 的 web-ext 在安卓 Firefox 启动调试会话，可能重新启动浏览器，先保存正在编辑的内容。临时安装随 Firefox 重启失效。调试时请在重启前将待同步收藏送入 APK；已入库的记录保存在 APK 中。[Firefox Android 扩展调试](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)

## 查词、翻译和 AI

安装后直接打开 Firefox 中的文章或视频。点字幕单词或长按网页选词可查词，常规翻译开箱即用。选区和字幕各有独立的翻译模式。

要使用 AI，在 Firefox「扩展 → Peak Distance → 设置」展开「AI 服务」。点已连接的服务可编辑，点「添加服务」可填写另一家的密钥和模型。首次保存的服务成为默认，后续可在已连接服务的详情中点「设为默认」。推理强度和 Fast 在支持它们的模型的「连接选项」内设置。在「字幕与播放 → 默认译源」选择字幕使用常规或 AI 翻译。选区翻译模式在「更多偏好」中单独选择。「无词典结果时自动使用 AI 查词」默认关闭。启用 AI 时，扩展将请求发往所选服务商，使用保存的密钥认证。引用问答会发送所选材料、问题及所需的最近对话。只在 APK 填过的密钥需在扩展中另填一次。[Firefox 安装时的数据权限说明](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)

## 把收藏和对话同步到手机学习库

1. 安装同签名的新版 APK。在「设置 → Firefox 扩展 → 连接与配对 → 管理配对」点「复制配对码」，允许学习期间的接收通知。
2. 在 Firefox 的扩展管理器打开「Peak Distance → 设置 → 服务与同步 → 手机学习库」，点「配对」、粘贴配对码，再点「连接学习库」。码只在这台手机的两端使用。
3. 在文章或 X 帖子长按选择单词，点书签。在常规 YouTube 视频中打开学习控件，点字幕单词或选一段提问。书签带小时钟表示等待同步；APK 确认入库后，书签变为实心。

以后可从 APK 点「去 Firefox 学习」开始一段接收会话。也可直接打开 Firefox；未连接时收藏进入扩展待同步队列，恢复连接后自动补送，可在扩展设置展开「手机学习库」，点「立即同步」。AI 提问由用户明确发送。通知或 APK 设置中可停止接收；换配对码前，宜先确认待同步数量。

## 构建与检查

单独构建运行 `node universal/firefox/build.mjs`，需 Python 3。输出在仓库的 `.output/firefox-android/`，包含可供 web-ext 加载的 `extension/` 和后缀为 `-unsigned.xpi` 的开发包。生成签名件需另经 Mozilla 自行分发签名流程。在仓库根目录分别运行 `node universal/firefox/tests/learning-check.mjs`（查询、翻译和 AI 请求）、`node universal/firefox/tests/outbox.mjs`（归档与重试）及 `node universal/firefox/tests/content-check.mjs`（页面流程）。[交付验收](../specs/android-v1-handoff.md)

### 本次安卓验收

Android 14 模拟器上的 Firefox 161.0.1 在未安装 APK、未配对时，从真实词典取得了 `before` 的释义，从常规翻译服务取得了整句中文。单独用受控模型响应验证了 AI 选区翻译和引用问答：Firefox 显示结果，已完成的问答在扩展内待同步。安装同签名 APK 并在 Firefox 设置中配对后，队列清空，APK 的「知识点」可见已收藏的回答与来源。该次验证使用临时安装的扩展；真实付费服务和用户账号中的该视频未参与本次复测。

### 历史候选版验证

2026-12-03，在 Android 14 模拟器、Firefox 161.0.1 上临时安装扩展并与签名 APK 配对。实际文章收藏保留了原句。从 X 公开帖 `jack/status/20` 收藏后，APK 来源可回到相同帖子及原文。停止接收、再从该帖子收藏，书签显示小时钟；恢复接收后自动变为实心，工具栏尺寸保持不变。本次产物 SHA-256 前八位为 XPI `0ebec8ee`、APK `585a5f7b`。

受控视频覆盖了双语、切轨、点词、逐句暂停和回放。在所测的两支真实 YouTube 视频上，游客播放器要求登录验证，未能据此确认已登录账号的播放与字幕。真实付费 AI 答复及 Mozilla 签名扩展重启后的持久安装也待实测。
