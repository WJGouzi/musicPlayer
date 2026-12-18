package com.xhd2005.puretone.player

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OriginSessionTest {
    @Test fun onlyRepublishForCurrentItemIncludingSeekFallback() {
        assertTrue(OriginSession.matchesEntry("pt_42", "pt_42"))
        assertTrue(OriginSession.matchesEntry("pt_42#seekable", "pt_42"))
        assertFalse(OriginSession.matchesEntry("pt_43", "pt_42"))
        assertFalse(OriginSession.matchesEntry(null, null))
        assertFalse(OriginSession.matchesEntry("", ""))
    }

    @Test fun staleMetadataAndDuplicateTitlesAreNotCopiedToNextSong() {
        assertTrue(OriginSession.matchesPublishedTrack("42", "Song", "42", "Song"))
        assertTrue(OriginSession.matchesPublishedTrack("42", "Song", null, "Song"))
        assertFalse(OriginSession.matchesPublishedTrack("42", "Song", "41", "Song"))
        assertFalse(OriginSession.matchesPublishedTrack("42", "Song", "42", "Old track"))
        assertFalse(OriginSession.matchesPublishedTrack("42", "Song", null, null))
        assertFalse(OriginSession.matchesPublishedTrack("42", "", "42", ""))
    }
}
