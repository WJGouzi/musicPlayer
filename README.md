# 听屿

Android 端的音乐播放器，基于 [puretone（听屿 · MELUNE）](https://github.com/HaydenXue/puretone) 整套方案：Vue 3 前端 + Capacitor 7 WebView + Kotlin / Jetpack Media3 原生音频引擎。

原 Flutter 工程（iOS / macOS）已移除，仓库现在只保留纯 Kotlin + Vue 的 puretone 栈。

## 目录

```
musicPlayer/
├── vendor/puretone/       # puretone 源码（Vue 3 前端 src/ + Capacitor Android 工程 android/）
├── docs/prd/              # Android v2 原型与设计稿
├── design/app-icon/       # 应用图标源文件
└── PRD-ANDROID-V2.md      # Android v2 方案与验收标准
```

## 运行与构建

```bash
cd vendor/puretone
pnpm install --frozen-lockfile  # 安装前端依赖
pnpm dev              # 浏览器开发预览

pnpm build && pnpm exec cap sync android               # 构建前端产物并同步到 Android
cd android && ./gradlew :app:assembleDebug             # 打包 Debug APK
```

构建环境需要 Node.js 22+、pnpm 9+、JDK 21 和 Android SDK 36。

## 平台能力

Android 端原生层已接入各厂商系统的播放控件与歌词通道。vivo / iQOO OriginOS 的「原子随身听」通过 `com.vivo.musicwidgetmix.support.service` 与 Media3 `MediaLibraryService` 对接。

### vivo 原子随身听

听屿在 OriginOS 上默认启用媒体会话和音源检查。原子岛和原子随身听的显示由系统的音源支持名单、开关和通知权限共同决定。安装包不会授予系统权限或写入受保护的支持名单。

- 在「我的」右上角打开「设置」，「一键操作」可直达后台保活、电池优化和应用详情，也可以添加控制中心快捷按钮。
- 播放开始、断开电源或 USB 数据连接、亮屏以及原子随身听重新连接时，播放服务会尝试向 Android 重新同步曲目信息。
- 开机解锁、应用更新、回到前台、开始播放或音源列表变化时会检查常用音源。仅在用户已授权、系统允许且能备份并核对现有列表时尝试追加听屿。失败后限制重试频率。
- 在 X200 Pro mini、OriginOS 6、原子随身听 6.2.7.2 上实测，即使开启「修改系统设置」，系统仍可能拒绝修改常用音源。[Mac 工具](tools/使用说明.txt) 可检查系统支持名单、常用音源和实际播放状态。单独追加常用音源可能在覆盖安装后失效。
- 本机测试保留了系统内置的 61 个应用，另外在本机支持名单中启用了听屿。覆盖安装和拔线后音源仍在，原有音源顺序不变。这份配置只在这台手机生效，不随 APK 安装。系统更新可能重置配置，更新后建议复查。
- 若听屿已在列表中，但控制中心仍显示「未在播放」，点音乐卡片标题展开，点左下角音源图标，选「听屿」，再点一次播放。

详见 [PRD-ANDROID-V2.md](PRD-ANDROID-V2.md)。
