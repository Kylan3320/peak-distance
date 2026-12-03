# Peak Distance

个人自用的多语言学习项目，包含安卓 APK、安卓 Firefox 扩展和桌面 Chrome / Edge 扩展。

## 按任务查阅

- 产品约定：[docs/PRD.md](docs/PRD.md)
- 界面布局、视觉与素材：[docs/DESIGN.md](docs/DESIGN.md)
- 界面语言与文案：[docs/specs/ui-i18n.md](docs/specs/ui-i18n.md)
- 技术边界与代码入口：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 阶段目标与优先顺序：[docs/ROADMAP.md](docs/ROADMAP.md)
- 安卓、Windows 等通用化工作：[universal/README.md](universal/README.md)
- 已确认缺陷与单项验收：[GitHub Issues](https://github.com/Kylan3320/peak-distance/issues)
- 上游来源与许可：[docs/REFERENCES.md](docs/REFERENCES.md)
- 安装与使用：[README.md](README.md)
- 构建、检查与发布：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)

## 项目约定

- 仅在已确认的阶段目标、优先顺序或准出条件变化时更新 ROADMAP。缺陷的复现、关闭条件和单项待验维护在对应 Issue；达成关闭条件后关闭 Issue。历史证据引用具体版本或提交。
- main 为唯一长期主线。跨机器接续前推送功能分支，接续主线用 git pull --ff-only。
- 默认复用合适的当前检出目录。另开工作树前确认隔离需求和如何回到原目录。工作结束后核对提交与未跟踪文件，交回原目录并归档不再使用的工作树。
- 复制上游代码时记录 commit、原文件、本地落点并保留许可声明。
- 只更新受影响的文档。产品选择归 PRD，长期行为归对应规格，技术边界归 ARCHITECTURE。同一规则在最接近实现的地方维护一份，其余引用；字段、常量和配置查源码。

## 开发收尾

- 按[开发验收](docs/DEVELOPMENT.md#开发验收)选用本次必要的检查。
- 任务完成且本次必要验收通过后，只提交本任务的改动，推送交付分支，并核对远端分支指向交付提交。交付分支整体满足主线条件时，合入并推送 `main`。
- 任务未完成或本次必要验收未通过时，保留并推送功能分支以便接续，不合入 `main`。没有改动时不创建空提交。
- 遇到无关改动或远端分叉，保留现有内容，只处理能安全辨认的部分；无法安全处理时说明阻碍，不强推或覆盖。
- 默认不改版本号、不打标签、不创建 Release；仅在用户明确要求时发布。

### 按交付目标收尾

用户指定的交付目标决定构建、安装、重载和设备操作的范围。共享代码按实际影响做兼容检查。

| 交付目标 | 交付与核对 |
| --- | --- |
| 安卓 APK | 按[同签名更新](universal/android/README.md#构建与更新)交付，在目标手机核对安装与启动。 |
| 安卓 Firefox 扩展 | 按[对应安装方式](universal/firefox/README.md#安装与更新)交付 XPI，在目标 Firefox 核对加载。 |
| 桌面 Chrome / Edge 扩展 | 按[本机插件更新](docs/DEVELOPMENT.md#本机插件更新)更新并核对桌面加载结果，保留浏览器设置和学习数据。 |
| 文档或 demo | 核对文档或预览对应 demo，交付文件或入口。 |

交付时报告对应产物、分支、提交及目标端实际验证结果。
