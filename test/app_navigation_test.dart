import 'dart:convert';
import 'dart:io';

import 'package:audio_session/audio_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:just_audio/just_audio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tingyu/src/app.dart';
import 'package:tingyu/src/app_theme.dart';
import 'package:tingyu/src/audius_catalog.dart';
import 'package:tingyu/src/hifive_hot_catalog.dart';
import 'package:tingyu/src/local_library.dart';
import 'package:tingyu/src/music_handler.dart';
import 'package:tingyu/src/preferences.dart';
import 'package:tingyu/src/track.dart';

import 'support/test_audio.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late AudioSession session;

  setUpAll(() async {
    session = await AudioSession.instance;
  });

  testWidgets(
    'R01 small window opens local music, search and the shared queue',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 720);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final player = await _mount(tester, session);
      expect(find.byType(NavigationBar), findsOneWidget);
      await tester.tap(find.byIcon(Icons.library_music_outlined));
      await tester.pumpAndSettle();
      await tester.tap(find.text('本地音乐'));
      await tester.pumpAndSettle();
      expect(find.text('导入音频'), findsOneWidget);
      await player.enqueue(
        const Track(source: TrackSource.local, id: 'one', title: '本地测试曲'),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('播放队列'));
      await tester.pumpAndSettle();
      expect(find.text('本地测试曲'), findsOneWidget);
      await tester.tap(find.byTooltip('从队列移除'));
      await tester.pumpAndSettle();
      expect(find.text('队列为空'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('R01 wide window uses side navigation', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1200, 800);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final player = await _mount(tester, session);
    expect(find.byType(NavigationRail), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    await tester.tap(find.byTooltip('搜索'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'window resize');
    await player.enqueue(
      const Track(source: TrackSource.local, id: 'saved', title: '宽窄窗口测试'),
    );
    tester.view.physicalSize = const Size(750, 800);
    await tester.pumpAndSettle();
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.text('window resize'), findsOneWidget);
    tester.view.physicalSize = const Size(900, 800);
    await tester.pumpAndSettle();
    expect(
      tester.widget<NavigationRail>(find.byType(NavigationRail)).extended,
      isFalse,
    );
    await tester.tap(find.byTooltip('播放队列'));
    await tester.pumpAndSettle();
    expect(find.text('宽窄窗口测试'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('R05 shows local matches first and retries an online error', (
    tester,
  ) async {
    var searchRequests = 0;
    final client = MockClient((request) async {
      if (!request.url.path.endsWith('/search') ||
          request.url.queryParameters['sort_method'] == 'popular') {
        return http.Response('{"data":[]}', 200);
      }
      searchRequests++;
      expect(request.url.queryParameters['query'], 'tone');
      return switch (searchRequests) {
        1 => throw http.ClientException('offline', request.url),
        _ => http.Response(
          '{"data":[{"id":"online","title":"Online tone","is_streamable":true}]}',
          200,
        ),
      };
    });
    await _mount(
      tester,
      session,
      client: client,
      allowAnonymous: true,
      library: _TestLibrary([
        const Track(
          source: TrackSource.local,
          id: 'l',
          title: '设备样本',
          fileName: 'tone.wav',
        ),
      ]),
    );
    await tester.tap(find.byTooltip('搜索'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'tone');
    await tester.pump(const Duration(milliseconds: 399));
    expect(find.text('设备样本'), findsOneWidget);
    expect(searchRequests, 0);
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pumpAndSettle();
    expect(find.text('部分在线歌曲暂不可用'), findsOneWidget);
    expect(find.text('设备样本'), findsOneWidget);
    expect(searchRequests, 1);
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    final localY = tester.getTopLeft(find.text('设备样本')).dy;
    expect(localY, lessThan(tester.getTopLeft(find.text('Online tone')).dy));
    expect(searchRequests, 2);
    expect(find.byType(ChoiceChip), findsNothing);
    await tester.tap(find.byTooltip('清空搜索'));
    await tester.pumpAndSettle();
    expect(find.text('设备样本'), findsNothing);
  });

  testWidgets(
    'T06 long titles keep the controls visible and support three player gestures',
    (tester) async {
      const longTitle = '真机回归的长曲名 · 多位艺人合作的完整版现场录音与附加曲目信息';
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 610);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final engine = TestAudioPlayer();
      final audioSession = TestAudioSession();
      addTearDown(engine.close);
      addTearDown(audioSession.close);
      final player = await _mount(
        tester,
        audioSession,
        audioPlayer: engine,
        library: _TestLibrary([
          _local('first', '第一首曲目'),
          _local('long', longTitle),
          _local('last', '最后一首曲目'),
        ]),
      );
      await tester.tap(find.byIcon(Icons.library_music_outlined));
      await tester.pumpAndSettle();
      await tester.tap(find.text('本地音乐'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(longTitle));
      await tester.pumpAndSettle();
      expect(player.entries.map((entry) => entry.track.id), [
        'first',
        'long',
        'last',
      ]);
      expect(player.selected?.track.id, 'long');
      await tester.tap(find.text(longTitle).last);
      await tester.pumpAndSettle();
      final swipe = find.byKey(const ValueKey('player-swipe'));
      final title = find.descendant(of: swipe, matching: find.text(longTitle));
      expect(tester.widget<Text>(title).maxLines, 3);
      final previous = _button('上一首');
      final next = _button('下一首');
      final pause = _button('暂停').hitTestable();
      expect(pause, findsOneWidget);
      for (final control in [previous, next, pause, find.byType(Slider)]) {
        expect(tester.getRect(control).bottom, lessThanOrEqualTo(610));
      }
      await tester.tap(_button('歌曲详情').hitTestable());
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.text(longTitle),
        ),
        findsOneWidget,
      );
      await tester.tap(find.text('关闭').hitTestable());
      await tester.pumpAndSettle();
      await tester.drag(swipe, const Offset(-115, 0));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'last');
      expect(tester.widget<IconButton>(next).onPressed, isNull);
      await tester.drag(swipe, const Offset(-115, 0));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'last');
      await tester.drag(swipe, const Offset(115, 0));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'long');
      await tester.tap(previous);
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'first');
      expect(tester.widget<IconButton>(previous).onPressed, isNull);
      await tester.tap(next);
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'long');
      await tester.drag(find.byType(Slider), const Offset(-75, 0));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'long');
      expect(engine.seeks, isNotEmpty);
      final position = player.position;
      await tester.drag(swipe, const Offset(0, 118));
      await tester.pumpAndSettle();
      expect(swipe, findsNothing);
      expect(player.position, position);
      expect(player.playing, isTrue);
      await tester.tap(find.text(longTitle).last);
      await tester.pumpAndSettle();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(swipe, findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('T06 discovery seeds its ordered list on the first point play', (
    tester,
  ) async {
    final engine = TestAudioPlayer();
    final audioSession = TestAudioSession();
    addTearDown(engine.close);
    addTearDown(audioSession.close);
    final client = MockClient(
      (request) async => http.Response(
        request.url.path.endsWith('/stream')
            ? '{"data":"https://music.example/track.mp3"}'
            : '{"data":[{"id":"a","title":"热门一","is_streamable":true},{"id":"b","title":"热门二","is_streamable":true}]}',
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      ),
    );
    final player = await _mount(
      tester,
      audioSession,
      audioPlayer: engine,
      client: client,
      allowAnonymous: true,
    );
    await tester.tap(find.text('热门一'));
    await tester.pumpAndSettle();
    expect(player.entries.map((entry) => entry.track.id), ['a', 'b']);
    expect(player.selected?.track.id, 'a');
    expect(find.byKey(const ValueKey('player-swipe')), findsOneWidget);
    await tester.drag(
      find.byKey(const ValueKey('player-swipe')),
      const Offset(-90, 0),
    );
    await tester.pumpAndSettle();
    expect(player.selected?.track.id, 'b');
    await player.stop();
  });

  testWidgets('T06 search seeds only the current filtered results', (
    tester,
  ) async {
    final engine = TestAudioPlayer();
    final audioSession = TestAudioSession();
    addTearDown(engine.close);
    addTearDown(audioSession.close);
    final player = await _mount(
      tester,
      audioSession,
      audioPlayer: engine,
      library: _TestLibrary([
        _local('first', '测试 A'),
        _local('second', '测试 B'),
        _local('other', '另一首歌曲'),
      ]),
    );
    await tester.tap(find.byIcon(Icons.library_music_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.text('本地音乐'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('搜索本地音乐'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '测试');
    await tester.pumpAndSettle();
    await tester.tap(find.text('测试 B'));
    await tester.pumpAndSettle();
    expect(player.entries.map((entry) => entry.track.id), ['first', 'second']);
    expect(player.selected?.track.id, 'second');
    expect(player.hasPrevious, isTrue);
    expect(player.hasNext, isFalse);
  });

  testWidgets(
    'T11 cover opens lyrics and returns without restarting playback',
    (tester) async {
      final engine = TestAudioPlayer();
      final audioSession = TestAudioSession();
      final preferences = AppPreferences();
      addTearDown(engine.close);
      addTearDown(audioSession.close);
      addTearDown(preferences.dispose);
      final first = _local('first', '第一首示例');
      final second = _local('second', '第二首示例');
      await preferences.saveLyrics(first, '[00:01.00]第一句\n[00:08.50]第二句');
      await preferences.saveLyrics(second, '直接显示纯文本歌词');
      final player = await _mount(
        tester,
        audioSession,
        audioPlayer: engine,
        preferences: preferences,
        library: _TestLibrary([first, second]),
      );
      await tester.tap(find.text(first.title));
      await tester.pumpAndSettle();
      final cover = find.byTooltip('查看歌词');
      final returnToCover = find.byTooltip('返回封面');
      expect(find.widgetWithText(ChoiceChip, '歌词'), findsNothing);
      expect(find.text('第二句'), findsNothing);
      expect(returnToCover, findsNothing);
      await tester.tap(cover);
      await tester.pumpAndSettle();
      expect(cover, findsNothing);
      await tester.tap(find.text('第二句'));
      await tester.pumpAndSettle();
      expect(engine.seeks.last, const Duration(milliseconds: 8500));
      expect(
        tester.widget<Text>(find.text('第二句')).style?.fontWeight,
        FontWeight.w700,
      );
      final position = player.position;
      await tester.tap(returnToCover);
      await tester.pumpAndSettle();
      expect(find.text('第二句'), findsNothing);
      expect(player.position, position);
      expect(player.playing, isTrue);
      await tester.tap(cover);
      await tester.pumpAndSettle();
      await tester.drag(
        find.byKey(const ValueKey('player-swipe')),
        const Offset(-110, 0),
      );
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, second.id);
      expect(find.text('直接显示纯文本歌词'), findsOneWidget);
      expect(find.text('第二句'), findsNothing);
    },
  );

  testWidgets('R09 about discloses local copies and online queries', (
    tester,
  ) async {
    await _mount(tester, session);
    expect(find.text('暂无可播放的歌曲'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.library_music_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('设置'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关于听屿'));
    await tester.pumpAndSettle();
    expect(find.textContaining('原文件保留'), findsOneWidget);
    expect(find.textContaining('统一搜索会将搜索词发送给支持在线查询的服务'), findsOneWidget);
    expect(find.textContaining('从本地音乐页发起的搜索只在设备处理'), findsOneWidget);
    for (final label in ['在线接口条款', '在线服务隐私政策', '开放音乐许可']) {
      expect(find.widgetWithText(TextButton, label), findsOneWidget);
    }
  });

  test(
    'T10 restores preferences and keeps the last value on save failure',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'tingyu-preferences-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final file = File('${directory.path}/preferences.json');
      await file.writeAsString('{"theme":"forest","language":"ja"}');
      final initial = await AppPreferences.load(file);
      addTearDown(initial.dispose);
      expect(initial.theme, AppTheme.forest);
      final favorite = Track(
        source: TrackSource.audius,
        id: 'favorite',
        title: '喜欢的在线歌',
        genre: 'Rock',
        fileUri: Uri.https('audio.example', '/short-lived.mp3'),
      );
      final disliked = _local('one', '不喜欢的本地歌');
      await Future.wait([
        initial.update(AppTheme.midnight),
        initial.toggleFeedback(favorite, TrackFeedback.like),
        initial.toggleFeedback(disliked, TrackFeedback.dislike),
      ]);
      final restored = await AppPreferences.load(file);
      addTearDown(restored.dispose);
      expect(restored.theme, AppTheme.midnight);
      expect(restored.likedTracks.single.title, favorite.title);
      expect(restored.likedTracks.single.genre, 'Rock');
      expect(restored.likedTracks.single.fileUri, isNull);
      expect(restored.feedbackFor(disliked), TrackFeedback.dislike);

      // A directory at the destination makes the atomic replacement fail.
      await file.delete();
      final blocker = await Directory(file.path).create();
      await expectLater(
        restored.update(AppTheme.blue),
        throwsA(isA<FileSystemException>()),
      );
      expect(restored.theme, AppTheme.midnight);
      await expectLater(
        restored.toggleFeedback(favorite, TrackFeedback.dislike),
        throwsA(isA<FileSystemException>()),
      );
      expect(restored.feedbackFor(favorite), TrackFeedback.like);
      await blocker.delete();
      await restored.update(AppTheme.blue);
      await restored.toggleFeedback(favorite, TrackFeedback.dislike);
      expect(restored.likedTracks, isEmpty);
      expect(restored.feedbackFor(favorite), TrackFeedback.dislike);
      await restored.toggleFeedback(favorite, TrackFeedback.dislike);
      expect(restored.feedbackFor(favorite), isNull);
      expect(restored.theme, AppTheme.blue);
    },
  );

  test('T10 uses each theme’s surface text color for both heading sizes', () {
    for (final option in AppTheme.values) {
      final theme = option.data;
      expect(theme.textTheme.headlineLarge!.color, theme.colorScheme.onSurface);
      expect(theme.textTheme.headlineSmall!.color, theme.colorScheme.onSurface);
    }
  });

  testWidgets('T10 switches themes without losing the active page or queue', (
    tester,
  ) async {
    final player = await _mount(tester, session);
    await player.enqueue(_local('one', '样本'));
    await tester.tap(find.byIcon(Icons.library_music_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('设置'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('外观主题'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('午夜墨'));
    await tester.pumpAndSettle();
    expect(
      Theme.of(tester.element(find.text('午夜墨'))).brightness,
      Brightness.dark,
    );
    await tester.tap(find.text('克莱因蓝'));
    await tester.pumpAndSettle();
    expect(
      Theme.of(tester.element(find.text('克莱因蓝'))).colorScheme.primary,
      const Color(0xFF002FA7),
    );
    expect(find.text('外观主题'), findsOneWidget);
    expect(player.entries.single.track.title, '样本');
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.text('播放方式'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('随机播放'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('列表循环'));
    await tester.pumpAndSettle();
    expect(player.shuffle, isTrue);
    expect(player.repeat.name, 'all');
    expect(player.entries.single.track.title, '样本');
  });

  testWidgets(
    'T11–T12 displays original metadata and keeps gated tracks out of the chart',
    (tester) async {
      const title = '海の窓 · 봄 · Café 🎵';
      const description = '海边的现场录音\n밤하늘 · こんにちは · مرحبًا';
      final client = MockClient((request) async {
        if (request.url.path.endsWith('/latest') ||
            request.url.queryParameters.containsKey('offset') ||
            request.url.queryParameters['sort_method'] == 'popular') {
          return _jsonResponse([]);
        }
        expect(request.url.path, '/v1/tracks/trending');
        return http.Response(
          '{"data":['
          '{"id":"restricted","title":"不可播放","is_streamable":true,"is_stream_gated":true},'
          '{"id":"open","title":"$title","description":"海边的现场录音\\n밤하늘 · こんにちは · مرحبًا","is_streamable":true}'
          ']}',
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      });
      await _mount(tester, session, client: client, allowAnonymous: true);
      expect(find.text('热门歌曲'), findsOneWidget);
      expect(find.widgetWithText(ChoiceChip, '热门'), findsOneWidget);
      expect(find.text(title), findsOneWidget);
      expect(find.text('不可播放'), findsNothing);
      await _songAction(tester, title, '歌曲详情');
      expect(find.text('简介'), findsOneWidget);
      expect(find.text(description), findsOneWidget);
      expect(find.text('歌词'), findsNothing);
    },
  );

  testWidgets(
    'T12 hot songs list filters unmatched recordings and rechecks playback permission',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 720);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final engine = TestAudioPlayer();
      final audioSession = TestAudioSession();
      addTearDown(engine.close);
      addTearDown(audioSession.close);
      final streamRequests = <String>[];
      final client = MockClient((request) async {
        final path = request.url.path;
        if (request.url.host == 'api.audius.co') {
          if (path == '/v1/tracks/chart/stream') {
            streamRequests.add(path);
            return _jsonResponse('https://audio.example/chart.mp3');
          }
          if (path == '/v1/tracks/search' ||
              path == '/v1/tracks/latest' ||
              request.url.queryParameters.containsKey('offset')) {
            return _jsonResponse([]);
          }
          expect(path, '/v1/tracks/trending');
          return _jsonResponse([
            {'id': 'chart', 'title': '榜单曲目', 'is_streamable': true},
          ]);
        }
        if (path == '/hot-songs') {
          const first = {
            'id': 'rec-first',
            'title': '夜风',
            'artist': '测试艺人',
            'recordingVersion': '原版',
            'recordingVerified': true,
            'fullPlaybackAllowed': true,
          };
          return _jsonResponse({
            'updatedAt': '2026-12-05T12:00:00Z',
            'tracks': [
              first,
              {...first, 'title': '重复记录'},
              {
                ...first,
                'id': 'rec-alt',
                'title': '翻唱未核验',
                'recordingVerified': false,
              },
              {
                ...first,
                'id': 'rec-preview',
                'title': '只有试听',
                'fullPlaybackAllowed': false,
              },
              {
                ...first,
                'id': 'rec-live',
                'title': '晨风 (Live)',
                'recordingVersion': 'Live',
              },
            ],
          });
        }
        streamRequests.add(path);
        if (path == '/hot-songs/rec-first/stream') {
          return _jsonResponse({'fullPlaybackAllowed': false});
        }
        expect(path, '/hot-songs/rec-live/stream');
        return _jsonResponse({
          'fullPlaybackAllowed': true,
          'url': 'https://audio.example/approved/live.mp3',
        });
      });
      final player = await _mount(
        tester,
        audioSession,
        client: client,
        audioPlayer: engine,
        allowAnonymous: true,
        hotSongsEndpoint: 'https://catalog.example/hot-songs',
      );
      expect(find.text('热门歌曲'), findsOneWidget);
      expect(find.text('榜单曲目'), findsOneWidget);
      expect(find.text('夜风'), findsOneWidget);
      expect(find.text('HIFIVE'), findsNothing);
      await tester.tap(find.byTooltip('搜索'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '夜风');
      await tester.pumpAndSettle();
      expect(find.widgetWithText(ListTile, '夜风'), findsOneWidget);
      await tester.tap(find.byTooltip('返回'));
      await tester.pumpAndSettle();
      expect(find.text('夜风'), findsOneWidget);
      expect(find.text('晨风 (Live)'), findsOneWidget);
      expect(find.text('翻唱未核验'), findsNothing);
      expect(find.text('只有试听'), findsNothing);
      expect(find.text('重复记录'), findsNothing);
      await _songAction(tester, '晨风 (Live)', '歌曲详情');
      expect(find.text('录音版本　Live'), findsOneWidget);
      await tester.tap(find.text('关闭'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('夜风'));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'chart');
      expect(player.entries.map((entry) => entry.track.id), [
        'rec-first',
        'chart',
        'rec-live',
      ]);
      await player.skipToNext();
      await tester.pumpAndSettle();
      expect(streamRequests, [
        '/hot-songs/rec-first/stream',
        '/v1/tracks/chart/stream',
        '/hot-songs/rec-live/stream',
      ]);
      expect(player.selected?.track.title, '晨风 (Live)');
      expect(player.playing, isTrue);
    },
  );

  testWidgets('T12 preserves other songs when one catalog is unavailable', (
    tester,
  ) async {
    final client = MockClient((request) async {
      if (request.url.host == 'catalog.example') {
        return http.Response('', 503);
      }
      return _jsonResponse([
        {'id': 'chart', 'title': 'Audius 榜单曲目', 'is_streamable': true},
      ]);
    });
    await _mount(
      tester,
      session,
      client: client,
      allowAnonymous: true,
      hotSongsEndpoint: 'https://catalog.example/hot-songs',
    );
    expect(find.text('热门歌曲'), findsOneWidget);
    expect(find.text('部分在线歌曲暂不可用'), findsOneWidget);
    expect(find.text('Audius 榜单曲目'), findsOneWidget);
  });

  testWidgets(
    'T12 standalone recordings are absent and local music remains searchable',
    (tester) async {
      await _mount(
        tester,
        session,
        library: _TestLibrary([_local('test', '我的音乐')]),
      );
      expect(find.text('开放录音'), findsNothing);
      expect(find.text('我的音乐'), findsOneWidget);
      await tester.tap(find.byTooltip('搜索'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '我的音乐');
      await tester.pumpAndSettle();
      expect(find.widgetWithText(ListTile, '我的音乐'), findsOneWidget);
    },
  );

  testWidgets(
    'fresh discovery interleaves ranked languages below its rotating shortcuts',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(375, 790);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final engine = TestAudioPlayer();
      final audioSession = TestAudioSession();
      addTearDown(engine.close);
      addTearDown(audioSession.close);
      Map<String, Object> track(
        String id,
        String title, {
        String? tags,
        String? language,
      }) => {
        'id': id,
        'title': title,
        'is_streamable': true,
        'tags': ?tags,
        'language': ?language,
      };
      final queries = <String>{};
      final player = await _mount(
        tester,
        audioSession,
        audioPlayer: engine,
        allowAnonymous: true,
        client: MockClient((request) async {
          if (request.url.path.endsWith('/stream')) {
            return _jsonResponse('https://music.example/songs.mp3');
          }
          if (request.url.path.endsWith('/trending')) {
            expect(request.url.queryParameters['time'], 'week');
            return _jsonResponse([track('weekly', 'Weekly chart')]);
          }
          expect(request.url.queryParameters['sort_method'], 'popular');
          final query = request.url.queryParameters['query']!;
          queries.add(query);
          return _jsonResponse(switch (query) {
            'mandopop' => [track('chinese', '第一首华语', language: 'zh-Hant')],
            'english vocals' => [
              track('english', 'English hit', tags: 'pop,english'),
            ],
            'español' => [
              track('rejected', 'False Match'),
              {
                ...track('longmix', 'Long DJ Mix', tags: 'spanish'),
                'duration': 4771,
              },
              track('spanish', 'La Noche', tags: 'latin,español'),
            ],
            _ => throw StateError('Unexpected discovery query $query'),
          });
        }),
      );
      expect(queries, {'mandopop', 'english vocals', 'español'});
      expect(find.text('热门歌曲'), findsOneWidget);
      expect(find.text('随心听'), findsOneWidget);
      expect(find.text('第一首华语'), findsOneWidget);
      expect(find.text('False Match'), findsNothing);
      expect(find.text('Long DJ Mix'), findsNothing);

      await tester.pump(const Duration(seconds: 7));
      await tester.pumpAndSettle();
      expect(find.text('我喜欢的歌曲'), findsOneWidget);
      expect(find.byTooltip('上一张横幅'), findsNothing);
      expect(find.byTooltip('下一张横幅'), findsNothing);
      await tester.drag(
        find.byKey(const ValueKey('discover-carousel')),
        const Offset(-320, 0),
      );
      await tester.pumpAndSettle();
      expect(find.text('随心听'), findsOneWidget);
      await tester.drag(
        find.byKey(const ValueKey('discover-carousel')),
        const Offset(310, 0),
      );
      await tester.pumpAndSettle();
      expect(find.text('我喜欢的歌曲'), findsOneWidget);
      await tester.tap(find.text('第一首华语'));
      await tester.pumpAndSettle();
      expect(player.entries.map((entry) => entry.track.id), [
        'chinese',
        'english',
        'spanish',
        'weekly',
      ]);
      expect(tester.takeException(), isNull);
      await player.stop();
    },
  );

  testWidgets(
    'feedback personalizes discovery and favorites play in their own queue',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(375, 800);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final engine = TestAudioPlayer();
      final audioSession = TestAudioSession();
      addTearDown(engine.close);
      addTearDown(audioSession.close);
      Map<String, Object> song(
        String id,
        String title,
        String artist,
        String genre,
      ) => {
        'id': id,
        'title': title,
        'user': {'name': artist},
        'genre': genre,
        'is_streamable': true,
      };
      final favorite = song('favorite', '收藏样本', '同个乐队', 'Rock');
      final disliked = song('disliked', '跳过这首', '另一个乐队', 'Rock');
      final genreRequests = <String>[];
      final client = MockClient((request) async {
        if (request.url.path.endsWith('/stream')) {
          return _jsonResponse('https://music.example/track.mp3');
        }
        if (request.url.path.endsWith('/latest') ||
            request.url.queryParameters.containsKey('offset') ||
            request.url.queryParameters['sort_method'] == 'popular') {
          return _jsonResponse([]);
        }
        if (request.url.path.endsWith('/search')) {
          return _jsonResponse([disliked]);
        }
        expect(request.url.queryParameters['time'], 'week');
        if (request.url.queryParameters['genre'] case final genre?) {
          genreRequests.add(genre);
          return _jsonResponse([
            disliked,
            song('more', '同曲风新歌', '其他艺人', 'Rock'),
          ]);
        }
        return _jsonResponse([
          song('popular', '榜首歌曲', '流行艺人', 'Pop'),
          favorite,
          disliked,
          song('related', '同个乐队的新歌', '同个乐队', 'Pop'),
        ]);
      });
      final player = await _mount(
        tester,
        audioSession,
        audioPlayer: engine,
        client: client,
        allowAnonymous: true,
        library: _TestLibrary([_local('my-local', '本地样本')]),
      );
      expect(find.text('热门歌曲'), findsOneWidget);
      await tester.tap(find.text('收藏样本'));
      await tester.pumpAndSettle();
      expect(player.entries.map((entry) => entry.track.id), [
        'popular',
        'favorite',
        'disliked',
        'related',
      ]);
      await tester.tap(find.byTooltip('喜欢'));
      await tester.pumpAndSettle();
      expect(find.byTooltip('取消喜欢'), findsOneWidget);
      expect(genreRequests, ['Rock']);
      await tester.tap(find.byTooltip('收起播放页'));
      await tester.pumpAndSettle();

      await _songAction(tester, '跳过这首', '不喜欢');
      expect(find.text('跳过这首'), findsNothing);
      expect(player.entries.map((entry) => entry.track.id), [
        'popular',
        'favorite',
        'related',
      ]);
      expect(find.widgetWithText(ChoiceChip, '为你推荐'), findsOneWidget);
      await tester.tap(find.widgetWithText(ChoiceChip, '为你推荐'));
      await tester.pumpAndSettle();
      expect(find.text('同曲风新歌'), findsOneWidget);
      expect(find.text('跳过这首'), findsNothing);
      await tester.tap(find.text('同个乐队的新歌'));
      await tester.pumpAndSettle();
      expect(player.entries.take(2).map((entry) => entry.track.id), [
        'related',
        'more',
      ]);
      await tester.tap(find.byTooltip('不喜欢'));
      await tester.pumpAndSettle();
      expect(player.selected?.track.id, 'more');
      expect(
        player.entries.map((entry) => entry.track.id),
        isNot(contains('related')),
      );
      expect(player.playing, isTrue);
      await tester.tap(find.byTooltip('收起播放页'));
      await tester.pumpAndSettle();

      await tester.tap(find.byIcon(Icons.library_music_outlined));
      await tester.pumpAndSettle();
      await tester.tap(find.text('我喜欢的歌曲'));
      await tester.pumpAndSettle();
      expect(find.text('收藏样本'), findsOneWidget);
      await tester.tap(find.text('播放全部'));
      await tester.pumpAndSettle();
      expect(player.entries.single.track.id, 'favorite');
      expect(player.playing, isTrue);
      await _songAction(tester, '收藏样本', '取消喜欢', first: true);
      expect(find.textContaining('还没有喜欢的歌曲'), findsOneWidget);
      engine.complete();
      await tester.pumpAndSettle();
      expect(player.entries, isEmpty);
      expect(player.playing, isFalse);

      await tester.tap(find.byIcon(Icons.explore_outlined));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(ChoiceChip, '热门'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('刷新歌曲'));
      await tester.pumpAndSettle();
      expect(find.text('跳过这首'), findsNothing);
      await tester.tap(find.byTooltip('搜索'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '跳过这首');
      await tester.pumpAndSettle();
      await _songAction(tester, '跳过这首', '取消不喜欢');
      await tester.tap(find.byTooltip('返回'));
      await tester.pumpAndSettle();
      expect(find.text('跳过这首'), findsOneWidget);
    },
  );
}

Future<void> _songAction(
  WidgetTester tester,
  String title,
  String action, {
  bool first = false,
}) async {
  final rows = find.widgetWithText(ListTile, title);
  final menu = find.descendant(
    of: first ? rows.first : rows,
    matching: find.byTooltip('歌曲操作'),
  );
  await tester.ensureVisible(menu);
  await tester.tap(menu);
  await tester.pumpAndSettle();
  await tester.tap(find.text(action));
  await tester.pumpAndSettle();
}

http.Response _jsonResponse(Object data) => http.Response(
  jsonEncode({'data': data}),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<MusicHandler> _mount(
  WidgetTester tester,
  AudioSession session, {
  http.Client? client,
  bool allowAnonymous = false,
  LocalLibrary? library,
  AudioPlayer? audioPlayer,
  String? hotSongsEndpoint,
  AppPreferences? preferences,
}) async {
  final apiClient =
      client ??
      MockClient(
        (request) =>
            throw StateError('This screen should not need the network'),
      );
  addTearDown(apiClient.close);
  final catalog = AudiusCatalog(
    client: apiClient,
    apiKey: '',
    allowAnonymous: allowAnonymous,
  );

  final testLibrary = library ?? _TestLibrary(const []);
  addTearDown(testLibrary.dispose);
  final hotSongs = hotSongsEndpoint == null
      ? null
      : HifiveHotCatalog(client: apiClient, endpoint: hotSongsEndpoint);
  final player = MusicHandler(
    catalog,
    session,
    player: audioPlayer,
    hotSongs: hotSongs,
  );
  await tester.pumpWidget(
    TingyuApp(
      library: testLibrary,
      catalog: catalog,
      player: player,
      preferences: preferences,
    ),
  );
  await tester.pumpAndSettle();
  return player;
}

Finder _button(String label) => find.byWidgetPredicate(
  (widget) => widget is IconButton && widget.tooltip == label,
);

Track _local(String id, String title) => Track(
  source: TrackSource.local,
  id: id,
  title: title,
  fileUri: Uri.file('/library/$id.mp3'),
);

class _TestLibrary extends LocalLibrary {
  _TestLibrary(this.tracks) : super(Directory.systemTemp);

  @override
  final List<Track> tracks;

  @override
  Future<void> load() async {}
}
