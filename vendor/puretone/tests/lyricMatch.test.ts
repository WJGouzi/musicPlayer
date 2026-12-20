import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLyricsCache, fetchLyricsForSong, parseKrcText, parseLrcText } from '@/services/playback/krcParser';
import { alignLyrics, corroborates, matchLyrics } from '@/services/playback/lyricMatch';
import { kugouApi } from '@/services/kugou/kugouEngine';
import * as http from '@/native/echoHttp';
import type { Song } from '@/types/music';


const song: Song = { id: 'ncm_1379456709', hash: '', title: '把孤独当做晚餐', artist: '井胧',
  album: '把孤独当做晚餐', duration: 176, coverUrl: '', sourcePluginId: 'melune-netease-cloud' };
const local = { ...song, id: 'kg', hash: 'ABC', mixSongId: 22, sourcePluginId: undefined };
const timeline = ['00:00.000', '00:01.000', '00:22.711', '00:27.620', '01:20.000', '02:41.563', '02:47.590']
  .map((v,i) => '[' + v + ']示例' + i).join('\n');
const json = (data: unknown) => ({ status: 200, url: '', headers: {}, setCookies: [], bodyEncoding: 'utf8' as const, body: JSON.stringify(data) });
const kgRow = { id: 'ok', song: song.title, singer: song.artist, duration: 175804, accesskey: 'mock' };
const download = (text: string) => ({ status: 200, body: { content: Buffer.from(text).toString('base64') } });

describe('lyrics for the actual recording', () => {
  beforeEach(() => {
    clearLyricsCache();
    vi.spyOn(kugouApi, 'searchLyric').mockResolvedValue({status: 200, body: {candidates: []}});
    vi.spyOn(kugouApi, 'downloadLyric').mockResolvedValue(download(timeline));
    vi.spyOn(http, 'nativeHttpRequest').mockResolvedValue(json({}));
  });
  afterEach(() => { vi.restoreAllMocks(); clearLyricsCache(); });

  it('uses the saved NetEase id without a text search and does not share lyrics across releases', async () => {
    vi.mocked(http.nativeHttpRequest).mockResolvedValue(json({ lrc: { lyric: timeline } }));
    const first = await fetchLyricsForSong(song);
    expect(first.source).toBe('netease');
    expect(first.lines[2].startMs).toBe(22711);
    expect(http.nativeHttpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('id=1379456709&') }));
    expect(kugouApi.searchLyric).not.toHaveBeenCalled();
    await fetchLyricsForSong(song);
    expect(http.nativeHttpRequest).toHaveBeenCalledTimes(1);
    await fetchLyricsForSong({ ...song, id: 'ncm_888' });
    await fetchLyricsForSong(local, { neteaseId: '999' });
    expect(vi.mocked(http.nativeHttpRequest).mock.calls.map(c => new URL(c[0].url).searchParams.get('id')))
      .toEqual(['1379456709','888','999']);
  });

  it('rejects near titles, covers, DJ, edits and different durations even when they sort first', async () => {
    const bad = [
      { ...kgRow, song: '把孤独当作晚餐' }, { ...kgRow, singer: '另一位' },
      { ...kgRow, song: song.title + ' (Live)' }, { ...kgRow, duration: 90932 },
    ].map((v, i) => ({ ...v, id: 'bad' + i }));
    vi.mocked(kugouApi.searchLyric).mockResolvedValue({ status: 200, body: {candidates: [...bad, kgRow]} });
    const match = await fetchLyricsForSong(local);
    expect(kugouApi.searchLyric).toHaveBeenCalledWith('井胧 - 把孤独当做晚餐','ABC',176000,22);
    expect(kugouApi.downloadLyric).toHaveBeenCalledTimes(1);
    expect(kugouApi.downloadLyric).toHaveBeenCalledWith('ok','mock','krc');
    expect(match.source).toBe('kugou-lrc');
    expect(http.nativeHttpRequest).not.toHaveBeenCalled();
    const candidate = {id: 'x', title: song.title, artists: ['井胧'], durationMs: 176000};
    expect(matchLyrics(local, [candidate, { ...candidate, id:'y',hash:'abc' }])[0].id).toBe('y');
  });

  it('searches past the first five NetEase results, matching artist, duration and edition', async () => {
    const wrong = { id: 12, name: song.title + 'MIX', artists:[{name:'DJ'}], duration:90932 };
    const right = { id: 1379456709, name: song.title, artists:[{name:song.artist}], duration:175757 };
    vi.mocked(http.nativeHttpRequest).mockResolvedValueOnce(json({ result: {songs:[...Array(12).fill(wrong), right]} }))
      .mockResolvedValueOnce(json({lrc:{lyric:timeline}}));
    expect((await fetchLyricsForSong(local)).source).toBe('netease');
    expect(vi.mocked(http.nativeHttpRequest).mock.calls[1][0].url).toContain('id=1379456709&');
  });

  it('replaces incomplete or instrumental notices but preserves a partial match if nothing better exists', async () => {
    const partial = '[00:03]示例\n[00:20]片段';
    vi.mocked(http.nativeHttpRequest).mockResolvedValueOnce(json({lrc:{lyric:partial}}));
    vi.mocked(kugouApi.searchLyric).mockResolvedValueOnce({status:200,body:{candidates:[{...kgRow,id:'notice'},kgRow]}});
    vi.mocked(kugouApi.downloadLyric).mockResolvedValueOnce(download('[00:02]暂无歌词'));
    const full = await fetchLyricsForSong(song);
    expect(full.source).toBe('kugou-lrc');
    expect(full.lines).toHaveLength(7);
    vi.mocked(http.nativeHttpRequest).mockResolvedValueOnce(json({lrc:{lyric:partial}}));
    expect((await fetchLyricsForSong({...song,id:'ncm_87'})).lines).toHaveLength(2);
  });

  it('changes only on request and keeps the old lyrics if no alternate is suitable', async () => {
    vi.mocked(http.nativeHttpRequest).mockResolvedValueOnce(json({lrc:{lyric:timeline}}));
    expect((await fetchLyricsForSong(song)).source).toBe('netease');
    expect((await fetchLyricsForSong(song, {alternate:true})).source).toBe('netease');
    vi.mocked(kugouApi.searchLyric).mockResolvedValueOnce({status:200,body:{candidates:[kgRow]}});
    vi.mocked(kugouApi.downloadLyric).mockResolvedValueOnce(download(timeline.replace('22.711','23.000')));
    const other = await fetchLyricsForSong(song,{alternate:true});
    expect(other.source).toBe('kugou-lrc');
    expect((await fetchLyricsForSong(song)).lines[2].startMs).toBe(23000);
  });

  it('applies file offset once to lines and words and attaches slightly shifted translations', () => {
    const krc = parseKrcText('[offset:+250]\n[1000,1200]<100,300,0>试');
    expect(krc.lines[0]).toMatchObject({startMs:750,endMs:1950,words:[{startMs:850,durationMs:300,text:'试'}]});
    const lrc = parseLrcText('[offset:-350]\n[00:03.15]示例\n[00:10.00]第二行',
      '[00:03.18]译文\n[00:05.00]单独的译文');
    expect(lrc.lines).toHaveLength(2);
    expect(lrc.lines[0]).toMatchObject({startMs:3500,endMs:10350,translation:'译文'});
  });
});

describe('automatic lyric alignment', () => {
  const times = [6000, 21000, 42000, 68000, 103000, 120000, 155000];
  function sample(stamps: number[], source: 'netease'|'kugou-krc'|'lrclib') {
    return { source, hasWordTiming: true, hasTranslation: false,
      lines: stamps.map((ms,i) => ({startMs:ms, endMs:ms+3500, text:'测试句子'+i,
        words:[{startMs:ms+120, durationMs:250, text:'示例'}]})) };
  }
  it.each([-850, 1250])('corrects signed offset %d together with drift and word times', offset => {
    const base = sample(times,'netease');
    const other = sample(times.map(t=>t+offset+t*.005),'kugou-krc');
    const fixed = alignLyrics(base,other,175,true);
    expect(fixed.lines.map(l=>l.startMs)).toEqual(other.lines.map(l=>l.startMs));
    expect(fixed.lines[1].words?.[0].startMs).toBe(other.lines[1].startMs+121);
    expect(alignLyrics(base,other,175,false)).toBe(base);
    expect(corroborates(base,other,sample(times.map(t=>t+offset+t*.005+50),'lrclib'),175)).toBe(true);
    expect(corroborates(base,other,sample(times,'lrclib'),175)).toBe(false);
  });
  it('repairs a missing middle without moving neighbours and ignores sparse or inconsistent anchors', () => {
    const base = sample(times,'netease');
    const full = sample(times,'kugou-krc');
    base.lines.splice(3,1);
    const repaired = alignLyrics(base,full,175,false);
    expect(repaired.lines.map(l=>l.startMs)).toEqual(times);
    expect(alignLyrics(base,sample(times.slice(0,3),'kugou-krc'),175,true)).toBe(base);
    expect(alignLyrics(base,sample(times.map((t,i)=>t+(i%2?-1400:900)),'kugou-krc'),175,true)).toBe(base);
  });
});
