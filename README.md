# 听屿

Android、iOS、macOS 共用的多目录音乐播放器。实现和验收分别对应 [PRD](PRD.md) 和 [复盘](REVIEW.md)。

## 运行

在工程根目录运行：

```bash
flutter pub get
flutter run
```

Debug 构建在缺少 Key 时使用 Audius 的公开开发测试入口。正式使用 Audius 时，在构建中注入 Audius 的公开 API Key。可创建本机文件 `.tingyu.local.json`，内容如下：

```json
{"AUDIUS_API_KEY":"填写公开 API Key"}
```

```bash
flutter run --dart-define-from-file=.tingyu.local.json
```

## 曲目内容

应用自有界面采用简体中文。曲名与艺人按原文显示，曲目详情展示来源提供的简介。抖音热歌的榜单与播放授权条件见 [曲库选型](PRD.md#抖音热歌的选曲与播放)。

## 发现、续播和歌词

发现页提供「热门」「为你推荐」「接下来」。热门按近期榜单和语种热度穿插，推荐参考喜欢的艺人与曲风并补充探索曲目。「接下来」读取当前待播顺序。发现会话接近队尾时按目录继续加载，滤掉已入队和不喜欢的曲目。喜欢列表可单独播放。当前曲目点「不喜欢」会跳到下一首。

首页点歌打开播放器，左右滑动切歌。点大封面打开歌词，点歌词页的小封面返回。歌词支持内嵌、授权在线和用户导入的 UTF-8 LRC/TXT。带时间戳的歌词可跟随和定位。调试包启用带日期的 Audius 榜单快照，在源暂不可用时补位，两周后自动失效。

## 网络热歌配置

网络热歌选集读取获授权的目录服务。当前工作区未配置生产服务。在本机构建参数中加入 `TINGYU_HOT_SONGS_URL`，值为选集 HTTPS 地址，例如 `https://catalog.example/hot-songs`。HIFIVE 的密钥和授权记录由服务端保管。

- `GET /hot-songs` 返回 `{"data":{"updatedAt":"2026-12-05T12:00:00Z","tracks":[]}}`，曲目数组使用榜单顺序。对每首歌，服务端提供供应商录音 ID `id`、`title`、`artist`、`recordingVersion`，并填入 `recordingVerified` 和 `fullPlaybackAllowed`。ID 允许字母、数字、短横线和下划线。可选字段有 `genre`、`language`（曲目演唱语种，例如 `zh`、`en`、`ja`）、`durationSeconds`、`description`、`coverUrl`、`sourceUrl`。只有两项核验均为真的曲目进入发现。目录取得歌词展示许可时可返回 `lyricsDisplayAllowed: true` 和 `lyrics`（UTF-8 LRC 或纯文本）。
- `GET /hot-songs/{id}/stream` 在每次点播时重新确认当前录音的地区与完整点播权限。允许时返回 `{"data":{"fullPlaybackAllowed":true,"url":"https://audio.example/short-lived.mp3"}}`，撤销或下架时返回相应状态。短效地址只用于当前播放请求。
- 已启用目录的曲目与本地音乐一起合并。暂缺配置、目录为空或获取失败时，其他目录继续显示。接口为听屿客户端与自有服务之间的约定，正式接入需通过 [PRD 授权与录音验收](PRD.md#抖音热歌的选曲与播放)。

## 验证与构建

```bash
flutter analyze
flutter test
flutter build apk --debug --target-platform=android-arm64
flutter build ios --no-codesign --dart-define-from-file=.tingyu.local.json
flutter build macos --dart-define-from-file=.tingyu.local.json
```

Android 使用 Android SDK。Apple 两端需要完整 Xcode，iOS 真机安装还需 Apple 的设备签名配置。公开分发前按 PRD 补齐各端的真机验收。
