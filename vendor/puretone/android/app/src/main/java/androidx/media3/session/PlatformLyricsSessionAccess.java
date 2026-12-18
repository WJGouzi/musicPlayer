package androidx.media3.session;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;

/**
 * Package-private bridge to retrieve the underlying Android platform MediaSession from Media3
 * so ColorOS native lockscreen / Fluid Cloud lyrics metadata (`lyricInfo`) can be published cleanly.
 */
@UnstableApi
public final class PlatformLyricsSessionAccess {
    private PlatformLyricsSessionAccess() {}

    @Nullable
    public static android.media.session.MediaSession get(MediaSession session) {
        try {
            Object raw = session.getImpl()
                    .getSessionCompat()
                    .getMediaSession();
            if (raw instanceof android.media.session.MediaSession) {
                return (android.media.session.MediaSession) raw;
            }
        } catch (Throwable ignored) {
            // Gracefully ignored if Media3 internals differ across versions
        }
        return null;
    }
}
