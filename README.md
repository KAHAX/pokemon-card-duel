# POKÉ CARD DUEL · 3D 宝可梦斗地主

进入牌桌与两位电脑对手对局，浏览 51 个图鉴条目，或到卡牌藏馆开包和查看卡牌。网页使用原生 HTML、CSS、JavaScript 与 Three.js，模型、图片、字体和音频均随项目提供。

[游戏、安装与源码入口](https://pokemon-card-duel.pages.dev/download/) · [在线体验](https://pokemon-card-duel.pages.dev/) · [下载源码 ZIP](https://github.com/KAHAX/pokemon-card-duel/archive/refs/heads/main.zip)

## 牌桌与背包

默认难度为「随缘」。前 3 局在 1 至 5 星间等概率抽取对手。第 4 至 10 局按累计胜率匹配。从第 11 局起，只看最近 10 局的胜率，每结算一局就替换最早的一局。胜率 40%、50%、60% 分别对应约 3、3.5、4 星的平均对手强度。超过 60% 进入高胜率区间，强度继续上升，全胜时平均约 4.5 星。对局记录仍显示累计胜率。所有难度下已知的胜负都计入统计，中途重开不计。手动选择的难度会保留，休闲、认真和现神的匹配规则不随胜率改变。

右上角「设置」可通过左右箭头切换，点当前值展开全部选项。对局记录按完成并有明确胜负的对局计算胜率，未完成的牌局不计。旧存档缺失的胜负会注明统计范围。明细保留最近 60 局，更早的已知结果累计保存胜负次数。

进入原有 3D 牌桌，两位对手先入座。可以直接进入图鉴、卡牌藏馆或背包，也可以通过右上角「设置」调整难度、思考时间和画质。点击「开始牌局」即向桌上的三方发牌。叫地主、抢地主和出牌默认各有 30 秒，可选 15 秒、30 秒、60 秒、不限时，也可自定义 1 到 300 秒。三个选项都保存在本机。对局中打开设置会暂停玩家的倒计时，修改思考时间从下次操作开始生效，修改难度从下一局生效。

[卡牌背包](https://pokemon-card-duel.pages.dev/vault/?binder)无论按哪种方式排序，已获得过的款式始终排在前面，失去最后一张也保留点亮记录。未获得过的宝可梦仅显示一张灰色非闪光 UR 日卡，占位不计入持有数。收集进度按全部 939 款计算。可选择「仅看持有」管理当前副本。旧存档根据现有卡牌和保留的对局记录补录，只有物种信息的记录无法确定具体卡款。

收服和开包获得 SR 或 UR 时可直接锁定该副本，开包汇总也可逐张锁卡。保护名额与背包共用。

## 网页画质和藏馆加载

牌桌、图鉴和藏馆的「画质」菜单共用当前站点的本地偏好。默认「自动」，也可固定为流畅、均衡、高画质或最高画质。自动档按设备能力选择初始值，各场景再根据持续帧耗调整。最高画质可能增加耗电和显存占用。

从收服结果进入工艺页时直接定位新卡，载入立绘、文字和所需模型并绘制首帧后进入。展厅首屏等待可见的卡，背包等待首屏缩略图。滚轮连续切卡时，按移动方向提前处理立绘、文字和纹理，聚焦时预载相邻的 3D 模型。资源迟到时先滑到已备好的位置，载入后自动继续，失败可点击「重试」。已安装的离线网页请从安装页更新资源。APK 仍对应独立发行标签。

## 按平台查看源码

| 平台 | 游玩或安装 | 对应源码 | 完整工程 |
| --- | --- | --- | --- |
| 电脑网页 | [进入游戏](https://pokemon-card-duel.pages.dev/) | [牌桌](src/game/) · [共用模块](src/lib/) · [图鉴](dex/) · [卡牌藏馆](vault/) | [main ZIP](https://github.com/KAHAX/pokemon-card-duel/archive/refs/heads/main.zip) |
| 安卓离线版 | [APK v1.2.2](https://github.com/KAHAX/pokemon-card-duel/releases/download/android-v1.2.2/PokeDuel-Offline.apk) | [安卓专用渲染与打包脚本](https://github.com/KAHAX/pokemon-card-duel/tree/android-v1.2.2/android) | [v1.2.2 ZIP](https://github.com/KAHAX/pokemon-card-duel/archive/refs/tags/android-v1.2.2.zip) |
| iPhone 网页 App | [Safari 安装](https://pokemon-card-duel.pages.dev/install/) | [安装页与资源下载](install/) · [离线缓存](sw.js) · [网页 App 清单](app.webmanifest) · [手机运行代码](mobile/runtime.js) | [main ZIP](https://github.com/KAHAX/pokemon-card-duel/archive/refs/heads/main.zip) |

电脑和 iPhone 使用同一套网页代码。安卓 ZIP 取自对应发行标签，内含该版本的游戏源码和构建工具，不含签名密钥。只想玩游戏时，选择上表中的游玩或安装链接即可。

## 安卓离线安装包

[下载 Android APK](https://github.com/KAHAX/pokemon-card-duel/releases/latest/download/PokeDuel-Offline.apk) · [版本说明和校验值](https://github.com/KAHAX/pokemon-card-duel/releases/latest) · [自行构建 APK](android/README.md)

安卓手机打开上方链接，下载后打开安装包。需要 Android 8.0 或更新系统、支持 WebGL 2 和 import map 的系统 WebView。牌桌、图鉴、卡牌藏馆、51 个带动画的 3D 模型、立绘、字体和音乐都随安装包提供。首次启动也可以断网游戏。切换角色时手机仍需解码模型并渲染。

应用和浏览器分别保存对局记录与藏品，安装 APK 不会导入网页存档。更新时用同一来源的新包直接覆盖安装，卸载或清除应用数据会删除本机存档。查看卡牌时单指拖动可转动卡面，双指张开可放大细节，松手恢复。

## 手机网页安装与离线使用

用手机打开[离线资源页](https://pokemon-card-duel.pages.dev/install/)。移动版完整资源约占 60 MB。支持流式解压的浏览器首次下载预计约 42 MB，包含 51 个可动画的 3D 模型、立绘、头像、牌面、音乐、字体以及三个页面所需的程序。正式站点使用 HTTPS。可在浏览器用 `localhost` 或 `127.0.0.1` 测试离线功能，手机用普通 HTTP 局域网地址访问时不能注册 Service Worker。

1. 在 iPhone 上用 Safari 点「共享」→「添加到主屏幕」。如果出现「作为网页 App 打开」，开启后点「添加」。可参考[苹果操作说明](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios)。在 Android 的 Chrome 菜单里选择安装或添加到主屏幕。
2. **从主屏幕图标打开**，点「下载全部资源」，等到「离线资源已就绪」再进入游戏。Safari 浏览器和主屏幕 App 可能分别保存[资源和本地存档](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)。下载时保持前台。暂停或中断后，在原浏览器或原主屏幕应用内重新打开，点「继续下载」。已验证的文件和分段会复用，请保留网站数据。
3. 再次从图标启动会优先使用本机资源。离线可打开牌局、图鉴和卡牌藏馆。模型解析和 WebGL 初始化仍在设备上进行。若清除了网站数据，或系统回收了存储空间，需要联网补齐资源。
4. 在手机牌局「规则」→「离线资源 · 下载与更新」手动检查更新。进入资源页会离开当前对局。已校验且未变更的文件会复用，全部下载成功后才切换版本。正常访问网页版无需安装。

## 本地运行

从 GitHub 的 **Code → Download ZIP** 下载并解压，或克隆仓库。在包含 `index.html` 的目录里运行以下命令。需要 Python 3.9 或更新版本。

```sh
python serve.py 8127
```

打开 [http://127.0.0.1:8127/](http://127.0.0.1:8127/)。Windows 也可双击 `Start.cmd`。若端口被占用，可把命令中的端口改为 8128，再访问对应地址。在仅提供 `python3` 的系统上使用 `python3 serve.py 8127`。

浏览器需要支持 WebGL 2 和 ES 模块。请通过 HTTP 访问，直接双击 HTML 文件会导致模块和模型加载失败。浏览器可能需要首次点击后才播放音乐。

## 构建与测试

这是静态站点，**无需构建命令**。仓库根目录即发布目录，无需安装前端依赖、配置 API 密钥或启动后端。Three.js r187 通过 HTML 中的 import map 从 `vendor/three/` 加载。

如已安装 Node.js 22.15 或更新的 LTS 版本，可以在根目录运行以下命令。

```sh
npm ci
npm run offline:build
npm test
npm run serve
```

修改手机模型、待机动画或卡牌构图的采样方式后，先执行 `npm run mobile:fit` 重新生成 `mobile/placements.js`。用 `npm run mobile:fit -- --check` 可核对结果。

更改网页或资源后运行 `npm run offline:build`，将生成的 `mobile/resources.json`、`mobile/parts/` 和 `mobile/bundles/` 与改动一起提交。清单包含各文件的路径、大小、类型与 SHA-256。超过 192 KiB 的文件按内容分段，适合压缩的数据先做无损 gzip 压缩。首次安装优先使用 20 个合并包，减少网络往返和临时写入。中断或校验失败时，保留已验证的文件和分段，仅补齐缺少的内容。浏览器不支持流式解压或分段地址不可用时可以取回原文件。进度条显示还原后的资源大小，下载按钮和网速旁显示预计剩余传输量。

`npm test` 运行牌型、对手决策、星级、手机资源完整性、断点续传、断流重试、分段还原与音频分段读取测试。`npm run serve` 与上面的 Python 命令任选其一。

## Cloudflare Pages

选择 GitHub 仓库的 `main` 分支，使用以下设置。推送到生产分支后由 Pages 自动部署。

| 设置 | 值 |
| --- | --- |
| 框架预设 | None |
| 根目录 | 留空，使用仓库根目录 |
| 构建命令 | 留空 |
| 输出目录 | `.` |

请将站点部署到域名根路径，保留 `download/`、`assets/`、`mobile/`、`src/`、`vendor/`、`dex/`、`vault/`、`install/`、`sw.js`、`app.webmanifest` 和 `__site_stamp.json`。不要把本地密钥或环境变量文件加入静态目录。

## 目录与存档

- `download/` 是独立的下载与分享页。更新 APK 时同步修改版本、下载链接、源码标签、大小和安卓二维码。分享二维码指向线上整合页，iPhone 二维码复用 `install/phone.png`。
- `index.html`、`src/game/` 包含牌桌、出牌规则、动画与界面。
- `src/lib/` 包含卡牌、存档与音效等共用模块。
- `dex/` 和 `vault/` 分别是图鉴和卡牌藏馆。
- `assets/data/pokedex.json` 记录每个条目的图片与模型路径。
- `mobile/` 保存手机专用模型、立绘、转盘缩略图、固定牌面与音频。手机端用原有触屏和短边检测启用这组资源，桌面端继续使用 `assets/`。新增角色时，按图鉴编号补齐四位数字命名的 `models/*.glb`、`art/*.webp` 和 `thumbs/*.webp`。如果修改牌局固定牌面，记得同步更新 `mobile/deck/`。

卡包藏品、收服记录、单张卡的锁定状态、训练家经验和水晶球余额均使用本机的 localStorage。牌面缓存和离线包升级不会重置这些数据。旧存档中的无编号副本会在下一次写入时补上独立标识。不同站点地址、浏览器、设备以及原生应用各自保存进度。请保留原应用或网站数据。

在卡牌背包点击锁图标保护单张卡。叠放的同款也能逐张锁定和解锁。只有未锁定的 SR 和 UR 会进入败局夺卡范围。降级时保留已有保护，解锁后按当前额度判断能否再锁。

| 训练家等级 | 1–9 | 10–24 | 25–44 | 45–64 | 65–99 | 100 |
| --- | --- | --- | --- | --- | --- | --- |
| 锁定上限 | 1 | 2 | 3 | 4 | 5 | 6 |

开发服务器和离线包的 `__site_stamp.json` 只用于资源版本识别。更换牌面模板时在 `src/game/card-baker.js` 中递增牌面缓存版本即可。

## 素材说明

本项目为非官方演示。相关角色、商标、美术、模型、音频和字体的权利归各自权利人所有。仓库公开不代表对第三方素材授予再分发或商用许可。字体说明见 [assets/fonts/README.md](assets/fonts/README.md)，Three.js 许可见 [THREE-LICENSE.txt](THREE-LICENSE.txt)。
