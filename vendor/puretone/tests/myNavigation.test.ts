import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import router from '@/router';
import { useSettingsStore } from '@/stores/settings';
import { echoSystem } from '@/native/echoSystem';
import { useHotSearchStore } from '@/stores/hotSearch';
import { kugouApi } from '@/services/kugou/kugouEngine';
import MyView from '@/views/MyView.vue';
import SettingsTabPanel from '@/components/SettingsTabPanel.vue';
import ListeningStatsChart from '@/components/ListeningStatsChart.vue';
import VipUsagePanel from '@/components/VipUsagePanel.vue';
import { useVipHistoryStore } from '@/stores/vipHistory';

vi.mock('@/views/HomeView.vue', () => ({ default: {} }));
vi.mock('@/components/ProfileContent.vue', () => ({
  default: { template: '<section><slot /></section>' },
}));

describe('mobile profile navigation', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('places search and settings under My, and plugins under Settings', async () => {
    expect(router.resolve('/me').meta).toMatchObject({ tab: 'me', depth: 0 });
    for (const path of ['/search', '/me/settings']) {
      expect(router.resolve(path).meta.depth).toBe(1);
    }
    expect(router.resolve('/me/plugins').meta).toMatchObject({ tab: 'me', depth: 2 });
    const html = await renderToString(createSSRApp(MyView).use(router).use(createPinia()));
    expect(html).toContain('aria-label="搜索"');
    expect(html).toContain('aria-label="设置"');
    expect(html.indexOf('data-my-search')).toBeLessThan(html.indexOf('data-my-settings'));
    expect(html).not.toContain('扩展插件');
    expect(html).not.toContain('<h1');
    expect(router.resolve('/vivo').matched[0]?.redirect).toBe('/me/settings');
  });

  it('groups both logins and icon-only help below storage and above plugins', async () => {
    const html = await renderToString(createSSRApp(SettingsTabPanel,{active:false}).use(createPinia()));
    expect(html).toMatch(/存储与系统[\s\S]*data-settings-account[\s\S]*data-settings-plugins/);
    for (const name of ['酷狗音乐','网易云音乐']) {
      expect(html).toContain('aria-label="登录'+name+'"');
      expect(html).toContain('aria-label="'+name+'登录用途"');
    }
    expect(html).not.toContain('酷狗账号与 VIP');
    expect(html).not.toContain('领取资格、可听歌曲');
  });

  it('renders the lowercase vip tab and song rows without counters or diagnostic labels', async () => {
    const pinia = createPinia();
    const chart = await renderToString(createSSRApp(ListeningStatsChart).use(pinia));
    expect(chart).toMatch(/data-stats-tab-top[\s\S]*data-stats-tab-vip[^>]*>vip<\/button>/);
    const history = useVipHistoryStore(pinia);
    const read = vi.spyOn(echoSystem,'kvGetJson').mockResolvedValueOnce({one:{
      song:{id:'one',hash:'',title:'候鸟',artist:'演唱者'},count:12,source:'kugou',lastPlayedAt:20,
    }});
    try { await history.hydrate(); } finally { read.mockRestore(); }
    const html = await renderToString(createSSRApp(VipUsagePanel).use(pinia));
    expect(html).toContain('data-vip-usage-item');
    expect(html.replace(/<[^>]*>/g,'')).toMatch(/^\s*候鸟\s*VIP\s*演唱者\s*$/);
    expect(history.totalPlays).toBe(12);
  });

  it('shares an online hint only when a hot keyword matches a song', async () => {
    const hot = useHotSearchStore();
    const board = vi.spyOn(kugouApi, 'getHotSearchTabs').mockResolvedValue([
      { title: '热搜榜', items: [{ keyword: '歌手名', rank: 1 }, { keyword: '热歌', rank: 2 }] },
    ]);
    const lookup = vi.spyOn(kugouApi, 'searchSongs').mockResolvedValue({
      songs: [{ title: '热歌', artist: '歌手名', album: '', duration: 200, coverUrl: '', id: '1', hash: '1' }], total: 1,
    });
    try {
      await Promise.all([hot.refresh(), hot.refresh()]);
      expect(board).toHaveBeenCalledTimes(1);
      expect(hot.suggestions.map(s => s.title)).toEqual(['热歌']);
    } finally {
      board.mockRestore();
      lookup.mockRestore();
    }
  });

  it('uses Chinese and the cover accent even with old preferences and backups', async () => {
    const saved = { locale: 'en', accentMode: 'classic-red', appearance: 'dark', hapticsEnabled: true } as const;
    const spy = vi.spyOn(echoSystem, 'kvGetJson').mockResolvedValueOnce(saved);
    try {
      const settings = useSettingsStore();
      await settings.hydrate();
      expect(settings.exportSnapshot()).toMatchObject({ locale: 'zh-CN', accentMode: 'dynamic', appearance: 'dark', hapticsEnabled: false });
      await settings.importSnapshot({ locale: 'zh-TW', accentMode: 'apple-red', appearance: 'light' });
      expect(settings.exportSnapshot()).toMatchObject({ locale: 'zh-CN', accentMode: 'dynamic', appearance: 'light' });
    } finally {
      spy.mockRestore();
    }
  });
});
