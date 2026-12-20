package com.xhd2005.puretone

import com.xhd2005.puretone.player.NativeKugouSession
import com.xhd2005.puretone.player.NativeCatalogTrack
import com.xhd2005.puretone.player.NativeTrackResolver
import com.xhd2005.puretone.player.ResolvedNativeStream
import org.junit.Assert.*
import org.junit.Test

class VipSourceTest {
    @Test fun keepsStandardMusicPackageEvidenceOnlyForAnExactFullResponse() {
        val mp3 = stream.copy(quality = "128")
        val receipt = """{"status":1,"hash":"abc","url":["https://audio/full"],"priv_status":1,
            "tracker_through":{"musicpack_advance":1,"identity_block":0,"all_quality_free":0}}"""
        fun proof(raw: String) = NativeTrackResolver.withOfficialSource(mp3, raw, "abc", session, 5).vipCheck
        assertTrue(proof(receipt)!!.getBoolean("musicPackage"))
        assertNull(proof(receipt.replace("abc", "ogg")))
        assertNull(proof(receipt.replace("audio/full", "audio/other")))
        assertNull(proof(receipt.replace("advance\":1", "advance\":0")))
        assertNull(proof(receipt.replace("priv_status\":1", "priv_status\":10")))
        assertNull(proof(receipt.replace("identity_block\":0", "identity_block\":1")))
    }

    private val session = NativeKugouSession(userid = "123", token = "test-token")
    private val stream = ResolvedNativeStream("https://audio/full", "flac", null, 198000L, false)
    private val response = """{"status":1,"url":["https://audio/low","","https://audio/full"]}"""

    @Test fun preservesOnlyFreshNeteaseProofForScreenOffPlayback() {
        val proof = org.json.JSONObject("""{"version":"netease","trackId":"15","proof":"opaque"}""")
        val track = NativeCatalogTrack(id = "ncm_15", hash = "", title = "Song", artist = "Artist",
            resolvedUrl = "https://example.invalid/song", externalExpiresAt = System.currentTimeMillis() + 30000,
            externalVipCheck = proof)
        val client = okhttp3.OkHttpClient()
        fun resolve(t: NativeCatalogTrack) = NativeTrackResolver.resolveFreshTrackUrl(client, t, session)
        assertEquals(proof, resolve(track)?.vipCheck)
        val official = org.json.JSONObject("""{"version":6,"hash":"abc","userid":"123","quality":"flac"}""")
        assertEquals(official, resolve(track.copy(externalVipCheck = official))?.vipCheck)
        assertNull(resolve(track.copy(externalVipCheck = official.put("userid", "other")))?.vipCheck)
        assertNull(resolve(track.copy(externalExpiresAt = 0L)))
        assertNull(resolve(track.copy(externalVipCheck = org.json.JSONObject("""{"version":5}""")))?.vipCheck)
    }

    @Test fun retainsOnlyPlaybackIdentityForTheExactAuthenticatedTier() {
        val source = NativeTrackResolver.withOfficialSource(stream, response, "abc", session, 6).vipCheck!!
        assertEquals(4, source.length())
        assertEquals("flac", source.getString("quality"))
        assertEquals("abc", source.getString("hash"))
        assertEquals("123", source.getString("userid"))
        assertEquals(6, source.getInt("version"))
    }

    @Test fun v6RequiresAnExactFullTrackerAndNeverPicksTheParentPreview() {
        val raw = """{"status":1,"data":[{"hash":"parent","info":{"tracker_url":["https://audio/trial"]},
            "relate_goods":[{"quality":"flac","hash":"abc","status":1,"fail_process":0,
            "info":{"tracker_status":1,"tracker_type":"full","tracker_url":["https://audio/full","https://audio/backup"]}}]}]}"""
        val selected = NativeTrackResolver.selectV6Tier(raw, "ABC", "flac")!!
        val track = NativeCatalogTrack(id = "1", hash = "abc", title = "Song", artist = "Artist")
        val full = NativeTrackResolver.parseV6PrivUrlResponse(selected, track, "flac")!!
        assertEquals("https://audio/full", full.url)
        assertNotNull(NativeTrackResolver.withOfficialSource(full, selected, "abc", session, 6).vipCheck)
        assertNull(NativeTrackResolver.selectV6Tier(raw, "other", "flac"))
        assertNull(NativeTrackResolver.selectV6Tier(raw, "abc", "high"))
        assertNull(NativeTrackResolver.selectV6Tier(raw.replace("full", "part"), "abc", "flac"))
        assertNull(NativeTrackResolver.selectV6Tier(raw.replace("process\":0", "process\":12"), "abc", "flac"))
    }

    @Test fun excludesGuestTrialPurchaseFallbackAndMissingEvidence() {
        val resolve = NativeTrackResolver::withOfficialSource
        assertNull(resolve(stream, response, "abc", NativeKugouSession(), 6).vipCheck)
        assertNull(resolve(stream.copy(isTrial = true), response, "abc", session, 6).vipCheck)
        assertNull(resolve(stream.copy(url = "https://audio/low"), response, "abc", session, 6).vipCheck)
        for (raw in listOf("{}", "invalid", """{"status":1,"free_part":1}""", """{"status":1,"is_buy":1}""",
            """{"status":1,"hash":"zzz"}""", """{"status":2,"fail_process":["buy"]}""")) {
            assertNull(resolve(stream, raw, "abc", session, 5).vipCheck)
        }
    }
}
