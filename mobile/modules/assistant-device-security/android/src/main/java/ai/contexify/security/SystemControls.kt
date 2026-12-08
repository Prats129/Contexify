package ai.contexify.security

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

internal enum class SystemTarget(val wire: String, val disclosure: String) {
  FLASHLIGHT_ON("flashlight_on", "Turn on the flashlight?"),
  FLASHLIGHT_OFF("flashlight_off", "Turn off the flashlight?"),
  WIFI("wifi_settings", "Open Android Wi-Fi settings? You can change Wi-Fi there."),
  BLUETOOTH("bluetooth_settings", "Open Android Bluetooth settings? You can change Bluetooth there.");

  companion object {
    fun parse(value: String) = entries.single { it.wire == value }
  }
}

internal class SystemEffect(
  val dispatch: () -> Unit,
  val observe: () -> String,
  val close: () -> Unit = {},
)

internal object SystemControls {
  @Suppress("DEPRECATION")
  fun prepare(activity: Activity, target: SystemTarget): SystemEffect = when (target) {
    SystemTarget.FLASHLIGHT_ON, SystemTarget.FLASHLIGHT_OFF ->
      flashlight(activity, target == SystemTarget.FLASHLIGHT_ON)
    SystemTarget.WIFI, SystemTarget.BLUETOOTH -> {
      val action = if (target == SystemTarget.WIFI) Settings.ACTION_WIFI_SETTINGS else Settings.ACTION_BLUETOOTH_SETTINGS
      val intent = Intent(action)
      fun resolve() = activity.packageManager.resolveActivity(
        intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY,
      )?.activityInfo?.takeIf { it.enabled && it.exported && it.applicationInfo.enabled }
        ?.let { ComponentName(it.packageName, it.name) }
      val component = requireNotNull(resolve())
      SystemEffect(
        dispatch = {
          check(resolve() == component)
          activity.startActivity(Intent(intent).setComponent(component))
        },
        observe = { "handoff_requested" },
      )
    }
  }

  private fun flashlight(activity: Activity, enabled: Boolean): SystemEffect {
    val camera = activity.getSystemService(CameraManager::class.java)
    val id = requireNotNull(camera.cameraIdList.firstOrNull { cameraId ->
      val info = camera.getCameraCharacteristics(cameraId)
      info.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
        info.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
    })
    val observed = CountDownLatch(1)
    val callback = object : CameraManager.TorchCallback() {
      override fun onTorchModeChanged(cameraId: String, active: Boolean) {
        if (cameraId == id && active == enabled) observed.countDown()
      }
    }
    var registered = false
    val main = Handler(Looper.getMainLooper())
    return SystemEffect(
      dispatch = {
        camera.setTorchMode(id, enabled)
        // Registration reports the current state and any subsequent changes.
        camera.registerTorchCallback(callback, main)
        registered = true
      },
      observe = { if (observed.await(1500, TimeUnit.MILLISECONDS)) "verified" else "outcome_unknown" },
      close = { main.post { if (registered) camera.unregisterTorchCallback(callback) } },
    )
  }
}
