package com.xhd2005.puretone.player

import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.xhd2005.puretone.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/** An optional play/pause button for control centers that hide third-party media cards. */
class PlaybackTileService : TileService() {
    private var listener: Job? = null

    override fun onStartListening() {
        super.onStartListening()
        listener?.cancel()
        EchoPlaybackService.activeService?.scheduleOriginRefresh()
        listener = CoroutineScope(Dispatchers.Main.immediate).launch {
            combine(playing, trackLabel) { state, label -> state to label }.collect { (state, label) -> render(state, label) }
        }
    }

    override fun onStopListening() {
        listener?.cancel()
        listener = null
        super.onStopListening()
    }

    override fun onDestroy() {
        listener?.cancel()
        super.onDestroy()
    }

    override fun onClick() {
        super.onClick()
        if (playing.value != null) EchoPlaybackService.activeService?.handleWidgetTogglePlay()
    }

    private fun render(isPlaying: Boolean?, label: String) {
        val tile = qsTile ?: return
        tile.state = when (isPlaying) {
            true -> Tile.STATE_ACTIVE
            false -> Tile.STATE_INACTIVE
            null -> Tile.STATE_UNAVAILABLE
        }
        val action = getString(when (isPlaying) {
            true -> R.string.tile_pause
            false -> R.string.tile_resume
            null -> R.string.tile_idle
        })
        tile.icon = Icon.createWithResource(this, if (isPlaying == true) R.drawable.ic_widget_pause else R.drawable.ic_widget_play)
        tile.label = getString(R.string.app_name)
        tile.contentDescription = "${tile.label} $action"
        if (Build.VERSION.SDK_INT >= 29) tile.subtitle = if (isPlaying != null && label.isNotBlank()) label else action
        tile.updateTile()
    }

    companion object {
        // Null means the service has no track to control. Opening Quick Settings never starts playback.
        internal val playing = MutableStateFlow<Boolean?>(null)
        internal val trackLabel = MutableStateFlow("")
    }
}
