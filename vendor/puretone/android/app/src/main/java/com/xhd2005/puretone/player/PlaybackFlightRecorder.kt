package com.xhd2005.puretone.player

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class FlightEvent(
    val tsMs: Long,
    val tag: String,
    val detail: String,
)

data class ProcessExitSummary(
    val tsMs: Long,
    val reasonCode: Int,
    val reasonLabel: String,
    val description: String,
    val importance: Int,
)

data class PlaybackDiagnosticsSnapshot(
    val events: List<FlightEvent>,
    val processExits: List<ProcessExitSummary>,
    val formattedText: String,
)

/**
 * Zero-permission, ultra-lightweight ring-buffer flight recorder for background playback
 * diagnostics. Persists only the latest [MAX_EVENTS] discrete lifecycle/error/focus events
 * (never high-frequency progress ticks, never tokens/cookies) and merges Android 11+
 * [ApplicationExitInfo] so OEM process kills (LMK / Hans / Freezer / PowerGenie) are visible.
 */
object PlaybackFlightRecorder {

    const val MAX_EVENTS = 40
    private const val PREFS_NAME = "melune_playback_flight_v1"
    private const val KEY_EVENTS = "events_lines_v1"

    private val lock = Any()
    private val memoryEvents = ArrayDeque<FlightEvent>(MAX_EVENTS)
    private var loadedFromPrefs = false

    fun record(context: Context?, tag: String, detail: String) {
        val cleanTag = sanitizeField(tag, 32).ifEmpty { "EVENT" }
        val cleanDetail = sanitizeField(detail, 180)
        val ev = FlightEvent(
            tsMs = System.currentTimeMillis(),
            tag = cleanTag,
            detail = cleanDetail,
        )
        val snapshotToSave: String? = synchronized(lock) {
            if (!loadedFromPrefs && context != null) {
                loadFromPrefsLocked(context.applicationContext)
            }
            appendBounded(memoryEvents, ev, MAX_EVENTS)
            if (context != null) serializeEvents(memoryEvents) else null
        }
        if (context != null && snapshotToSave != null) {
            try {
                context.applicationContext
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_EVENTS, snapshotToSave)
                    .apply()
            } catch (_: Exception) {
                // Non-fatal diagnostics write
            }
        }
    }

    fun getSnapshot(context: Context): PlaybackDiagnosticsSnapshot {
        val appCtx = context.applicationContext
        val events = synchronized(lock) {
            if (!loadedFromPrefs) {
                loadFromPrefsLocked(appCtx)
            }
            memoryEvents.toList()
        }
        val exits = readHistoricalProcessExits(appCtx, maxCount = 5)
        val formatted = formatDiagnosticsReport(events, exits)
        return PlaybackDiagnosticsSnapshot(
            events = events,
            processExits = exits,
            formattedText = formatted,
        )
    }

    fun clear(context: Context) {
        synchronized(lock) {
            memoryEvents.clear()
            loadedFromPrefs = true
        }
        try {
            context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_EVENTS)
                .apply()
        } catch (_: Exception) {
        }
    }

    fun readHistoricalProcessExits(context: Context, maxCount: Int = 5): List<ProcessExitSummary> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
        return try {
            val am = context.applicationContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return emptyList()
            val reasons = am.getHistoricalProcessExitReasons(context.packageName, 0, maxCount.coerceIn(1, 10))
            reasons.map { info ->
                ProcessExitSummary(
                    tsMs = info.timestamp,
                    reasonCode = info.reason,
                    reasonLabel = describeExitReason(info.reason),
                    description = sanitizeField(info.description.orEmpty(), 120),
                    importance = info.importance,
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun appendBounded(target: ArrayDeque<FlightEvent>, event: FlightEvent, maxSize: Int = MAX_EVENTS) {
        val cap = maxSize.coerceAtLeast(1)
        while (target.size >= cap) {
            target.removeFirst()
        }
        target.addLast(event)
    }

    fun serializeEvents(events: Collection<FlightEvent>): String {
        if (events.isEmpty()) return ""
        return events.joinToString("\n") { ev ->
            "${ev.tsMs}\t${sanitizeField(ev.tag, 32)}\t${sanitizeField(ev.detail, 180)}"
        }
    }

    fun deserializeEvents(raw: String, maxSize: Int = MAX_EVENTS): List<FlightEvent> {
        if (raw.isBlank()) return emptyList()
        val out = ArrayDeque<FlightEvent>(maxSize.coerceAtLeast(1))
        for (line in raw.lineSequence()) {
            val parts = line.split('\t')
            if (parts.size < 2) continue
            val ts = parts[0].toLongOrNull() ?: continue
            val tag = parts[1].trim()
            val detail = if (parts.size >= 3) parts.subList(2, parts.size).joinToString(" ").trim() else ""
            if (tag.isNotEmpty()) {
                appendBounded(out, FlightEvent(ts, tag, detail), maxSize)
            }
        }
        return out.toList()
    }

    fun describeExitReason(reason: Int): String {
        return when (reason) {
            ApplicationExitInfo.REASON_EXIT_SELF -> "EXIT_SELF（应用正常退出）"
            ApplicationExitInfo.REASON_SIGNALED -> "SIGNALED（系统信号终止）"
            ApplicationExitInfo.REASON_LOW_MEMORY -> "LMK_LOW_MEMORY（系统低内存回收）"
            ApplicationExitInfo.REASON_CRASH -> "CRASH（Java/Kotlin 异常崩溃）"
            ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE（原生底层崩溃）"
            ApplicationExitInfo.REASON_ANR -> "ANR（主线程无响应）"
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INIT_FAILURE（初始化失败）"
            ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE（权限变更重启）"
            ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE（系统判定后台高耗电强杀）"
            ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED（用户手动划掉/强行停止）"
            ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED（多用户切换停止）"
            ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED（依赖进程终止）"
            ApplicationExitInfo.REASON_OTHER -> "OTHER（系统策略终止）"
            14 -> "OS_FREEZER（厂商后台冻结器终止）"
            15 -> "PACKAGE_STATE_CHANGE（应用更新/状态变更）"
            16 -> "PACKAGE_UPDATED（应用覆盖升级重启）"
            else -> "REASON_$reason（系统原因码 $reason）"
        }
    }

    fun formatTimestamp(tsMs: Long): String {
        return try {
            val fmt = SimpleDateFormat("MM-dd HH:mm:ss", Locale.US)
            fmt.format(Date(tsMs))
        } catch (_: Exception) {
            tsMs.toString()
        }
    }

    fun formatDiagnosticsReport(
        events: List<FlightEvent>,
        processExits: List<ProcessExitSummary>,
        maxEventsToInclude: Int = 20,
    ): String {
        val sb = StringBuilder()
        sb.appendLine("=== 系统进程历史退出记录 (Android 11+) ===")
        if (processExits.isEmpty()) {
            sb.appendLine("暂无系统杀进程记录")
        } else {
            for (ex in processExits.take(5)) {
                sb.append('[')
                    .append(formatTimestamp(ex.tsMs))
                    .append("] ")
                    .append(ex.reasonLabel)
                if (ex.description.isNotBlank()) {
                    sb.append(" · ").append(ex.description)
                }
                sb.appendLine()
            }
        }
        sb.appendLine("=== 最近播放生命周期事件 ===")
        if (events.isEmpty()) {
            sb.appendLine("暂无记录")
        } else {
            for (ev in events.takeLast(maxEventsToInclude.coerceAtLeast(1))) {
                sb.append('[')
                    .append(formatTimestamp(ev.tsMs))
                    .append("] ")
                    .append(ev.tag)
                if (ev.detail.isNotBlank()) {
                    sb.append(": ").append(ev.detail)
                }
                sb.appendLine()
            }
        }
        return sb.toString().trimEnd()
    }

    private fun loadFromPrefsLocked(appCtx: Context) {
        loadedFromPrefs = true
        try {
            val raw = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_EVENTS, "")
                .orEmpty()
            val restored = deserializeEvents(raw, MAX_EVENTS)
            memoryEvents.clear()
            for (ev in restored) {
                memoryEvents.addLast(ev)
            }
        } catch (_: Exception) {
        }
    }

    private fun sanitizeField(raw: String, maxLen: Int): String {
        val clean = raw
            .replace('\t', ' ')
            .replace('\r', ' ')
            .replace('\n', ' ')
            .trim()
        return if (clean.length <= maxLen) clean else clean.take(maxLen) + "…"
    }
}
