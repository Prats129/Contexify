package ai.contexify.security

/** A narrow allowlist for skipping the dialog. Execution gates still apply. */
internal object ActionConfirmation {
  fun required(capability: String, target: String? = null, stepCount: Int = 1): Boolean {
    if (stepCount != 1) return true
    return when (capability) {
      "media_volume.set", "brightness.set_app", "application.open" -> false
      "system.control" -> when (target) {
        "flashlight_on", "flashlight_off", "wifi_settings", "bluetooth_settings",
        "media_play", "media_pause", "media_next", "media_previous" -> false
        else -> true
      }
      else -> true
    }
  }
}
