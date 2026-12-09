package ai.contexify.security

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ActionConfirmationTest {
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
