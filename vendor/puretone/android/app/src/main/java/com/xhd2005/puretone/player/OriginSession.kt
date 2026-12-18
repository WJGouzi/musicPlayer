package com.xhd2005.puretone.player

import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.PlaybackState
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.PlatformLyricsSessionAccess

/** Re-publish our own session. No playback, seeking, foreground promotion or source selection. */
@OptIn(UnstableApi::class)
internal object OriginSession {
    enum class State { IDLE, PLAYING, PAUSED, INCOMPLETE, SENT, FAILED }

    fun matchesEntry(currentId: String?, entryId: String?): Boolean =
        !entryId.isNullOrBlank() && (currentId == entryId || currentId == "$entryId#seekable")

    fun matchesPublishedTrack(itemId: String, title: String, publishedId: String?, publishedTitle: String?): Boolean =
        title.isNotBlank() && publishedTitle?.trim() == title.trim() &&
            (publishedId.isNullOrBlank() || publishedId == itemId)

    fun check(
        session: MediaSession,
        itemId: String,
        track: TrackMetadataPayload,
        artwork: Bitmap?,
        playing: Boolean,
        position: Long,
        duration: Long,
        refresh: Boolean,
    ): State = try {
        val platform = PlatformLyricsSessionAccess.get(session)
        if (platform == null || !platform.isActive || track.title.isBlank()) {
            State.INCOMPLETE
        } else {
            val controller = platform.controller
            val old = controller.metadata
            val same = matchesPublishedTrack(itemId, track.title,
                old?.getString(MediaMetadata.METADATA_KEY_MEDIA_ID),
                old?.getString(MediaMetadata.METADATA_KEY_TITLE))
            val state = controller.playbackState
            val coherent = state != null && state.state == if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
            if (!refresh) {
                when {
                    !same || !coherent -> State.INCOMPLETE
                    playing -> State.PLAYING
                    else -> State.PAUSED
                }
            } else {
                // Preserve Media3's ratings, art and lyric extensions only for this track.
                val builder = if (old != null && same) MediaMetadata.Builder(old) else MediaMetadata.Builder()
                builder.putString(MediaMetadata.METADATA_KEY_MEDIA_ID, itemId)
                    .putString(MediaMetadata.METADATA_KEY_TITLE, track.title)
                    .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, track.title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, track.artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, track.album)
                if (duration > 0) builder.putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
                if (artwork != null && !artwork.isRecycled &&
                    (!same || (old?.getBitmap(MediaMetadata.METADATA_KEY_ART) == null &&
                        old?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART) == null))) {
                    val scale = minOf(1f, 256f / maxOf(artwork.width, artwork.height))
                    val thumbnail = Bitmap.createScaledBitmap(artwork,
                        (artwork.width * scale).toInt().coerceAtLeast(1),
                        (artwork.height * scale).toInt().coerceAtLeast(1), true)
                    builder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, thumbnail)
                }
                platform.setMetadata(builder.build())
                // Never manufacture a playing state during a pause, buffering or a deck switch.
                if (state != null && coherent) {
                    platform.setPlaybackState(PlaybackState.Builder(state)
                        .setState(state.state, position.coerceAtLeast(0L), state.playbackSpeed, SystemClock.elapsedRealtime())
                        .build())
                    State.SENT
                } else State.INCOMPLETE
            }
        }
    } catch (_: Exception) {
        State.FAILED
    }
}
