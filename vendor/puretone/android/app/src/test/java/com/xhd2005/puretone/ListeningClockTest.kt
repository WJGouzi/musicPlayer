package com.xhd2005.puretone

import com.xhd2005.puretone.player.ListeningClock
import org.junit.Assert.assertEquals
import org.junit.Test

class ListeningClockTest {
    @Test fun onlyActiveIntervalsCountAcrossPauseAndBuffering() {
        val clock = ListeningClock()
        clock.begin("a", false, 0)
        clock.playing(true, 1000)
        clock.playing(true, 1100)
        clock.playing(false, 2200)
        clock.playing(false, 4200)
        assertEquals(1200L, clock.playedMs(10000))
        clock.playing(true, 10000)
        assertEquals(2999L, clock.playedMs(11799))
        assertEquals(3000L, clock.playedMs(11800))
    }

    @Test fun recoveryPreservesOnlyTheSamePlayAndReplayStartsFresh() {
        val clock = ListeningClock()
        clock.begin("a", false, 0)
        clock.playing(true, 0)
        clock.begin("a", true, 2000)
        clock.playing(true, 5000)
        assertEquals(3000L, clock.playedMs(6000))
        clock.begin("a", false, 7000)
        assertEquals(0L, clock.playedMs(8000))
        clock.playing(true, 8000)
        clock.begin("b", true, 9900)
        assertEquals(0L, clock.playedMs(10000))
    }
}
