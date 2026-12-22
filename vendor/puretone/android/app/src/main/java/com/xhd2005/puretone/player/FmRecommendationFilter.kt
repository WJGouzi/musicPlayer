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

    // Keep the title window separate from the many recording aliases. The
    // ordered format is also readable by previously installed app versions.
    fun updatedHistory(previous: List<String>, picks: List<NativeCatalogTrack>): List<String> {
        val recordings = LinkedHashSet<String>()
        val works = LinkedHashSet<String>()
        for (key in previous) {
            if (key.startsWith("work:")) works.add(key) else recordings.add(key)
        }
        for (track in picks) {
            recordings.addAll(keys(track))
            workKeys(track).forEach { works.add("work:$it") }
        }
        return recordings.toList().takeLast(3000) + works.toList().takeLast(3000)
    }

    fun poolOrder(catalog: List<NativeCatalogTrack>): List<Int> {
        val lanes = listOf("taste", "style", "explore")
        val target = listOf(9, 6, 5)
        val recent = catalog.takeLast(19).map { it.fmLane }.filter { it in lanes }
        return lanes.indices.sortedByDescending { i ->
            target[i] * (recent.size + 1) - 20 * recent.count { it == lanes[i] }
        }
    }

    // Match the host's fmVersions annotations. Bare title words such as
    // "Long Live" or "Cover Me" are not version metadata.
    private val annotation = Regex("""(?:^|[\s/·|丨—–_-])(?:live|现场|演唱会|巡演|音乐节|concert|伴奏|instrumental|karaoke|ktv|消音|翻唱|cover|翻自|二创|改编|remix|dj|mashup|电音|慢摇|变速|加速|降速|降调|升调|sped\s*up|slowed|nightcore|8d|片段|试听|demo|acapella|清唱|纯享|剧情版|戏腔|钢琴版|吉他版|弦乐版|音乐盒|八音盒|古筝|萨克斯|小提琴|翻弹|翻奏|弹唱|重新编曲|全新编曲|重制|重录|语录|念白|有声|广播|电台|播客|朗读|解说|串烧|合集|medley|mixtape|未发行|花絮|acoustic|remaster(?:ed)?)(?=$|[\s/·|丨—–_-]|版|ver\.?|[\u3400-\u9fff])""", RegexOption.IGNORE_CASE)
    private val taggedSuffix = Regex("""(?:原版伴奏|纯伴奏|伴奏版?|现场版|翻唱版|混音版|加速版|降速版|慢速版|女声版|男声版|女版|男版|dj版|remix版|纯享版|剧情版|抖音版|片段版?|钢琴版|吉他版|弦乐版|清唱版|重制版|重录版|演奏版|纯音乐版?)$""", RegexOption.IGNORE_CASE)
    private val introTag = Regex("""^(?:翻唱|翻自|cover|改编自|二创|dj)\s*[:：·《-]""", RegexOption.IGNORE_CASE)
    private val yearTag = Regex("""(\d)(live|remix)""", RegexOption.IGNORE_CASE)
    private val notes = Regex("""[(【\[]([^)}】\]]+)[)】\]]""")
    private val divider = Regex("""\s+-\s*|[丨|·—–_]""")

    fun nonStandard(title: String): Boolean {
        val text = java.text.Normalizer.normalize(title, java.text.Normalizer.Form.NFKC)
            .replace(Regex("<[^>]+>"), "").trim()
        fun tagged(part: String) = annotation.containsMatchIn(part.replace(yearTag, "$1 $2"))
        return taggedSuffix.containsMatchIn(text) || introTag.containsMatchIn(text) ||
            notes.findAll(text).any { tagged(it.groupValues[1]) } || text.split(divider).drop(1).any(::tagged)
    }

    private fun credits(track: NativeCatalogTrack): Set<String> =
        (artistNames(track.artist) + track.artists.map { it.name }).map {
            java.text.Normalizer.normalize(it, java.text.Normalizer.Form.NFKC)
                .lowercase(Locale.ROOT).replace(punctuation, "")
        }.filterNot { it in setOf("", "未知歌手", "群星", "variousartists", "unknown") }.toSet()

    // A native page contains alternative successors. Only one passes to
    // acceptCatalogTrack, so every candidate uses the same real queue tail.
    fun windowTier(track: NativeCatalogTrack, preceding: List<NativeCatalogTrack>): Int {
        val artists = credits(track)
        val counts = mutableMapOf<String, Int>()
        val album = normalize(track.album)
        var albums = 0
        var level = 0
        for ((index, prior) in preceding.takeLast(19).asReversed().withIndex()) {
            if (index < 9 && album.isNotBlank() && album != "未知专辑" && normalize(prior.album) == album) {
                albums++
                if (albums >= 2) level = maxOf(level, 1)
            }
            for (name in credits(prior).intersect(artists)) {
                val n = (counts[name] ?: 0) + 1
                counts[name] = n
                if (index == 0) return 4
                if (index < 4) level = 3
                if (index < 9 && n >= 2) level = maxOf(level, 2)
                if (n >= 3) level = maxOf(level, 1)
            }
        }
        return level
    }

    fun spread(tracks: List<NativeCatalogTrack>, preceding: List<NativeCatalogTrack>): List<NativeCatalogTrack> =
        tracks.filterNot { nonStandard(it.title) }
            .map { it to windowTier(it, preceding) }.sortedBy { it.second }.map { it.first }
}
