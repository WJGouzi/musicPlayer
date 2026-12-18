package com.xhd2005.puretone.player

/** The system's ordered favorites are distinct from its protected list of eligible players. */
internal object OriginSourceList {
    enum class State { UNAVAILABLE, UNKNOWN, LISTED, MISSING, PERMISSION, BLOCKED, RESTRICTED, CHANGED, RESTORED }

    // Accept only the observed JSON string-array schema. A new ROM may use a different format.
    private val packageToken = Regex(""""([a-zA-Z0-9_]+(?:[.][a-zA-Z0-9_]+)+)"""")

    private fun parse(raw: String?): List<String>? {
        val list = raw?.trim() ?: return null
        if (!list.startsWith('[') || !list.endsWith(']')) return null
        return list.substring(1, list.lastIndex).split(',').map {
            packageToken.matchEntire(it.trim())?.groupValues?.get(1) ?: return null
        }
    }

    fun check(
        app: String,
        enabled: Boolean,
        canWrite: Boolean,
        deferred: State?,
        read: () -> String?,
        backup: (String) -> Boolean,
        write: (String) -> Boolean,
    ): State {
        val raw = read() ?: return State.UNKNOWN
        val previous = parse(raw) ?: return State.UNKNOWN
        if (app in previous) return State.LISTED
        if (!enabled) return State.MISSING
        if (!canWrite) return State.PERMISSION
        if (deferred != null) return deferred
        val updated = raw.trimEnd().dropLast(1) + ",\"$app\"]"
        if (!backup(raw)) return State.BLOCKED
        if (read() != raw) return State.CHANGED
        val accepted = try {
            write(updated)
        } catch (_: SecurityException) {
            return State.RESTRICTED
        } catch (_: IllegalArgumentException) {
            // SettingsProvider may reject non-public keys even with WRITE_SETTINGS.
            return State.RESTRICTED
        } catch (_: RuntimeException) {
            false
        }
        if (!accepted) return State.BLOCKED
        val actual = parse(read()) ?: return State.BLOCKED
        return if (actual.count { it == app } == 1 && actual.filterNot { it == app } == previous) {
            State.RESTORED
        } else {
            State.BLOCKED
        }
    }
}
