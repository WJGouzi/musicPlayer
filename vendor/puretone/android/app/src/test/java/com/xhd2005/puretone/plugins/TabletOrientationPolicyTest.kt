package com.xhd2005.puretone.plugins

import android.content.pm.ActivityInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TabletOrientationPolicyTest {

    @Test
    fun compactPhonesStayPortraitLockedByDefault() {
        assertFalse(TabletOrientationPolicy.isTabletOrUnfolded(360))
        assertFalse(TabletOrientationPolicy.isTabletOrUnfolded(411))
        assertFalse(TabletOrientationPolicy.isTabletOrUnfolded(599))

        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            TabletOrientationPolicy.defaultOrientationFor(390),
        )
        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            TabletOrientationPolicy.exitLandscapeStageOrientationFor(412),
        )
    }

    @Test
    fun tabletsAndUnfoldedFoldablesUnlockFreeUserRotation() {
        assertTrue(TabletOrientationPolicy.isTabletOrUnfolded(600))
        assertTrue(TabletOrientationPolicy.isTabletOrUnfolded(720))
        assertTrue(TabletOrientationPolicy.isTabletOrUnfolded(840))

        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_FULL_USER,
            TabletOrientationPolicy.defaultOrientationFor(600),
        )
        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_FULL_USER,
            TabletOrientationPolicy.defaultOrientationFor(840),
        )
        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_FULL_USER,
            TabletOrientationPolicy.exitLandscapeStageOrientationFor(840),
        )
    }

    @Test
    fun rotationChangeDetectionSkipsUnnecessaryCurtainOnLandscapeTablets() {
        // Phone entering landscape studio from portrait -> will rotate
        assertTrue(
            TabletOrientationPolicy.willRotationChange(
                currentIsLandscape = false,
                targetLandscape = true,
                smallestScreenWidthDp = 390,
            ),
        )
        // Phone exiting landscape studio -> forces portrait -> will rotate
        assertTrue(
            TabletOrientationPolicy.willRotationChange(
                currentIsLandscape = true,
                targetLandscape = false,
                smallestScreenWidthDp = 390,
            ),
        )
        // Tablet already in landscape exiting landscape studio -> stays FULL_USER landscape -> NO forced rotation!
        assertFalse(
            TabletOrientationPolicy.willRotationChange(
                currentIsLandscape = true,
                targetLandscape = false,
                smallestScreenWidthDp = 820,
            ),
        )
        // Tablet in portrait entering landscape studio -> rotates to landscape
        assertTrue(
            TabletOrientationPolicy.willRotationChange(
                currentIsLandscape = false,
                targetLandscape = true,
                smallestScreenWidthDp = 820,
            ),
        )
    }
}
