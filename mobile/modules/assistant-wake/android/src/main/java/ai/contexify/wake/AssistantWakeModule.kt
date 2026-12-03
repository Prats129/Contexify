package ai.contexify.wake

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.BatteryManager
import android.os.Debug
import android.os.Process
import android.os.SystemClock
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Foreground PCM transport and explicit, test-only background compatibility entry. */
class AssistantWakeModule : Module() {
  private data class Capture(val id: String, val recorder: AudioRecord)
  @Volatile private var capture: Capture? = null
  private val handler = Handler(Looper.getMainLooper())
  private var timeout: Runnable? = null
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
  @Synchronized private fun stop(id: String? = null) {
    val current = capture ?: return
    if (id != null && current.id != id) return
    capture = null
    timeout?.let { handler.removeCallbacks(it) }; timeout = null
    try { current.recorder.stop() } catch (_: IllegalStateException) { }
    current.recorder.release()
    WakeCaptureLease.release("foreground:${current.id}")
  }
  override fun definition() = ModuleDefinition {
    Name("AssistantWake")
    Function("handsFreeStatus") { owner: String ->
      mapOf("available" to WakeProbeService.enabled(context()),
        "running" to WakeProbeService.handsFreeRunning(owner), "message" to WakeProbeService.status)
    }
    AsyncFunction("startHandsFree") { owner: String, consent: Boolean ->
      check(consent)
      require(owner.isNotBlank() && owner.length <= 128)
      foreground()
      check(WakeProbeService.enabled(context()) && capture == null && !WakeProbeService.running)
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
      check(WakeProbeService.enabled(context()) && capture == null && !WakeProbeService.running)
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
    OnActivityEntersBackground { stop() }
    OnActivityDestroys { stop() }
    OnDestroy {
      stop()
      appContext.reactContext?.let { it.stopService(Intent(it, WakeProbeService::class.java)) }
    }
    AsyncFunction("performanceSnapshot") { consent: Boolean ->
      check(consent)
      foreground()
      val started = SystemClock.elapsedRealtime()
      val memory = Debug.MemoryInfo()
      Debug.getMemoryInfo(memory)
      val battery = context().getSystemService(Context.BATTERY_SERVICE) as BatteryManager
      val charge = battery.getLongProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
      mapOf(
        "elapsed_ms" to SystemClock.elapsedRealtime(),
        "cpu_ms" to Process.getElapsedCpuTime(),
        "pss_kib" to memory.totalPss,
        "native_heap_bytes" to Debug.getNativeHeapAllocatedSize(),
        "charge_uah" to charge.takeIf { it >= 0 },
        "charging" to battery.isCharging,
        "recording" to (capture != null),
        "sample_cost_ms" to (SystemClock.elapsedRealtime() - started),
      )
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
    Function("available") {
      enabled() && context().assets.list("assistant-wake")?.contains("encoder.onnx") == true
    }
    AsyncFunction("prepareModel") {
      check(enabled())
      WakeModel.prepare(context())
    }
    AsyncFunction("start") { id: String ->
      foreground()
      check(!WakeProbeService.running)
      require(id.length in 1..80)
      check(context().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      check(capture == null)
      check(WakeCaptureLease.acquire("foreground:$id"))
      try {
        val minimum = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        check(minimum > 0)
        val recorder = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
          AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, 12800))
        capture = Capture(id, recorder)
        try {
          check(recorder.state == AudioRecord.STATE_INITIALIZED)
          recorder.startRecording()
          check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
          timeout = Runnable { stop(id) }.also { handler.postDelayed(it, 30000) }
        } catch (error: RuntimeException) { stop(id); throw error }
      } catch (error: RuntimeException) {
        WakeCaptureLease.release("foreground:$id")
        throw error
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("readSamples") { id: String ->
      val current = capture
      if (current == null || current.id != id) emptyList<Double>() else {
        val buffer = ShortArray(1600)
        val count = try { current.recorder.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING) }
          catch (_: IllegalStateException) { 0 }
        if (capture !== current || count == 0) emptyList<Double>()
        else if (count < 0) error("Wake capture unavailable")
        else List(count) { buffer[it].toDouble() / 32768.0 }
      }
    }
    AsyncFunction("stop") { id: String -> stop(id) }.runOnQueue(Queues.MAIN)
    Function("isRecording") { id: String -> capture?.id == id }
  }
}
