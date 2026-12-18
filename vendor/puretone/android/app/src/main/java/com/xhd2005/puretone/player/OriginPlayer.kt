package com.xhd2005.puretone.player

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.xhd2005.puretone.player.OriginSourceList.State
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

internal object OriginPlayer {
    const val PLAYER = "com.vivo.musicwidgetmix"
    private const val FAVORITES = "musicwidget_list_pkg_type_key"
    private const val AUTO = "autoRestore"
    val originOs = DeviceRomDetector.detectDeviceRom(
        Build.MANUFACTURER, Build.BRAND, Build.DISPLAY,
    ) == DeviceRom.ORIGIN_OS
    private val worker by lazy { Executors.newSingleThreadScheduledExecutor() }
    private val policy = OriginRestorePolicy()
    private var observer: ContentObserver? = null
    private var change: ScheduledFuture<*>? = null
    private var retry: ScheduledFuture<*>? = null
    private var rebuildCheck: ScheduledFuture<*>? = null
    private var lastCheck = -60_000L
    private var lastState: State? = null

    data class Status(val state: State, val enabled: Boolean, val canWrite: Boolean, val version: String?)

    fun editorIntent() = Intent("$PLAYER.WidgetAppEdit").setPackage(PLAYER)

    fun permissionIntent(context: Context) = Intent(
        Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.fromParts("package", context.packageName, null),
    )

    /** Let OriginOS finish rebuilding its list on boot or package replacement. */
    fun schedule(context: Context, systemChanged: Boolean = false, finished: (() -> Unit)? = null) {
        if (!originOs) {
            finished?.invoke()
            return
        }
        val app = context.applicationContext
        worker.schedule({
            try {
                if (finished != null) policy.reset()
                if (systemChanged || SystemClock.elapsedRealtime() - lastCheck >= 1_000L) {
                    val status = inspect(app)
                    // The widget can replace a valid list tens of seconds after package/USB
                    // changes. Coalesce these checks and never hold the broadcast open for one.
                    if (systemChanged && status.enabled) {
                        rebuildCheck?.cancel(false)
                        rebuildCheck = worker.schedule({ inspect(app) }, 35L, TimeUnit.SECONDS)
                    }
                }
            } finally {
                finished?.invoke()
            }
        }, if (finished != null) 1_500L else 0L, TimeUnit.MILLISECONDS)
    }

    fun refresh(context: Context, enable: Boolean?, callback: (Status) -> Unit) {
        val app = context.applicationContext
        worker.execute { callback(inspect(app, enable)) }
    }

    /** The widget may write several times while switching players. Read the final list. */
    private fun watch(context: Context, enabled: Boolean) {
        val resolver = context.contentResolver
        if (!enabled) {
            observer?.let { runCatching { resolver.unregisterContentObserver(it) } }
            observer = null
            change?.cancel(false)
            rebuildCheck?.cancel(false)
            return
        }
        if (observer != null) return
        val listener = object : ContentObserver(null) {
            override fun onChange(selfChange: Boolean) {
                worker.execute {
                    if (observer !== this) return@execute
                    change?.cancel(false)
                    change = worker.schedule({ inspect(context) }, 1200L, TimeUnit.MILLISECONDS)
                }
            }
        }
        // Some ROMs allow reading this setting but do not expose change notifications.
        runCatching {
            resolver.registerContentObserver(Settings.System.getUriFor(FAVORITES), false, listener)
            observer = listener
        }
    }

    private fun inspect(context: Context, enable: Boolean? = null): Status {
        lastCheck = SystemClock.elapsedRealtime()
        if (!originOs) return Status(State.UNAVAILABLE, false, false, null)
        val preferences = context.getSharedPreferences("origin_player", Context.MODE_PRIVATE)
        if (preferences.contains("blockedBuild")) preferences.edit().remove("blockedBuild").apply()
        if (enable != null) {
            preferences.edit().putBoolean(AUTO, enable).apply()
            policy.reset()
        }
        val enabled = preferences.getBoolean(AUTO, true)
        watch(context, enabled)
        val info = try {
            context.packageManager.getPackageInfo(PLAYER, 0)
        } catch (_: Exception) {
            return Status(State.UNAVAILABLE, enabled, false, null)
        }
        val canWrite = runCatching { Settings.System.canWrite(context) }.getOrDefault(false)
        val resolver = context.contentResolver
        val deferred = policy.deferred(lastCheck)
        val result = try {
            OriginSourceList.check(
                context.packageName, enabled, canWrite, deferred,
                read = { Settings.System.getString(resolver, FAVORITES) },
                backup = { preferences.edit().putString("previousSources", it).commit() },
                write = { Settings.System.putString(resolver, FAVORITES, it) },
            )
        } catch (_: RuntimeException) {
            State.UNKNOWN
        }
        if (result != lastState) {
            if (result == State.RESTORED || (result == State.LISTED && lastState != null)) {
                EchoPlaybackService.activeService?.scheduleOriginRefresh()
            }
            PlaybackFlightRecorder.record(context, "ORIGIN_SOURCE", result.name)
            Log.i("TingyuOrigin", "source=" + result.name + " auto=" + enabled + " canWrite=" + canWrite)
            lastState = result
        }
        if (!enabled || !canWrite || result == State.LISTED || result == State.RESTORED) {
            policy.reset()
            retry?.cancel(false)
        } else if (deferred == null) {
            retry?.cancel(false)
            policy.record(result, SystemClock.elapsedRealtime())?.let { delay ->
                retry = worker.schedule({ inspect(context) }, delay, TimeUnit.MILLISECONDS)
            }
        }
        return Status(result, enabled, canWrite, info.versionName)
    }
}

class OriginPlayerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val pending = goAsync()
        OriginPlayer.schedule(context, systemChanged = true) { pending.finish() }
    }
}
