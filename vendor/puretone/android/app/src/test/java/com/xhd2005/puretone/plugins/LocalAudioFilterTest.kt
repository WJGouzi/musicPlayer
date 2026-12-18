package com.xhd2005.puretone.plugins

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalAudioFilterTest {

    @Test
    fun detectsChineseOemRecordingFoldersAndFilenames() {
        // OPPO / OnePlus ColorOS
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Music/Recordings/Standard Recordings",
                "标准录音 001.m4a",
            ),
        )
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Music/Recordings/Call Recordings",
                "张三_13800138000.mp3",
            ),
        )
        // vivo / OriginOS
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Record/Call",
                "20261203_142010.m4a",
            ),
        )
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Record/Sound",
                "新录音 1.m4a",
            ),
        )
        // Xiaomi MIUI / HyperOS
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "MIUI/sound_recorder/call_rec",
                "通话录音@13800138000_202612031420.mp3",
            ),
        )
        // Huawei HarmonyOS
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Sounds/CallRecord",
                "会议录音.mp3",
            ),
        )
        // Generic filename in non-recording folder (e.g. moved to Download)
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Download",
                "标准录音 003.m4a",
            ),
        )
        assertTrue(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Download",
                "20261203_142010.m4a",
                rawArtist = "<unknown>",
                isMusicFlag = false,
            ),
        )
    }

    @Test
    fun preservesLegitimateMusicFilesWithoutFalsePositives() {
        assertFalse(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Music/JayChou",
                "周杰伦 - 晴天 [FLAC].flac",
                rawArtist = "周杰伦",
                isMusicFlag = true,
            ),
        )
        assertFalse(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Music/Pop",
                "Katy Perry - Broken Record.flac",
                rawArtist = "Katy Perry",
                isMusicFlag = true,
            ),
        )
        assertFalse(
            EchoSystemPlugin.isRecordingOrSystemAudioPath(
                "Download/KuGou",
                "林俊杰 - 江南.flac",
                rawArtist = "林俊杰",
                isMusicFlag = false,
            ),
        )
    }

    @Test
    fun excludesRecordingsSubfolderEvenWhenParentMusicFolderIsIncluded() {
        val allowed = EchoSystemPlugin.isFolderSelectedByFilter(
            relFolderPath = "Music/Recordings/Standard Recordings",
            displayFolder = "Standard Recordings",
            looksLikeRecording = true,
            includeFolders = listOf("Music"),
            excludeFolders = emptyList(),
            excludeRecordings = true,
        )
        assertFalse(allowed)

        // Regular subfolder under Music still passes
        val regularAllowed = EchoSystemPlugin.isFolderSelectedByFilter(
            relFolderPath = "Music/HiRes",
            displayFolder = "HiRes",
            looksLikeRecording = false,
            includeFolders = listOf("Music"),
            excludeFolders = emptyList(),
            excludeRecordings = true,
        )
        assertTrue(regularAllowed)

        // Explicitly picking the exact recording folder itself allows it
        val explicitAllowed = EchoSystemPlugin.isFolderSelectedByFilter(
            relFolderPath = "Music/Recordings/Standard Recordings",
            displayFolder = "Standard Recordings",
            looksLikeRecording = true,
            includeFolders = listOf("Music/Recordings/Standard Recordings"),
            excludeFolders = emptyList(),
            excludeRecordings = true,
        )
        assertTrue(explicitAllowed)
    }
}
