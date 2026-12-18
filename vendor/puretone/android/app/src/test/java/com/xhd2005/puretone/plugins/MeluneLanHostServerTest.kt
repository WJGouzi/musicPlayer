package com.xhd2005.puretone.plugins

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeluneLanHostServerTest {

    @Test
    fun detectsTabletVsPhonePlatformFromSmallestWidthDp() {
        assertEquals("android-phone", MeluneLanHostServer.detectAndroidPlatform(392))
        assertEquals("android-phone", MeluneLanHostServer.detectAndroidPlatform(599))
        assertEquals("android-tablet", MeluneLanHostServer.detectAndroidPlatform(600))
        assertEquals("android-tablet", MeluneLanHostServer.detectAndroidPlatform(800))
    }

    @Test
    fun accountFingerprintAndHmacProofMatchProtocolFormat() {
        val secret = "user-123456:melune-connect-v1"
        val fp = MeluneLanHostServer.computeAccountFingerprint(secret)
        assertEquals(24, fp.length)
        assertEquals(fp, MeluneLanHostServer.computeAccountFingerprint("  $secret  "))
        assertEquals("", MeluneLanHostServer.computeAccountFingerprint(""))

        val proof = MeluneLanHostServer.computeAutoAuthProof(secret, "nonce_abc", "phone-01")
        assertEquals(64, proof.length)
        assertTrue(MeluneLanHostServer.constantTimeEquals(proof, proof))
        assertFalse(MeluneLanHostServer.constantTimeEquals(proof, proof.reversed()))
    }

    @Test
    fun parsesHttpByteRangeHeadersForPartialContentNasStreaming() {
        assertEquals(Pair(0L, 999L), MeluneLanHostServer.parseHttpRangeHeader("bytes=0-999", 5000L))
        assertEquals(Pair(1024L, 4999L), MeluneLanHostServer.parseHttpRangeHeader("bytes=1024-", 5000L))
        assertEquals(Pair(4500L, 4999L), MeluneLanHostServer.parseHttpRangeHeader("bytes=-500", 5000L))
        assertEquals(Pair(0L, 4999L), MeluneLanHostServer.parseHttpRangeHeader("bytes=0-99999", 5000L))
        assertNull(MeluneLanHostServer.parseHttpRangeHeader("bytes=5000-", 5000L))
        assertNull(MeluneLanHostServer.parseHttpRangeHeader(null, 5000L))
    }
}
