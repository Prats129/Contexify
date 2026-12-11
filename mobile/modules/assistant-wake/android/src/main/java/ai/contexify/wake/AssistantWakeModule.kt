package ai.contexify.wake

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Native controls for approved Android wake and background microphone sessions. */
class AssistantWakeModule : Module() {
  private fun context(): Context = requireNotNull(appContext.reactContext)
  private fun enabled(): Boolean = context().packageManager
    .getApplicationInfo(context().packageName, PackageManager.GET_META_DATA)
    .metaData?.getBoolean("ai.contexify.assistant.WAKE_ENABLED", false) == true
  private fun foreground() {
    check(enabled())
    val activity = requireNotNull(appContext.currentActivity)
    val guard = context().getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    check(!guard.isDeviceLocked && !activity.isFinishing && !activity.isDestroyed)
    check((activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true)
  }
  override fun definition() = ModuleDefinition {
    Name("AssistantWake")
    Events("onLiveWake")
    OnCreate { WakeProbeService.liveListener = { sendEvent("onLiveWake", it) } }
    Function("liveWakeState") { owner: String -> WakeProbeService.liveState(owner) }
    Function("newLiveWakeId") { java.util.UUID.randomUUID().toString() }
    Function("automaticWakeStopped") { owner: String -> WakeProbeService.automaticStopped(context(), owner) }
    AsyncFunction("setAutomaticWakeStopped") { owner: String, stopped: Boolean ->
      require(owner.isNotBlank() && owner.length <= 128)
      if (!stopped) foreground()
      WakeProbeService.setAutomaticStopped(context(), owner, stopped)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopLiveWake") { owner: String, sessionId: String -> WakeProbeService.stopLive(owner, sessionId) }.runOnQueue(Queues.MAIN)
    Function("liveWakeCaptureAllowed") { owner: String, id: String -> WakeProbeService.allowsLive(owner, id) }
    AsyncFunction("requestLiveWake") { owner: String -> foreground(); WakeProbeService.requestLive(owner) }.runOnQueue(Queues.MAIN)
    AsyncFunction("updateLiveWake") { owner: String, id: String, phase: String, muted: Boolean ->
      WakeProbeService.updateLive(owner, id, phase, muted)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("armLiveWake") { owner: String, chat: String, expiry: Double, consent: Boolean, sessionId: String ->
      check(consent)
      foreground()
      require(owner.isNotBlank() && owner.length <= 128 && chat.isNotBlank() && chat.length <= 128)
      val remaining = expiry - System.currentTimeMillis()
      require(expiry.isFinite() && remaining > 5000 && expiry < 9007199254740991.0)
      check(WakeProbeService.enabled(context()) && !WakeProbeService.running)
      check(!WakeProbeService.automaticStopped(context(), owner))
      check(context().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      check(context().getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled())
      require(java.util.UUID.fromString(sessionId).toString() == sessionId)
      WakeProbeService.reserveLive(owner, sessionId)
      try {
        context().startForegroundService(Intent(context(), WakeProbeService::class.java)
          .setAction(WakeProbeService.LIVE).putExtra(WakeProbeService.USER, owner)
          .putExtra(WakeProbeService.CHAT, chat).putExtra(WakeProbeService.EXPIRES, expiry.toLong())
          .putExtra(WakeProbeService.LIVE_SESSION, sessionId))
      } catch (error: RuntimeException) {
        WakeProbeService.stopLive(owner, sessionId)
        throw error
      }
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("claimLiveWake") { owner: String, id: String -> WakeProbeService.claimLive(owner, id) }.runOnQueue(Queues.MAIN)
    AsyncFunction("readyLiveWake") { owner: String, id: String -> WakeProbeService.readyLive(owner, id) }.runOnQueue(Queues.MAIN)
    AsyncFunction("completeLiveWake") { owner: String, id: String, successful: Boolean ->
      WakeProbeService.completeLive(owner, id, successful)
    }.runOnQueue(Queues.MAIN)
    Function("handsFreeStatus") { owner: String ->
      mapOf("available" to WakeProbeService.enabled(context()),
        "running" to WakeProbeService.handsFreeRunning(owner), "message" to WakeProbeService.status)
    }
    AsyncFunction("startHandsFree") { owner: String, consent: Boolean ->
      check(consent)
      require(owner.isNotBlank() && owner.length <= 128)
      foreground()
      check(WakeProbeService.enabled(context()) && !WakeProbeService.running)
      check(context().getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled())
      check(context().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      context().startForegroundService(Intent(context(), WakeProbeService::class.java)
        .setAction(WakeProbeService.HANDS_FREE).putExtra(WakeProbeService.USER, owner))
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("takeHandsFreeCommand") { owner: String ->
      foreground()
      WakeProbeService.takeCommand(owner)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("completeHandsFreeCommand") { owner: String, id: String ->
      WakeProbeService.completeCommand(owner, id)
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopHandsFree") {
      WakeProbeService.cancelPendingLive()
      WakeProbeService.clearResult()
      context().stopService(Intent(context(), WakeProbeService::class.java))
      Unit
    }.runOnQueue(Queues.MAIN)
    Function("backgroundProbeStatus") {
      mapOf("available" to WakeProbeService.enabled(context()),
        "running" to WakeProbeService.running, "message" to WakeProbeService.status,
        "summary" to WakeProbeService.summary, "transcript" to WakeProbeService.transcript)
    }
    AsyncFunction("startBackgroundProbe") { consent: Boolean ->
      check(consent)
      foreground()
      check(WakeProbeService.enabled(context()) && !WakeProbeService.running)
      check(context().getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled())
      check(context().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      context().startForegroundService(Intent(context(), WakeProbeService::class.java).setAction(WakeProbeService.START))
      // ComponentName is not an Expo JS return value. Resolve Promise<void>
      // after dispatch instead of reporting failure after the service starts.
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopBackgroundProbe") {
      WakeProbeService.clearResult()
      if (WakeProbeService.enabled(context()))
        context().stopService(Intent(context(), WakeProbeService::class.java))
      Unit
    }.runOnQueue(Queues.MAIN)
    OnDestroy {
      WakeProbeService.cancelPendingLive()
      WakeProbeService.liveListener = null
      appContext.reactContext?.let { it.stopService(Intent(it, WakeProbeService::class.java)) }
    }
    AsyncFunction("readNotice") { noticeId: String ->
      // Public build assets only. No caller-supplied file path or microphone use.
      val names = when (noticeId) {
        "android" -> listOf("ANDROID-RUNTIME-THIRD-PARTY-NOTICES.txt")
        "audio" -> listOf("AUDIO-API-THIRD-PARTY-NOTICES.txt")
        "sherpa" -> listOf("NOTICE.txt", "MIT.txt", "APACHE-2.0.txt", "SHERPA-THIRD-PARTY-NOTICES.txt")
        "onnx" -> listOf("ONNXRUNTIME-MIT.txt")
        "onnx-third-party" -> listOf("ONNXRUNTIME-THIRD-PARTY-NOTICES.txt")
        else -> error("Unknown notice")
      }
      names.joinToString("\n\n") { name ->
        context().assets.open("assistant-wake-notices/$name").use { input ->
          val text = input.readBytes()
          check(text.size <= 2 * 1024 * 1024)
          text.toString(Charsets.UTF_8)
        }
      }
    }
  }
}
