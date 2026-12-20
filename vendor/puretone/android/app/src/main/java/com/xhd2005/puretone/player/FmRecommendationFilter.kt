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

    private val arrangement = Regex("""[丨|/·—–\s-]*(?:合唱|对唱|弹唱|吉他弹唱|吉他|翻弹|治愈|粤语|国语|日语|英文|英语|清唱|重制|重录|重新编曲|全新编曲|超燃|完整版|纯享|慢摇|加长|加快|降调|升调|变速|戏腔|深情|抒情|无损|原版伴奏|电音|车载|加速|慢放|降速|伴奏|钢琴|弦乐|小提琴|萨克斯|古筝|音乐盒|现场|片段|翻奏|乐器|鼓点|男女合唱|女版|男版|抖音热播)(?:版(?:本)?|ver\.?)?$""")
    private val qualified = Regex("""^[丨|/·—–\s-]|版(?:本)?$|ver\.?$""")
    private val original = Regex("""(?:原曲|改编自|翻自|翻唱自|原名|又名)\s*[:：]?\s*《([^》]+)》""")
    private val translated = Regex("""^.*[\p{IsHiragana}\p{IsKatakana}].*?\s*\((\p{IsHan}{4,})\)$""")

    private fun workKey(title: String): String {
        val text = java.text.Normalizer.normalize(title, java.text.Normalizer.Form.NFKC)
            .lowercase(Locale.ROOT).replace(Regex("<[^>]+>"), "").trim()
        if (text in setOf("未知歌曲", "unknown", "unknown track")) return ""
        val bare = text.replace(brackets, " ").trim()
        return (quoted.find(bare)?.groupValues?.get(1) ?: bare)
            .replace(alternate, "$1")
            .replace(arrangement) { if (it.range.first > 0 && qualified.containsMatchIn(it.value)) "" else it.value }
            .replace(extraVersion, "")
            .replace(prefix, "").replace(suffix, "")
            .replace(version, "").replace(punctuation, "")
    }

    fun workKeys(track: NativeCatalogTrack): Set<String> = buildSet {
        val title = java.text.Normalizer.normalize(track.title, java.text.Normalizer.Form.NFKC)
        add(workKey(title))
        if (track.originalTitle.isNotBlank()) add(workKey(track.originalTitle))
        original.find(title)?.groupValues?.get(1)?.let { add(workKey(it)) }
        translated.find(title)?.groupValues?.get(1)?.let {
            if (!it.endsWith("版") && !it.contains("插曲") && !it.contains("主题曲")) add(workKey(it))
        }
        remove("")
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

    private val artistSeparator = Regex("""[/／、&＆,，;；]|\b(?:feat|ft)\b\.?""", RegexOption.IGNORE_CASE)
    private val spaces = Regex("""\s+""")

    fun artistNames(credit: String) = credit.split(artistSeparator).map { it.trim() }.filter { it.isNotBlank() }

    // Match local.blockedArtists on the WebView side, including guest appearances.
    fun blocksArtist(track: NativeCatalogTrack, exclusions: Set<String>): Boolean {
        fun normalized(name: String) = java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFKC)
            .trim().replace(spaces, " ").lowercase(Locale.ROOT)
        fun matches(name: String) = "artist-name:${normalized(name)}" in exclusions
        val refs = track.artists
        if (refs.isEmpty()) return matches(track.artist) || artistNames(track.artist).any(::matches)
        for (a in refs) {
            val hasId = a.id.isNotBlank() && a.id != "0" && a.id != "null"
            val blocked = if (hasId) "artist-id:${a.id}" in exclusions else matches(a.name)
            if (blocked) return true
        }
        val names = artistNames(track.artist)
        return names.size > refs.size && names.any { name ->
            matches(name) && refs.none { normalized(it.name) == normalized(name) }
        }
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
            works.addAll(workKeys(it))
        }
        return tracks.filter {
            if (it.durationMs in 1L until 60_000L || blocksArtist(it, excludedWorks)) return@filter false
            val aliases = keys(it)
            val duplicate = aliases.any { key ->
                key in used || (key.startsWith("hash:") && key.removePrefix("hash:") in used)
            }
            used.addAll(aliases)
            val work = workKeys(it)
            if (aliases.isEmpty() || duplicate || work.any { key -> key in works }) return@filter false
            works.addAll(work)
            true
        }
    }

    fun poolOrder(catalog: List<NativeCatalogTrack>): List<Int> {
        val lanes = listOf("taste", "style", "explore")
        val target = listOf(9, 6, 5)
        val recent = catalog.takeLast(19).map { it.fmLane }.filter { it in lanes }
        return lanes.indices.sortedByDescending { i ->
            target[i] * (recent.size + 1) - 20 * recent.count { it == lanes[i] }
        }
    }

    // When the web layer sleeps, spread repeats within the filtered native page too.
    fun spread(tracks: List<NativeCatalogTrack>, preceding: List<NativeCatalogTrack>): List<NativeCatalogTrack> {
        val remaining = tracks.toMutableList()
        val recent = preceding.takeLast(19).toMutableList()
        val ordered = mutableListOf<NativeCatalogTrack>()
        val split = Regex("""[/、&，,;；]""")
        val artists = (remaining + recent).associateWith { t ->
            t.artist.split(split).map(::normalize).filterNot { it.isBlank() || it == "未知歌手" }.toSet()
        }
        while (remaining.isNotEmpty()) {
            val next = remaining.minByOrNull { t ->
                val repeats = recent.mapIndexedNotNull { i, h ->
                    if (artists.getValue(h).any { it in artists.getValue(t) }) recent.size - i else null
                }
                val album = normalize(t.album)
                (if (1 in repeats) 1500 else if (repeats.any { it < 5 }) 550 else 0) +
                    (if (repeats.size >= 2) 300 else 0) +
                    (if (album.isNotBlank() && recent.takeLast(14).any { normalize(it.album) == album }) 240 else 0)
            } ?: break
            ordered.add(next)
            remaining.remove(next)
            recent.add(next)
            if (recent.size > 19) recent.removeAt(0)
        }
        return ordered
    }
}
