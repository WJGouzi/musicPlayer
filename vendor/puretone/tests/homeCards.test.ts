import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { useHomeCards, moveCard, replaceChart, defaultLayout, rankLocation, rankSource,
  SHORT_VIDEO_ID, validLayout, availableCharts } from '@/stores/homeCards';
import { ELECTRONIC_RANK_ID } from '@/services/playback/hotRank';
import { neteaseAccount } from '@/services/playback/neteaseUsage';
import { useMusicLists } from '@/stores/musicLists';

const chart = (rankId: number, name: string) => ({
  rankId, name, coverUrl: '', intro: '', updateFrequency: '', previewSongs: [], zone: '热门榜',
});
const catalogue = [chart(7, '飙升榜'), chart(8, '流行榜'), chart(9, '怀旧榜'),
  chart(SHORT_VIDEO_ID, '短视频热歌'), chart(ELECTRONIC_RANK_ID, '电音榜')];
const memory = new Map<string, any>();
beforeEach(() => {
  setActivePinia(createPinia());
  memory.clear();
  vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) => memory.get(key) ?? fallback);
  vi.spyOn(echoSystem, 'kvSetJson').mockImplementation(async (key, value) => { memory.set(key, value); });
});
afterEach(() => {
  neteaseAccount.value = null;
  vi.restoreAllMocks();
});

describe('home card arrangement', () => {
  it('moves all four positions without allowing replacement of daily or FM, or duplicate ranks', () => {
    const base = defaultLayout();
    const draft = { ...base, cards: moveCard(base.cards, 0, 3) };
    expect(draft.cards).toEqual(['fm', SHORT_VIDEO_ID, ELECTRONIC_RANK_ID, 'daily']);
    expect(moveCard(draft.cards, 3, 0)).toEqual(base.cards);
    for (const i of [0, 3, -1, 4]) expect(replaceChart(draft, i, 7)).toBe(draft);
    expect(replaceChart(draft, 1, ELECTRONIC_RANK_ID)).toBe(draft);
    expect(replaceChart(draft, 2, 0)).toBe(draft);
    expect(moveCard(draft.cards, 0, -1)).toEqual(draft.cards);
  });
  it('promotes both displaced charts, preserves the synthetic short-video route and can swap back', () => {
    const draft = replaceChart(replaceChart(defaultLayout(), 2, 7), 3, 9);
    const available = availableCharts([...catalogue, catalogue[1]], draft);
    expect(available.map(c => c.name)).toEqual(['电音榜', '短视频热歌', '流行榜']);
    expect(rankSource(available[1].rankId)).toBe('shortvideo');
    expect(rankLocation(available[1]).path).toBe('/short-video-hot');
    expect(rankLocation(catalogue[0]).path).toBe('/rank/7');
    expect(rankSource(7)).toBe('rank:7');
    const reverse = replaceChart(draft, 3, SHORT_VIDEO_ID);
    expect(availableCharts(catalogue, reverse).map(c => c.rankId)).toEqual([9, ELECTRONIC_RANK_ID, 8]);
  });
  it('persists only saved choices and restores the display and displaced chart offline', async () => {
    memory.set('discovery.directory.v1', {at:Date.now(), rows:catalogue});
    const home = useHomeCards();
    await home.load();
    const draft = replaceChart(home.layout, 2, 7);
    expect(home.layout).toEqual(defaultLayout());
    await home.save(draft);
    await home.save(replaceChart(home.layout, 2, 8));
    setActivePinia(createPinia());
    const offline = useHomeCards();
    await offline.hydrate();
    expect(offline.chart(8).name).toBe('流行榜');
    expect(offline.remaining[0].name).toBe('飙升榜');
    vi.mocked(echoSystem.kvSetJson).mockRejectedValueOnce(new Error('full'));
    await expect(offline.save(defaultLayout())).rejects.toThrow();
    expect(offline.layout.cards[2]).toBe(8);
  });
  it('recovers from bad or duplicated saved choices', () => {
    for (const cards of [['daily','fm',7,7], ['fm',1,2,3], ['daily','fm',0,9], [1,2]]) {
      expect(validLayout({cards} as any)).toEqual(defaultLayout());
    }
  });
});

describe('playlist display shuffle', () => {
  it('shares a stable display order, avoids the last visible first list and keeps original songs intact', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(.99);
    const saved = ['a','b','empty','c'].map(id => ({id, name:id, songs:id==='empty'?[]:[{id:'2'},{id:'1'}]}));
    memory.set('library.localPlaylists.v1', saved);
    memory.set('library.playlistLead.v1', 'a');
    const lists = useMusicLists();
    await lists.hydrate();
    const first = () => lists.ordered.find(p=>p.count)!.id;
    const order = () => lists.ordered.map(x => x.id);
    expect(first()).not.toBe('a');
    const before = order();
    await lists.rename('b','new name');
    expect(order()).toEqual(before);
    const old = first();
    lists.shuffle();
    await nextTick();
    expect(first()).not.toBe(old);
    expect(memory.get('library.playlistLead.v1')).toBe(first());
    expect(order().sort()).toEqual(['a','b','c','empty']);
    expect(lists.local.map(p=>p.id)).toEqual(saved.map(p=>p.id));
    expect(lists.songsFor('a').map(s=>s.id)).toEqual(['2','1']);
  });
  it('shuffles late account lists and leaves them stable across repeated sync and count changes', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(.99);
    memory.set('library.playlistLead.v1','ne-4-1');
    const lists = useMusicLists();
    await lists.hydrate();
    const playlists = ['1','2','3'].map(id => ({id, name:id, count:5, coverUrl:'', owned:false}));
    neteaseAccount.value = {session:'trial',uid:'4',likes:[],playlists};
    await nextTick();
    const ids = lists.ordered.map(p=>p.id);
    expect(ids[0]).not.toBe('ne-4-1');
    neteaseAccount.value = {...neteaseAccount.value, playlists:playlists.map(p=>({...p, count:6}))};
    await nextTick();
    expect(lists.ordered.map(p=>p.id)).toEqual(ids);
    neteaseAccount.value = null;
    await nextTick();
    expect(lists.ordered).toEqual([]);
  });
});

describe('single playlist editing session', () => {
  it('saves rename and removals together, and cannot delete the list until all songs are gone', async () => {
    const lists = useMusicLists();
    memory.set('library.localPlaylists.v1', [
      {id:'a',name:'夜行',songs:[{id:'first'},{id:'second'}]}, {id:'b',name:'晚风',songs:[]},
    ]);
    await lists.hydrate();
    await expect(lists.applyEdit('a', '晚风', ['id:first'])).rejects.toThrow('同名歌单');
    expect(lists.songsFor('a')).toHaveLength(2);
    await lists.applyEdit('a', '晚归', ['id:first']);
    expect(memory.get('library.localPlaylists.v1')[0]).toEqual({id:'a',name:'晚归',songs:[{id:'second'}]});
    expect(vi.mocked(echoSystem.kvSetJson).mock.calls.filter(([key])=>key==='library.localPlaylists.v1')).toHaveLength(1);
    await expect(lists.erase('a')).rejects.toThrow('请先移除');
    await lists.applyEdit('a','晚归',['id:second']);
    await lists.erase('a');
    expect(lists.all.map(p=>p.name)).toEqual(['晚风']);
  });
  it('keeps both the old name and the tracks after a failed write', async () => {
    memory.set('library.localPlaylists.v1', [{id:'a',name:'原名',songs:[{id:'1'}]}]);
    const lists = useMusicLists();
    await lists.hydrate();
    vi.mocked(echoSystem.kvSetJson).mockRejectedValueOnce(new Error('write failed'));
    await expect(lists.applyEdit('a','新名',['id:1'])).rejects.toThrow('write failed');
    expect(lists.all[0]).toMatchObject({name:'原名',count:1});
    await lists.applyEdit('a','新名',['id:1']);
    expect(lists.all[0]).toMatchObject({name:'新名',count:0});
  });
});
