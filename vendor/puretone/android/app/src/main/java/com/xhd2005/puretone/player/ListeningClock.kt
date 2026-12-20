package com.xhd2005.puretone.player

/** Time actually spent playing, independent of media position, seeks and playback speed. */
internal class ListeningClock {
    private var songId = ""
    private var elapsed = 0L
    private var startedAt: Long? = null

    fun begin(id: String, recovery: Boolean, now: Long) {
        elapsed = if (recovery && id.isNotBlank() && songId == id) playedMs(now) else 0L
        songId = id
        startedAt = null
    }

    fun playing(active: Boolean, now: Long) {
        if (active) {
            if (startedAt == null) startedAt = now
        } else {
            elapsed = playedMs(now)
            startedAt = null
        }
    }

    fun playedMs(now: Long) = elapsed + (startedAt?.let { (now - it).coerceAtLeast(0L) } ?: 0L)
}
