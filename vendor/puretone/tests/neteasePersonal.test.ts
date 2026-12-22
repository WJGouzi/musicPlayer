import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { readFileSync } from 'node:fs';
import { echoSystem } from '@/native/echoSystem';
import { echoPlayer } from '@/native/echoPlayer';
import * as http from '@/native/echoHttp';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { parseLocalPluginBundleJson } from '@/services/plugins/registryClient';
import { usePlayerStore } from '@/stores/player';
import { useVipHistoryStore } from '@/stores/vipHistory';
import { NETEASE_ID as id, neteaseAccount } from '@/services/playback/neteaseUsage';
import { mergeFavorites } from '@/services/playback/neteaseFavorites';
import { resolvePlayableStream, clearCachedResolvedStream, fmNativeStream } from '@/services/playback/urlResolver';
import { fmStreamChoice, preferFmVip } from '@/services/playback/fmVip';
import type { Song } from '@/types/music';

const bundle = parseLocalPluginBundleJson(readFileSync('src/assets/bundled-plugins/melune-netease-cloud.json', 'utf8'));
const authKey = 'ext.data.' + id + ':ncm.auth.v1';
const stored = new Map<string, string>();
const song: Song = { id:'ncm_100', hash:'', title:'夏日微风', artist:'小岛', duration:217, album:'海岸',
  coverUrl:'', sourcePluginId:id };
const profile = {code:200, profile:{userId:42,nickname:'小岛',vipType:0}};
const meta = (num:number) => ({id:num, name:num===100?song.title:'歌曲'+num, ar:[{name:song.artist}], dt:217000});
const stream = (num:number) => ({id:num,code:200,fee:1,payed:0,br:320000,size:8600000,time:217000,
  url:'https://mock.music.126.net/full'+num+'.mp3',freeTrialInfo:null});
const timed = { freeTimeTrialPrivilege:{userConsumable:true,resConsumable:true,remainTime:1200} };
const preview = { ...stream(100), freeTrialInfo:{start:0,end:30} };
let response: (path:string, guest:boolean) => unknown;
const calls:string[]=[];
let loggedIn = true;
async function activate() {
  const ok = await pluginRuntime.loadPlugin({ manifest:bundle.manifest, code:bundle.code, enabled:true,
    sourceUrl:'bundled://'+id+'.json', installedAt:1, updatedAt:1, grantedPermissions:bundle.manifest.permissions });
  expect(ok).toBe(true);
  await pluginRuntime.refreshNetease();
  await new Promise(r=>setTimeout(r,15));
}
beforeEach(() => {
  setActivePinia(createPinia());
  clearCachedResolvedStream();
  stored.clear(); calls.length=0; loggedIn=true;
  stored.set(authKey,JSON.stringify({musicU:'fake-session-not-a-real-credential',uid:'42',vipType:0}));
  vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()});
  vi.spyOn(echoSystem,'kvGetJson').mockImplementation(async (key,fallback)=>stored.has(key)?JSON.parse(stored.get(key)!):fallback);
  vi.spyOn(echoSystem,'kvSetJson').mockImplementation(async (key,obj)=>{stored.set(key,JSON.stringify(obj));});
  vi.spyOn(echoSystem,'haptic').mockImplementation(()=>{});
  response=()=>null;
  vi.spyOn(http,'nativeHttpRequest').mockImplementation(async options=>{
    const path=new URL(options.url).pathname;
    const guest=!options.headers?.Cookie?.includes('MUSIC_U=');
    calls.push(path);
    if (options.audioProbe) {
      expect(options.headers).toEqual({Range:'bytes=0-511'});
      const headers: Record<string,string> = path.includes('111') ? {'content-range':'bytes 0-511/14000'} : {};
      return {status:path.includes('108')?403:206,url:options.url,headers,setCookies:[],
        bodyEncoding:'base64',body:btoa(path.includes('107')?'<html>error</html>':'ID3audio')};
    }
    let data = await response(path,guest);
    if (!data && path.endsWith('/account/get')) data=loggedIn?profile:{code:301};
    if (!data && path.endsWith('/user/playlist')) data={code:200,playlist:[]};
    if (!data && path.endsWith('/player/url/v1')) data={code:200,data:[guest?preview:{...stream(100),...timed}]};
    return {status:200,url:options.url,headers:{},setCookies:[],bodyEncoding:'utf8',body:JSON.stringify(data||{code:200})};
  });
});
afterEach(async ()=>{
  await pluginRuntime.unloadPlugin(id);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('bundled NetEase plugin and player',()=>{
  const fromKg: Song = { ...song, id:'kg01', sourcePluginId:undefined, hash:'kg01',
    fm:{ lane:'taste',source:'kugou' } };
  const base = () => ({ quality:'128' as const, sourceTag:'标准 128k', url:'kg', isUnblocked:false });
  const same = (n:number) => ({ ...meta(n), name:song.title });
  it('finds a full 320k release beyond two previews in the title search and reuses it on skip',async()=>{
    await activate();
    let searches=0;
    response=path=>{
      if(path.endsWith('/cloudsearch/pc')) return {code:200,result:{songs:++searches===1
        ? [same(100),same(101)] : [same(101),same(102)]}};
      if(path.endsWith('/player/url/v1'))return {code:200,data:[preview,{...preview,id:101},stream(102)]};
    };
    const current=base();
    const picked=await preferFmVip(fromKg,current,1800,'flac',['kugou',id]);
    expect(picked).toMatchObject({sourcePlatform:'netease',externalId:'102',quality:'320'});
    expect(fmStreamChoice(current,['kugou',id])).toBe(picked);
    expect(searches).toBe(2);
    expect(calls.filter(p=>p.endsWith('/player/url/v1'))).toHaveLength(1);
    expect(calls.filter(p=>p.endsWith('.mp3'))).toEqual(['/full102.mp3']);
    expect(useVipHistoryStore().totalPlays).toBe(0);
  });

  it('reuses search metadata from the first attempt and retains working audio on a search error',async()=>{
    await activate();
    let searches=0;
    response=path=>{
      if(path.endsWith('/cloudsearch/pc'))return ++searches===1 ? {code:200,result:{songs:[same(100)]}} : {code:405};
      if(path.endsWith('/player/url/v1'))return {code:200,data:[preview]};
    };
    expect(await pluginRuntime.resolveFallbackAudio(fromKg,'flac',{onlyPluginId:id})).toBeNull();
    const ready=base();
    expect(await preferFmVip(fromKg,ready,1800,'flac')).toBe(ready);
    expect(searches).toBe(2);
    expect(calls.some(p=>p.endsWith('.mp3'))).toBe(false);
  });
  it('checks exhigh before settling for standard and rejects inconsistent audio or a different recording',async()=>{
    await activate();
    let batches=0;
    response=path=>{
      if(path.endsWith('/cloudsearch/pc'))return {code:200,result:{songs:[
        {...same(103),name:song.title+' (Live)'},{...same(104),dt:222000},
        {...same(105),ar:[{name:'其他歌手'}]},same(106),same(107),same(108),same(109),same(111),same(110)]}};
      if(path.endsWith('/player/url/v1')){
        if(++batches===1)return {code:200,data:[{...stream(106),br:128000}]};
        return {code:200,data:[stream(103),stream(104),stream(105),{...stream(106),time:30000},
          stream(107),stream(108),{...stream(109),size:110000},stream(111),stream(110)]};
      }
    };
    const result=await preferFmVip(fromKg,base(),1800,'flac',['kugou']);
    expect(result).toMatchObject({quality:'320',externalId:'110'});
    expect(batches).toBe(2);
    expect(calls.filter(p=>p.endsWith('.mp3'))).toEqual(['/full107.mp3','/full108.mp3','/full111.mp3','/full110.mp3']);
  });
  it('picks lossless first and will not label a trial or a session change as a quality upgrade',async()=>{
    await activate();
    const flac={ ...stream(102),br:925000,size:25000000 };
    response=path=>{
      if(path.endsWith('/cloudsearch/pc'))return {code:200,result:{songs:[same(101),same(102)]}};
      if(path.endsWith('/player/url/v1'))return {code:200,data:[stream(101),flac]};
    };
    expect(await preferFmVip(fromKg,base(),1800,'flac')).toMatchObject({quality:'flac',externalId:'102'});
    response=path=>{
      if(path.endsWith('/cloudsearch/pc'))return {code:200,result:{songs:[same(101),same(102)]}};
      if(path.endsWith('/player/url/v1'))return {code:200,data:[{...preview,id:101},{...flac,freeTrialInfo:{end:30}}]};
    };
    const fallback=base();
    expect(await preferFmVip(fromKg,fallback,1800,'flac')).toBe(fallback);
    const next=base();
    const pending=preferFmVip(fromKg,next,1800,'flac');
    neteaseAccount.value=null;
    expect(await pending).toBe(next);
  });
  it('restores a saved login, reads only the owner’s special playlist, validates each actual source and never mutates local likes',async()=>{
    response=(path)=>{
      if(path.endsWith('/user/playlist')) return {playlist:[
        {id:80,userId:2,specialType:5},{id:81,userId:42,specialType:5,trackCount:84}]};
      if(path.endsWith('/playlist/detail')) return {playlist:{id:81,userId:42,tracks:Array.from({length:84},(_,i)=>meta(100+i))}};
      if(path.endsWith('/player/url/v1')) return {code:200,data:[
        stream(100),{...stream(101),url:''},{...stream(102),freeTrialInfo:{end:30}},
        {...stream(103),time:30000},{...stream(104),code:404},{...stream(105),size:900000},
        {...stream(106),url:'file:///no'},stream(107),stream(108),stream(180),stream(999)]};
    };
    await activate();
    await vi.waitFor(()=>expect(neteaseAccount.value?.likes).toHaveLength(2));
    const list=neteaseAccount.value!.likes;
    expect(list.map(s=>s.id)).toEqual(['ncm_100','ncm_180']);
    expect(calls.filter(x=>x.endsWith('/player/url/v1'))).toHaveLength(3);
    expect(JSON.stringify(list)).not.toMatch(/fake-session|music.126.net/);
    expect(calls.filter(p=>p.startsWith('/full'))).toHaveLength(4);
    const player=usePlayerStore();
    const local={...song,sourcePluginId:undefined,id:'local:1',hash:'local:1',localFilePath:'music.mp3'};
    player.localFavorites=[local];
    expect(player.neteaseSummary).toMatchObject({added:1,duplicates:1,total:84});
    expect(player.deviceFavoriteSongs.map(s=>s.id)).toEqual(['local:1','ncm_180']);
    expect(player.isSongFavorite(list[1])).toBe(true);
    await player.toggleFavorite(list[1]);
    expect(player.deviceFavoriteSongs.map(s=>s.id)).toEqual(['local:1']);
    expect(player.localFavorites).toEqual([local]);
    expect(stored.has('player.guestLikes.v1')).toBe(false);
    expect(calls.join(' ')).not.toMatch(/advert|reward|signIn|\/song\/like|manipulate/);
    expect(useVipHistoryStore().totalPlays).toBe(0);
    await pluginRuntime.dispatchPluginAction(id,'logout');
    expect(neteaseAccount.value).toBeNull();
    expect(player.deviceFavoriteSongs).toEqual([local]);
  });
  it('drops delayed playlist checks after logout without bringing back private songs',async()=>{
    let finish!: (v:unknown)=>void;
    const wait=new Promise(resolve=>{finish=resolve;});
    response=p=>{
      if(p.endsWith('/user/playlist'))return {playlist:[{id:2,userId:42,specialType:5}]};
      if(p.endsWith('/playlist/detail'))return wait;
    };
    await activate();
    expect(calls.some(x=>x.endsWith('/playlist/detail'))).toBe(true);
    await pluginRuntime.dispatchPluginAction(id,'logout');
    finish({playlist:{userId:42,id:2,tracks:[meta(100)]}});
    await Promise.resolve();
    expect(neteaseAccount.value).toBeNull();
    expect(calls.some(x=>x.endsWith('/player/url/v1'))).toBe(false);
  });
  it('preserves earlier KuGou play counts across a schema upgrade and restart',async()=>{
    const prior={...song,id:'kg',sourcePluginId:undefined,hash:'abc'};
    stored.set('stats.vipPlays.v1',JSON.stringify({'hash:abc':{song:prior,count:3,lastPlayedAt:Date.now()}}));
    const h=useVipHistoryStore();
    await h.hydrate();
    expect(h.neteasePlays).toBe(0);
    expect(h.totalPlays).toBe(3);
    expect(h.songs[0].song.hash).toBe('abc');
  });
  it('merges duplicate recordings but preserves a live version, different duration and another artist',()=>{
    const local={...song,id:'local:1'};
    expect(mergeFavorites([local],[song,{...song,id:'ncm_2',title:'夏日 微风'},
      {...song,id:'ncm_3',title:'夏日微风 (Live)'},{...song,id:'ncm_4',artist:'另一人'},
      {...song,id:'ncm_5',duration:245}]).map(s=>s.id)).toEqual(['local:1','ncm_3','ncm_4','ncm_5']);
  });
  it('prefers NetEase personal FM roaming and filters non-standard versions before falling back to daily feed',async()=>{
    let round=0;
    response=p=>{
      if(p.endsWith('/radio/get')){
        round++;
        return {code:200,data:[
          {id:200+round,name:'漫游正式版',artists:[{name:song.artist}],album:{name:'海岸',picUrl:'http://mock/cover.jpg'},duration:217000},
          {id:300+round,name:'漫游歌曲 (Live)',artists:[{name:song.artist}],album:{name:'现场'},duration:217000},
          {id:400+round,name:'漫游歌曲（伴奏）',artists:[{name:song.artist}],album:{name:'伴奏'},duration:217000},
        ]};
      }
      if(p.endsWith('recommend/songs')) return {code:200,data:{dailySongs:[meta(8)]}};
      return null;
    };
    await activate();
    const first=await pluginRuntime.discoverFm(id,0);
    const second=await pluginRuntime.discoverFm(id,1);
    expect(first.songs.map(s=>s.id)).toEqual(['ncm_201']);
    expect(second.songs.map(s=>s.id)).toEqual(['ncm_202']);
    expect(first.songs[0].coverUrl).toBe('https://mock/cover.jpg');
    expect(calls.filter(p=>p.endsWith('/radio/get'))).toHaveLength(2);
    expect(calls.some(p=>p.endsWith('recommend/songs'))).toBe(false);
  });
  it('limits odd daily fallback to two heart-artist expansions and filters the daily feed itself',async()=>{
    response=p=>{
      if(p.endsWith('/user/playlist'))return {playlist:[{id:81,userId:42,specialType:5,trackCount:1}]};
      if(p.endsWith('/playlist/detail'))return {playlist:{id:81,userId:42,tracks:[meta(100)]}};
      if(p.endsWith('/player/url/v1'))return {code:200,data:[stream(100)]};
      if(p.endsWith('/radio/get'))return {code:200,data:[]};
      if(p.endsWith('recommend/songs'))return {code:200,data:{dailySongs:[{...meta(803),name:'歌曲 (Live)'},meta(804)]}};
      if(p.endsWith('/cloudsearch/pc'))return {code:200,result:{songs:Array.from({length:18},(_,i)=>meta(600+i))}};
    };
    await activate();
    await vi.waitFor(()=>expect(neteaseAccount.value?.likes).toHaveLength(1));
    const result=await pluginRuntime.discoverFm(id,1);
    expect(result.songs.map(s=>s.id)).toEqual(['ncm_804','ncm_600','ncm_601']);
    expect(result.songs.filter(s=>s.fm?.artistSearch)).toHaveLength(2);
  });

  it('rotates personalized recommendations without calling the daily feed on every FM page',async()=>{
    response=p=>p.endsWith('recommend/songs')?{code:200,data:{dailySongs:[meta(8),meta(9),meta(10)]}}:null;
    await activate();
    const a=await pluginRuntime.discoverFm(id,0);
    const b=await pluginRuntime.discoverFm(id,1);
    expect(a.songs[0].id).toBe('ncm_8');
    expect(b.songs[0].id).toBe('ncm_10');
    expect(calls.filter(p=>p.endsWith('recommend/songs'))).toHaveLength(1);
  });
  it('falls back to charts when a session expires and does not open a login page',async()=>{
    loggedIn=false;
    response=p=>p.endsWith('playlist/detail')?{playlist:{tracks:[meta(7)]}}:null;
    await activate();
    expect(neteaseAccount.value).toBeNull();
    expect((await pluginRuntime.discoverFm(id,0)).songs[0].id).toBe('ncm_7');
    expect(calls.join(' ')).not.toMatch(/recommend|login|advert/);
  });
  it('keeps login on transient errors',async()=>{
    response=p=>{if(p.endsWith('account/get'))throw new Error('offline');};
    await activate();
    expect(stored.get(authKey)).toContain('fake-session');
    expect(neteaseAccount.value?.progress?.state).toBe('offline');
  });
  it.each(['timed','member'])('counts verified %s plays without a KuGou login, preserving source for replay',async kind=>{
    response=(p,guest)=>{
      if(kind==='member'&&p.endsWith('account/get'))return {code:200,profile:{...profile.profile,vipType:11}};
      if(kind==='member'&&!guest&&p.endsWith('player/url/v1'))return {code:200,data:[stream(100)]};
    };
    await activate();
    const item={...song,fm:{source:'netease' as const,lane:'taste' as const}};
    const resolved=await resolvePlayableStream(item,'320');
    expect(resolved.vipCheck?.version).toBe('netease');
    expect(fmNativeStream(item,'320')).toMatchObject({externalVipCheck:resolved.vipCheck});
    const h=useVipHistoryStore();
    expect(h.totalPlays).toBe(0);
    vi.spyOn(echoPlayer,'getState').mockResolvedValue({trackSeq:1,currentSongId:song.id,isPlaying:true,
      durationMs:217000,currentTimeMs:1000,isBuffering:false,vipCheck:resolved.vipCheck,speed:1,volume:1,repeatOne:false});
    h.begin(1);
    await h.observe(1,item); await h.observe(1,item);
    expect(h.neteasePlays).toBe(1);
    expect(h.activeGrant).toBe(kind);
    expect(h.timedPlays).toBe(Number(kind==='timed'));
    expect(h.songs[0].song).toMatchObject({id:'ncm_100',sourcePluginId:id});
    expect(stored.get('stats.vipPlays.v1')).not.toMatch(/session|proof|example.invalid/);
    await pluginRuntime.dispatchPluginAction(id,'logout');
    expect(h.confirmedSong).toBeNull();
    expect(fmNativeStream(item,'320')).toEqual({});
    expect(h.totalPlays).toBe(1);
  });
  it.each([{fee:0},{payed:1},{freeTimeTrialPrivilege:{userConsumable:true,resConsumable:false,remainTime:20}},
    {freeTimeTrialPrivilege:{userConsumable:true,resConsumable:true,remainTime:0}}])('excludes ambiguous and free streams %j',async fields=>{
    response=p=>p.endsWith('player/url/v1')?{code:200,data:[{...stream(100),...timed,...fields}]}:null;
    await activate();
    expect((await resolvePlayableStream(song,'320')).vipCheck).toBeUndefined();
  });
  it('never credits a free guest stream or a stale session',async()=>{
    response=(p,guest)=>guest&&p.endsWith('player/url/v1')?{code:200,data:[stream(100)]}:null;
    await activate();
    const {vipCheck}=await resolvePlayableStream(song,'320');
    if(vipCheck?.version!=='netease')throw new Error('missing marker');
    expect(await pluginRuntime.confirmNetease(vipCheck)).toBeNull();
    await pluginRuntime.dispatchPluginAction(id,'logout');
    expect(await pluginRuntime.confirmNetease(vipCheck)).toBeNull();
  });
});

describe('playlist library', () => {
  it('pages the library, excludes hearts, restores the original track order and closes access on logout', async () => {
    let page=0;
    response=p=>{
      if(p.endsWith('/user/playlist')) return ++page===1
        ? {more:true,playlist:[{id:11,userId:42,specialType:5,trackCount:0},{id:12,name:'本账号',userId:42}]}
        : {more:false,playlist:[{id:13,name:'收藏歌单',userId:8}]};
      if(p.endsWith('/playlist/detail'))return {playlist:{id:13,tracks:[meta(100)],trackIds:[{id:101},{id:100},{id:101}]}};
      if(p.endsWith('/song/detail')) return {songs:[meta(101)]};
    };
    await activate();
    const owner=neteaseAccount.value!.session;
    expect(neteaseAccount.value?.playlists?.map(p=>[p.id,p.owned])).toEqual([['12',true],['13',false]]);
    const saved=await pluginRuntime.readNeteaseList('13',owner);
    expect(saved.map(s=>s.id)).toEqual(['ncm_101','ncm_100']);
    await expect(pluginRuntime.readNeteaseList('999',owner)).rejects.toThrow();
    await pluginRuntime.dispatchPluginAction(id,'logout');
    await expect(pluginRuntime.readNeteaseList('13',owner)).rejects.toThrow();
  });
  it('serializes device edits and persists no expiring stream or FM metadata',async()=>{
    const {useMusicLists}=await import('@/stores/musicLists');
    const lists=useMusicLists();
    const key=await lists.create('夜行',[{...song, resolvedUrl:'https://test.invalid/private',resolvedHeaders:{Cookie:'secret'},
      fm:{source:'netease',lane:'taste'}}]);
    const renamed=lists.rename(key,'路上');
    const added=lists.add(key,[song,{...song,id:'ncm_2',title:'另一首'}]);
    await renamed;
    expect(await added).toBe(1);
    const saved=stored.get('library.localPlaylists.v1')!;
    expect(saved).not.toMatch(/secret|private|lane/);
    setActivePinia(createPinia());
    const reloaded=useMusicLists();
    await reloaded.hydrate();
    expect(reloaded.all[0]).toMatchObject({name:'路上',count:2});
    await reloaded.remove(key,[song]);
    expect(reloaded.all[0].count).toBe(1);
    await expect(reloaded.create(' 路上 ')).rejects.toThrow();
    await expect(reloaded.erase(key)).rejects.toThrow('请先移除');
    await reloaded.remove(key, reloaded.songsFor(key));
    await reloaded.erase(key);
    expect(reloaded.local).toHaveLength(0);
  });
  it('rechecks an empty list after a queued add and refuses a stale delete', async () => {
    const { useMusicLists } = await import('@/stores/musicLists');
    const lists = useMusicLists();
    const key = await lists.create('空歌单');
    const adding = lists.add(key, [song]);
    await expect(lists.erase(key)).rejects.toThrow('请先移除');
    expect(await adding).toBe(1);
    expect(lists.songsFor(key)[0].id).toBe(song.id);
  });
  it('uses a limited home preview and edits account playlists only in this library', async () => {
    const { useMusicLists } = await import('@/stores/musicLists');
    response = path => {
      if (path.endsWith('/user/playlist')) return {playlist:[{id:13,userId:9,name:'夜色',trackCount:4}]};
      if (path.endsWith('/playlist/detail')) return {playlist:{id:13,tracks:[100,101,102,103].map(meta)}};
    };
    await activate();
    const lists = useMusicLists();
    const key = lists.all[0].id;
    await lists.load(key, true);
    expect(lists.songsFor(key)).toHaveLength(3);
    expect(lists.neteaseSamples).toEqual(lists.songsFor(key));
    await expect(lists.erase(key)).rejects.toThrow('请先移除');
    expect(lists.songsFor(key)).toHaveLength(4);
    await lists.rename(key, '晚风');
    await lists.remove(key,[song]);
    expect(lists.neteaseSamples.some(s => s.id === song.id)).toBe(false);
    expect(lists.all[0]).toMatchObject({count:3,name:'晚风'});
    expect(await lists.add(key,[song])).toBe(1);
    expect(await lists.add(key,[song])).toBe(0);
    const extra = {...song,id:'extra',title:'另一首',resolvedUrl:'https://invalid/private'};
    await lists.add(key,[extra]);
    expect(stored.get('library.playlistEdits.v1')).not.toMatch(/private|fake-session/);
    setActivePinia(createPinia());
    const again = useMusicLists();
    await again.load(key);
    expect(again.all[0]).toMatchObject({count:5,name:'晚风'});
    await again.remove(key,again.songsFor(key));
    expect(again.all[0].count).toBe(0);
    await again.erase(key);
    expect(again.all).toHaveLength(0);
    expect(again.neteaseSamples).toEqual([]);
    expect(neteaseAccount.value?.playlists?.[0]).toMatchObject({name:'夜色',count:4});
    expect(calls.some(p=>/playlist\/(delete|tracks|update|subscribe)/.test(p))).toBe(false);
    const prev = neteaseAccount.value!;
    neteaseAccount.value = {...prev,uid:'another',session:'other'};
    expect(lists.neteaseSamples).toEqual([]);
    expect(again.all[0]).toMatchObject({name:'夜色',count:4});
    expect(again.songsFor(key)).toEqual([]);
    neteaseAccount.value = prev;
    expect(again.all).toHaveLength(0);
  });
  it('does not delete incomplete or unavailable imported lists', async () => {
    response = path => {
      if (path.endsWith('/user/playlist')) return {playlist:[{id:13,userId:42,name:'有未加载歌曲',trackCount:2}]};
      if (path.endsWith('/playlist/detail')) return {playlist:{id:13,tracks:[meta(100)]}};
    };
    await activate();
    const { useMusicLists } = await import('@/stores/musicLists');
    const lists = useMusicLists(), key = lists.all[0].id;
    await lists.remove(key, [song]);
    expect(lists.songsFor(key)).toHaveLength(0);
    expect(lists.all[0].count).toBe(1);
    await expect(lists.erase(key)).rejects.toThrow('请先移除');
    lists.clearTracks();
    response = () => ({code:500});
    await expect(lists.erase(key)).rejects.toThrow();
    expect(lists.all).toHaveLength(1);
  });
});
