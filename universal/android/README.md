# Peak Distance 安卓

打开 App 时，没有续看记录会直接进入移动 YouTube 首页，有未看完的视频则优先显示本机续看列表。浏览时可点上方「返回学习页」打开生词本或对话。从 YouTube 官方 App 分享常规视频链接会直接打开观看页。学习库在 App 私有空间中，设置内可以整库导出或向空库恢复。界面参照[画面优先 Demo](../demos/cinema.html)，行为约定见[学习场景](../specs/learning-flows.md)。

## 本地构建

需要 Node.js、JDK 17、Android SDK Platform 35 与 Build Tools 35.0.0。在仓库根目录执行 `npm ci`，令 `ANDROID_HOME` 指向 SDK，然后在本目录执行以下命令。

```powershell
.\gradlew.bat assembleDebug
.\gradlew.bat assembleRelease
.\sign-local.ps1
```

调试包位于 `app/build/outputs/apk/debug/app-debug.apk`。签名后的自用安装包位于 `app/build/outputs/apk/release/PeakDistance.apk`。签名脚本在当前 Windows 用户的 `.android/peak-distance-personal` 目录持有升级所需的签名密钥，签名口令由该 Windows 用户的 DPAPI 保护。调试与发布构建使用不同签名，日常覆盖升级应持续使用同一发布签名。应用私有数据随卸载删除，换机可先导出学习库。

## 实现与验收

原生 Activity 只给随包的本地学习页面提供文件夹、播放控制、剪贴板与 AI 服务入口。独立的 YouTube WebView 负责浏览、搜索、播放与可取得的字幕。游客首页的内容由 YouTube 提供。真实词义、用户收藏及对话进入 App 私有数据库。服务商凭据由 Android Keystore 保护。

在仓库根目录可运行以下定向检查。浏览器检查使用受控输入，实际播放与字幕获取需要另用可播放普通 YouTube 视频的安卓环境验收。

```powershell
node universal/android/tests/player-check.mjs
node universal/android/tests/watch-check.mjs
node universal/android/tests/library-check.mjs
```

### 候选包的整机结果

2026-12-03 的签名包在 Android 14 模拟器上已确认：无续看记录时打开实际 YouTube 游客首页，点「返回学习页」可使用本地导航。在真实搜索结果中选择视频并返回，仍能看到原结果；点 YouTube 图标回到站点首页时也只有一排底栏。

2026-12-02 的本地签名候选包 SHA-256 为 `c5310681965414ced1c675a5c6d7c8106a266192e1e1536cd47fe0f5242c2759`。Android 14 模拟器已验证安装与冷启动、首页、空生词本、服务配置、对话入口、从移动 YouTube 搜索点选非内置视频并返回原结果页。系统分享 Intent 可冷启动同一观看页。另一台 Android 14 模拟器验证了系统文件夹导出、恢复、桌面读取和同签名更新后的数据保留。

最终验收仍缺正常播放环境。所测非内置视频 [How do solar panels work?](https://www.youtube.com/watch?v=xKxrkht7CpY) 的真实播放器返回 `LOGIN_REQUIRED`，时间停在 0 秒，无可读取的字幕轨。同一网络的普通未登录浏览器可独立复现。真实人工／自动字幕随画面、句末暂停、点词收藏再回到原片以及全屏／锁屏播放状态，须在能正常播放 YouTube 的设备上确认。真实 AI 服务商成功答复还需使用者配置自己的 Key。受控回归和模拟服务仅覆盖对应逻辑。
