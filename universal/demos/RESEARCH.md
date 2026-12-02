# 安卓 YouTube 学习竞品调研

研究问题是手机竖屏上，点词时能否保留原句，重听一句需要几步，收藏后能否回到相同位置。下面分别标明了商店截图、产品说明和源码提供的证据。交互方案是 Peak Distance 的设计取舍。

## 学习功能

| 产品 | 一手资料显示的行为 | 对演示的影响 |
| --- | --- | --- |
| Language Reactor | 上一句、重播、下一句和自动暂停有各自的操作。收藏可以保留词与原句，也可以保留整句。[播放指南](https://dev.languagereactor.com/help/basic) · [收藏帮助](https://www.languagereactor.com/help/export) | 分开「重听本句」和「逐句暂停」，点词与整句书签各有入口。 |
| Migaku | 官方移动端发布记录说明可从应用内打开 YouTube、查看双语字幕、点词。卡片可保留原句与媒体材料。[移动端发布记录](https://migaku.com/blog/changelog) · [官方说明](https://migaku.com/faq/goals) | 学习动作发生在视频页。收藏记录自己保存时的字幕时间，选择记录可以重听。 |

## 手机 UI 与交互

| 产品 | 在 Android 商店截图中看到的布局 | 值得比较的取舍 |
| --- | --- | --- |
| Trancy | 竖屏顶部是视频，下方是双语字幕。点词示例中，底部词卡覆盖部分字幕，背景还能看见视频和原句。精听示例保留视频，突出一张单句卡。[播放页](https://play-lh.googleusercontent.com/kd4bMM1qKvuQLq0CJ3sGpLtSXGHJOgUxT9_MYMlK4EHSSX6egCv59iT9A0BsJGIr9ijrPd8knRvDB0dX6J5LQg=h800) · [词卡](https://play-lh.googleusercontent.com/h2MEpoB4ZgyQVFvEUylumIZEF2mDT19QCDdGRs2SJboAjT2TUvYLsgaMyc9BzkxHYw8sZu8rZYpVMZnf2BbIrvA=h800) · [精听页](https://play-lh.googleusercontent.com/dqCnvc2wFXE7BK9R6EiwEREx6U8P8fyFQeDi8ANXX-Gh1F5mMhtoVi17DNJERx0ojWm7cowFEd59zV8IwGonmck=h800) | 底部词卡适合临时查一个词。反复听同一句时，把重播键留在句子旁可减少来回移动。 |
| Language Player 3 | 视频下方依次是播放控制、页签和逐行字幕。官方文档另说明可就词查义。[Android 播放页](https://play-lh.googleusercontent.com/LTXzQVM7XHG6htIetNl1jZYLUwSicv5JrDJKgi0XmE8oFQy1tVYa08BqNxCksvXiLDVkWsRvKGRVsHxZr68qcg=h800) · [词典说明](https://languageplayer.io/docs/vocab/popup-dictionary?l1=en) | 列表适合前后找句子。Peak Distance 用时间按钮重播、点原文查词，避免同一个点击位置承担两个动作。 |
| LingoTube | 播放器下方集中上句、播放和下句，字幕行上有时间与循环入口。商店说明列有 A/B 循环。[播放截图](https://play-lh.googleusercontent.com/a9hsNvgzjnuMZPN94Epa9JgSpHXexVIHAqeHixldSU14Wv7Lot1VOIK5i-zMeY8wmxB6t1cDkKEo9AuD8kUu=h800) · [Google Play](https://play.google.com/store/apps/details?id=com.springwalk.lingotube) | 连续精听时，给单句导航和重播稳定的位置。 |

## 产品结构与源码

- **DualSub Replay** 把应用内搜索与系统分享接到同一个移动 YouTube 播放器。播放控制器结合视频身份、时间、播放状态和用户跳转处理跟随与重播。保存一条词汇可带原句、视频和片段时间。[固定版本说明](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/README.md) · [播放控制源码](https://github.com/hoangkien1703/dual-sub-replay/blob/e7f250af08d33bdb932cc965b9b3da5ead235fda/app/src/main/java/com/kienhoang/dualsubreplay/ui/StudyPlayback.kt)
- **asbplayer** 支持流媒体页面与本地视频。字幕集合按播放器时间查找当前及相邻字幕；其采集流程可将字幕、媒体片段和来源送到 Anki。Peak Distance 的演示把相同定位机制接到自己的生词本。[字幕集合源码](https://github.com/asbplayer/asbplayer/blob/d568c0f25a87a0a5a307a438b5693d903a8e9a3a/common/subtitle-collection/subtitle-collection.ts) · [官方采集指南](https://docs.asbplayer.dev/docs/guides/mining-in-depth/)

## 三个可操作的版本

![412 × 915 移动原型的当前内容、生词本、字幕对话和设置](preview.jpg)

观看页上方沿用插件的深色字幕条，下方可阅读和定位当前视频的字幕。底部导航提供视频、生词本和对话入口。字幕伴读和逐句精听保留了便于比较原型的视图切换；画面优先单独提供从选片到续看的使用路径。

| 版本 | 适合的动作 | 打开词卡后 |
| --- | --- | --- |
| [字幕伴读](index.html) | 浏览上下句，点时间跳句。 | 从列表点词时释义在该行下展开，从当前字幕点词时词卡在播放器下方。 |
| [画面优先](cinema.html) | 从片库或带时间的片段链接开始，顺看视频；可在当前字幕、任意字幕行或连续选段上原位提问。 | 词卡可带着词和原句继续当前对话。收起问答后回到提问前的位置与播放状态。 |
| [逐句精听](practice.html) | 读当前句、先听后看、单句循环、重听和切换上／下句。 | 释义进入当前句的学习区，可就地回放。 |

三个入口共用视频时钟、词卡、收藏格式和[项目主题](../../shared/tokens.css)。从生词本搜索收藏、展开原句，可以返回保存时的播放位置。字幕伴读和逐句精听使用样片内的离线讲解。

画面优先版从视频封面进入播放或续看，搜索支持本地片名、字幕和本演示的片段链接。对话按 ChatGPT 移动端的方式组织：左上角打开可搜索的历史，点输入框下方的模型名称，在同一个菜单选择模型和推理强度，闪电键切换受支持模型的 Fast 速度，加号用于选字幕。在观看页点「问这句」直接带入字幕。[ChatGPT 移动端交互](https://help.openai.com/en/articles/20001723-using-the-new-experience-in-the-chatgpt-mobile-app)

HTML 演示将收藏和配置保存在当前演示网址的浏览器本地存储中。正式安卓 App 的数据归属和导出要求见[安卓 App 的学习库与导出](../specs/learning-flows.md#安卓-app-的学习库与导出)。

设置中展开「AI 服务」即可选服务商、填写密钥并保存。演示复用扩展的[设置组件](../../shared/aiSettingsView.ts)和[请求构造](../../lib/aiTransport.ts)。初次进入时可以调整预设模型并使用本地词句讲解，录入自己的 API Key 后，发送问题才会请求所选服务商。在线 YouTube 字幕和安卓分享入口见[正式架构](../ARCHITECTURE.md)。

画面优先版的生词本沿用插件的词头、原句、释义和来源层级。带发音资源的词可以试听，句子的喇叭只播放对应的原声片段，视频来源链接负责跳回观看。带字幕引用的回答可以收藏到知识点。

## 样片素材

《Reading the Moon》是为比较制作的英语旁白样片。英文原句、中文翻译、剪辑和字幕计时为本次制作，英语旁白使用本机系统语音。月面和撞击坑图像来自 NASA 3D Resources。[月球图像](https://github.com/nasa/NASA-3D-Resources/blob/11ebb4ee043715aefbba6aeec8a61746fad67fa7/Images%20and%20Textures/Moon/Moon.jpg) · [撞击坑图像](https://github.com/nasa/NASA-3D-Resources/blob/11ebb4ee043715aefbba6aeec8a61746fad67fa7/Images%20and%20Textures/Moon%20-%20Lunar%20Crater/Moon%20-%20Lunar%20Crater.jpg)

画面优先版另有两支配音短片，使用原创英中字幕与本机英语语音。《A Curtain of Light》采用极光摄影。[原始照片](https://images.unsplash.com/photo-1483347756197-71ef80e95f73) · [Unsplash 许可](https://unsplash.com/license)。《Inside the Rings》采用 Cassini 的土星照片，图像署名 NASA/JPL/Space Science Institute。[原始照片与署名](https://science.nasa.gov/resource/saturn-four-years-on/)

生词本里的单词发音使用本机英语语音制作。句子音频按字幕时间从上述三支短片的旁白截取。
