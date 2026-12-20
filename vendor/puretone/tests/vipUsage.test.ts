import { selectPrivTier } from '@/services/kugou/privUrl';
import { preferFmVip, fmStreamChoice } from '@/services/playback/fmVip';
import { prepareStream } from '@/services/playback/streamPreparation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import * as engine from '@/services/kugou/kugouEngine';
import { echoPlayer, type PlayerStateSnapshot } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import { useAccountsStore } from '@/stores/accounts';
import { useVipHistoryStore } from '@/stores/vipHistory';
import { usePlayerStore } from '@/stores/player';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { neteaseAccount } from '@/services/playback/neteaseUsage';
import * as resolver from '@/services/playback/urlResolver';
import { guestRestricted, officialCheck, restrictedTier, type VipStreamCheck } from '@/services/playback/vipUsage';
import type { Song } from '@/types/music';

const hash = '1234567890abcdef1234567890abcdef';
const check: VipStreamCheck = { userid: '42', hash, version: 6, quality: 'flac' };
const song: Song = {
  id: 'song1', hash: 'abcabcabcabcabcabcabcabcabcabcab', title: '候鸟', artist: '歌手', album: '专辑',
  coverUrl: '', duration: 217, hashFlac: hash, mixSongId: 111, isVip: true,
};
const tier = { hash, quality: 'flac', exists: true, need_vip: true, obtainable: false, free_listen: false,
  require_vip_type: 'concept', privilege: 10, pay_type: 3 };
const response = (body: Record<string, unknown>) => ({ status: 200, body });
const catalog = response({ status: 1, quality_vip: [{ qualities: [tier] }] });
const denied = response({ status: 2, fail_process: ['vip'] });
const snapshot = (seq: number, extra: Partial<PlayerStateSnapshot> = {}): PlayerStateSnapshot => ({
  durationMs: 217000, currentTimeMs: 1500, volume: 1, speed: 1, repeatOne: false, isPlaying: true,
  isBuffering: false, trackSeq: seq, currentSongId: song.id, vipCheck: check, ...extra,
});

const db = new Map<string, string>();
beforeEach(() => {
  db.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-19T13:00:00+08:00'));
  setActivePinia(createPinia());
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) => db.has(key) ? JSON.parse(db.get(key)!) : fallback);
  vi.spyOn(echoSystem, 'kvSetJson').mockImplementation(async (key, value) => { db.set(key, JSON.stringify(value)); });
  vi.spyOn(echoPlayer, 'getState').mockResolvedValue(snapshot(1));
  vi.spyOn(engine, 'callKugouRoute').mockImplementation(async path => path === '/privilege/lite' ? catalog : denied);
  const accounts = useAccountsStore();
  accounts.activeUserId = '42';
  accounts.accounts = [{ userid: '42', token: 'never-persist', nickname: '测试', addedAt: 1, lastUsedAt: 1,
    avatar: '', tvipEndTime: '2032-01-01 00:00:00' }];
});
afterEach(() => {
  neteaseAccount.value = null;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('VIP playback evidence', () => {
  const tracker = { musicpack_advance: 1, all_quality_free: 0, identity_block: 0 };
  const mp3 = { hash: song.hash, quality: '128', level: 2, status: 0, fail_process: 12, privilege: 10, pay_type: 3 };
  const standard = response({ status: 1, data: [{ relate_goods: [mp3], trans_param: { ogg_128_hash: hash } }],
    quality_vip: [{ qualities: [{ ...tier, quality: '128', extname: 'ogg' }] }] });
  const full = 'https://audio.invalid/standard.mp3';
  const signed = { ...response({ status: 1, hash: song.hash, url: [full], priv_status: 1, bitRate: 128000,
    timeLength: 217, tracker_through: tracker }), playbackUserId: '42' };
  const refused = response({ status: 2, fail_process: ['pkg', 'buy'], tracker_through: tracker });

  it('requests the actual MP3 even when the catalogue displays OGG, then verifies the same file as a guest', async () => {
    vi.spyOn(engine.kugouApi, 'getSongPrivilegeLite').mockResolvedValue(standard);
    const getUrl = vi.spyOn(engine.kugouApi, 'getSongUrl').mockResolvedValue(signed);
    const resolved = await resolver.resolvePlayableStream(song, '128', { officialOnly: true });
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(getUrl).toHaveBeenCalledWith(song.hash, '128', expect.objectContaining({ albumAudioId: 111 }));
    expect(resolved.vipCheck).toMatchObject({ hash: song.hash, musicPackage: true, quality: '128', userid: '42' });
    vi.mocked(engine.callKugouRoute).mockResolvedValueOnce(standard).mockResolvedValueOnce(refused);
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(1, { vipCheck: resolved.vipCheck }));
    const h = useVipHistoryStore();
    h.begin(1);
    await h.observe(1, song);
    expect(engine.callKugouRoute).toHaveBeenLastCalledWith('/song/url',
      expect.objectContaining({ hash: song.hash, quality: '128', album_audio_id: 111 }),
      { skipAuth: true, skipVerification: true });
    expect(h.totalPlays).toBe(1);
    expect(h.songs[0]).toMatchObject({ source: 'kugou', song: { id: song.id } });
    expect(JSON.stringify([...db.values()])).not.toContain(full);
    expect(JSON.stringify([...db.values()])).not.toContain('musicPackage');
  });

  it('rejects standard playback when the signed file, music package or guest restriction is ambiguous', async () => {
    const probe = (data = {}) => officialCheck({ ...signed, body: { ...signed.body, ...data } }, song.hash, '128', 5, full);
    for (const change of [{hash}, {hash:''}, {priv_status:10}, {url:['another']}, {is_buy:1}, {is_purchased:1},
      {tracker_through:{...tracker, musicpack_advance:0}}, {tracker_through:{...tracker, identity_block:1}}]) {
      expect(probe(change)).toBeUndefined();
    }
    const proof = probe()!;
    expect(restrictedTier(standard.body, proof)).toBe(true);
    expect(restrictedTier(standard.body, { ...proof, musicPackage:undefined })).toBe(false);
    for (const diff of [{hash}, {pay_type:0}, {status:1}, {free_listen:1}, {fail_process:0}, {quality:'320'}]) {
      expect(restrictedTier({ ...standard.body, data:[{relate_goods:[{...mp3, ...diff}]}] }, proof)).toBe(false);
    }
    for (const body of [{status:1,url:[full]}, {status:2,fail_process:['buy']}, {status:1,free_part:1},
      {...refused.body,error_code:20028}, {...refused.body,hash}, {...refused.body,backupUrl:[full]}]) {
      expect(guestRestricted(response(body), song.hash, true)).toBe(false);
    }
  });

  it('checks the package refusal alongside an exact paid tier, never buy-only or an identity block', () => {
    const tracker = { musicpack_advance: 1, all_quality_free: 0, identity_block: 0 };
    const pkg = { status: 2, fail_process: ['pkg','buy'], tracker_through: tracker };
    expect(guestRestricted(response(pkg), hash)).toBe(true);
    for (const change of [{ identity_block: 1 }, { all_quality_free: 1 }, { musicpack_advance: 0 }]) {
      expect(guestRestricted(response({ ...pkg, tracker_through: { ...tracker, ...change } }), hash)).toBe(false);
    }
    expect(guestRestricted(response({ ...pkg, fail_process: ['buy'] }), hash)).toBe(false);
    expect(guestRestricted(response({ ...pkg, backupUrl: ['full'] }), hash)).toBe(false);
  });

  it('isolates v6 mirrors, ignoring the parent preview and never counting a different hash or a full guest URL', () => {
    const full = 'https://audio.invalid/full.flac';
    const make = (data: object, parent = {}) => selectPrivTier({ status: 1, data: [{
      hash: 'catalog', info: {tracker_type:'part', tracker_url:['https://audio.invalid/trial']},
      relate_goods: [{ quality: '128', hash: 'catalog' }, { ...tier, ...data }], ...parent,
    }] }, hash, 'flac');
    const member = { status: 1, fail_process: 0, info: { tracker_status:1, tracker_type:'full', tracker_url:[full, 'https://audio.invalid/2'] } };
    const guest = { status: 0, fail_process:12, info: { tracker_status:2, tracker_type:'none', tracker_url:[] } };
    const authenticated = (body: Record<string, unknown>) => officialCheck({ ...response(body), playbackUserId:'42' }, hash, 'flac', 6, full);
    expect(resolver.pickPrivUrlForQuality(make(member),'flac')).toBe(full);
    expect(authenticated(make(member))).toEqual(check);
    expect(authenticated(make(member, { is_purchased: 1 }))).toBeUndefined();
    expect(guestRestricted(response(make(guest)),hash)).toBe(true);
    expect(guestRestricted(response(make(member)),hash)).toBe(false);
    for (const diff of [{ hash:'changed' }, { quality:'320' }, { fail_process:36 }, { pay_type:1 },
      { info: { ...guest.info, tracker_url:[full] } }, { info: { ...guest.info, tracker_status:0 } }]) {
      expect(guestRestricted(response(make({ ...guest, ...diff })), hash)).toBe(false);
    }
    for (const diff of [{ hash:'changed' }, { quality:'320' }, { info:{ ...member.info, tracker_type:'part' } }]) {
      expect(resolver.pickPrivUrlForQuality(make({ ...member, ...diff }), 'flac')).toBe('');
    }
  });

  it('keeps rejected checks out of memory and durable VIP history',async()=>{
    const history=useVipHistoryStore();
    for (let i=1;i<=21;i++){
      history.begin(i);
      vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(i));
      vi.mocked(engine.callKugouRoute).mockResolvedValueOnce(catalog).mockResolvedValueOnce(response({ status:1,url:['guest-full'] }));
      await history.observe(i,song);
    }
    expect(history.songs).toHaveLength(0);
    expect(history).not.toHaveProperty('recentFm');
    expect(history.totalPlays).toBe(0);
    expect(db.size).toBe(0);
  });

  it('rechecks late stream metadata without repeating guest requests or accepting stale evidence', async () => {
    const h = useVipHistoryStore();
    vi.mocked(echoPlayer.getState)
      .mockResolvedValueOnce(snapshot(1, { currentSongId: 'previous' }))
      .mockResolvedValueOnce(snapshot(1, { vipCheck: undefined }));
    h.begin(1);
    await h.observe(1, song);
    await h.observe(1, song);
    expect(echoPlayer.getState).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(600);
    await h.observe(1, song);
    expect(engine.callKugouRoute).not.toHaveBeenCalled();
    expect(h.confirmedSong).toBeNull();
    vi.advanceTimersByTime(1200);
    await h.observe(1, song);
    await h.observe(1, song);
    expect(h.confirmedSong).toBe(song);
    expect(h.totalPlays).toBe(1);
    expect(engine.callKugouRoute).toHaveBeenCalledTimes(2);
  });

  it('only accepts the signed-in official tier, never a preview, downgrade, purchase or changed recording', () => {
    const full = { status: 1, url: ['low', '', 'full'] };
    const probe = (overrides = {}, url = 'full', playbackUserId = '42') =>
      officialCheck({ ...response({ ...full, ...overrides }), playbackUserId }, hash, 'flac', 6, url);
    expect(probe()).toEqual(check);
    expect(probe({}, 'low')).toBeUndefined();
    expect(probe({}, 'full', '')).toBeUndefined();
    for (const invalid of [{is_buy: 1}, {is_free_part: 1}, {data: [{priv_status: 10}]}, {hash: 'other'},
      {status: 2}, {fail_process: ['buy']}, {error_code: 20028}]) expect(probe(invalid)).toBeUndefined();
  });

  it('matches the actual quality hash and rejects free listening and ambiguous paywalls', () => {
    expect(restrictedTier(catalog.body, check)).toBe(true);
    expect(restrictedTier({...catalog.body, status: 0}, check)).toBe(false);
    expect(guestRestricted({...denied, status: 502}, hash)).toBe(false);
    for (const different of [{quality: '128'}, {hash: 'other'}, {free_listen: true}, {need_vip: false},
      {obtainable: true}, {pay_type: 1}, {privilege: 0}, {require_vip_type: ''}]) {
      expect(restrictedTier({quality_vip: [{qualities: [{ ...tier, ...different }]}]}, check)).toBe(false);
    }
    for (const body of [{status: 1, url: ['full']}, {status: 2, url: ['full'], fail_process: ['vip']},
      {status: 2, fail_process: ['buy']}, {status: 2, fail_process: ['login']}, {status: 2, error_code: 20028, fail_process: ['buy']},
      {status: 3, fail_process: ['vip']}, {status: 1}, {}]) expect(guestRestricted(response(body), hash)).toBe(false);
    expect(guestRestricted(response({ status: 1, free_part: 1 }), hash)).toBe(true);
    expect(guestRestricted(denied, hash)).toBe(true);
  });

  it.each([{isPlaying:false}, {isBuffering:true}, {durationMs:30000}, {currentSongId:'other'}, {vipCheck:undefined},
    {trackSeq:2}, {vipCheck:{...check,userid:'wrong'}}])('does not count an unrelated or inactive native stream %j', async extra => {
    const h = useVipHistoryStore();
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(1, extra));
    h.begin(1);
    await h.observe(1, song);
    expect(h.totalPlays).toBe(0);
    expect(engine.callKugouRoute).not.toHaveBeenCalled();
  });

  it('ignores guest, expired, local, cloud and plugin songs regardless of the VIP tag', async () => {
    const h = useVipHistoryStore(), account = useAccountsStore().activeAccount!;
    for (const [i, extra] of [{localFilePath:'local'}, {isCloudTrack:true}, {sourcePluginId:'other'}].entries()) {
      h.begin(i+1);
      vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(i+1));
      await h.observe(i+1, {...song, ...extra});
    }
    account.tvipEndTime='2021-01-01 00:00:00';
    account.isVip=true;
    h.begin(4);
    await h.observe(4, song);
    account.token='';
    await h.observe(4, song);
    expect(h.totalPlays).toBe(0);
    expect(engine.callKugouRoute).not.toHaveBeenCalled();
  });

  it('counts once per real play, even through recovery, and persists only safe replay fields', async () => {
    const h = useVipHistoryStore();
    const item = {...song, resolvedUrl:'private-url', resolvedHeaders:{token:'never-persist'}};
    h.begin(1);
    await Promise.all([h.observe(1, item), h.observe(1, item)]);
    expect(engine.callKugouRoute).toHaveBeenCalledWith('/song/url/new', {
      hash, quality: 'flac', album_audio_id: 111,
    }, {skipAuth:true,skipVerification:true});
    expect(h.confirmedSong).toBe(item);
    expect(h.todaySongs).toBe(1);
    h.begin(2,true);
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(2));
    await h.observe(2, item);
    expect(h.totalPlays).toBe(1);
    h.begin(3);
    expect(h.confirmedSong).toBeNull();
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(3));
    await h.observe(3, item);
    expect(h.songs).toHaveLength(1);
    expect(h.totalPlays).toBe(2);
    expect(h.todaySongs).toBe(1);
    expect([...db.values()].join()).not.toMatch(/private-url|never-persist/);
    vi.advanceTimersByTime(86400000);
    setActivePinia(createPinia());
    const restored = useVipHistoryStore();
    await restored.hydrate();
    expect(restored.todaySongs).toBe(0);
    expect(restored.totalPlays).toBe(2);
    expect(restored.songs[0].song.hash).toBe(song.hash);
    expect(restored.confirmedSong).toBeNull();
  });

  it('discards delayed responses after skipping or changing accounts', async () => {
    const h = useVipHistoryStore();
    h.begin(1);
    const first = h.observe(1, song);
    h.begin(2);
    await first;
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(2));
    const next = h.observe(2, song);
    useAccountsStore().markSessionExpired();
    await next;
    expect(h.confirmedSong).toBeNull();
    expect(h.totalPlays).toBe(0);
  });

  it('requires guest restrictions, never treating network failures as evidence', async () => {
    const h = useVipHistoryStore();
    vi.mocked(engine.callKugouRoute).mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('timeout'));
    h.begin(1);
    await h.observe(1,song);
    vi.mocked(engine.callKugouRoute).mockResolvedValueOnce(catalog).mockResolvedValueOnce(response({ status:1, url:['full'] }));
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(2));
    h.begin(2);
    await h.observe(2,song);
    expect(h.totalPlays).toBe(0);
  });

  it('requires progress, deduplicates native retries, counts a replay and clears the badge on a skip', async () => {
    vi.spyOn(echoPlayer, 'onTimeUpdate').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onTrackAutoAdvanced').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onStateChange').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'pause').mockResolvedValue(undefined);
    vi.spyOn(echoPlayer, 'load').mockResolvedValue(undefined);
    vi.spyOn(engine.kugouApi, 'getRelatedSongs').mockReturnValue(new Promise(() => {}));
    vi.spyOn(resolver, 'resolvePlayableStream').mockResolvedValue({
      url: 'https://example.invalid/full', sourceTag:'无损 FLAC', quality:'flac', isUnblocked:false, vipCheck:check,
    });
    const player=usePlayerStore();
    await player.hydrate();
    const tick=vi.mocked(echoPlayer.onTimeUpdate).mock.calls[0][0];
    await player.playSong(song);
    const load=vi.mocked(echoPlayer.load).mock.calls[0][0];
    expect(load.vipCheck).toEqual(check);
    expect(player.currentUsesVip).toBe(false);
    const h=useVipHistoryStore();
    const ev={trackSeq:load.trackSeq,sampledAt:Date.now(),durationMs:217000,currentTimeMs:1000};
    tick({...ev,isPlaying:false});
    expect(h.totalPlays).toBe(0);
    tick({...ev,isPlaying:true});
    await vi.advanceTimersByTimeAsync(0);
    expect(h.totalPlays).toBe(1);
    expect(player.currentUsesVip).toBe(true);
    const advance = vi.mocked(echoPlayer.onTrackAutoAdvanced).mock.calls[0][0];
    for (const [delta, isRecovery] of [[1, true], [2, false]] as const) {
      const trackSeq = load.trackSeq + delta;
      vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(trackSeq, {isRecovery}));
      advance({queueIndex:0, trackSeq, isRecovery});
      tick({...ev,trackSeq,isPlaying:true});
      await vi.advanceTimersByTimeAsync(0);
      expect(player.currentUsesVip).toBe(true);
      expect(h.totalPlays).toBe(isRecovery ? 1 : 2);
    }
    await player.playSong({...song,id:'new',hash:'second'});
    expect(player.currentUsesVip).toBe(false);
  });
});

describe('personal FM stream choice', () => {
  const external = { ...song, id:'qqm_85',hash:'',sourcePluginId:'melune-qq-music',
    fm: {source:'qq' as const,lane:'taste' as const} };
  const ordinary = () => ({sourceTag:'QQ音乐',quality:'flac' as const,isUnblocked:true,url:'ordinary'});
  const official = {url:'official',isUnblocked:false,quality:'flac' as const,sourceTag:'无损',vipCheck:check};
  it('starts 20 manual skips without waiting on stalled VIP comparisons and reuses the ready result later',async()=>{
    const lookup=vi.spyOn(engine.kugouApi,'searchSongs').mockImplementation(async()=>{
      await new Promise(r=>setTimeout(r,1100));
      return { songs:[song],total:1 };
    });
    const streams = Array.from({length:20},(_,i)=>({...ordinary(),url:'ready-'+i}));
    const queue = streams.map((_,i)=>({...external,id:'qqm_'+i}));
    vi.spyOn(resolver,'resolvePlayableStream').mockImplementation(async (track,_quality,options)=>
      options?.officialOnly ? official : streams[Number(track.id.slice(4))]);
    const first = await prepareStream(queue[0],'flac',{});
    expect(first).toBe(streams[0]);
    expect(lookup).not.toHaveBeenCalled();
    const background = queue.map(track=>prepareStream(track,'flac',{},200));
    const played: string[] = [];
    for (const track of queue) {
      void prepareStream(track,'flac',{}).then(res=>played.push(res.url));
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(played).toEqual(streams.map(s=>s.url));
    await vi.advanceTimersByTimeAsync(200);
    expect(await Promise.all(background)).toEqual(streams);
    await vi.advanceTimersByTimeAsync(900);
    expect((await prepareStream(queue[0],'flac',{})).url).toBe('official');
    expect((await prepareStream({...queue[0],queuedByUser:true},'flac',{})).url).toBe('ready-0');
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(useVipHistoryStore().totalPlays).toBe(0);
  });
  it('uses source order only after comparing quality and confirmed grants, including native playback',async()=>{
    const ne='melune-netease-cloud';
    const preferred=['kugou',ne];
    neteaseAccount.value={session:'ne',uid:'11',likes:[]};
    const neCheck = {version:'netease' as const,session:'ne',trackId:'12',quality:'flac' as const,proof:'ok'};
    const base={...ordinary(),url:'ne',sourceTag:'网易云账号源',vipCheck:neCheck};
    const track={...external,id:'ncm_12',sourcePluginId:ne};
    vi.spyOn(pluginRuntime,'confirmNetease').mockResolvedValue('member');
    vi.spyOn(engine.kugouApi,'searchSongs').mockResolvedValue({songs:[song],total:1});
    const kg=vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    await preferFmVip(track,base,1000,'flac',preferred);
    expect(fmStreamChoice(base,preferred).url).toBe('official');
    expect(fmStreamChoice(base,[ne,'kugou']).url).toBe('ne');
    resolver.setCachedResolvedStream(track,'flac',base);
    expect(resolver.fmNativeStream(track,'flac',preferred)).toMatchObject({resolvedUrl:'official'});
    expect(resolver.fmNativeStream(track,'flac',[ne,'kugou'])).toMatchObject({resolvedUrl:'ne'});
    resolver.clearCachedResolvedStream();
    kg.mockResolvedValueOnce({...official,vipCheck:undefined});
    expect((await preferFmVip(track,{...base},1000,'flac',preferred)).url).toBe('ne');
    kg.mockResolvedValueOnce({...official,vipCheck:undefined});
    expect((await preferFmVip(track,{...base,vipCheck:undefined},1000,'flac',preferred)).url).toBe('official');
  });
  it('keeps higher quality over a lower VIP and discards a late stream after changing accounts',async()=>{
    neteaseAccount.value={session:'ne',uid:'11',likes:[]};
    const ne=vi.spyOn(pluginRuntime,'resolveFallbackAudio').mockResolvedValue({quality:'high',url:'free-hi',sourceTag:'网易云'});
    const track={...song,fm:external.fm};
    const base={...official};
    expect((await preferFmVip(track,base,500,'high',['kugou'])).url).toBe('free-hi');
    expect(fmStreamChoice(base).vipCheck).toBeUndefined();
    expect((await preferFmVip(track,{...official},500,'flac',['kugou'])).url).toBe('official');
    ne.mockResolvedValueOnce({quality:'high',url:'preview',sourceTag:'试听片段'});
    expect((await preferFmVip(track,{...official},500,'high',['kugou'])).url).toBe('official');
    const pending=preferFmVip(track,{...official},500,'high',['kugou']);
    neteaseAccount.value={session:'new',uid:'12',likes:[]};
    expect((await pending).url).toBe('official');
    expect(fmStreamChoice(base)).toBe(base);
  });
  it('prefers a higher verified tier over the first verified reply, and uses the best ready grant at the deadline', async () => {
    neteaseAccount.value = {session:'ne', uid:'11', likes:[]};
    vi.spyOn(pluginRuntime,'confirmNetease').mockResolvedValue('member');
    vi.spyOn(pluginRuntime,'resolveFallbackAudio').mockResolvedValue({ quality:'128', sourceTag:'网易云',url:'ne-url',
      vipCheck:{version:'netease',session:'ne',trackId:'12', quality:'128',proof:'ok'} });
    vi.spyOn(engine.kugouApi,'searchSongs').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 500));
      return {songs:[song], total:1};
    });
    vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    const base = {...ordinary(),quality:'128' as const};
    const early = preferFmVip(external,base,250,'flac');
    const later = preferFmVip(external,base,1350,'flac');
    await vi.advanceTimersByTimeAsync(250);
    expect((await early).url).toBe('ne-url');
    await vi.advanceTimersByTimeAsync(250);
    expect((await later).url).toBe('official');
    expect(fmStreamChoice(base).url).toBe('official');
  });
  it('prefers a guest-restricted, same-quality recording and counts it only after verified playback',async()=>{
    vi.spyOn(engine.kugouApi,'searchSongs').mockResolvedValue({songs:[song],total:1});
    vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    const base=ordinary();
    const selected=await preferFmVip(external,base);
    expect(selected.url).toBe('official');
    expect(fmStreamChoice(base)).toBe(selected);
    const history=useVipHistoryStore();
    expect(history.totalPlays).toBe(0);
    vi.mocked(echoPlayer.getState).mockResolvedValue(snapshot(1,{currentSongId:external.id,vipCheck:selected.vipCheck}));
    history.begin(1);
    await history.observe(1,external);
    expect(history.totalPlays).toBe(1);
    expect(history.confirmedSong).toBe(external);
    useAccountsStore().activeUserId='';
    expect(fmStreamChoice(base)).toBe(base);
  });
  it('refuses a version change, a downgrade, a free stream and a pinned override',async()=>{
    const lookup=vi.spyOn(engine.kugouApi,'searchSongs').mockResolvedValue({songs:[song],total:1});
    const resolve=vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    lookup.mockResolvedValueOnce({songs:[{...song,title:song.title+' (Live)'},{...song,duration:222}],total:2});
    expect((await preferFmVip(external,ordinary())).url).toBe('ordinary');
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockResolvedValueOnce({...official,quality:'320'});
    expect((await preferFmVip(external,ordinary())).url).toBe('ordinary');
    vi.mocked(engine.callKugouRoute).mockResolvedValueOnce(catalog).mockResolvedValueOnce(response({status:1,url:['free']}));
    expect((await preferFmVip(external,ordinary())).url).toBe('ordinary');
    expect((await preferFmVip(external,{...ordinary(),pinned:true})).url).toBe('ordinary');
    expect(lookup).toHaveBeenCalledTimes(3);
  });
  it('probes the preferred quality when the first resolver fell to 128k, without lowering a 320k stream',async()=>{
    vi.spyOn(engine.kugouApi,'searchSongs').mockResolvedValue({ songs:[song],total:1 });
    const resolve=vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    expect((await preferFmVip(external,{ ...ordinary(),quality:'128' },1350,'flac')).url).toBe('official');
    expect(resolve).toHaveBeenCalledWith(song,'flac',{ officialOnly:true });
    resolve.mockResolvedValueOnce({...official,quality:'128'});
    expect((await preferFmVip(external,{ ...ordinary(),quality:'320' },1350,'flac')).url).toBe('ordinary');
  });

  it('lets a late successful comparison serve the next request without blocking a manual skip',async()=>{
    const base=ordinary();
    const search=vi.spyOn(engine.kugouApi,'searchSongs').mockImplementation(async()=>{
      await new Promise(r=>setTimeout(r,1700));
      return { songs:[song],total:1 };
    });
    vi.spyOn(resolver,'resolvePlayableStream').mockResolvedValue(official);
    const manual=preferFmVip(external,base);
    const prefetch=preferFmVip(external,base,4200);
    await vi.advanceTimersByTimeAsync(1350);
    expect(await manual).toBe(base);
    expect(fmStreamChoice(base)).toBe(base);
    await vi.advanceTimersByTimeAsync(350);
    expect((await prefetch).url).toBe('official');
    expect(fmStreamChoice(base).url).toBe('official');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('tries another matching release without selecting a duplicate hash or a live recording',async()=>{
    vi.spyOn(engine.kugouApi,'searchSongs').mockResolvedValue({songs:[song,song,{...song,title:'候鸟 Live'},{...song,hash:'second'}],total:4});
    const resolve=vi.spyOn(resolver,'resolvePlayableStream').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(official);
    expect((await preferFmVip(external,ordinary())).url).toBe('official');
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve.mock.calls[1][0].hash).toBe('second');
  });

  it('bounds a stalled comparison so it cannot block the playing queue',async()=>{
    vi.spyOn(engine.kugouApi,'searchSongs').mockImplementation(()=>new Promise(()=>{}));
    const pick=preferFmVip(external,ordinary(),300);
    await vi.advanceTimersByTimeAsync(300);
    expect((await pick).url).toBe('ordinary');
  });
});
