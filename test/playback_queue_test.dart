import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:tingyu/src/playback_queue.dart';
import 'package:tingyu/src/track.dart';

const a = Track(source: TrackSource.local, id: 'a', title: '本地 A');
const b = Track(source: TrackSource.audius, id: 'b', title: '在线 B');
const c = Track(source: TrackSource.local, id: 'c', title: '本地 C');

void main() {
  test('R06 preserves the queue after point play and distinguishes repeated entries', () {
    final queue = PlaybackQueue();
    final first = queue.add(a);
    final online = queue.add(b);
    queue.select(first);
    final local = queue.findOrInsert(c, initialTracks: [c, a, b]);
    expect(queue.entries.map((entry) => entry.id), [
      first.id,
      local.id,
      online.id,
    ]);
    final duplicate = queue.add(c);
    expect(duplicate.id, isNot(local.id));
    expect(queue.findOrInsert(b), online);
    queue.reorder(2, 3);
    expect(queue.entries.last, online);
    queue.removeWhere((entry) => entry.track.key == c.key);
    expect(queue.entries.map((entry) => entry.id), [first.id, online.id]);
  });

  test(
    'R06 plays each entry once in a random round and handles repeat modes',
    () {
      final queue = PlaybackQueue(random: Random(5));
      final first = queue.add(a);
      queue.add(b);
      queue.add(c);
      queue.select(first);
      queue.shuffleEnabled(true);
      final played = {first.id};
      for (var entry = queue.next(); entry != null; entry = queue.next()) {
        expect(played.add(entry.id), isTrue);
        queue.select(entry);
      }
      expect(played, hasLength(3));
      queue.repeat = RepeatMode.one;
      expect(queue.next(automatic: true), queue.current);
      queue.repeat = RepeatMode.all;
      expect(queue.next(), isNot(queue.current));
    },
  );

  test(
    'R07 jumps over the failing online entry and exhausts a repeating queue',
    () {
      final queue = PlaybackQueue();
      final first = queue.add(a);
      final online = queue.add(b);
      final last = queue.add(c);
      queue.select(first);
      expect(queue.next(automatic: true), online);
      queue.select(online);
      expect(queue.next(automatic: true, excluding: {online.id}), last);
      queue.select(last);
      expect(queue.next(automatic: true), isNull);
      queue.repeat = RepeatMode.all;
      expect(
        queue.next(automatic: true, excluding: {first.id, online.id, last.id}),
        isNull,
      );
    },
  );
}
