import { computed, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import type { Song } from '@/types/music';
import { echoSystem } from '@/native/echoSystem';
import { neteaseAccount } from '@/services/playback/neteaseUsage';
import { sameRecording } from '@/services/playback/neteaseFavorites';
import { getTrackKey } from '@/services/playback/trackUtils';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { shuffleOrder } from '@/utils/shuffleOrder';

const LEAD = 'library.playlistLead.v1';
const EDITS = 'library.playlistEdits.v1';
interface ListEdit { name?: string; added?: Song[]; removed?: string[]; hidden?: boolean }
interface Tracks { songs: Song[]; full: boolean }
const KEY = 'library.localPlaylists.v1';
interface LocalList { id: string; name: string; songs: Song[] }
export interface MusicList {
  id: string;
  name: string;
  count: number;
  coverUrl: string;
  remoteId?: string;
}

// Keep only replayable catalogue fields. Resolved network URLs, credentials,
// FM labels and temporary queue flags do not belong in a saved playlist.
function catalogue(s: Song): Song {
  const { id, title, artist, album, albumId, duration, coverUrl, hash, hash320, hashFlac, hashHigh,
    sourcePluginId, mixSongId, localFilePath, isCloudTrack, fileId, artists, originalTitle } = s;
  return { id, title, artist, album, albumId, duration, coverUrl, hash, hash320, hashFlac, hashHigh,
    sourcePluginId, mixSongId, localFilePath, isCloudTrack, fileId, artists, originalTitle,
    resolvedUrl: /^(content|file):\/\//i.test(s.resolvedUrl || '') ? s.resolvedUrl : undefined };
}

function unique(songs: Song[], existing: Song[] = []) {
  const result: Song[] = [];
  const byTitle = new Map<string, Song[]>();
  const ids = new Set<string>();
  const hashes = new Set<string>();
  for (const [i, song] of [...existing, ...songs].entries()) {
    const title = (song.originalTitle || song.title).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const group = byTitle.get(title) || [];
    if (ids.has(song.id) || (song.hash && hashes.has(song.hash.toLowerCase())) || group.some(s => sameRecording(song, s))) continue;
    if (song.id) ids.add(song.id);
    if (song.hash) hashes.add(song.hash.toLowerCase());
    group.push(song);
    byTitle.set(title, group);
    if (i >= existing.length) result.push(catalogue(song));
  }
  return result;
}

export const useMusicLists = defineStore('musicLists', () => {
  const local = shallowRef<LocalList[]>([]);
  // Imported lists remain read-only upstream. Only this account's changes are stored here.
  const edits = shallowRef<Record<string, ListEdit>>({});
  const tracks = shallowRef<Record<string, Tracks>>({});
  const requests = new Map<string, Promise<void>>();
  const order = shallowRef<string[]>([]);
  // Preserve the lead to avoid for this launch even if the remote catalogue arrives late.
  let previousLead = '';
  let hydrated = false;
  let loading: Promise<void> | undefined;
  function hydrate() {
    return loading ??= Promise.all([
      echoSystem.kvGetJson<LocalList[]>(KEY, []),
      echoSystem.kvGetJson<Record<string, ListEdit>>(EDITS, {}),
      echoSystem.kvGetJson<string>(LEAD, '').catch(() => ''),
    ]).then(([saved, changes, lead]) => {
      if (Array.isArray(saved)) local.value = saved.filter(p => p?.id && p.name && Array.isArray(p.songs));
      edits.value = changes || {};
      hydrated = true;
      shuffle(lead);
    }).catch(error => { loading = undefined; throw error; });
  }

  function clearTracks() {
    requests.clear();
    tracks.value = {};
  }
  watch(() => neteaseAccount.value?.session, clearTracks, { flush: 'sync' });

  function songsFor(id: string): Song[] {
    const mine = local.value.find(p => p.id === id);
    if (mine) return mine.songs;
    const source = tracks.value[id]?.songs;
    if (!source) return [];
    const patch = edits.value[id];
    if (!patch) return source;
    const removed = new Set(patch.removed);
    const kept = source.filter(s => !removed.has(getTrackKey(s)));
    return kept.concat(unique(patch.added || [], kept));
  }
  const all = computed<MusicList[]>(() => {
    const account = neteaseAccount.value;
    const result: MusicList[] = local.value.map(p => ({ id: p.id, name: p.name,
      coverUrl: p.songs[0]?.coverUrl || '', count: p.songs.length }));
    if (!account?.playlists) return result;
    for (const p of account.playlists) {
      const id = 'ne-' + account.uid + '-' + p.id;
      const patch = edits.value[id];
      if (patch?.hidden) continue;
      const data = tracks.value[id];
      const count = data?.full
        ? songsFor(id).length + Math.max(0, p.count - data.songs.length)
        : Math.max(0, p.count - (patch?.removed?.length || 0)) + (patch?.added?.length || 0);
      result.push({ id, remoteId: p.id, name: patch?.name || p.name, coverUrl: p.coverUrl, count });
    }
    return result;
  });

  const ordered = computed(() => {
    const byId = new Map(all.value.map(p => [p.id, p]));
    const result: MusicList[] = [];
    for (const key of order.value) {
      const item = byId.get(key);
      if (item) result.push(item);
      byId.delete(key);
    }
    return result.concat([...byId.values()]);
  });
  // Reuse this session's shelf previews and opened playlists. Sampling does
  // not fetch a catalogue or wait for a playlist during a track change.
  const neteaseSamples = computed(() => {
    const samples: Song[] = [];
    for (const list of all.value) {
      if (!list.remoteId || !tracks.value[list.id]) continue;
      const songs = songsFor(list.id);
      const size = Math.min(24, songs.length);
      for (let i = 0; i < size; i++) {
        samples.push(songs[Math.floor(i * songs.length / size)]);
        if (samples.length >= 240) return samples;
      }
    }
    return samples;
  });
  const first = computed(() => ordered.value.find(p => p.count)?.id || '');
  function shuffle(avoid = first.value) {
    if (!hydrated) return;
    previousLead = avoid;
    const ids = all.value.map(p => p.id);
    const keys = shuffleOrder(ids, avoid);
    const visible = new Set(all.value.filter(p => p.count).map(p => p.id));
    if (visible.size > 1) {
      const pos = keys.findIndex(id => visible.has(id));
      if (keys[pos] === avoid) {
        const next = keys.findIndex(id => id !== avoid && visible.has(id));
        [keys[pos], keys[next]] = [keys[next], keys[pos]];
      }
    }
    order.value = keys;
  }
  // Imported lists can arrive after local hydration. Cover art, counts and renames must not reshuffle.
  watch(() => JSON.stringify(all.value.map(p => p.id).sort()), () => {
    if (!hydrated) return;
    const ids = new Set(all.value.map(p => p.id));
    if (ids.size !== order.value.length || order.value.some(id => !ids.has(id))) shuffle(previousLead);
  });
  watch(first, id => {
    if (!hydrated || !id) return;
    void echoSystem.kvSetJson(LEAD, id).catch(() => {});
  });

  // The home shelf only needs three tracks. A late preview must never replace a full list.
  async function load(id: string, preview = false) {
    await hydrate();
    const list = all.value.find(p => p.id === id);
    if (!list) throw new Error('歌单暂不可用');
    if (!list.remoteId || tracks.value[id]?.full) return;
    if (edits.value[id]?.removed?.length) preview = false;
    if (preview && tracks.value[id]) return;
    const session = neteaseAccount.value?.session;
    if (!session) throw new Error('请刷新歌单');
    const key = preview ? id + '/preview' : id;
    const pending = requests.get(id) || requests.get(key);
    if (pending) return pending;
    const request = pluginRuntime.readNeteaseList(list.remoteId, session, preview).then(songs => {
      if (requests.get(key) !== request || neteaseAccount.value?.session !== session) throw new Error('歌单已刷新');
      if (preview && tracks.value[id]?.full) return;
      if (preview && !songs.length && list.count) throw new Error('歌单预览暂不可用');
      tracks.value = { ...tracks.value, [id]: { songs, full: !preview } };
    }).finally(() => { if (requests.get(key) === request) requests.delete(key); });
    requests.set(key, request);
    return request;
  }

  let pending = Promise.resolve();
  // Recheck the current contents inside the write queue, including when deleting an empty list.
  function edit(change: () => Promise<void>) {
    const task = pending.then(hydrate).then(change);
    pending = task.catch(() => {});
    return task;
  }
  async function saveLocal(next: LocalList[]) {
    await echoSystem.kvSetJson(KEY, next);
    local.value = next;
  }
  function validate(name: string, except?: string) {
    const clean = name.trim();
    if (!clean || clean.length > 50) throw new Error('请输入 1 至 50 个字符的歌单名称');
    if (all.value.some(p => p.id !== except && p.name === clean)) throw new Error('已有同名歌单');
    return clean;
  }
  async function create(name: string, songs: Song[] = []) {
    const id = 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    await edit(() => saveLocal([{ id, name: validate(name), songs: unique(songs) }, ...local.value]));
    return id;
  }
  function update(id: string, change: (list: LocalList) => LocalList | null) {
    return edit(async () => {
      await load(id);
      const item = all.value.find(p => p.id === id);
      if (!item) throw new Error('未找到歌单');
      const songs = songsFor(id);
      const next = change({ id, name: item.name, songs });
      if (!next && (songs.length || item.count)) throw new Error('请先移除歌单中的所有歌曲');
      if (!item.remoteId) {
        await saveLocal(next ? local.value.map(p => p.id === id ? next : p) : local.value.filter(p => p.id !== id));
        return;
      }
      const data = tracks.value[id];
      if (!data?.full) throw new Error('请先完整载入歌单');
      const patch: ListEdit = {};
      if (next) {
        if (next.name !== item.name || edits.value[id]?.name) patch.name = next.name;
        const kept = new Set(next.songs.map(getTrackKey));
        const original = new Set(data.songs.map(getTrackKey));
        patch.removed = [...original].filter(k => !kept.has(k));
        patch.added = next.songs.filter(s => !original.has(getTrackKey(s)));
      } else patch.hidden = true;
      const changes = { ...edits.value, [id]: patch };
      await echoSystem.kvSetJson(EDITS, changes);
      edits.value = changes;
    });
  }
  async function add(id: string, songs: Song[]) {
    let added = 0;
    await update(id, p => {
      const extra = unique(songs, p.songs);
      added = extra.length;
      return { ...p, songs: [...p.songs, ...extra] };
    });
    return added;
  }
  // Validate the draft and publish the new name and remaining songs in one durable write.
  function applyEdit(id: string, name: string | undefined, removals: Iterable<string>) {
    const keys = new Set(removals);
    return update(id, p => ({
      ...p,
      name: name === undefined || name === p.name ? p.name : validate(name, id),
      songs: p.songs.filter(s => !keys.has(getTrackKey(s))),
    }));
  }
  const rename = (id: string, name: string) => applyEdit(id, name, []);
  const remove = (id: string, songs: Song[]) => applyEdit(id, undefined, songs.map(getTrackKey));
  const erase = (id: string) => update(id, () => null);
  return { local, all, ordered, neteaseSamples, shuffle, hydrate, load, songsFor, clearTracks, create, add, applyEdit, rename, remove, erase };
});
