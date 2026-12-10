package ai.contexify.security

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ActionConfirmationTest {
  @Test fun playbackTargetsUseSeparateExplicitMediaKeys() {
    for ((wire, code) in mapOf(
      "media_play" to KeyEvent.KEYCODE_MEDIA_PLAY,
      "media_pause" to KeyEvent.KEYCODE_MEDIA_PAUSE,
      "media_next" to KeyEvent.KEYCODE_MEDIA_NEXT,
      "media_previous" to KeyEvent.KEYCODE_MEDIA_PREVIOUS,
    )) {
      assertEquals(code, SystemTarget.parse(wire).mediaKey)
      assertFalse(ActionConfirmation.required("system.control", wire))
      assertTrue(ActionConfirmation.required("system.control", wire, stepCount = 2))
    }
  }

  @Test fun singleLowRiskActionsCanSkipTheDialog() {
    for (capability in listOf("media_volume.set", "brightness.set_app", "application.open"))
      assertFalse(ActionConfirmation.required(capability))
    for (target in listOf("flashlight_on", "flashlight_off", "wifi_settings", "bluetooth_settings"))
      assertFalse(ActionConfirmation.required("system.control", target))
  }

  @Test fun sensitiveUnknownAndMultiStepActionsRequireReview() {
    for (capability in listOf("clock.timer", "alarm.handoff", "reminder.create", "sms.send", "unknown"))
      assertTrue(ActionConfirmation.required(capability))
    assertTrue(ActionConfirmation.required("system.control", "wifi_disable"))
    assertTrue(ActionConfirmation.required("system.control"))
    assertTrue(ActionConfirmation.required("application.open", stepCount = 2))
    assertTrue(ActionConfirmation.required("media_volume.set", stepCount = 2))
  }
}
