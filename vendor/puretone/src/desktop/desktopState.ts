import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { PlaylistActionContext, Song } from '@/types/music';
import { echoPlayer, type DesktopAudioOutputDevice } from '@/native/echoPlayer';
import { isDesktopRuntime } from '@/platform/runtime';
import {
  tauriSystemBridge,
  type DesktopLyricsWindowState,
  type DesktopWindowAction,
  type DesktopWindowState,
} from '@/platform/tauriBridges';

import type { BoxRect } from '@/utils/heroMorph';

export type DesktopInspectorTab = 'lyrics' | 'queue' | 'comments' | 'similar';
export type DesktopImmersiveMode = 'studio' | 'centered' | 'vinyl';
export type DesktopDockPopover = 'none' | 'audioFx' | 'playbackOptions' | 'connect';

export function sanitizeDesktopImmersiveMode(mode: unknown): DesktopImmersiveMode {
  if (mode === 'centered') return 'centered';
  if (mode === 'vinyl') return 'vinyl';
  return 'studio';
}

export interface ExpandOriginRect extends BoxRect {
  borderRadiusPx?: number;
  metaRect?: BoxRect | null;
}

export interface DesktopContextMenuState {
  open: boolean;
  x: number;
  y: number;
  song: Song | null;
  songs: Song[];
  playlistContext: PlaylistActionContext | null;
}

export const useDesktopStore = defineStore('desktop', () => {
  const sidebarCollapsed = ref(false);
  const inspectorOpen = ref(typeof window !== 'undefined' && window.innerWidth >= 1220);
  const inspectorTab = ref<DesktopInspectorTab>('lyrics');
  const immersiveOpen = ref(false);
  const immersiveMode = ref<DesktopImmersiveMode>('studio');
  const expandOrigin = ref<ExpandOriginRect | null>(null);
  const similarSeedSong = ref<Song | null>(null);
  const commentsTargetSong = ref<Song | null>(null);
  const commandPaletteOpen = ref(false);
  const importModalOpen = ref(false);
  const diagnosticsModalOpen = ref(false);
  const activeDockPopover = ref<DesktopDockPopover>('none');
  const searchInputFocusedSeq = ref(0);
  const locateCurrentSeq = ref(0);
  const pageFilterFocusSeq = ref(0);
  const trayHintVisible = ref(false);
  const volume = ref(0.85);
  const muted = ref(false);
  const volumeBeforeMute = ref(0.85);

  const windowState = ref<DesktopWindowState>({
    maximized: false,
    fullscreen: false,
    miniMode: false,
    platform: 'windows',
  });

  const miniPlayerMode = ref(false);
  const desktopLyricsState = ref<DesktopLyricsWindowState>({
    visible: false,
    locked: false,
  });

  const outputDevices = ref<DesktopAudioOutputDevice[]>([]);
  const loadingDevices = ref(false);

  const contextMenu = ref<DesktopContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    song: null,
    songs: [],
    playlistContext: null,
  });

  // Drag-to-playlist state shared between DesktopSongTable and DesktopSidebar
  const draggingSongs = ref<Song[]>([]);
  const dragHoverPlaylistId = ref('');

  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value;
  }

  function toggleInspector(tab: DesktopInspectorTab) {
    if (inspectorOpen.value && inspectorTab.value === tab) {
      inspectorOpen.value = false;
    } else {
      inspectorTab.value = tab;
      inspectorOpen.value = true;
    }
  }

  function openInspector(tab: DesktopInspectorTab) {
    inspectorTab.value = tab;
    inspectorOpen.value = true;
  }

  function closeInspector() {
    inspectorOpen.value = false;
  }

  function measureExpandOrigin(sourceEl?: HTMLElement | null, metaEl?: HTMLElement | null): ExpandOriginRect | null {
    if (typeof document === 'undefined') return null;
    const artEl = sourceEl || (document.querySelector('.dt-dock-art') as HTMLElement | null);
    if (!artEl) return null;
    const ar = artEl.getBoundingClientRect();
    if (ar.width < 8 || ar.height < 8) return null;
    const mEl = metaEl || (document.querySelector('.dt-dock-meta') as HTMLElement | null);
    let metaRect: BoxRect | null = null;
    if (mEl) {
      const mr = mEl.getBoundingClientRect();
      if (mr.width > 8 && mr.height > 8) {
        metaRect = { left: mr.left, top: mr.top, width: mr.width, height: mr.height };
      }
    }
    return {
      left: ar.left,
      top: ar.top,
      width: ar.width,
      height: ar.height,
      borderRadiusPx: 12,
      metaRect,
    };
  }

  function openSimilarForSong(song: Song | null) {
    if (song) {
      similarSeedSong.value = song;
    }
    inspectorTab.value = 'similar';
    inspectorOpen.value = true;
  }

  function openCommentsForSong(song: Song | null) {
    commentsTargetSong.value = song || null;
    inspectorTab.value = 'comments';
    inspectorOpen.value = true;
  }

  function resetCommentsTarget() {
    commentsTargetSong.value = null;
  }

  function openImmersive(
    mode?: DesktopImmersiveMode | string,
    sourceEl?: HTMLElement | null,
    metaEl?: HTMLElement | null,
  ) {
    if (mode !== undefined) {
      immersiveMode.value = sanitizeDesktopImmersiveMode(mode);
    }
    expandOrigin.value = measureExpandOrigin(sourceEl, metaEl);
    immersiveOpen.value = true;
  }

  function closeImmersive() {
    immersiveOpen.value = false;
  }

  function openCommandPalette() {
    commandPaletteOpen.value = true;
  }

  function closeCommandPalette() {
    commandPaletteOpen.value = false;
  }

  function toggleCommandPalette() {
    commandPaletteOpen.value = !commandPaletteOpen.value;
  }

  function openImportModal() {
    importModalOpen.value = true;
  }

  function closeImportModal() {
    importModalOpen.value = false;
  }

  function openDiagnosticsModal() {
    closeDockPopover();
    diagnosticsModalOpen.value = true;
  }

  function closeDiagnosticsModal() {
    diagnosticsModalOpen.value = false;
  }

  function toggleDockPopover(kind: Exclude<DesktopDockPopover, 'none'>) {
    activeDockPopover.value = activeDockPopover.value === kind ? 'none' : kind;
  }

  function closeDockPopover() {
    activeDockPopover.value = 'none';
  }

  function requestFocusSearch() {
    searchInputFocusedSeq.value += 1;
  }

  function requestLocateCurrentSong() {
    locateCurrentSeq.value += 1;
  }

  function requestFocusPageFilter() {
    pageFilterFocusSeq.value += 1;
  }

  async function resetDesktopLyricsPosition() {
    if (!isDesktopRuntime()) return;
    desktopLyricsState.value = await tauriSystemBridge
      .resetDesktopLyricsPosition()
      .catch(() => desktopLyricsState.value);
  }

  function openContextMenu(payload: {
    x: number;
    y: number;
    song: Song;
    songs?: Song[];
    playlistContext?: PlaylistActionContext | null;
  }) {
    const songs = payload.songs && payload.songs.length > 0 ? payload.songs : [payload.song];
    contextMenu.value = {
      open: true,
      x: payload.x,
      y: payload.y,
      song: payload.song,
      songs,
      playlistContext: payload.playlistContext ?? null,
    };
  }

  function closeContextMenu() {
    if (contextMenu.value.open) {
      contextMenu.value = {
        ...contextMenu.value,
        open: false,
      };
    }
  }

  function beginDragSongs(songs: Song[]) {
    draggingSongs.value = songs;
    dragHoverPlaylistId.value = '';
  }

  function endDragSongs() {
    draggingSongs.value = [];
    dragHoverPlaylistId.value = '';
  }

  function setVolume(next: number) {
    const clean = Math.max(0, Math.min(1, Number.isFinite(next) ? next : 0.85));
    volume.value = clean;
    muted.value = clean <= 0.001;
    if (clean > 0.001) {
      volumeBeforeMute.value = clean;
    }
    void echoPlayer.setVolume(clean);
  }

  function adjustVolume(delta: number) {
    setVolume(volume.value + delta);
  }

  function toggleMute() {
    if (muted.value || volume.value <= 0.001) {
      const restore = Math.max(0.15, volumeBeforeMute.value || 0.85);
      muted.value = false;
      volume.value = restore;
      void echoPlayer.setVolume(restore);
    } else {
      volumeBeforeMute.value = volume.value;
      muted.value = true;
      volume.value = 0;
      void echoPlayer.setVolume(0);
    }
  }

  async function refreshOutputDevices() {
    if (!isDesktopRuntime()) return;
    loadingDevices.value = true;
    try {
      outputDevices.value = await echoPlayer.listAudioOutputDevices();
    } finally {
      loadingDevices.value = false;
    }
  }

  async function selectOutputDevice(deviceId: string): Promise<boolean> {
    if (!isDesktopRuntime()) return false;
    const ok = await echoPlayer.setAudioOutputDevice(deviceId);
    if (ok) {
      await refreshOutputDevices();
    }
    return ok;
  }

  async function runWindowAction(action: DesktopWindowAction) {
    if (!isDesktopRuntime()) return;
    windowState.value = await tauriSystemBridge.windowAction(action).catch(() => windowState.value);
  }

  async function syncWindowState() {
    if (!isDesktopRuntime()) return;
    windowState.value = await tauriSystemBridge.getWindowState().catch(() => windowState.value);
    miniPlayerMode.value = Boolean(windowState.value.miniMode);
    desktopLyricsState.value = await tauriSystemBridge.getDesktopLyricsState().catch(() => desktopLyricsState.value);
  }

  async function setMiniMode(enabled: boolean) {
    miniPlayerMode.value = enabled;
    if (enabled) {
      immersiveOpen.value = false;
      inspectorOpen.value = false;
    }
    if (!isDesktopRuntime()) return;
    windowState.value = await tauriSystemBridge.setMiniMode(enabled).catch(() => windowState.value);
    miniPlayerMode.value = Boolean(windowState.value.miniMode);
  }

  async function toggleMiniMode() {
    await setMiniMode(!miniPlayerMode.value);
  }

  async function setDesktopLyricsVisible(visible: boolean) {
    if (!isDesktopRuntime()) {
      desktopLyricsState.value = { ...desktopLyricsState.value, visible };
      return;
    }
    desktopLyricsState.value = await tauriSystemBridge
      .toggleDesktopLyrics(visible)
      .catch(() => desktopLyricsState.value);
  }

  async function toggleDesktopLyrics() {
    await setDesktopLyricsVisible(!desktopLyricsState.value.visible);
  }

  async function setDesktopLyricsLocked(locked: boolean) {
    if (!isDesktopRuntime()) {
      desktopLyricsState.value = { ...desktopLyricsState.value, locked };
      return;
    }
    desktopLyricsState.value = await tauriSystemBridge
      .setDesktopLyricsLocked(locked)
      .catch(() => desktopLyricsState.value);
  }

  return {
    sidebarCollapsed,
    inspectorOpen,
    inspectorTab,
    immersiveOpen,
    immersiveMode,
    expandOrigin,
    similarSeedSong,
    commentsTargetSong,
    commandPaletteOpen,
    importModalOpen,
    diagnosticsModalOpen,
    activeDockPopover,
    searchInputFocusedSeq,
    locateCurrentSeq,
    pageFilterFocusSeq,
    trayHintVisible,
    volume,
    muted,
    windowState,
    miniPlayerMode,
    desktopLyricsState,
    outputDevices,
    loadingDevices,
    contextMenu,
    draggingSongs,
    dragHoverPlaylistId,
    toggleSidebar,
    toggleInspector,
    openInspector,
    closeInspector,
    openSimilarForSong,
    openCommentsForSong,
    resetCommentsTarget,
    openCommandPalette,
    closeCommandPalette,
    toggleCommandPalette,
    openImmersive,
    closeImmersive,
    openImportModal,
    closeImportModal,
    openDiagnosticsModal,
    closeDiagnosticsModal,
    toggleDockPopover,
    closeDockPopover,
    requestFocusSearch,
    requestLocateCurrentSong,
    requestFocusPageFilter,
    resetDesktopLyricsPosition,
    openContextMenu,
    closeContextMenu,
    beginDragSongs,
    endDragSongs,
    setVolume,
    adjustVolume,
    toggleMute,
    refreshOutputDevices,
    selectOutputDevice,
    runWindowAction,
    syncWindowState,
    setMiniMode,
    toggleMiniMode,
    setDesktopLyricsVisible,
    toggleDesktopLyrics,
    setDesktopLyricsLocked,
  };
});
