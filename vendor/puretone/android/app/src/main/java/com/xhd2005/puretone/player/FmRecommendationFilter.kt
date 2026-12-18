package com.xhd2005.puretone.player

import java.util.Locale

object FmRecommendationFilter {
    private fun normalize(value: String): String = value.lowercase(Locale.ROOT)
        .replace(Regex("<[^>]+>"), "")
        .replace(Regex("[（(【\\[].*?[）)】\\]]"), "")
        .replace(Regex("[^\\p{L}\\p{N}]"), "")

    private val quoted = Regex("""^(?:翻唱|改编|二创|cover)?\s*《([^》]+)》""")
    private val alternate = Regex("""^([\p{L}\p{N}]{6,})\s*(?:《|[丨|／/]|[-–—]\s*[\p{IsHan}\p{IsKatakana}]).*$""")
    private val extraVersion = Regex("""(?:剧情版|原声版|完整版|演奏版|日文版|中文版|中文填词|主题曲版|纯享版).*$""")
    private val prefix = Regex("""^(?:(?:翻唱|翻自|二创|改编|纯音乐|钢琴版|cover(?: of)?|dj版?)\s*[-:：·\s]+)+""")
    private val suffix = Regex("""(?:\s*[-–—/:·|]+\s*|\s+)(?:cover\b|remix\b|live\b|dj\b|acoustic\b|sped up|slowed|feat\.?).*$""")
    private val version = Regex("""(?:翻唱|翻自|改编自|原唱|二创|混音版|现场版|伴奏版?|纯音乐版?|钢琴版|抖音版|加速版|降速版|慢速版|女声版|男声版|dj版|remix版).*$""")
    private val brackets = Regex("""[【(\[][^】)\]]*[】)\]]""")
    private val punctuation = Regex("""[^\p{L}\p{N}]""")

    private fun workKey(title: String): String {
        val text = java.text.Normalizer.normalize(title, java.text.Normalizer.Form.NFKC)
            .lowercase(Locale.ROOT).replace(Regex("<[^>]+>"), "").trim()
        val bare = text.replace(brackets, " ").trim()
        return (quoted.find(bare)?.groupValues?.get(1) ?: bare)
            .replace(alternate, "$1").replace(extraVersion, "")
            .replace(prefix, "").replace(suffix, "")
            .replace(version, "").replace(punctuation, "")
    }

    fun keys(track: NativeCatalogTrack): Set<String> = buildSet {
        listOf(track.hash, track.hash320, track.hashFlac, track.hashHigh).forEach {
            val hash = it.trim().lowercase(Locale.ROOT)
            if (hash.isNotEmpty()) add("hash:$hash")
        }
        if (track.mixSongId > 0) add("mix:${track.mixSongId}")
        if (track.id.isNotBlank()) add("id:${track.id.trim().lowercase(Locale.ROOT)}")
        val title = normalize(track.title)
        val artist = normalize(track.artist)
        if (title.isNotEmpty() && artist.isNotEmpty()) add("meta:$artist:$title")
    }

    fun fresh(
        tracks: List<NativeCatalogTrack>,
        blocked: List<NativeCatalogTrack>,
        history: Set<String> = emptySet(),
        excludedWorks: Set<String> = emptySet(),
    ): List<NativeCatalogTrack> {
        val used = history.toMutableSet()
        val works = excludedWorks.toMutableSet()
        blocked.forEach {
            used.addAll(keys(it))
            works.add(workKey(it.title))
        }
        return tracks.filter {
            if (it.durationMs in 1L until 60_000L) return@filter false
            val aliases = keys(it)
            val duplicate = aliases.any { key ->
                key in used || (key.startsWith("hash:") && key.removePrefix("hash:") in used)
            }
            used.addAll(aliases)
            val work = workKey(it.title)
            aliases.isNotEmpty() && !duplicate && (work.isEmpty() || works.add(work))
        }
    }
}
