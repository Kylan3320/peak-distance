# 开发指南

扩展的模块划分和代码入口见[技术边界](ARCHITECTURE.md)。

## 从源码构建

用 Node.js 22.12 或更新版本在仓库根目录运行 `npm ci` 和 `npm run build`。Chrome 构建产物在 `.output/build/chrome-mv3`。

## 开发验收

验收本次改动和直接影响。修复缺陷时检查原触发及本次修复涉及的已确认反例。已有证据覆盖本次代码、输入和环境时直接复用。有缺口时，选用能补齐的最小现有检查或手工操作；必要结果齐备即结束。

文档改动核对相关事实与链接。桌面专项见 [package.json](../package.json) 和 [tools](../tools/)，移动端见 [APK](../universal/android/README.md#选用检查) 与 [Firefox](../universal/firefox/README.md#选用检查) 的检查入口。结论依赖真实站点、浏览器能力、目录授权或外部服务时，再做对应实测。浏览器专项使用当前构建与独立配置。加载扩展的检查默认读取 `.output/build/chrome-mv3`，也可用 `PEAK_DISTANCE_UI_EXTENSION` 指定解压后的目录。使用 Playwright Chromium 的检查可运行 `npx playwright-core install chromium` 准备浏览器；支持 `BLC_CHROME` 的脚本也可直接使用本机浏览器。Windows 上的学习库同步检查会从默认安装位置分别启动 Chrome 和 Edge。

一次性排查脚本和产物放系统临时目录。待验项、关闭条件和需要引用的结果放在对应 Issue 或 Release，标明验证对象的提交或版本。

## 本机插件更新

使用本次已验证的构建。从 Chrome 和 Edge 的扩展管理页确认各自的现有安装路径。本机 Chrome 和 Edge 共用 `.output/chrome-mv3`，构建输出另存于 `.output/build/chrome-mv3`。在原安装路径整套替换扩展文件，保留扩展登记、浏览器配置和学习数据。分别点击「重新加载」。本步骤只核对加载结果。清理旧构建时保留浏览器登记的路径。

## 桌面发布

明确要求发布桌面扩展时执行。

1. 新功能递增次版本，修复递增补丁版本。同步提交 `package.json` 和 `package-lock.json`，在版本提交上运行 `npm ci` 和 `npm run zip`。
2. 将 `.output/build` 中的待发布 ZIP 解压到空目录，确认 `manifest.json` 中的版本与包名一致。备齐[浏览器验收环境](#开发验收)，在版本提交上运行 `npm run verify-release`。通过 `PEAK_DISTANCE_UI_EXTENSION` 将加载扩展的检查指向解压目录，源码检查直接使用该提交。Windows 可将 `BLC_CHROME` 指向本机 Edge，例如 `$env:BLC_CHROME = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'`。
3. 检查通过后，为版本提交打 `v<version>` 标签，将已验收的 ZIP 上传为 Release 附件，并在 Release 中说明本版变化。需要完整源码时，检出该版本标签。
