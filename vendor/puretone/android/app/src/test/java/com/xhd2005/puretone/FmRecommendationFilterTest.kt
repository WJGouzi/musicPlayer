package com.xhd2005.puretone

import com.xhd2005.puretone.player.FmRecommendationFilter
import com.xhd2005.puretone.player.NativeCatalogTrack
import com.xhd2005.puretone.player.NativeTrackResolver
import org.junit.Assert.assertEquals
import org.junit.Test

class FmRecommendationFilterTest {
    private fun track(hash: String, title: String = hash, artist: String = "Singer", songId: Long = 0) =
        NativeCatalogTrack(id = hash, hash = hash, title = title, artist = artist, mixSongId = songId)

    @Test
    fun filtersArtistIdsAndCollaborationsBeforeSelectingScreenOffFmTracks() {
        val tracks = NativeTrackResolver.parsePersonalFmResponse("""
            {"data":{"song_list":[
                {"hash":"0000000000000001","songname":"别名","author_name":"曾用名","author_id":23},
                {"hash":"0000000000000002","songname":"合唱","authors":[{"id":2,"name":"甲"},{"id":23,"name":"乙"}]},
                {"hash":"0000000000000003","songname":"客串","singername":"甲 feat. Ｓinger"},
                {"hash":"0000000000000004","songname":"同名","author_name":"Singer","author_id":99},
                {"hash":"0000000000000005","songname":"不同歌手","author_name":"Singer Band"}
            ]}}
        """.trimIndent())
        assertEquals(5, tracks.size)
        val exclusions = setOf("artist-id:23", "artist-name:singer")
        assertEquals(listOf("同名", "不同歌手"),
            FmRecommendationFilter.fresh(tracks, emptyList(), excludedWorks = exclusions).map { it.title })
        assertEquals(5, FmRecommendationFilter.fresh(tracks, emptyList()).size)
    }

    @Test
    fun excludesLikedOriginalsAcrossSourcesAndDeduplicatesAdjacentCopies() {
        val liked = track("liked", "Liked Song")
        val tracks = listOf(
            track("other-source", "Liked Song"),
            track("a", "New Song"),
            track("b", " New Song "),
            track("c", "Another Song"),
        )
        assertEquals(listOf("a", "c"), FmRecommendationFilter.fresh(tracks, listOf(liked)).map { it.hash })
    }

    @Test
    fun blocksDifferentQualityAndSongIdAliases() {
        val original = track("a", "First", songId = 42).copy(hashFlac = "flac")
        assertEquals(emptyList<NativeCatalogTrack>(), FmRecommendationFilter.fresh(
            listOf(track("flac", "Other"), track("b", "Changed", songId = 42)), listOf(original),
        ))
    }

    @Test
    fun remembersPreviousBatchByMetadataAndAllowsDifferentSongs() {
        val previous = track("old", "Previous")
        assertEquals(listOf("new"), FmRecommendationFilter.fresh(
            listOf(track("new-source", "Previous"), track("legacy"), track("new", "Fresh")),
            emptyList(), FmRecommendationFilter.keys(previous) + "legacy",
        ).map { it.hash })
    }

    @Test
    fun skipsCoversRemixesAndRecentlyPlayedWorksAcrossArtists() {
        val tracks = listOf(
            track("a", "海岸（翻唱版）", "Other"),
            track("b", "《海岸》钢琴版"),
            track("c", "After Rain - Remix"),
            track("d", "风铃"),
            track("e", "风铃 (Live)", "Another"),
        )
        assertEquals(listOf("d"), FmRecommendationFilter.fresh(
            tracks, listOf(track("original", "海岸")), excludedWorks = setOf("afterrain"),
        ).map { it.hash })
    }

    @Test
    fun skipsTranslatedVersionsWithoutMergingAllSongsOfASeries() {
        val tracks = listOf(
            track("a", "竈門炭治郎のうた (灶门炭治郎之歌)"),
            track("b", "(剧情版) 竈門炭治郎のうた / 灶门炭治郎之歌"),
            track("c", "竈門炭治郎のうた《鬼灭之刃》插曲"),
            track("d", "另一首歌《鬼灭之刃》插曲"),
        )
        assertEquals(listOf("a", "d"), FmRecommendationFilter.fresh(tracks, emptyList()).map { it.hash })
    }

    @Test
    fun excludesKnownShortAudioButKeepsUnknownAndExactlyOneMinute() {
        val tracks = listOf(
            track("short").copy(durationMs = 59_999),
            track("minute").copy(durationMs = 60_000),
            track("full").copy(durationMs = 180_000),
            track("unknown").copy(durationMs = 0),
        )
        assertEquals(listOf("minute", "full", "unknown"),
            FmRecommendationFilter.fresh(tracks, emptyList()).map { it.hash })
    }

    @Test
    fun blocksAliasesAndNewVersionLabelsWithoutBlockingRealTitles() {
        val versions = listOf("海岸·合唱版", "海岸 - 吉他弹唱", "海岸｜治愈版", "海岸粤语版",
            "灶门炭治郎之歌", "改名曲目（原曲《海岸》）", "我的吉他")
        val input = versions.mapIndexed { i, name -> track("h$i", name, "歌手$i") } +
            track("alias", "另一首").copy(originalTitle = "海岸")
        val excluded = listOf(track("liked", "海岸"), track("heard", "竈門炭治郎のうた (灶门炭治郎之歌)"))
        assertEquals(listOf("我的吉他"), FmRecommendationFilter.fresh(input, excluded).map { it.title })
    }

    @Test
    fun choosesUnderrepresentedPoolsAndSpreadsArtistsAcrossRefills() {
        val preceding = listOf(track("x", "起点", "甲 / 乙").copy(fmLane = "taste"))
        assertEquals(listOf(1, 2, 0), FmRecommendationFilter.poolOrder(preceding))
        val next = listOf(track("a", "一", "甲"), track("b", "二", "丙"), track("c", "三", "丁"))
        assertEquals(listOf("b", "c", "a"), FmRecommendationFilter.spread(next, preceding).map { it.id })
    }

    @Test
    fun handsPreparedExternalStreamAndHeadersToAndroidOnlyUntilExpiry() {
        val session = com.xhd2005.puretone.player.NativeKugouSession()
        val resolver = com.xhd2005.puretone.player.NativeTrackResolver
        val client = okhttp3.OkHttpClient()
        val pluginTrack = track("").copy(id = "ncm_1", resolvedUrl = "https://example.invalid/fm",
            externalExpiresAt = System.currentTimeMillis() + 10000L, externalHeaders = mapOf("Referer" to "test"))
        val stream = resolver.resolveFreshTrackUrl(client, pluginTrack, session)
        assertEquals(pluginTrack.resolvedUrl, stream?.url)
        assertEquals("test", stream?.headers?.get("Referer"))
        assertEquals(null, resolver.resolveFreshTrackUrl(client, pluginTrack.copy(externalExpiresAt = 0L), session))
    }
}
