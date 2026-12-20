import { shallowRef } from 'vue';
import type { AudioQuality, Song } from '@/types/music';
import type { VipStreamCheck } from './vipUsage';

export const NETEASE_ID = 'melune-netease-cloud';
export interface NeteaseList {
  id: string;
  name: string;
  coverUrl: string;
  count: number;
  owned: boolean;
}
export interface NeteaseAccount {
  playlists?: NeteaseList[];
  session: string;
  uid: string;
  likes: Song[];
  progress?: {
    state: 'checking' | 'ready' | 'partial' | 'failed' | 'missing' | 'offline';
    checked: number;
    total: number;
  };
}

// Session is a random, in-memory generation label. It cannot authenticate requests.
export const neteaseAccount = shallowRef<NeteaseAccount | null>(null);
export interface NeteaseCheck {
  version: 'netease';
  session: string;
  proof: string;
  trackId: string;
  quality: AudioQuality;
}
export type NeteaseGrant = 'timed' | 'member';
export type PlaybackCheck = VipStreamCheck | NeteaseCheck;
