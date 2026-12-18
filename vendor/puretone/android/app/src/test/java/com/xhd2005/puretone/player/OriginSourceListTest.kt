package com.xhd2005.puretone.player

import com.xhd2005.puretone.player.OriginSourceList.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OriginSourceListTest {
    private val app = "com.wj.tingyu"
    private val initial = """["org.example.one", "org.example.two"]"""
    private var value: String? = initial
    private var saved: String? = null
    private var writes = 0

    private fun check(
        enabled: Boolean = true,
        allowed: Boolean = true,
        deferred: State? = null,
        backup: (String) -> Boolean = { saved = it; true },
        put: (String) -> Boolean = { value = it; true },
    ) = OriginSourceList.check(app, enabled, allowed, deferred, { value }, backup) {
        writes++
        put(it)
    }

    @Test fun addsLastOnlyOnceAndPreservesUnrelatedSources() {
        assertEquals(State.RESTORED, check())
        assertEquals(initial, saved)
        assertEquals("""["org.example.one", "org.example.two","com.wj.tingyu"]""", value)
        assertEquals(State.LISTED, check())
        assertEquals(1, writes)
    }

    @Test fun existingSourceNeedsNoPermissionAndNeverMoves() {
        value = """["com.wj.tingyu","com.example.player"]"""
        assertEquals(State.LISTED, check(allowed = false))
        assertNull(saved)
        assertEquals(0, writes)
    }

    @Test fun optInAndPermissionAreBothRequired() {
        assertEquals(State.MISSING, check(enabled = false))
        assertEquals(State.PERMISSION, check(allowed = false))
        assertEquals(State.BLOCKED, check(deferred = State.BLOCKED))
        assertNull(saved)
        assertEquals(0, writes)
    }

    @Test fun missingOrNewFirmwareSchemaIsNotOverwritten() {
        for (raw in listOf(null, "", "null", "[]", "[ ]", """["org.one",null]""",
            """[{"packageName":"org.example"}]""", """["a.b",]""", """["org.a","bad]""")) {
            value = raw
            assertEquals(State.UNKNOWN, check())
        }
        assertNull(saved)
        assertEquals(0, writes)
    }

    @Test fun requiresBackupAndAbortsIfUserChangesList() {
        assertEquals(State.BLOCKED, check(backup = { false }))
        assertEquals(State.CHANGED, check(backup = { value = """["org.example.new"]"""; true }))
        assertEquals(0, writes)
    }

    @Test fun checksWritePermissionFailureAndReadBack() {
        assertEquals(State.RESTRICTED, check(put = { throw SecurityException() }))
        assertEquals(State.RESTRICTED, check(put = { throw IllegalArgumentException() }))
        assertEquals(State.BLOCKED, check(put = { throw IllegalStateException() }))
        assertEquals(State.BLOCKED, check(put = { false }))
        assertEquals(State.BLOCKED, check(put = { true }))
        assertEquals(State.BLOCKED, check(put = { value = """["com.wj.tingyu"]"""; true }))
        assertEquals(initial, saved)
    }

    @Test fun acceptsSystemMovingTingyuFirstWithoutReorderingOtherSources() {
        assertEquals(State.RESTORED, check(put = {
            value = """["com.wj.tingyu", "org.example.one", "org.example.two"]"""
            true
        }))
    }

    @Test fun cooldownDoesNotHideRepairsOrOptOut() {
        assertEquals(State.RESTRICTED, check(deferred = State.RESTRICTED))
        assertEquals(State.PERMISSION, check(allowed = false, deferred = State.RESTRICTED))
        assertEquals(State.MISSING, check(enabled = false, deferred = State.RESTRICTED))
        value = """["org.example.one","com.wj.tingyu"]"""
        assertEquals(State.LISTED, check(deferred = State.RESTRICTED))
        assertNull(saved)
        assertEquals(0, writes)
    }

    @Test fun transientFailuresScheduleOnlyOneRetryThenRecoverOnANewEvent() {
        for (state in listOf(State.CHANGED, State.UNKNOWN, State.BLOCKED)) {
            val policy = OriginRestorePolicy()
            assertEquals(3000L, policy.record(state, 0))
            assertEquals(state, policy.deferred(2999))
            assertNull(policy.deferred(3000))
            assertNull(policy.record(state, 3000))
            assertEquals(state, policy.deferred(62999))
            assertNull(policy.deferred(63000))
            policy.record(State.LISTED, 63000)
            assertEquals(3000L, policy.record(state, 63001))
        }
    }

    @Test fun systemDenialExpiresAndCanBeClearedByRepairOrExplicitRetry() {
        val policy = OriginRestorePolicy()
        assertNull(policy.record(State.RESTRICTED, 0))
        assertEquals(State.RESTRICTED, policy.deferred(60000))
        assertNull(policy.deferred(6 * 60 * 60_000L))
        policy.record(State.RESTRICTED, 123)
        policy.record(State.LISTED, 124)
        assertNull(policy.deferred(125))
        policy.record(State.RESTRICTED, 126)
        policy.reset()
        assertNull(policy.deferred(127))
    }
}
