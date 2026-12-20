import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { echoPlayer } from '@/native/echoPlayer';
import { formatLocalDate } from '@/utils/date';
import { getTrackKey } from '@/services/playback/trackUtils';
import { NETEASE_ID, neteaseAccount, type NeteaseGrant } from '@/services/playback/neteaseUsage';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { checkKugouAccess, hasListeningMembership, isFullPlayback, sameFmRecording } from '@/services/playback/vipUsage';
import { useAccountsStore } from './accounts';
import type { Song } from '@/types/music';

const KEY = 'stats.vipPlays.v1';
interface Entry {
  song: Song; count: number; lastPlayedAt: number;
  source?: 'netease' | 'kugou'; timedCount?: number;
}

// Local history only. Store replayable catalogue metadata, never credentials or streaming URLs.
function catalogueSong(s: Song): Song {
  return {
    id: s.id, hash: s.hash, title: s.title, artist: s.artist, album: s.album, albumId: s.albumId,
    coverUrl: s.coverUrl, duration: s.duration, mixSongId: s.mixSongId,
    hash320: s.hash320, hashFlac: s.hashFlac, hashHigh: s.hashHigh,
  };
}

export const useVipHistoryStore = defineStore('vipHistory', () => {
  const accounts = useAccountsStore();
  const history = ref<Record<string, Entry>>({});
  const today = ref(formatLocalDate());
  const songs = computed(() => Object.values(history.value).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt));
  const totalPlays = computed(() => songs.value.reduce((n, row) => n + row.count, 0));
  const todaySongs = computed(() => songs.value.filter(row => formatLocalDate(new Date(row.lastPlayedAt)) === today.value).length);
  const neteasePlays = computed(() => songs.value.reduce((n, row) => n + (row.source === 'netease' ? row.count : 0), 0));
  const timedPlays = computed(() => songs.value.reduce((n, row) => n + (row.timedCount || 0), 0));
  const confirmed = shallowRef<{ song: Song; userid: string; grant?: NeteaseGrant } | null>(null);
  const confirmedSong = computed(() => {
    const c = confirmed.value;
    if (!c) return null;
    if (c.grant) return neteaseAccount.value?.session === c.userid ? c.song : null;
    return accounts.isLoggedIn && accounts.activeUserId === c.userid ? c.song : null;
  });
  const activeGrant = computed(() => confirmedSong.value ? confirmed.value?.grant : undefined);
  let play = { seq: 0, checked: false, counted: false, probes: 0, nextProbeAt: 0 };
  let writes = Promise.resolve();

  function refreshDate() {
    today.value = formatLocalDate();
  }

  async function hydrate() {
    history.value = await echoSystem.kvGetJson<Record<string, Entry>>(KEY, {}) || {};
    refreshDate();
  }

  function begin(seq: number, recovery = false) {
    if (play.seq === seq) return;
    confirmed.value = null;
    play = { seq, checked: false, counted: recovery && play.counted, probes: 0, nextProbeAt: 0 };
  }

  async function observe(seq: number, song: Song) {
    const active = play;
    const account = accounts.activeAccount;
    if (active.seq !== seq || active.checked || Date.now() < active.nextProbeAt) return;
    const session = neteaseAccount.value?.session;
    if (!session && (!accounts.isLoggedIn || !hasListeningMembership(account))) return;
    active.checked = true;
    active.probes++;
    const snapshot = await echoPlayer.getState().catch(() => null);
    if (active !== play) return;
    // A time tick can precede the new stream's metadata on a seamless transition.
    // Retry only the local snapshot. Never repeat the account/guest comparison.
    if (!snapshot || snapshot.trackSeq !== seq || snapshot.currentSongId !== song.id ||
        !snapshot.isPlaying || snapshot.isBuffering || !snapshot.durationMs ||
        !snapshot.vipCheck || !isFullPlayback(song, snapshot.durationMs)) {
      if (active.probes < 3) {
        active.checked = false;
        active.nextProbeAt = Date.now() + 600 * active.probes;
      }
      return;
    }
    const check = snapshot.vipCheck;
    let record: Song;
    let timed = false;
    if (check.version === 'netease') {
      if (!session || session !== check.session || !/^\d+$/.test(check.trackId) ||
          (song.id.startsWith('ncm_') && song.id !== 'ncm_' + check.trackId)) return;
      const grant = await pluginRuntime.confirmNetease(check).catch(() => null);
      if ((grant !== 'member' && grant !== 'timed') || active !== play || neteaseAccount.value?.session !== session) {
        return;
      }
      confirmed.value = { song, userid: session, grant };
      timed = grant === 'timed';
      record = { id: 'ncm_' + check.trackId, hash: '', sourcePluginId: NETEASE_ID,
        title: song.title, artist: song.artist, album: song.album, coverUrl: song.coverUrl, duration: song.duration };
    } else {
      const current = () => active === play && accounts.isLoggedIn && accounts.activeAccount?.userid === account?.userid && hasListeningMembership(accounts.activeAccount);
      if (check.recording && !sameFmRecording(song, check.recording)) return;
      const official = check.recording ? { ...check.recording, album: song.album, coverUrl: song.coverUrl } : song;
      if (!account || check.userid !== account.userid || !current()) return;
      const result = await checkKugouAccess(official, check);
      if (!current()) return;
      if (result !== '酷狗 VIP') return;
      confirmed.value = { song, userid: account.userid };
      record = catalogueSong(official);
    }
    if (active.counted) return;
    active.counted = true;
    refreshDate();
    const key = getTrackKey(record);
    const old = history.value[key];
    history.value[key] = { song: record, count: (old?.count || 0) + 1, lastPlayedAt: Date.now(),
      source: check.version === 'netease' ? 'netease' : 'kugou', timedCount: (old?.timedCount || 0) + Number(timed) };
    writes = writes.then(() => echoSystem.kvSetJson(KEY, history.value)).catch(() => {});
    await writes;
  }

  return { songs, totalPlays, todaySongs, neteasePlays, timedPlays, confirmedSong, activeGrant, refreshDate, hydrate, begin, observe };
});
