# POKÉ CARD DUEL · 3D 宝可梦斗地主

进入牌桌与两位电脑对手对局，浏览 51 个图鉴条目，或到卡牌藏馆开包和查看卡牌。网页使用原生 HTML、CSS、JavaScript 与 Three.js，模型、图片、字体和音频均随项目提供。

[在线体验](https://pokemon-card-duel.pages.dev/) · [下载源码 ZIP](https://github.com/KAHAX/pokemon-card-duel/archive/refs/heads/main.zip)

## 本地运行

从 GitHub 的 **Code → Download ZIP** 下载并解压，或克隆仓库。在包含 `index.html` 的目录里运行以下命令。需要 Python 3.9 或更新版本。

```sh
python serve.py 8127
```

打开 [http://127.0.0.1:8127/](http://127.0.0.1:8127/)。Windows 也可双击 `Start.cmd`。若端口被占用，可把命令中的端口改为 8128，再访问对应地址。在仅提供 `python3` 的系统上使用 `python3 serve.py 8127`。

浏览器需要支持 WebGL 2 和 ES 模块。请通过 HTTP 访问，直接双击 HTML 文件会导致模块和模型加载失败。浏览器可能需要首次点击后才播放音乐。

## 构建与测试

这是静态站点，**无需构建命令**。仓库根目录即发布目录，无需安装前端依赖、配置 API 密钥或启动后端。Three.js r187 通过 HTML 中的 import map 从 `vendor/three/` 加载。

如已安装 Node.js 22 或更新版本，可以在根目录运行以下命令。

```sh
npm ci
npm test
npm run serve
```

`npm test` 运行牌型、对手决策、星级、手机资源完整性与加载恢复测试。`npm run serve` 与上面的 Python 命令任选其一。

## Cloudflare Pages

选择 GitHub 仓库的 `main` 分支，使用以下设置。推送到生产分支后由 Pages 自动部署。

| 设置 | 值 |
| --- | --- |
| 框架预设 | None |
| 根目录 | 留空，使用仓库根目录 |
| 构建命令 | 留空 |
| 输出目录 | `.` |

请将站点部署到域名根路径，保留 `assets/`、`mobile/`、`src/`、`vendor/`、`dex/`、`vault/` 和 `__site_stamp.json`。不要把本地密钥或环境变量文件加入静态目录。

## 目录与存档

- `index.html`、`src/game/` 包含牌桌、出牌规则、动画与界面。
- `src/lib/` 包含卡牌、存档与音效等共用模块。
- `dex/` 和 `vault/` 分别是图鉴和卡牌藏馆。
- `assets/data/pokedex.json` 记录每个条目的图片与模型路径。
- `mobile/` 保存手机专用模型、立绘、转盘缩略图、固定牌面与音频。手机端用原有触屏和短边检测启用这组资源，桌面端继续使用 `assets/`。新增角色时，按图鉴编号补齐四位数字命名的 `models/*.glb`、`art/*.webp` 和 `thumbs/*.webp`。如果修改牌局固定牌面，记得同步更新 `mobile/deck/`。

进度按浏览器和站点地址保存在本机。本地与线上存档相互独立。开发服务器会根据网页文件自动生成版本标记。静态部署读取仓库中的 `__site_stamp.json`。**更改其中的 stamp 会触发已有的存档重置逻辑**，常规发布请保持不变。

## 素材说明

本项目为非官方演示。相关角色、商标、美术、模型、音频和字体的权利归各自权利人所有。仓库公开不代表对第三方素材授予再分发或商用许可。字体说明见 [assets/fonts/README.md](assets/fonts/README.md)，Three.js 许可见 [THREE-LICENSE.txt](THREE-LICENSE.txt)。
