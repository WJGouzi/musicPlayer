<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconPlus from '@iconify/icons-tabler/plus';
import iconDots from '@iconify/icons-tabler/dots';
import iconEdit from '@iconify/icons-tabler/edit';
import iconTrash from '@iconify/icons-tabler/trash';
import iconX from '@iconify/icons-tabler/x';
import iconSearch from '@iconify/icons-tabler/search';
import iconUser from '@iconify/icons-tabler/user';
import type { PlaylistSummary } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { getPlaylistCacheKey } from '@/services/playback/playlistCoverResolver';
import { readPlaylistSnapshot } from '@/services/playback/playlistSnapshotCache';
import { useAccountsStore } from '@/stores/accounts';
import { usePlayerStore } from '@/stores/player';
import { usePlaylistsStore } from '@/stores/playlists';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import PlaylistCover from '@/components/PlaylistCover.vue';
import DesktopEmptyState from '../components/DesktopEmptyState.vue';
import DesktopCreatePlaylistPopover, { type AnchorBox } from '../components/DesktopCreatePlaylistPopover.vue';
import { useDesktopStore } from '../desktopState';
import DesktopCoverCard from '../components/DesktopCoverCard.vue';

defineOptions({ name: 'DesktopLibraryView' });

const router = useRouter();
const accounts = useAccountsStore();
const player = usePlayerStore();
const playlistsStore = usePlaylistsStore();
const ui = useUiStore();
const desktop = useDesktopStore();
const { t } = useI18n();

const filterText = ref('');
const filterInputRef = ref<HTMLInputElement | null>(null);

function matchesFilter(pl: PlaylistSummary): boolean {
  const q = filterText.value.trim().toLowerCase();
  if (!q) return true;
  return pl.name.toLowerCase().includes(q) || (pl.description || '').toLowerCase().includes(q);
}

const filteredCreated = computed(() => playlistsStore.createdPlaylists.filter(matchesFilter));
const filteredCollected = computed(() => playlistsStore.collectedPlaylists.filter(matchesFilter));

// Non-blocking macOS anchored Create Playlist popover state
const createPopoverOpen = ref(false);
const createAnchorRect = ref<AnchorBox | null>(null);

// Edit Playlist modal state (Teleported cleanly to body)
const editorOpen = ref(false);
const editingPlaylist = ref<PlaylistSummary | null>(null);
const editorName = ref('');
const editorIntro = ref('');
const editorSubmitting = ref(false);

// Per-playlist manage modal state
const managingPlaylist = ref<PlaylistSummary | null>(null);
const confirmingDelete = ref(false);
const deleting = ref(false);

function openPlaylist(pl: PlaylistSummary) {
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

async function quickPlayPlaylist(pl: PlaylistSummary) {
  const cacheKey = getPlaylistCacheKey(pl);
  const snap = await readPlaylistSnapshot(cacheKey).catch(() => null);
  if (snap?.songs.length) {
    void player.playQueue(snap.songs, 0);
    return;
  }
  try {
    const res = await kugouApi.getPlaylistTracksPaged({
      globalCollectionId: pl.globalCollectionId || pl.id,
      listId: pl.listId,
      page: 1,
      pagesize: 100,
    });
    if (res.songs.length) {
      void player.playQueue(res.songs, 0);
      return;
    }
  } catch {
    // fallback to detail route
  }
  openPlaylist(pl);
}

function openCreateModal(ev?: MouseEvent) {
  if (createPopoverOpen.value) {
    createPopoverOpen.value = false;
    return;
  }
  const el = ev?.currentTarget as HTMLElement | null;
  if (el) {
    const r = el.getBoundingClientRect();
    createAnchorRect.value = { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  } else {
    createAnchorRect.value = null;
  }
  createPopoverOpen.value = true;
}

function openManageModal(pl: PlaylistSummary) {
  confirmingDelete.value = false;
  managingPlaylist.value = pl;
}

function openEditFromManage() {
  const pl = managingPlaylist.value;
  if (!pl) return;
  managingPlaylist.value = null;
  editingPlaylist.value = pl;
  editorName.value = pl.name;
  editorIntro.value = pl.description || '';
  editorOpen.value = true;
}

async function submitEditor() {
  const cleanName = editorName.value.trim();
  if (!cleanName || editorSubmitting.value || !editingPlaylist.value) return;
  editorSubmitting.value = true;
  try {
    const target = editingPlaylist.value;
    await playlistsStore.updatePlaylist({
      listId: target.listId || target.id,
      name: cleanName,
      intro: editorIntro.value.trim(),
      totalVer: target.totalVer,
    });
    ui.showToast(t('playlist.updatedToast'));
    editorOpen.value = false;
  } catch (e: any) {
    ui.showToast(e?.message || t('playlist.actionFailed'), 3000);
  } finally {
    editorSubmitting.value = false;
  }
}

async function confirmDeletePlaylist() {
  const pl = managingPlaylist.value;
  if (!pl || deleting.value) return;
  deleting.value = true;
  try {
    await playlistsStore.deletePlaylist(pl);
    const toastKey = pl.isOwner === false ? 'playlist.uncollectedToast' : 'playlist.deletedToast';
    ui.showToast(t(toastKey, { name: pl.name }));
    managingPlaylist.value = null;
    confirmingDelete.value = false;
  } catch (e: any) {
    ui.showToast(e?.message || t('playlist.actionFailed'), 3000);
  } finally {
    deleting.value = false;
  }
}

onMounted(() => void playlistsStore.fetchPlaylists(true));
watch(() => accounts.activeAccount?.userid, () => void playlistsStore.fetchPlaylists(true));
watch(
  () => desktop.pageFilterFocusSeq,
  (seq) => {
    if (seq > 0) filterInputRef.value?.focus();
  },
);
</script>

<template>
  <div class="h-full overflow-y-auto dt-scroll px-7 pt-5 pb-28 select-none" data-desktop-library-view>
    <div class="dt-stage-container">
      <!-- Apple Music Frameless Library Header -->
    <header class="dt-page-header">
      <div class="flex items-baseline gap-3 min-w-0">
        <h1 class="dt-apple-title">
          {{ t('library.title') }}
        </h1>
        <span
          v-if="accounts.isLoggedIn"
          class="text-[13px] font-medium text-[var(--text-secondary)] tabular-nums"
        >
          {{ t('desktop.library.playlistCount', { count: playlistsStore.playlists.length }) }}
        </span>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <div
          v-if="accounts.isLoggedIn"
          class="h-8.5 w-[210px] px-3 rounded-lg bg-[var(--dt-glass-pill-bg)] border border-[var(--dt-hairline)] focus-within:border-[var(--accent)] flex items-center gap-2 transition-colors"
        >
          <Icon :icon="iconSearch" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
          <input
            ref="filterInputRef"
            v-model="filterText"
            type="text"
            :placeholder="t('desktop.library.filterPlaceholder')"
            class="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
          />
          <button
            v-if="filterText"
            type="button"
            class="w-4 h-4 rounded-full bg-transparent border-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
            @click="filterText = ''"
          >
            <Icon :icon="iconX" class="w-3 h-3" />
          </button>
        </div>

        <button
          v-if="accounts.isLoggedIn"
          type="button"
          class="dt-spring-press h-8.5 px-3.5 rounded-lg border-0 bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-92 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          data-library-new-playlist-btn
          @mousedown.stop
          @click="openCreateModal($event)"
        >
          <Icon :icon="iconPlus" class="w-4 h-4" />
          <span>{{ t('playlist.newBtn') }}</span>
        </button>

        <button
          v-else
          type="button"
          class="dt-spring-press h-8.5 px-4 rounded-lg border-0 bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-92 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          @click="ui.loginModalOpen = true"
        >
          <Icon :icon="iconUser" class="w-3.5 h-3.5" />
          <span>{{ t('home.loginNow') }}</span>
        </button>
      </div>
    </header>

    <!-- Logged-Out Empty State -->
    <DesktopEmptyState
      v-if="!accounts.isLoggedIn"
      class="mt-10"
      :icon="iconUser"
      :title="t('desktop.library.loginTitle')"
      :description="t('library.loginPrompt')"
    >
      <template #actions>
        <button
          type="button"
          class="dt-spring-press h-9 px-6 rounded-full border-0 bg-[var(--accent)] text-[var(--accent-fg)] text-[13px] font-semibold cursor-pointer shadow-xs"
          @click="ui.loginModalOpen = true"
        >
          {{ t('home.loginNow') }}
        </button>
      </template>
    </DesktopEmptyState>

    <template v-else>
      <!-- Created Playlists 5-6 Column Grid -->
      <section class="mt-7" data-desktop-library-created>
        <div class="flex items-center justify-between mb-3.5">
          <h2 class="text-[17px] font-bold tracking-tight text-[var(--text-primary)] m-0">
            {{ t('playlist.createdSection') }}
            <span class="text-[12.5px] font-medium text-[var(--text-tertiary)] ml-1.5 tabular-nums">
              {{ filteredCreated.length }}
            </span>
          </h2>
        </div>

        <div
          v-if="playlistsStore.loading && !playlistsStore.playlists.length"
          class="dt-cover-grid"
        >
          <div v-for="i in 6" :key="i" class="space-y-2">
            <div class="aspect-square rounded-[18px] dt-skeleton-shimmer" />
            <div class="h-3.5 w-3/4 rounded dt-skeleton-shimmer" />
          </div>
        </div>

        <div
          v-else-if="filteredCreated.length"
          class="dt-cover-grid"
        >
          <div v-for="pl in filteredCreated" :key="pl.id" class="relative group/card">
            <DesktopCoverCard
              :title="pl.name"
              :subtitle="t('common.totalSongs', { count: pl.trackCount })"
              :playlist-key="getPlaylistCacheKey(pl)"
              :cover-url="pl.coverUrl"
              :badge="pl.isPrivate ? t('playlist.privateBadge') : ''"
              @open="openPlaylist(pl)"
              @play="quickPlayPlaylist(pl)"
            />
            <button
              type="button"
              class="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/58 backdrop-blur-md border border-white/15 text-white flex items-center justify-center opacity-0 group-hover/card:opacity-100 hover:bg-black/78 transition-opacity cursor-pointer"
              :title="t('desktop.library.managePlaylist')"
              @click.stop="openManageModal(pl)"
            >
              <Icon :icon="iconDots" class="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          v-else
          class="dt-liquid-card rounded-[16px] px-5 py-8 text-center text-[13px] text-[var(--text-secondary)]"
        >
          {{ filterText ? t('playlist.notFound', { query: filterText }) : t('playlist.createTitle') }}
        </div>
      </section>

      <!-- Collected Playlists Adaptive Cover Grid -->
      <section v-if="filteredCollected.length" class="mt-8" data-desktop-library-collected>
        <div class="flex items-center justify-between mb-3.5">
          <h2 class="text-[17px] font-bold tracking-tight text-[var(--text-primary)] m-0">
            {{ t('playlist.collectedSection') }}
            <span class="text-[12.5px] font-medium text-[var(--text-tertiary)] ml-1.5 tabular-nums">
              {{ filteredCollected.length }}
            </span>
          </h2>
        </div>

        <div class="dt-cover-grid">
          <div v-for="pl in filteredCollected" :key="pl.id" class="relative group/card">
            <DesktopCoverCard
              :title="pl.name"
              :subtitle="t('common.totalSongs', { count: pl.trackCount })"
              :playlist-key="getPlaylistCacheKey(pl)"
              :cover-url="pl.coverUrl"
              @open="openPlaylist(pl)"
              @play="quickPlayPlaylist(pl)"
            />
            <button
              type="button"
              class="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/58 backdrop-blur-md border border-white/15 text-white flex items-center justify-center opacity-0 group-hover/card:opacity-100 hover:bg-black/78 transition-opacity cursor-pointer"
              :title="t('desktop.library.managePlaylist')"
              @click.stop="openManageModal(pl)"
            >
              <Icon :icon="iconDots" class="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>
    </template>

    <!-- Non-Blocking macOS Anchored Create Playlist Popover (Zero page blur, zero dock overlap!) -->
    <DesktopCreatePlaylistPopover
      :open="createPopoverOpen"
      :anchor-rect="createAnchorRect"
      align="right"
      @close="createPopoverOpen = false"
    />

    <!-- Desktop Teleported Edit Playlist Modal -->
    <Teleport to="body">
    <Transition name="lg-modal" appear>
      <div
        v-if="editorOpen"
        class="fixed inset-0 z-[136] flex items-center justify-center p-6 lg-scrim"
        @click="!editorSubmitting && (editorOpen = false)"
      >
        <div
          class="dt-popover w-full max-w-[420px] rounded-[22px] p-5 space-y-4"
          @click.stop
        >
          <div class="flex items-center justify-between pb-2.5 border-b border-[var(--hairline)]">
            <h3 class="text-[16px] font-bold text-[var(--text-primary)] m-0">
              {{ t('playlist.editTitle') }}
            </h3>
            <button
              type="button"
              class="w-7 h-7 rounded-full bg-[var(--bg-subtle)] border-0 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              @click="!editorSubmitting && (editorOpen = false)"
            >
              <Icon :icon="iconX" class="w-4 h-4" />
            </button>
          </div>

          <form class="space-y-3.5" @submit.prevent="submitEditor">
            <input
              v-model="editorName"
              type="text"
              maxlength="40"
              :placeholder="t('playlist.namePlaceholder')"
              class="w-full h-10 px-3.5 rounded-[12px] bg-[var(--bg-subtle)] text-[13.5px] text-[var(--text-primary)] border border-[var(--hairline)] focus:border-[var(--accent)] outline-none"
            />

            <textarea
              v-model="editorIntro"
              rows="3"
              maxlength="200"
              :placeholder="t('playlist.introPlaceholder')"
              class="w-full p-3 rounded-[12px] bg-[var(--bg-subtle)] text-[13px] text-[var(--text-primary)] border border-[var(--hairline)] focus:border-[var(--accent)] outline-none resize-none"
            />

            <div class="flex justify-end gap-2 pt-1">
              <button
                type="button"
                class="h-9 px-4 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] text-[13px] font-semibold border-0 cursor-pointer"
                :disabled="editorSubmitting"
                @click="editorOpen = false"
              >
                {{ t('common.cancel') }}
              </button>
              <button
                type="submit"
                class="h-9 px-5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[13px] font-semibold border-0 cursor-pointer disabled:opacity-45"
                :disabled="editorSubmitting || !editorName.trim()"
              >
                {{ editorSubmitting ? t('common.loading') : t('playlist.saveConfirm') }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Transition>
    </Teleport>

    <!-- Desktop Teleported Manage Playlist Modal -->
    <Teleport to="body">
    <Transition name="lg-modal" appear>
      <div
        v-if="managingPlaylist"
        class="fixed inset-0 z-[136] flex items-center justify-center p-6 lg-scrim"
        @click="!deleting && (managingPlaylist = null)"
      >
        <div class="dt-popover w-full max-w-[380px] rounded-[22px] p-5 space-y-4" @click.stop>
          <div class="flex items-center gap-3 pb-3 border-b border-[var(--hairline)]">
            <div class="w-11 h-11 rounded-[10px] overflow-hidden shrink-0 border border-[var(--hairline)]">
              <PlaylistCover
                :playlist-key="getPlaylistCacheKey(managingPlaylist)"
                :cover-url="managingPlaylist.coverUrl"
                :alt="managingPlaylist.name"
              />
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[14.5px] font-bold text-[var(--text-primary)] truncate">{{ managingPlaylist.name }}</div>
              <div class="text-[11.5px] text-[var(--text-secondary)] tabular-nums">
                {{ t('common.totalSongs', { count: managingPlaylist.trackCount }) }}
              </div>
            </div>
            <button
              type="button"
              class="w-7 h-7 rounded-full bg-[var(--bg-subtle)] border-0 flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              @click="!deleting && (managingPlaylist = null)"
            >
              <Icon :icon="iconX" class="w-4 h-4" />
            </button>
          </div>

          <div v-if="!confirmingDelete" class="space-y-1.5">
            <button
              v-if="managingPlaylist.isOwner !== false"
              type="button"
              class="w-full h-10 px-3.5 rounded-[12px] bg-[var(--bg-card)] hover:bg-[var(--dt-hover-row)] border border-[var(--hairline)] flex items-center justify-between text-[13.5px] font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
              @click="openEditFromManage"
            >
              <span>{{ t('playlist.renameBtn') }}</span>
              <Icon :icon="iconEdit" class="w-4 h-4 text-[var(--text-secondary)]" />
            </button>
            <button
              type="button"
              class="w-full h-10 px-3.5 rounded-[12px] bg-[var(--bg-card)] hover:bg-[#ff3b30]/10 border border-[var(--hairline)] flex items-center justify-between text-[13.5px] font-semibold text-[#ff3b30] cursor-pointer transition-colors"
              @click="confirmingDelete = true"
            >
              <span>{{ managingPlaylist.isOwner === false ? t('playlist.uncollectBtn') : t('playlist.deleteBtn') }}</span>
              <Icon :icon="iconTrash" class="w-4 h-4" />
            </button>
          </div>

          <div v-else class="space-y-3">
            <p class="text-[13px] text-[var(--text-primary)] leading-relaxed m-0">
              {{
                managingPlaylist.isOwner === false
                  ? t('playlist.uncollectConfirm', { name: managingPlaylist.name })
                  : t('playlist.deleteConfirm', { name: managingPlaylist.name })
              }}
            </p>
            <div class="flex justify-end gap-2">
              <button
                type="button"
                class="h-9 px-4 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] text-[13px] font-semibold border-0 cursor-pointer"
                :disabled="deleting"
                @click="confirmingDelete = false"
              >
                {{ t('common.cancel') }}
              </button>
              <button
                type="button"
                class="h-9 px-4 rounded-full bg-[#ff3b30] text-white text-[13px] font-semibold border-0 cursor-pointer disabled:opacity-50"
                :disabled="deleting"
                @click="confirmDeletePlaylist"
              >
                {{
                  deleting
                    ? t('common.loading')
                    : managingPlaylist.isOwner === false
                      ? t('playlist.uncollectBtn')
                      : t('playlist.deleteBtn')
                }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
    </Teleport>
    </div>
  </div>
</template>
