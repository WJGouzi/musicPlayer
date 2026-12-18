package com.xhd2005.puretone.player

import android.content.Context
import java.security.MessageDigest
import kotlin.math.abs

/**
 * Persisted acoustic analysis result for a single track, reused across restarts so repeat plays
 * start with frame-0 LUFS gain leveling and beat/outro-aware crossfade cue points.
 */
data class TrackAcousticProfile(
    val trackKey: String,
    val measuredLufs: Double,
    val estimatedBpm: Double = 0.0,
    val introSoftEndMs: Long = 0L,
    val outroSoftAtMs: Long = 0L,
    val updatedAtMs: Long = System.currentTimeMillis(),
    val climaxStartMs: Long = 0L,
    val climaxEndMs: Long = 0L,
)

/**
 * Thread-safe LRU cache (up to 1,500 tracks) backed by SharedPreferences for track loudness,
 * tempo (BPM), and intro/outro soft boundary cue points.
 */
class TrackLoudnessStore private constructor(
    private val context: Context?,
    private val prefsName: String = PREFS_NAME,
    private val maxEntries: Int = MAX_ENTRIES,
) {
    private val lock = Any()
    private var loaded = false
    private val cache = object : LinkedHashMap<String, TrackAcousticProfile>(128, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, TrackAcousticProfile>?): Boolean {
            return size > maxEntries
        }
    }

    private fun ensureLoadedLocked() {
        if (loaded) return
        loaded = true
        val ctx = context ?: return
        try {
            val raw = ctx.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
                .getString(KEY_PROFILES_JSON, null)
            if (!raw.isNullOrBlank()) {
                val parsed = deserializeProfiles(raw)
                for (item in parsed) {
                    if (isValidProfile(item)) {
                        cache[item.trackKey] = item
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun persistLocked() {
        val ctx = context ?: return
        try {
            val snapshot = serializeProfiles(cache.values)
            ctx.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_PROFILES_JSON, snapshot)
                .apply()
        } catch (_: Exception) {
        }
    }

    fun get(trackKey: String?): TrackAcousticProfile? {
        val cleanKey = trackKey?.trim().orEmpty()
        if (cleanKey.isEmpty()) return null
        synchronized(lock) {
            ensureLoadedLocked()
            return cache[cleanKey]
        }
    }

    fun put(profile: TrackAcousticProfile, persistNow: Boolean = true) {
        if (!isValidProfile(profile)) return
        synchronized(lock) {
            ensureLoadedLocked()
            cache[profile.trackKey] = profile
            if (persistNow) {
                persistLocked()
            }
        }
    }

    fun updateMeasuredLufs(trackKey: String?, measuredLufs: Double) {
        val cleanKey = trackKey?.trim().orEmpty()
        if (cleanKey.isEmpty() || !measuredLufs.isFinite() || measuredLufs <= -65.0 || measuredLufs > 0.0) {
            return
        }
        synchronized(lock) {
            ensureLoadedLocked()
            val prev = cache[cleanKey]
            val blendedLufs = if (prev != null && prev.measuredLufs.isFinite() && prev.measuredLufs > -65.0) {
                if (abs(prev.measuredLufs - measuredLufs) < 0.25) return
                prev.measuredLufs * 0.4 + measuredLufs * 0.6
            } else {
                measuredLufs
            }
            cache[cleanKey] = TrackAcousticProfile(
                trackKey = cleanKey,
                measuredLufs = blendedLufs,
                estimatedBpm = prev?.estimatedBpm ?: 0.0,
                introSoftEndMs = prev?.introSoftEndMs ?: 0L,
                outroSoftAtMs = prev?.outroSoftAtMs ?: 0L,
                updatedAtMs = System.currentTimeMillis(),
                climaxStartMs = prev?.climaxStartMs ?: 0L,
                climaxEndMs = prev?.climaxEndMs ?: 0L,
            )
            persistLocked()
        }
    }

    fun size(): Int = synchronized(lock) {
        ensureLoadedLocked()
        cache.size
    }

    companion object {
        private const val PREFS_NAME = "melune_track_loudness_v1"
        private const val KEY_PROFILES_JSON = "profiles_json"
        const val MAX_ENTRIES = 1500

        @Volatile
        private var sharedInstance: TrackLoudnessStore? = null

        fun getInstance(context: Context): TrackLoudnessStore {
            return sharedInstance ?: synchronized(this) {
                sharedInstance ?: TrackLoudnessStore(context.applicationContext).also {
                    sharedInstance = it
                }
            }
        }

        internal fun createInMemoryForTest(maxEntries: Int = MAX_ENTRIES): TrackLoudnessStore {
            return TrackLoudnessStore(context = null, maxEntries = maxEntries)
        }

        fun buildTrackKey(
            cacheKey: String?,
            mediaId: String?,
            uri: String?,
            title: String,
            artist: String,
        ): String {
            val cleanCache = cacheKey?.trim().orEmpty()
            if (cleanCache.isNotEmpty()) return "ck:$cleanCache"

            val cleanUri = uri?.trim().orEmpty()
            if (EchoPlaybackService.isLocalAudioUri(cleanUri)) {
                return "uri:${sha1Short(cleanUri)}"
            }

            val cleanTitle = title.trim().lowercase()
            val cleanArtist = artist.trim().lowercase()
            if (cleanTitle.isNotEmpty() && cleanTitle != "未知歌曲") {
                return "meta:${sha1Short("$cleanTitle|$cleanArtist")}"
            }

            val cleanMediaId = mediaId?.trim().orEmpty()
            if (cleanMediaId.isNotEmpty()) return "mid:${sha1Short(cleanMediaId)}"
            return if (cleanUri.isNotEmpty()) "uri:${sha1Short(cleanUri)}" else ""
        }

        private fun sha1Short(input: String): String {
            return try {
                val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
                digest.take(10).joinToString("") { "%02x".format(it) }
            } catch (_: Exception) {
                input.hashCode().toUInt().toString(16)
            }
        }

        private fun isValidProfile(profile: TrackAcousticProfile): Boolean {
            return profile.trackKey.isNotBlank() &&
                profile.measuredLufs.isFinite() &&
                profile.measuredLufs > -70.0 &&
                profile.measuredLufs <= 0.0
        }

        private fun encodeField(raw: String): String {
            return raw
                .replace("%", "%25")
                .replace("\t", "%09")
                .replace("\n", "%0A")
                .replace("\r", "%0D")
        }

        private fun decodeField(raw: String): String {
            val sb = StringBuilder(raw.length)
            var i = 0
            while (i < raw.length) {
                val ch = raw[i]
                if (ch == '%' && i + 2 < raw.length) {
                    when (raw.substring(i, i + 3).uppercase()) {
                        "%25" -> { sb.append('%'); i += 3; continue }
                        "%09" -> { sb.append('\t'); i += 3; continue }
                        "%0A" -> { sb.append('\n'); i += 3; continue }
                        "%0D" -> { sb.append('\r'); i += 3; continue }
                    }
                }
                sb.append(ch)
                i++
            }
            return sb.toString()
        }

        fun serializeProfiles(profiles: Collection<TrackAcousticProfile>): String {
            val sb = StringBuilder(profiles.size * 56)
            for (p in profiles) {
                if (!isValidProfile(p)) continue
                sb.append(encodeField(p.trackKey)).append('\t')
                    .append(p.measuredLufs).append('\t')
                    .append(p.estimatedBpm).append('\t')
                    .append(p.introSoftEndMs).append('\t')
                    .append(p.outroSoftAtMs).append('\t')
                    .append(p.updatedAtMs).append('\t')
                    .append(p.climaxStartMs).append('\t')
                    .append(p.climaxEndMs).append('\n')
            }
            return sb.toString()
        }

        fun deserializeProfiles(rawData: String): List<TrackAcousticProfile> {
            val out = ArrayList<TrackAcousticProfile>()
            if (rawData.isBlank()) return out
            for (line in rawData.split('\n')) {
                if (line.isBlank()) continue
                val parts = line.split('\t')
                if (parts.size < 6) continue
                val key = decodeField(parts[0]).trim()
                val lufs = parts[1].toDoubleOrNull() ?: continue
                if (key.isEmpty() || !lufs.isFinite()) continue
                val bpm = parts[2].toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0
                val introMs = (parts[3].toLongOrNull() ?: 0L).coerceAtLeast(0L)
                val outroMs = (parts[4].toLongOrNull() ?: 0L).coerceAtLeast(0L)
                val updatedMs = (parts[5].toLongOrNull() ?: 0L).coerceAtLeast(0L)
                val climaxStartMs = (parts.getOrNull(6)?.toLongOrNull() ?: 0L).coerceAtLeast(0L)
                val climaxEndMs = (parts.getOrNull(7)?.toLongOrNull() ?: 0L).coerceAtLeast(0L)
                out.add(
                    TrackAcousticProfile(
                        trackKey = key,
                        measuredLufs = lufs,
                        estimatedBpm = bpm,
                        introSoftEndMs = introMs,
                        outroSoftAtMs = outroMs,
                        updatedAtMs = updatedMs,
                        climaxStartMs = climaxStartMs,
                        climaxEndMs = if (climaxEndMs > climaxStartMs) climaxEndMs else 0L,
                    ),
                )
            }
            return out
        }
    }
}
