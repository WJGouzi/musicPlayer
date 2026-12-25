package com.xhd2005.puretone

import com.xhd2005.puretone.player.EchoPlaybackService
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BluetoothAudioRouteRecoveryTest {

    @Test
    fun externalMusicOutputDeviceTypesIncludeBluetoothA2dpBleWiredAndUsb() {
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(8))   // TYPE_BLUETOOTH_A2DP
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(26))  // TYPE_BLE_HEADSET
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(27))  // TYPE_BLE_SPEAKER
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(30))  // TYPE_BLE_BROADCAST
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(3))   // TYPE_WIRED_HEADSET
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(4))   // TYPE_WIRED_HEADPHONES
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(22))  // TYPE_USB_HEADSET
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(11))  // TYPE_USB_DEVICE
        assertTrue(EchoPlaybackService.isExternalMusicOutputDeviceType(23))  // TYPE_HEARING_AID
    }

    @Test
    fun builtInSpeakerEarpieceAndVoiceScoDoNotTriggerMusicRouteRecovery() {
        assertFalse(EchoPlaybackService.isExternalMusicOutputDeviceType(1))  // TYPE_BUILTIN_EARPIECE
        assertFalse(EchoPlaybackService.isExternalMusicOutputDeviceType(2))  // TYPE_BUILTIN_SPEAKER
        assertFalse(EchoPlaybackService.isExternalMusicOutputDeviceType(7))  // TYPE_BLUETOOTH_SCO (HFP call)
        assertFalse(EchoPlaybackService.isExternalMusicOutputDeviceType(18)) // TYPE_TELEPHONY
    }

    @Test
    fun `universal disconnect detector covers all headphone and external sink protocols`() {
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(3))   // TYPE_WIRED_HEADSET
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(4))   // TYPE_WIRED_HEADPHONES
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(5))   // TYPE_LINE_ANALOG
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(6))   // TYPE_LINE_DIGITAL
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(7))   // TYPE_BLUETOOTH_SCO
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(8))   // TYPE_BLUETOOTH_A2DP
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(11))  // TYPE_USB_DEVICE
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(12))  // TYPE_USB_ACCESSORY
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(19))  // TYPE_AUX_LINE
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(22))  // TYPE_USB_HEADSET
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(23))  // TYPE_HEARING_AID
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(26))  // TYPE_BLE_HEADSET
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(27))  // TYPE_BLE_SPEAKER
        assertTrue(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(30))  // TYPE_BLE_BROADCAST

        assertFalse(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(1))  // TYPE_BUILTIN_EARPIECE
        assertFalse(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(2))  // TYPE_BUILTIN_SPEAKER
        assertFalse(EchoPlaybackService.isHeadphoneOrExternalOutputDisconnectType(18)) // TYPE_TELEPHONY
    }

    @Test
    fun stuckAudioModeOnlyResetsCommunicationModeAndNeverHijacksPhoneCalls() {
        assertTrue(EchoPlaybackService.shouldResetStuckAudioMode(3))   // MODE_IN_COMMUNICATION
        assertFalse(EchoPlaybackService.shouldResetStuckAudioMode(0))  // MODE_NORMAL
        assertFalse(EchoPlaybackService.shouldResetStuckAudioMode(1))  // MODE_RINGTONE
        assertFalse(EchoPlaybackService.shouldResetStuckAudioMode(2))  // MODE_IN_CALL
    }
}
