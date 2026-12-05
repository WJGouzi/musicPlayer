import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tingyu/src/audius_catalog.dart';
import 'package:tingyu/src/discovery_pager.dart';
import 'package:tingyu/src/preferences.dart';
import 'package:tingyu/src/search.dart';
import 'package:tingyu/src/track.dart';

void main() {
  test('discovery continuation advances offsets and retries a temporarily unavailable source', () async {
    var failOnce = true;
    final requested = <String>[];
    final client = MockClient((request) async {
      final path = request.url.pathSegments.last;
      final offset = request.url.queryParameters['offset'];
      requested.add('$path/$offset');
      if (path == 'latest' && failOnce) {
        failOnce = false;
        return http.Response('', 503);
      }
      final data = switch ((path, offset)) {
        ('trending', '30') => [_track('seen', 'Already queued')],
        ('latest', '0') => [
          for (var i = 0; i < 24; i++) _track('page$i', 'Song $i'),
        ],
        ('latest', '24') => [_track('last', 'Latest song')],
        _ => throw StateError(request.url.toString()),
      };
      return http.Response(jsonEncode({'data': data}), 200);
    });
    addTearDown(client.close);
    final preferences = AppPreferences();
    addTearDown(preferences.dispose);
    final pager = DiscoveryPager(
      AudiusCatalog(client: client, apiKey: '', allowAnonymous: true),
      preferences,
      personalized: false,
    );
    await expectLater(
      pager.next({'audius:seen'}),
      throwsA(isA<CatalogException>()),
    );
    expect(await pager.next({'audius:seen'}), hasLength(24));
    expect((await pager.next({})).single.id, 'last');
    expect(await pager.next({}), isEmpty);
    expect(requested, ['trending/30', 'latest/0', 'latest/0', 'latest/24']);
  });
  test(
    'R04 filters gated tracks and resolves audio at play time with the app key',
    () async {
      final seen = <Uri>[];
      final client = MockClient((request) async {
        seen.add(request.url);
        expect(request.headers['x-api-key'], 'test-public-key');
        if (request.url.path.endsWith('/stream')) {
          expect(request.url.queryParameters['no_redirect'], 'true');
          return http.Response(
            '{"data":"https://creator.example/audio.mp3"}',
            200,
          );
        }
        return http.Response(
          jsonEncode({
            'data': [
              _track('good', 'Public track'),
              {..._track('pay', 'Gated'), 'is_stream_gated': true},
              {..._track('hidden', 'Unlisted'), 'is_unlisted': true},
              {
                ..._track('restricted', 'Restricted'),
                'allowed_api_keys': ['other-app'],
              },
              {
                ..._track('inaccessible', 'Unavailable'),
                'access': {'stream': false},
              },
            ],
          }),
          200,
        );
      });
      addTearDown(client.close);
      final catalog = AudiusCatalog(
        client: client,
        apiKey: 'test-public-key',
        allowAnonymous: false,
      );
      final tracks = await catalog.trending();
      expect(tracks.single.id, 'good');
      expect(
        tracks.single.sourcePage.toString(),
        'https://audius.co/artist/track',
      );
      expect(seen, hasLength(1));
      expect((await catalog.streamUri(tracks.single)).host, 'creator.example');
      expect(seen.last.path, '/v1/tracks/good/stream');
    },
  );

  test('R04 gives useful messages for release bundles with no key and API rate limiting', () async {
    var requests = 0;
    final client = MockClient((_) async {
      requests++;
      return http.Response('{}', 429);
    });
    addTearDown(client.close);
    final disabled = AudiusCatalog(
      client: client,
      apiKey: '',
      allowAnonymous: false,
    );
    await expectLater(
      disabled.search('song'),
      throwsA(isA<CatalogException>()),
    );
    expect(requests, 0);
    final enabled = AudiusCatalog(
      client: client,
      apiKey: '',
      allowAnonymous: true,
    );
    await expectLater(
      enabled.search('song'),
      throwsA(
        isA<CatalogException>().having(
          (failure) => failure.message,
          'message',
          contains('请求过多'),
        ),
      ),
    );
  });

  testWidgets('R04 aborts an online request at eight seconds', (tester) async {
    final finishConnection = Completer<void>();
    var aborted = false;
    final client = MockClient.streaming((request, _) async {
      unawaited(
        (request as http.AbortableRequest).abortTrigger?.then((_) {
          aborted = true;
        }),
      );
      await finishConnection.future;
      throw http.RequestAbortedException(request.url);
    });
    addTearDown(client.close);
    final catalog = AudiusCatalog(
      client: client,
      apiKey: '',
      allowAnonymous: true,
    );
    final outcome = expectLater(
      catalog.search('song'),
      throwsA(
        isA<CatalogException>().having(
          (error) => error.message,
          'message',
          '连接 Audius 超时',
        ),
      ),
    );
    try {
      await tester.pump(const Duration(milliseconds: 7999));
      expect(aborted, isFalse);
      await tester.pump(const Duration(milliseconds: 1));
      expect(aborted, isTrue);
      await outcome;
    } finally {
      finishConnection.complete();
      await tester.pump();
    }
  });

  test('bundled discovery ranks eligible metadata only while the chart is recent', () {
    const payload =
        '{"updatedAt":"2026-12-05T05:00:00Z","tracks":['
        '{"id":"locked","title":"受限曲目","is_streamable":true,"is_stream_gated":true},'
        '{"id":"open","title":"可播曲目","is_streamable":true,"language":"zh-Hant"}]}';
    final updated = DateTime.utc(2026, 12, 5, 5);
    final snapshot = AudiusDiscoverySnapshot.read(payload, now: updated);
    expect(snapshot?.updatedAt, updated);
    expect(snapshot?.tracks.single.id, 'open');
    expect(
      AudiusDiscoverySnapshot.read(
        payload,
        now: updated.add(const Duration(days: 15)),
      ),
      isNull,
    );
    expect(AudiusDiscoverySnapshot.read('{', now: updated), isNull);
  });

  test(
    'R04 distinguishes expired authorization, empty and invalid audio URLs',
    () async {
      var response = http.Response('{}', 403);
      final client = MockClient((_) async => response);
      addTearDown(client.close);
      final catalog = AudiusCatalog(
        client: client,
        apiKey: 'public-key',
        allowAnonymous: false,
      );
      await expectLater(
        catalog.trending(),
        throwsA(
          isA<CatalogException>().having(
            (error) => error.message,
            'message',
            contains('凭证可能已失效'),
          ),
        ),
      );
      response = http.Response('{"data":[]}', 200);
      expect(await catalog.search('no match'), isEmpty);
      response = http.Response(
        '{"data":"http://test.example/insecure.mp3"}',
        200,
      );
      await expectLater(
        catalog.streamUri(
          const Track(source: TrackSource.audius, id: 'good', title: 'Test'),
        ),
        throwsA(
          isA<CatalogException>().having(
            (error) => error.message,
            'message',
            'Audius 暂无可用音频',
          ),
        ),
      );
    },
  );

  testWidgets(
    'R05 and R09 ignore stale requests and keep local query out of the API',
    (tester) async {
      final requests = <String, Completer<http.Response>>{};
      final client = MockClient((request) {
        final query = request.url.queryParameters['query']!;
        return (requests[query] = Completer<http.Response>()).future;
      });
      final catalog = AudiusCatalog(
        client: client,
        apiKey: '',
        allowAnonymous: true,
      );
      final search = MusicSearch(catalog);
      addTearDown(search.dispose);
      addTearDown(client.close);

      search.update(query: 'first');
      await tester.pump(const Duration(milliseconds: 401));
      search.update(query: 'second');
      await tester.pump(const Duration(milliseconds: 401));
      requests['second']!.complete(_results('second'));
      await tester.pump();
      expect(search.online.single.id, 'second');
      requests['first']!.complete(_results('first'));
      await tester.pump();
      expect(search.online.single.id, 'second');

      search.update(query: 'clear-me');
      await tester.pump(const Duration(milliseconds: 401));
      search.update(query: '   ');
      requests['clear-me']!.complete(http.Response('{}', 429));
      await tester.pump();
      expect(search.query, isEmpty);
      expect(search.online, isEmpty);
      expect(search.error, isNull);
      expect(search.loading, isFalse);

      search.update(query: 'local-only', source: SearchSource.local);
      await tester.pump(const Duration(seconds: 1));
      expect(search.online, isEmpty);
      expect(requests.keys, unorderedEquals(['first', 'second', 'clear-me']));
    },
  );
}

Map<String, Object> _track(String id, String title) => {
  'id': id,
  'title': title,
  'permalink': '/artist/track',
  'is_streamable': true,
};

http.Response _results(String id) => http.Response(
  jsonEncode({
    'data': [_track(id, id)],
  }),
  200,
);
