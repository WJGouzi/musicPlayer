export const MAX_STREAM_RECOVERY_ATTEMPTS = 3;
export const START_OF_TRACK_THRESHOLD_MS = 5_000;

export type PlaybackRecoveryReason =
  | 'upcoming_dropped'
  | 'upcoming_refresh'
  | 'stream_error'
  | 'premature_eof'
  | 'short_trial_stream';

export type RecoveryDecision =
  | { action: 'refresh_upcoming' }
  | { action: 'reload_same_source'; positionMs: number; attempt: number }
  | { action: 'reload_force_unblock'; positionMs: number; attempt: number }
  | { action: 'reload_stable_quality'; positionMs: number; attempt: number }
  | { action: 'skip_next'; toastMessage: string }
  | { action: 'stop_with_notice'; toastMessage: string };

export interface PlaybackRecoveryInput {
  reason: PlaybackRecoveryReason;
  positionMs: number;
  attemptsSoFar: number;
  enableUnblock: boolean;
  alreadyUnblocked: boolean;
  songTitle: string;
  errorMessage?: string;
  /** True when playlist/FM has another track AND consecutive auto-skip limit isn't reached */
  canAutoSkip?: boolean;
}

function summarizeReasonLabel(reason: PlaybackRecoveryReason, errorMessage?: string): string {
  if (reason === 'short_trial_stream') return '仅返回试听片段';
  if (reason === 'premature_eof') return '音频流提前中断';
  const clean = String(errorMessage || '').trim();
  if (!clean) return '音频流加载异常';
  if (/403|forbidden/i.test(clean)) return '直链权限已失效';
  if (/404|not found/i.test(clean)) return '音源链接不可用';
  if (/timeout|timed out|connect|network|io/i.test(clean)) return '网络波动中断';
  if (/parse|format|codec|decode/i.test(clean)) return '音频解码异常';
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean;
}

/**
 * Smart Dual-Policy Recovery:
 * - Mid-song (>= 5s): NEVER skips unexpectedly. Exhausts 3 in-place recovery tiers at exact
 *   timestamp, then pauses cleanly in-place with notice (and auto-resumes on network restore).
 * - Start-of-track (< 5s): Exhausts 3 recovery tiers first; if still unplayable AND `canAutoSkip`
 *   is true, auto-skips to the next track so background playlists & Personal FM never stall dead!
 */
export function decidePlaybackRecovery(input: PlaybackRecoveryInput): RecoveryDecision {
  if (input.reason === 'upcoming_dropped' || input.reason === 'upcoming_refresh') {
    return { action: 'refresh_upcoming' };
  }

  const safePos = Math.max(0, Math.round(Number(input.positionMs) || 0));
  const attempts = Math.max(0, Math.floor(Number(input.attemptsSoFar) || 0));
  const isStartOfTrack = safePos < START_OF_TRACK_THRESHOLD_MS;

  // Trial snippet detected at STATE_READY: immediately switch to full-length unblocked track
  if (input.reason === 'short_trial_stream') {
    if (attempts < MAX_STREAM_RECOVERY_ATTEMPTS && input.enableUnblock && !input.alreadyUnblocked) {
      return {
        action: 'reload_force_unblock',
        positionMs: safePos,
        attempt: attempts + 1,
      };
    }
    const title = String(input.songTitle || '当前歌曲').trim() || '当前歌曲';
    const shortTitle = title.length > 14 ? `${title.slice(0, 14)}…` : title;
    return {
      action: 'stop_with_notice',
      toastMessage: `「${shortTitle}」当前源仅为试听片段，暂无法播放完整版`,
    };
  }

  if (attempts === 0) {
    return {
      action: 'reload_same_source',
      positionMs: safePos,
      attempt: 1,
    };
  }

  if (attempts === 1) {
    if (input.enableUnblock && !input.alreadyUnblocked) {
      return {
        action: 'reload_force_unblock',
        positionMs: safePos,
        attempt: 2,
      };
    }
    return {
      action: 'reload_stable_quality',
      positionMs: safePos,
      attempt: 2,
    };
  }

  if (attempts < MAX_STREAM_RECOVERY_ATTEMPTS) {
    return {
      action: 'reload_stable_quality',
      positionMs: safePos,
      attempt: attempts + 1,
    };
  }

  const title = String(input.songTitle || '当前歌曲').trim() || '当前歌曲';
  const shortTitle = title.length > 14 ? `${title.slice(0, 14)}…` : title;
  const reasonLabel = summarizeReasonLabel(input.reason, input.errorMessage);
  if (isStartOfTrack && input.canAutoSkip) {
    return {
      action: 'skip_next',
      toastMessage: `「${shortTitle}」${reasonLabel}，已自动切下一首`,
    };
  }
  return {
    action: 'stop_with_notice',
    toastMessage: `「${shortTitle}」${reasonLabel}，已暂停在当前进度（点播放续播）`,
  };
}
