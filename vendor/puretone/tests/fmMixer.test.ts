import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FmLane, FmSource, Song } from '@/types/music';
import { mixFmSongs, FM_LANES, FM_SOURCES, PERSONAL_SOURCES } from '@/services/playback/fmMixer';
import { activeWorks, addSignal, playlistAffinity, readProfile, rememberWork, tasteScores, listenPoints, type FmSession } from '@/services/playback/fmProfile';
import { fmWorkKeys, filterFmVersions } from '@/services/playback/fmRecommendations';
import { externalFmRequests } from '@/services/playback/fmDiscovery';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { fmNativeStream, getCachedResolvedStream, setCachedResolvedStream, clearCachedResolvedStream, PREFETCH_TTL_MS } from '@/services/playback/urlResolver';
import { getCachedPlayability, resetKugouPlayability, setPlayability } from '@/services/playback/playability';

function track(id: string, lane: FmLane = 'taste', source: FmSource = 'kugou'): Song {
  return { id, hash: '', title: id, artist: 'A' + id, album: 'L' + id, duration: 180, coverUrl: '', fm: { lane, source } };
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); clearCachedResolvedStream(); });

describe('FM selection', () => {
  it.each([true,false])('keeps lane and source targets across independent refills with personalization %s', personalized => {
    const targets = personalized ? PERSONAL_SOURCES : FM_SOURCES;
    const all: Song[] = [];
    let backlog: Song[] = [];
    for (const source of Object.keys(FM_SOURCES) as FmSource[]) {
      for (const lane of Object.keys(FM_LANES) as FmLane[]) {
        for (let i = 0; i < 30; i++) backlog.push(track(source + lane + i, lane, source));
      }
    }
    for (const size of [24, 7, 18, 24, 17, 10]) {
      const batch = mixFmSongs(backlog, all, size, { personalized });
      expect(batch).toHaveLength(size);
      backlog = backlog.filter(s => !batch.includes(s));
      all.push(...batch);
    }
    expect(new Set(all.flatMap(fmWorkKeys)).size).toBe(100);
    for (let i = 0; i <= 80; i++) {
      const window = all.slice(i, i + 20);
      for (const [key, target] of Object.entries(FM_LANES)) {
        expect(window.filter(s => s.fm?.lane === key)).toHaveLength(target);
      }
      for (const [key, target] of Object.entries(targets)) {
        expect(window.filter(s => s.fm?.source === key)).toHaveLength(target);
      }
    }
  });
  it('spreads credits, albums, style, collections, and retains scarce candidates', () => {
    const a = track('a');
    const seed = { ...a, artist: '甲 / 乙', album: '一', genre: '摇滚', fm: { ...a.fm!, collection: 'list' } };
    const previous = [seed, seed, seed];
    const options = [
      { ...track('b'), artist: '乙' }, { ...track('c'), album: '一' },
      { ...track('d'), genre: '摇滚' }, { ...track('e'), fm: { ...a.fm!, collection: 'list' } },
      track('ok'),
    ];
    const picked = mixFmSongs(options, previous, 5);
    expect(picked[0].id).toBe('ok');
    expect(picked).toHaveLength(5);
    const spread = mixFmSongs(Array.from({length: 60}, (_, i) => ({ ...track('s' + i), artist: 'A' + Math.floor(i / 4) })), [], 30);
    for (let i = 0; i < 30; i++) {
      const artist = spread[i].artist;
      expect(spread.slice(Math.max(0, i - 4), i).some(s => s.artist === artist)).toBe(false);
      expect(spread.slice(Math.max(0, i - 19), i).filter(s => s.artist === artist).length).toBeLessThan(2);
    }
  });
  it('removes the six simulated leak cases plus catalogue and translation aliases', () => {
    const liked = ['海岸','竈門炭治郎のうた（灶门炭治郎之歌）'].map(s => track(s));
    const variants = ['海岸（翻唱版）', '海岸 - Remix', '海岸·合唱版', '海岸 - 吉他弹唱', '海岸｜治愈版', '海岸粤语版',
      '灶门炭治郎之歌', '另一种名字（原曲《海岸》）', '真正的新歌', '我的吉他'].map((s, i) => track(s, 'taste', i % 2 ? 'qq' : 'netease'));
    variants.push({ ...track('别名'), originalTitle: '海岸' });
    expect(filterFmVersions(variants, liked).map(s => s.title)).toEqual(['真正的新歌','我的吉他']);
    expect(mixFmSongs([track('海岸'), ...variants], [], 12).filter(s => fmWorkKeys(s).includes('海岸'))).toHaveLength(1);
  });
  it('only releases a work after 30 days AND 300 distinct newer works', () => {
    const profile = readProfile();
    rememberWork(profile, track('old'), 0);
    const later = 31 * 86400000;
    for (let i = 0; i < 299; i++) rememberWork(profile, track('s' + i), later);
    expect(activeWorks(profile, later)[0].keys).toContain('old');
    rememberWork(profile, track('s1'), later);
    expect(activeWorks(profile, later)[0].keys).toContain('old');
    rememberWork(profile, track('last'), later);
    expect(activeWorks(profile, later)).toHaveLength(300);
    rememberWork(profile, track('more'), later);
    expect(activeWorks(profile, later)).toHaveLength(301);
    expect(activeWorks(profile, later * 2)).toHaveLength(300);
  });
  it('learns from short skips, completions, preference and session recency', () => {
    expect([4, 5, 14, 15, 60, 90].map(s => listenPoints(s, 100, true))).toEqual([-3,-2,-2,0,1,3]);
    expect(listenPoints(2, 100, false)).toBe(0);
    const profile = readProfile();
    const session: FmSession = [];
    const recent = track('recent');
    const older = track('older');
    addSignal(profile, [], older, 6, Date.now() - 8 * 86400000);
    addSignal(profile, session, recent, 6);
    const scores = tasteScores(profile, session, [track('like')], []);
    expect(scores.get('artist:arecent')).toBeGreaterThan(scores.get('artist:aolder')!);
    expect(mixFmSongs([older, recent], [], 1, { scores })[0]).toBe(recent);
    expect(mixFmSongs([older, recent], [], 1, { scores, avoid: new Set(['artist:arecent']) })[0]).toBe(older);
  });

  it('uses playlist preferences across providers without counting repeats or cancelling negative feedback', () => {
    const liked = track('heart');
    const seed = track('seed', 'taste', 'netease');
    const copy = {...seed,id:'copy'};
    const profile = readProfile();
    const candidate = {...track('new'),artist:seed.artist};
    const weights = playlistAffinity([copy,seed,{...liked,id:'other'}],[liked]);
    expect(weights).toEqual(playlistAffinity([seed],[]));
    const scores = tasteScores(profile, [], [liked], [], Date.now(), weights);
    expect(scores.get('artist:aseed')).toBeLessThan(scores.get('artist:aheart')!);
    expect(mixFmSongs([track('other'),candidate],[],1,{scores})).toEqual([candidate]);
    addSignal(profile,[],seed,-3);
    expect(tasteScores(profile,[],[],[],Date.now(),weights)).toEqual(tasteScores(profile,[],[],[]));
  });
  it('ignores relabelled providers and works with a partial outage', async () => {
    const ids = ['melune-netease-cloud', 'melune-qq-music', 'melune-qishui-music'];
    vi.spyOn(pluginRuntime,'listSearchProviders').mockReturnValue(ids.map(id => ({id, pluginId:id, label:id})));
    vi.spyOn(pluginRuntime,'discoverFm').mockImplementation(async id => {
      if (id === ids[1]) throw Error('offline');
      return { songs: id === ids[0] ? [track('ncm_123')] : [track('qishui_trend_456'), track('kg'), track('qishui_789')] };
    });
    const out: Song[] = [];
    await Promise.allSettled(externalFmRequests(1, [], new Map(), songs => { out.push(...songs); }));
    expect(out.map(s => s.fm?.source)).toEqual(['netease','qishui']);
    expect(out.map(s => s.id)).toEqual(['ncm_123','qishui_789']);
  });
  it('rechecks KuGou access on VIP refresh without dropping prepared external FM tracks', async () => {
    vi.useFakeTimers();
    const external = { ...track('ncm_99', 'style', 'netease'), sourcePluginId: 'melune-netease-cloud' };
    const official = track('catalogue');
    const blocked = track('trial');
    const stream = { url: 'https://example.invalid/song', quality: '320' as const, sourceTag: '网易云源', isUnblocked: true };
    setCachedResolvedStream(external, '320', stream);
    setCachedResolvedStream(official, '320', { ...stream, sourceTag: '标准 128k', quality: '128', isUnblocked: false });
    setPlayability(blocked, false);
    setPlayability(external, true);
    const prepared = fmNativeStream(external, '320');
    vi.advanceTimersByTime(500);

    await resetKugouPlayability();

    expect(getCachedResolvedStream(official, '320')).toBeNull();
    expect(getCachedPlayability(blocked)).toBeUndefined();
    expect(getCachedPlayability(external)).toBe(true);
    expect(prepared).toMatchObject({ resolvedUrl: stream.url });
    expect(fmNativeStream(external, '320')).toEqual(prepared);
  });

  it('does not persist or extend the lifetime of a prepared external stream', () => {
    vi.useFakeTimers();
    const s = { ...track('ncm_1','taste','netease'), sourcePluginId: 'melune-netease-cloud' };
    const url = 'https://example.invalid/fm';
    setCachedResolvedStream(s,'320',{ url, quality:'320', sourceTag:'网易云源', isUnblocked:true, headers:{ Referer:'test' } });
    const spec = fmNativeStream(s,'320');
    expect(spec).toMatchObject({ resolvedUrl:url, externalHeaders:{ Referer:'test' } });
    expect(JSON.stringify(s)).not.toContain(url);
    vi.advanceTimersByTime(15000);
    expect(fmNativeStream(s,'320')).toEqual(spec);
    vi.advanceTimersByTime(PREFETCH_TTL_MS);
    expect(fmNativeStream(s,'320')).toEqual({});
  });
});

describe('default station admission', () => {
  it('checks every artist in each window, including boundary positions and full-width duet credits', async () => {
    const { fmWindowTier } = await import('@/services/playback/fmMixer');
    const candidate = { ...track('featured'), artist: '甲／乙' };
    const context = Array.from({ length: 20 }, (_, i) => track('old' + i));
    for (const [i, expected] of [[0, 0], [1, 0], [6, 0], [12, 1], [15, 2], [17, 3], [19, 4]]) {
      context[i].artist = '歌手' + i + ' feat. 乙';
      expect(fmWindowTier(candidate, context)).toBe(expected);
    }
    expect(mixFmSongs([candidate], context, 1, { maxTier: 0 })).toEqual([]);
    const fresh = track('fresh');
    expect(mixFmSongs([candidate, fresh], context, 1)[0]).toBe(fresh);
    const album = [0, 1].map(i => ({ ...track('album' + i), album: candidate.album }));
    expect(fmWindowTier(candidate, album)).toBe(1);
    expect(fmWindowTier(candidate, album.concat(Array.from({ length: 8 }, (_, i) => track('other' + i))))).toBe(0);
  });

  it('shares one two-song expansion budget across internal and external searches', async () => {
    const ids = ['melune-netease-cloud', 'melune-qq-music'];
    vi.spyOn(pluginRuntime,'listSearchProviders').mockReturnValue(ids.map(id => ({id, pluginId:id, label:id})));
    const make = (id: string) => ({ ...track(id), artist: '甲' });
    vi.spyOn(pluginRuntime, 'discoverFm').mockImplementation(async id => ({
      songs: id === ids[0] ? [{ ...make('ncm_internal'), fm: { ...track('s').fm!, artistSearch: true } }] : [],
    }));
    vi.spyOn(pluginRuntime, 'searchViaProvider').mockImplementation(async id => ({
      songs: [1,2,3].map(n => make((id === ids[0] ? 'ncm_' : 'qqm_') + n)), total: 3,
    }));
    const out: Song[] = [];
    await Promise.all(externalFmRequests(0, [make('seed')], new Map(), songs => { out.push(...songs); }));
    expect(out).toHaveLength(2);
    expect(out.every(song => song.fm?.artistSearch)).toBe(true);
  });

  it('recognizes version tags while retaining the same words in original titles', async () => {
    const { isNonStandardFmVersion } = await import('@/services/playback/fmVersions');
    for (const title of ['Long Live','Live Forever','Cover Me','Hey DJ','Demo','Recovery','夜的钢琴曲']) {
      expect(isNonStandardFmVersion(title), title).toBe(false);
    }
    for (const title of ['曲名 (Live)','曲名（伴奏）','曲名 (2024Live)','曲名(DJ小明版)','曲名 - Remix','歌名 (Acoustic)']) {
      expect(isNonStandardFmVersion(title), title).toBe(true);
    }
  });
});
