import 'dart:io';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'app.dart';
import 'audius_catalog.dart';
import 'hifive_hot_catalog.dart';
import 'local_library.dart';
import 'music_handler.dart';
import 'preferences.dart';

Future<void> startTingyu() async {
  WidgetsFlutterBinding.ensureInitialized();
  final client = http.Client();
  try {
    final support = await getApplicationSupportDirectory();
    final directory = Directory(p.join(support.path, 'TingyuLibrary'));
    await directory.create(recursive: true);
    if (Platform.isIOS) {
      await const MethodChannel('tingyu/local_storage')
          .invokeMethod<void>('excludeFromBackup', directory.path);
    }
    final catalog = AudiusCatalog(
      client: client,
      apiKey: const String.fromEnvironment('AUDIUS_API_KEY').trim(),
      allowAnonymous: kDebugMode,
    );
    final hotSongs = HifiveHotCatalog(
      client: client,
      endpoint: const String.fromEnvironment('TINGYU_HOT_SONGS_URL'),
    );
    final session = await AudioSession.instance;
    await session.configure(const AudioSessionConfiguration.music());
    final player = await AudioService.init(
      builder: () => MusicHandler(catalog, session, hotSongs: hotSongs),
      config: const AudioServiceConfig(
        androidNotificationChannelId: 'com.example.tingyu.playback',
        androidNotificationChannelName: '听屿播放',
        androidResumeOnClick: false,
      ),
    );
    final preferences = await AppPreferences.load(
      File(p.join(support.path, 'tingyu-preferences.json')),
    );
    runApp(
      TingyuApp(
        library: LocalLibrary(directory),
        catalog: catalog,
        player: player,
        preferences: preferences,
        discoverySnapshot: kDebugMode
            ? AudiusDiscoverySnapshot.read(
                await rootBundle.loadString('assets/discover-chart.json'),
                now: DateTime.now(),
              )
            : null,
      ),
    );
  } on Exception {
    client.close();
    runApp(
      const MaterialApp(
        title: '听屿',
        home: Scaffold(body: Center(child: Text('听屿无法初始化。请重新打开应用。'))),
      ),
    );
  }
}
