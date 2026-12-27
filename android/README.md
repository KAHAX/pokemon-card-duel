# Android 离线版

横屏应用使用系统 WebView 打开 APK 中的本地游戏，包名为 `io.kahax.pokeduel`。程序将本地域名的请求映射到 `assets/game/`，包括模型、立绘、音乐分段和三个游戏页面，不申请网络或存储权限。应用使用独立的本地存档。安装需要 Android 8.0 及以上和支持 WebGL 2、import map 的 WebView。

## Windows 构建

安装 JDK 17、Android SDK Platform 35、Build-Tools 35.0.0、Python 3.10 或更新版本和 Node.js 24 LTS。设置 `JAVA_HOME`、`ANDROID_HOME`，确保 PowerShell 能调用 `python.exe` 和 `npm`。在仓库根目录执行以下命令。

```powershell
npm ci
npm --prefix android ci --ignore-scripts
npm run mobile:fit -- --check
npm run offline:build
npm test
.\android\build.ps1 -Site (Get-Location).Path -Sdk $env:ANDROID_HOME -OutputFile "$env:USERPROFILE\Downloads\PokeDuel-Offline.apk"
python android/verify_apk.py "$env:USERPROFILE\Downloads\PokeDuel-Offline.apk"
```

修改过手机模型或构图算法时，请在检查前运行 `npm run mobile:fit`。构建脚本比对离线清单内的文件校验值，加入原尺寸立绘，跳过网页下载器与网络分包，编译、对齐并签名 APK。最后核对签名、资源和权限，输出安装包 SHA-256。验证时可在飞行模式下首次启动，进入牌局、连续切换图鉴角色、打开藏馆并查看卡牌。

## 安卓专用渲染

手机浏览器和 APK 共用 `mobile/` 下的牌桌、后处理和手牌模块。`phone_build.py` 在打包时接入 `runtime/` 下的安卓专用音频和卡面预处理代码。共享代码的替换位置发生变化时，构建会报错，便于在发布前检查。

- 牌桌固定时缓存桌面与场地的颜色和深度，角色和手牌仍然实时渲染。技能镜头移动期间恢复完整绘制。连续划选复用手牌节点和触摸范围。已打出的牌按桌面投影绘制高清牌面与点数，独立于场景动态分辨率。结算时暂停背景绘制。
- 构建时生成 51 个角色的卡面颜色与轮廓数据，包体会相应增大。藏馆只对卡牌所在区域做高分辨率绘制。侧边卡最多缓存 10 张，居中和聚焦的牌实时渲染。图鉴的头像使用独立底色和圆形裁切。
- 音效预先合成为 PCM，和背景音乐共用低延迟音频时钟。发牌时合并同一时刻的重复音效，避免掉帧后集中补播。

`verify_apk.py` 在生成安装包后检查资源、模型动画、音效索引、脚本语法与存档标识。覆盖升级可先安装旧版并建立存档，再用 `adb install -r` 安装相同签名的新版，检查存档、发牌、连续划选、技能镜头、图鉴切换、卡牌拖动及开包。

## 签名与版本

`build.ps1` 首次在 `$env:USERPROFILE\.android\pokeduel-offline-signing` 创建本机签名密钥和受 Windows DPAPI 保护的口令文件。请保护好签名材料，不要提交到仓库。口令文件与当前 Windows 用户及设备相关。其他用户自行构建会使用不同的签名，不能直接覆盖本仓库的发布包。

发布覆盖更新时，保持应用包名及原有签名，递增 `app/AndroidManifest.xml` 的 `versionCode` 并更新 `versionName`。存档与离线资源版本分开管理。保留原包名、签名和 WebView 本地域名，在原应用上覆盖安装即可延续进度。
