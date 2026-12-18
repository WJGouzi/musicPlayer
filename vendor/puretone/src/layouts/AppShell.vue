<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconHome from '@iconify/icons-tabler/home';
import iconPlaylist from '@iconify/icons-tabler/books';
import iconUser from '@iconify/icons-tabler/user';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconRadio from '@iconify/icons-tabler/radio';
import iconTrophy from '@iconify/icons-tabler/trophy';
import iconClock from '@iconify/icons-tabler/clock';
import iconCloud from '@iconify/icons-tabler/cloud';
import iconFolder from '@iconify/icons-tabler/folder';
import iconPuzzle from '@iconify/icons-tabler/puzzle';
import iconSettings from '@iconify/icons-tabler/settings';
import { useUiStore } from '@/stores/ui';
import { useSettingsStore } from '@/stores/settings';
import { useAccountsStore } from '@/stores/accounts';
import { usePlaylistsStore } from '@/stores/playlists';
import { usePluginsStore } from '@/stores/plugins';
import { getPlaylistCacheKey } from '@/services/playback/playlistCoverResolver';
import type { PlaylistSummary } from '@/types/music';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';
import MiniPlayerPill from '@/components/MiniPlayerPill.vue';
import AvatarButton from '@/components/AvatarButton.vue';
import PureToneMark from '@/components/PureToneMark.vue';
import PlaylistCover from '@/components/PlaylistCover.vue';
import { useEdgeSwipeBack } from '@/composables/useEdgeSwipeBack';

const route = useRoute();
const router = useRouter();
const ui = useUiStore();
const player = usePlayerStore();
const settings = useSettingsStore();
const accounts = useAccountsStore();
const playlistsStore = usePlaylistsStore();
const pluginsStore = usePluginsStore();
const { t } = useI18n();

const mainViewportRef = ref<HTMLElement | null>(null);
const pageViewportRef = ref<HTMLElement | null>(null);
const activeTab = computed(() => route.meta?.tab === 'search' ? 'me' : String(route.meta?.tab || 'home'));
const transitionName = ref<'ios-push' | 'ios-pop' | 'ios-tab' | 'ios-instant'>('ios-tab');
let suppressNextPopTransition = false;

// Keep the last row in view when the first track appears or the batch bar closes.
// Read the old scroll extent before Vue lays out the new controls.
watch([() => Boolean(player.currentSong), () => ui.batchDockActive], async ([hasSong, batch]) => {
  if (!hasSong || batch) return;
  const scroller = pageViewportRef.value?.querySelector<HTMLElement>('.page-layer .am-scroll');
  if (!scroller || scroller.scrollTop <= 0) return;
  if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 1) return;
  await nextTick();
  if (pageViewportRef.value?.contains(scroller)) scroller.scrollTop = scroller.scrollHeight;
});

const { onEdgeTouchStart, onEdgeTouchMove, onEdgeTouchEnd, onEdgeTouchCancel } = useEdgeSwipeBack({
  containerRef: mainViewportRef,
  canGoBack: () => Number(route.meta?.depth ?? 0) > 0 && !ui.nowPlayingOpen,
  onCommitBack: () => {
    suppressNextPopTransition = true;
    router.back();
  },
});

const removeBeforeEach = router.beforeEach((to, from) => {
  if (to.fullPath !== from.fullPath && ui.batchDockActive) {
    ui.setBatchDock(false);
  }
  if (suppressNextPopTransition) {
    suppressNextPopTransition = false;
    transitionName.value = 'ios-instant';
    return;
  }
  const toDepth = Number(to.meta?.depth ?? 0);
  const fromDepth = Number(from.meta?.depth ?? 0);
  if (toDepth > fromDepth) {
    transitionName.value = 'ios-push';
  } else if (toDepth < fromDepth) {
    transitionName.value = 'ios-pop';
  } else {
    transitionName.value = 'ios-tab';
  }
});

onUnmounted(() => {
  removeBeforeEach();
});

const tabs = computed(() => [
  { id: 'home', path: '/home', label: t('nav.home'), icon: iconHome, center: false },
  { id: 'fm', path: '/fm', label: t('home.fmTitle'), icon: iconRadio, center: true },
  { id: 'me', path: '/me', label: t('nav.me'), icon: iconUser, center: false },
]);

const tabletShortcuts = computed(() => [
  { id: 'daily', path: '/daily', label: t('daily.title'), icon: iconSparkles },
  { id: 'rankings', path: '/rankings', label: t('home.rankingsTitle'), icon: iconTrophy },
  { id: 'recent', path: '/recent', label: t('recent.title'), icon: iconClock },
  { id: 'cloud', path: '/cloud', label: '音乐云盘', icon: iconCloud },
]);

const tabletSidebarPlaylists = computed(() => playlistsStore.playlists.slice(0, 8));

function openTabletLocalMusic() {
  echoSystem.haptic('selection');
  if (pluginsStore.isPluginActive('melune-local-music')) {
    pluginsStore.openPlugin('melune-local-music');
    return;
  }
  ui.openAccountSheet('plugins');
}

function openTabletPlaylist(pl: PlaylistSummary) {
  echoSystem.haptic('selection');
  void router.push({
    path: `/playlist/${encodeURIComponent(pl.globalCollectionId || pl.id)}`,
    query: {
      name: pl.name,
      cover: pl.coverUrl,
      count: String(pl.trackCount),
      listId: pl.listId || '',
      favorite: pl.isFavorite ? '1' : '0',
      owner: pl.isOwner === false ? '0' : '1',
      intro: pl.description || '',
      createUserId: pl.createUserId || '',
      createListId: pl.createListId || '',
    },
  });
}

function goTab(path: string) {
  echoSystem.haptic('selection');
  if (path === '/fm') {
    void player.openPersonalFmPlayer();
    return;
  }
  if (route.path !== path) void router.push(path);
}

function openAccountSection(section: 'plugins' | 'settings') {
  echoSystem.haptic('selection');
  ui.openAccountSheet(section);
}
</script>

<template>
  <div class="shell-stage">
    <div class="shell-root">
      <!-- Tablet / Landscape iPadOS-style Liquid Glass Sidebar (>= 768px) -->
      <aside class="tablet-sidebar am-glass hidden md:flex flex-col" data-tablet-sidebar>
        <div class="pt-[calc(var(--safe-top)+18px)] px-4 pb-4 flex items-center justify-between">
          <div class="flex items-center gap-2.5 min-w-0">
            <PureToneMark :size="30" />
            <span class="text-[19px] font-bold tracking-tight text-[var(--text-primary)] truncate">{{ t('app.name') }}</span>
          </div>
          <AvatarButton />
        </div>

        <nav class="px-3 space-y-1 flex-1 am-scroll pb-4">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            type="button"
            class="w-full h-11 px-3 rounded-2xl flex items-center gap-3 border-0 text-[15px] font-semibold transition-all am-tap"
            :class="
              route.path === tab.path || (activeTab === tab.id && Number(route.meta?.depth ?? 0) === 0)
                ? 'bg-[var(--bg-subtle)] am-accent-text'
                : 'bg-transparent text-[var(--text-primary)]'
            "
            @click="goTab(tab.path)"
          >
            <Icon :icon="tab.icon" class="w-5 h-5 shrink-0" />
            <span class="truncate">{{ tab.label }}</span>
          </button>

          <div class="pt-4 pb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
            {{ t('home.quickAccess') }}
          </div>

          <button
            v-for="item in tabletShortcuts"
            :key="item.id"
            type="button"
            class="w-full h-10 px-3 rounded-2xl flex items-center gap-3 border-0 text-[14px] font-medium transition-all am-tap"
            :class="
              route.path === item.path
                ? 'bg-[var(--bg-subtle)] am-accent-text font-semibold'
                : 'bg-transparent text-[var(--text-secondary)]'
            "
            :data-tablet-nav="item.id"
            @click="goTab(item.path)"
          >
            <Icon :icon="item.icon" class="w-4.5 h-4.5 shrink-0" />
            <span class="truncate">{{ item.label }}</span>
          </button>

          <button
            type="button"
            class="w-full h-10 px-3 rounded-2xl flex items-center gap-3 border-0 text-[14px] font-medium transition-all am-tap"
            :class="
              route.path === '/plugin/melune-local-music'
                ? 'bg-[var(--bg-subtle)] am-accent-text font-semibold'
                : 'bg-transparent text-[var(--text-secondary)]'
            "
            data-tablet-nav="local"
            @click="openTabletLocalMusic"
          >
            <Icon :icon="iconFolder" class="w-4.5 h-4.5 shrink-0" />
            <span class="truncate">本地音乐</span>
          </button>

          <!-- Tablet iPadOS Direct Playlists Rail -->
          <template v-if="accounts.isLoggedIn && tabletSidebarPlaylists.length">
            <div class="pt-4 pb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              我的歌单
            </div>
            <button
              v-for="pl in tabletSidebarPlaylists"
              :key="pl.id"
              type="button"
              class="w-full h-9.5 px-2.5 rounded-xl flex items-center gap-2.5 border-0 text-[13.5px] font-medium transition-all am-tap text-left"
              :class="
                route.path.includes(encodeURIComponent(pl.globalCollectionId || pl.id))
                  ? 'bg-[var(--bg-subtle)] am-accent-text font-semibold'
                  : 'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              "
              data-tablet-sidebar-playlist
              @click="openTabletPlaylist(pl)"
            >
              <span class="w-6.5 h-6.5 rounded-md overflow-hidden bg-[var(--bg-subtle)] shrink-0">
                <PlaylistCover
                  :playlist-key="getPlaylistCacheKey(pl)"
                  :cover-url="pl.coverUrl"
                  :alt="pl.name"
                />
              </span>
              <span class="truncate flex-1">{{ pl.name }}</span>
            </button>
          </template>
        </nav>

        <div class="px-3 pt-2 pb-[calc(var(--safe-bottom)+14px)] am-hairline-t space-y-1">
          <button
            type="button"
            class="w-full h-10 px-3 rounded-2xl flex items-center gap-3 border-0 bg-transparent text-[13.5px] font-medium text-[var(--text-secondary)] am-tap"
            @click="openAccountSection('plugins')"
          >
            <Icon :icon="iconPuzzle" class="w-4.5 h-4.5 shrink-0" />
            <span class="truncate">{{ t('profile.tab.plugins') }}</span>
          </button>
          <button
            type="button"
            class="w-full h-10 px-3 rounded-2xl flex items-center gap-3 border-0 bg-transparent text-[13.5px] font-medium text-[var(--text-secondary)] am-tap"
            @click="openAccountSection('settings')"
          >
            <Icon :icon="iconSettings" class="w-4.5 h-4.5 shrink-0" />
            <span class="truncate">{{ t('profile.tab.settings') }}</span>
          </button>
        </div>
      </aside>

      <!-- Main Viewport with Directional iOS 26 Transitions & Interactive Left-Edge Swipe Back -->
      <main
        ref="mainViewportRef"
        class="flex-1 min-w-0 h-full relative flex flex-col overflow-hidden bg-[var(--bg-canvas)]"
        @touchstart.passive="onEdgeTouchStart"
        @touchmove="onEdgeTouchMove"
        @touchend.passive="onEdgeTouchEnd"
        @touchcancel.passive="onEdgeTouchCancel"
      >
        <!-- Only the page scrolls. The controls take their actual height in the same flex column. -->
        <div ref="pageViewportRef" class="relative flex-1 min-h-0 overflow-hidden">
          <router-view v-slot="{ Component, route: currentRoute }">
            <Transition :name="transitionName">
              <KeepAlive include="HomeView,LibraryView,SearchView">
                <component :is="Component" :key="currentRoute.meta?.depth ? currentRoute.fullPath : String(currentRoute.name)" class="page-layer" />
              </KeepAlive>
            </Transition>
          </router-view>
          <div class="bottom-veil md:hidden pointer-events-none" aria-hidden="true" />
        </div>

        <div v-show="!ui.batchDockActive" class="playback-dock">
          <Transition name="am-dock-slide">
            <MiniPlayerPill v-if="activeTab !== 'fm' && player.currentSong" class="mini-holder" />
          </Transition>

          <div v-if="tabs.length > 1" class="tabbar-holder md:hidden">
            <nav class="lg-tabbar lg-capsule" aria-label="Main Navigation">
              <button
                v-for="tab in tabs"
                :key="tab.id"
                type="button"
                class="tab-btn"
                :aria-label="tab.label"
                :data-tab="tab.id"
                :class="[
                  activeTab === tab.id ? 'am-accent-text is-active' : 'text-[var(--text-secondary)]',
                  tab.center ? 'is-center' : '',
                ]"
                @click="goTab(tab.path)"
              >
                <span v-if="tab.center" class="tab-center-disc" aria-hidden="true">
                  <Icon :icon="tab.icon" class="w-[24px] h-[24px]" />
                </span>
                <Icon v-else :icon="tab.icon" class="w-[24px] h-[24px] transition-transform duration-200" />
                <span class="text-[10px] font-semibold mt-0.5 tracking-tight">{{ tab.label }}</span>
              </button>
            </nav>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.shell-stage {
  width: 100%;
  height: 100%;
  background: var(--bg-grouped);
  overflow: hidden;
}

.dark .shell-stage {
  background: #000000;
}

.shell-root {
  width: 100%;
  height: 100%;
  display: flex;
  background-color: var(--bg-canvas);
}

.page-layer {
  width: 100%;
  height: 100%;
  background-color: var(--bg-canvas);
}

.tablet-sidebar {
  width: calc(240px + var(--safe-left));
  padding-left: var(--safe-left);
  height: 100%;
  flex-shrink: 0;
  border-right: 0.5px solid var(--hairline);
}

.bottom-veil {
  position: absolute;
  inset: auto 0 0;
  height: 12px;
  z-index: 24;
  opacity: var(--lg-refract-veil-opacity, var(--lg-veil-opacity, 0.80));
  background: linear-gradient(to top, var(--bg-canvas), transparent);
}

.playback-dock {
  display: flex;
  flex-direction: column;
  flex: none;
  padding-bottom: calc(var(--safe-bottom) + 10px);
}

.mini-holder {
  margin: 10px 14px 0;
  z-index: 35;
}

.tabbar-holder {
  position: relative;
  margin: 10px 10px 0;
  z-index: 32;
  display: flex;
  justify-content: center;
}

@media (min-width: 768px) {
  .playback-dock {
    padding-bottom: var(--safe-bottom);
  }

  .mini-holder {
    width: calc(100% - 48px);
    max-width: 780px;
    margin: 12px auto 16px;
  }

  .tabbar-holder,
  .bottom-veil {
    display: none;
  }
}

.lg-tabbar {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 0;
  width: 100%;
  height: var(--tabbar-height);
  padding: 6px;
  border-radius: 999px;
}

.tab-btn {
  position: relative;
  z-index: 2;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 0;
  border-radius: 999px;
  padding: 2px 0;
  transition: color 220ms ease, transform 200ms var(--spring-pop);
}

.tab-btn:active {
  transform: scale(0.91);
}

.tab-btn.is-active svg {
  transform: scale(1.04);
  animation: am-tab-pop 340ms var(--spring-pop);
}

.tab-center-disc {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin-top: -14px;
  border-radius: 999px;
  color: var(--accent-contrast, #fff);
  background: var(--accent);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18);
  transition: transform 200ms var(--spring-pop), box-shadow 220ms ease;
}

.tab-btn.is-center:active .tab-center-disc {
  transform: scale(0.9);
}

.tab-btn.is-center.is-active .tab-center-disc {
  animation: am-tab-pop 340ms var(--spring-pop);
}

.tab-btn.is-center > span:last-child {
  margin-top: 4px;
}

@keyframes am-tab-pop {
  0% {
    transform: scale(0.86);
  }
  55% {
    transform: scale(1.12);
  }
  100% {
    transform: scale(1.04);
  }
}
</style>
