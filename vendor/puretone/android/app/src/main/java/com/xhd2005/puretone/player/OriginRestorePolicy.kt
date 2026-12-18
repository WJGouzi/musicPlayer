package com.xhd2005.puretone.player

import com.xhd2005.puretone.player.OriginSourceList.State

/** Only writes are throttled. Always read the current list, even during a cooldown. */
internal class OriginRestorePolicy {
    private var failure: State? = null
    private var retryAt = 0L

    fun deferred(now: Long): State? = failure?.takeIf { now < retryAt }

    fun reset() {
        failure = null
        retryAt = 0L
    }

    /** One delayed recheck for a transient failure. Later retries require a fresh event. */
    fun record(state: State, now: Long): Long? {
        when (state) {
            State.BLOCKED, State.CHANGED, State.UNKNOWN -> {
                if (failure == State.RESTRICTED && now < retryAt) return null
                val firstFailure = failure == null
                failure = state
                retryAt = now + if (firstFailure) 3_000L else 60_000L
                if (firstFailure) return 3_000L
            }
            State.RESTRICTED -> {
                failure = state
                retryAt = now + 6 * 60 * 60_000L
            }
            else -> reset()
        }
        return null
    }
}
