package ai.contexify.wake

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.BroadcastReceiver
import android.content.IntentFilter
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioAttributes
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import ai.contexify.voice.EnglishSpeechLanguage
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import java.io.File
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.log10

/** User-started microphone service. No assistant role, forced UI launch or executor. */
class WakeProbeService : Service() {
  companion object {
    const val START = "ai.contexify.wake.PROBE_START"
    const val STOP = "ai.contexify.wake.PROBE_STOP"
    const val HANDS_FREE = "ai.contexify.wake.HANDS_FREE_START"
    const val USER = "owner_user_id"
    const val OWNER = "background-wake"
    private const val CHANNEL = "wake-probe"
    private const val NOTICE = 4201
    private val main = Handler(Looper.getMainLooper())
    private var instance: WakeProbeService? = null
    @Volatile var status = "Not started"
      private set
    @Volatile var summary = ""
      private set
    @Volatile var transcript = ""
      private set
    @Volatile var running = false
      private set
    private val expireResult = Runnable { transcript = "" }
    fun enabled(context: Context): Boolean = Build.VERSION.SDK_INT >= 31 &&
      context.packageName == "ai.contexify.app.assistantvolumetest" &&
      context.resources.getBoolean(R.bool.assistant_background_wake_enabled)
    fun clearResult() { transcript = ""; main.removeCallbacks(expireResult) }
    fun handsFreeRunning(owner: String) = running && instance?.run?.mailbox?.owner == owner
    fun takeCommand(owner: String): Map<String, String>? {
      val service = instance ?: return null
      if (service.locked()) return null
      val command = service.run?.mailbox?.take(owner, SystemClock.elapsedRealtime()) ?: return null
      service.pendingExpiry?.let { main.removeCallbacks(it) }; service.pendingExpiry = null
      return mapOf("id" to command.id, "text" to command.text, "ownerUserId" to owner)
    }
    fun completeCommand(owner: String, id: String) {
      val service = instance ?: return
      val current = service.run ?: return
      if (current.mailbox?.complete(owner, id) == true) service.restart(current)
    }
  }

  private class Run(val mailbox: HandsFreeMailbox? = null) {
    val cancelled = AtomicBoolean(false)
    var deadline = 0L
  }
  private var run: Run? = null // Main-thread ownership; worker only observes its cancellation.
  private var worker: Thread? = null
  private var recognizer: SpeechRecognizer? = null
  private var tone: ToneGenerator? = null
  private var toneRelease: Runnable? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var deadline: Runnable? = null
  private var commandDeadline: Runnable? = null
  private var supportDeadline: Runnable? = null
  private var pendingExpiry: Runnable? = null
  private var restartTask: Runnable? = null
  private var renewLock: Runnable? = null
  private fun locked() = getSystemService(KeyguardManager::class.java).isDeviceLocked
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (recognizer != null) {
        val current = run ?: return
        status = "Screen locked; command discarded"
        if (current.mailbox == null) stopCheck(status) else restart(current)
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    instance = this
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), RECEIVER_NOT_EXPORTED)
    else registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP) {
      clearResult()
      stopCheck("Stopped; no automatic restart")
      return START_NOT_STICKY
    }
    if (intent?.action !in listOf(START, HANDS_FREE) || !enabled(this) || run != null) {
      if (run == null) stopSelf()
      return START_NOT_STICKY
    }
    if (!WakeCaptureLease.acquire(OWNER)) {
      status = "Another microphone operation is active"
      stopSelf()
      return START_NOT_STICKY
    }
    val owner = intent?.getStringExtra(USER)
    if (intent?.action == HANDS_FREE && (owner.isNullOrBlank() || owner.length > 128)) {
      WakeCaptureLease.release(OWNER)
      stopSelf()
      return START_NOT_STICKY
    }
    val current = Run(if (intent?.action == HANDS_FREE) HandsFreeMailbox(requireNotNull(owner)) else null)
    run = current
    running = true
    clearResult()
    summary = ""
    try {
      check(checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      val notifications = getSystemService(NotificationManager::class.java)
      check(notifications.areNotificationsEnabled())
      notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Assistant microphone", NotificationManager.IMPORTANCE_LOW))
      check(notifications.getNotificationChannel(CHANNEL).importance != NotificationManager.IMPORTANCE_NONE)
      startForeground(NOTICE, notification("Preparing local wake model"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      status = "Preparing local wake model"
      wakeLock = getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Contexify:WakeProbe").also {
          it.setReferenceCounted(false)
          it.acquire(if (current.mailbox == null) 85000 else 600000)
        }
      if (current.mailbox == null) {
        deadline = Runnable { stopCheck("Time limit reached; microphone stopping") }
          .also { main.postDelayed(it, 80000) }
      } else {
        renewLock = object : Runnable {
          override fun run() {
            if (run !== current || current.cancelled.get()) return
            if (worker != null || recognizer != null) wakeLock?.acquire(600000)
            main.postDelayed(this, 300000)
          }
        }.also { main.postDelayed(it, 300000) }
      }
      worker = Thread({ listen(current) }, "contexify-wake-probe").also { it.start() }
    } catch (_: RuntimeException) {
      stopCheck("Android refused microphone startup; check microphone and notification permissions")
    }
    return START_NOT_STICKY
  }

  private fun notification(message: String): Notification {
    val stop = PendingIntent.getService(this, 0,
      Intent(this, WakeProbeService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    val builder = Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle(if (run?.mailbox != null) "Contexify hands-free mode" else "Contexify local wake check")
      .setContentText(message).setOngoing(true).setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(Notification.Action.Builder(null, "Stop", stop).build())
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      builder.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    }
    return builder.build()
  }

  private fun updateNotice(message: String) {
    getSystemService(NotificationManager::class.java).notify(NOTICE, notification(message))
  }

  private fun listen(current: Run) {
    var spotter: KeywordSpotter? = null
    var stream: OnlineStream? = null
    var recorder: AudioRecord? = null
    var detected = false
    var samples = 0L
    var decoded = 0
    var peak = 0
    var silenced = false
    var outcome = "Ended without wake detection"
    try {
      // Match the proven foreground loader and parameters; no threshold tuning.
      val directory = WakeModel.prepare(this)
      fun model(name: String) = File(directory, name).absolutePath
      val config = KeywordSpotterConfig(modelConfig = OnlineModelConfig(
        transducer = OnlineTransducerModelConfig(encoder = model("encoder.onnx"),
          decoder = model("decoder.onnx"), joiner = model("joiner.onnx")),
        tokens = model("tokens.txt"), numThreads = 1, debug = false,
        provider = "cpu", modelType = "zipformer2"), keywordsFile = model("keywords.txt"))
      val engine = KeywordSpotter(null, config).also { spotter = it }
      val input = engine.createStream().also { stream = it }
      if (current.cancelled.get()) return
      val minimum = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      check(minimum > 0)
      val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, 12800)).also { recorder = it }
      check(audio.state == AudioRecord.STATE_INITIALIZED)
      synchronized(current) {
        if (current.cancelled.get()) return
        audio.startRecording()
      }
      check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
      current.deadline = if (current.mailbox == null) SystemClock.elapsedRealtime() + 60000 else Long.MAX_VALUE
      val active = { !current.cancelled.get() && SystemClock.elapsedRealtime() < current.deadline }
      val pcm = ShortArray(1600)
      var nextSummary = 0L
      var nextPermissionCheck = 0L
      var announcedReady = false
      while (active()) {
        val count = audio.read(pcm, 0, pcm.size, AudioRecord.READ_NON_BLOCKING)
        check(count >= 0)
        if (count > 0) {
          samples += count
          val normalized = FloatArray(count) { i ->
            peak = maxOf(peak, abs(pcm[i].toInt()))
            pcm[i] / 32768.0f
          }
          input.acceptWaveform(normalized, 16000)
          detected = drainWakeFrames(active, { engine.isReady(input) }, {
            engine.decode(input)
            engine.getResult(input).keyword
          }, { decoded++ })
          if (detected) { outcome = "Wake detected; releasing wake microphone"; break }
        }
        val now = SystemClock.elapsedRealtime()
        if (current.mailbox != null && now >= nextPermissionCheck) {
          check(checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
          val notifications = getSystemService(NotificationManager::class.java)
          check(notifications.areNotificationsEnabled() && notifications.getNotificationChannel(CHANNEL).importance != NotificationManager.IMPORTANCE_NONE)
          nextPermissionCheck = now + 5000
        }
        if (now >= nextSummary) {
          // Query the OS at most once per second, not for every PCM buffer.
          silenced = silenced || audio.activeRecordingConfiguration?.isClientSilenced == true
          if (current.mailbox != null) check(!silenced) { "Android silenced wake capture" }
          if (samples >= 8000 && !announcedReady) {
            announcedReady = true
            main.post {
              if (run === current && !current.cancelled.get() && worker != null) {
                try { updateNotice("Listening for the wake phrase. Stop anytime.") }
                catch (_: RuntimeException) { stopCheck("Notifications unavailable; microphone stopping") }
              }
            }
          }
          synchronized(current) {
            if (!current.cancelled.get()) {
              val db = if (peak == 0) "silent" else "${(20 * log10(peak / 32768.0)).toInt()} dBFS"
              summary = "Audio ${samples / 16000}s; peak $db; decoded frames $decoded; Android silenced: $silenced"
              status = if (samples < 8000) "Preparing microphone" else if (current.mailbox != null)
                "Hands-free mode on; waiting for Hello world" else "Waiting for Hello world - ${((current.deadline - now) / 1000).coerceAtLeast(0)}s left"
            }
          }
          nextSummary = now + 1000
        }
        if (count < pcm.size) Thread.sleep(30)
      }
    } catch (_: java.io.IOException) {
      outcome = "Bundled model unavailable; microphone released"
    } catch (_: RuntimeException) {
      outcome = "Native wake or audio processing failed; microphone released"
    } catch (_: LinkageError) {
      outcome = "Bundled native wake API unavailable"
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      outcome = "Wake check interrupted"
    } finally {
      try { recorder?.stop() } catch (_: IllegalStateException) { }
      // Failure to release one platform object must not skip the remaining
      // cleanup or strand an unbounded foreground service.
      try { recorder?.release() } catch (_: RuntimeException) { }
      try { stream?.release() } catch (_: RuntimeException) { }
      try { spotter?.release() } catch (_: RuntimeException) { }
      main.post {
        worker = null
        if (run === current && !current.cancelled.get()) {
          status = outcome
          if (detected) beginCommand(current) else finish(current)
        } else finish(current)
      }
    }
  }

  private fun beginCommand(current: Run) {
    if (getSystemService(KeyguardManager::class.java).isDeviceLocked) {
      status = "Wake detected while locked; no command recorded. Unlock to view this result."
      if (current.mailbox == null) finish(current) else restart(current, 2000)
      return
    }
    if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
      status = "Wake detected; on-device command speech unavailable"
      finish(current)
      return
    }
    try {
      val speech = SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
      recognizer = speech
      fun active() = run === current && !current.cancelled.get() && recognizer === speech
      var language = ""
      var announced = false
      speech.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          if (!active() || announced) return
          if (locked()) { commandEnded(current, "Locked; command discarded"); return }
          announced = true
          status = "Speak now - after the two quick tones ($language)"
          updateNotice("Speak now - command microphone ready. Actions still need approval.")
          playReadyCue()
        }
        override fun onResults(results: Bundle?) {
          if (!active()) return
          if (locked()) { commandEnded(current, "Locked; command discarded"); return }
          val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
          if (current.mailbox != null) {
            releaseCommand()
            WakeCaptureLease.release(OWNER)
            if (wakeLock?.isHeld == true) wakeLock?.release()
            val command = current.mailbox.offer(text, SystemClock.elapsedRealtime())
            if (command == null) { restart(current); return }
            status = "Command ready; open Contexify to review and approve"
            updateNotice("Command ready. Tap to review; no action performed.")
            pendingExpiry = Runnable {
              if (run === current && current.mailbox.expire(SystemClock.elapsedRealtime())) restart(current)
            }.also { main.postDelayed(it, 90000) }
          } else {
            transcript = text.take(500)
            status = if (transcript.isEmpty()) "No command captured" else "Command captured locally; no device action performed"
            main.postDelayed(expireResult, 90000)
            finish(current)
          }
        }
        override fun onError(error: Int) {
          if (active()) {
            status = if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
              "Wake detected; on-device English ($language) is unavailable (Android error 13)"
            else "Wake detected; Android command speech error $error"
            // Silence/no-match are ordinary command-window endings. Other
            // errors stop the session rather than looping permission/model failures.
            if (current.mailbox != null && error in listOf(SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT))
              restart(current, 1000) else finish(current)
          }
        }
        override fun onBeginningOfSpeech() { }
        override fun onRmsChanged(rmsdB: Float) { }
        override fun onBufferReceived(buffer: ByteArray?) { }
        override fun onEndOfSpeech() {
          if (!active()) return
          // An end-of-capture/system tone must never be advertised as readiness.
          announced = true
          releaseReadyTone()
          status = "Command listening ended; processing your command"
          updateNotice("Processing your command. No action performed yet.")
        }
        override fun onPartialResults(partialResults: Bundle?) { }
        override fun onEvent(eventType: Int, params: Bundle?) { }
      })
      status = "Wake detected; starting local command microphone"
      updateNotice("Wake detected; preparing local command capture")
      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      commandDeadline = Runnable { commandEnded(current, "Command capture timed out; no action performed") }
        .also { main.postDelayed(it, 15000) }
      var settled = false
      fun start(installed: List<String>) {
        if (settled || !active() || recognizer !== speech) return
        settled = true
        supportDeadline?.let { main.removeCallbacks(it) }; supportDeadline = null
        if (getSystemService(KeyguardManager::class.java).isDeviceLocked) {
          commandEnded(current, "Locked; command capture cancelled")
          return
        }
        language = EnglishSpeechLanguage.choose(installed, Locale.getDefault().toLanguageTag())
        try {
          speech.startListening(Intent(intent).putExtra(RecognizerIntent.EXTRA_LANGUAGE, language))
        } catch (_: RuntimeException) {
          status = "Wake detected; Android refused background command capture"
          finish(current)
        }
      }
      // Reuse foreground selection: installed on-device English only, no
      // downloads, online recognizer or automatic retries after capture errors.
      if (Build.VERSION.SDK_INT >= 33) {
        supportDeadline = Runnable { start(emptyList()) }.also { main.postDelayed(it, 2000) }
        try {
          speech.checkRecognitionSupport(intent, mainExecutor, object : RecognitionSupportCallback {
            override fun onSupportResult(support: RecognitionSupport) { start(support.installedOnDeviceLanguages) }
            override fun onError(error: Int) { start(emptyList()) }
          })
        } catch (_: RuntimeException) { start(emptyList()) }
      } else start(emptyList())
    } catch (_: RuntimeException) {
      status = "Wake detected; Android refused background command capture"
      finish(current)
    }
  }

  private fun commandEnded(current: Run, message: String) {
    if (run !== current || current.cancelled.get()) return
    status = message
    if (current.mailbox == null) stopCheck(message) else restart(current, 1000)
  }

  private fun releaseReadyTone() {
    toneRelease?.let { main.removeCallbacks(it) }; toneRelease = null
    val current = tone
    tone = null
    try { current?.stopTone() } catch (_: RuntimeException) { }
    try { current?.release() } catch (_: RuntimeException) { }
  }

  @Suppress("DEPRECATION") // AudioAttributes overload supports Android 12/12L.
  private fun playReadyCue() {
    releaseReadyTone()
    // A distinct 270 ms double tone, independent of notification-stream volume.
    // Never raise a system volume or override a device interruption policy.
    try {
      tone = ToneGenerator(AudioManager.STREAM_MUSIC, 85)
      tone?.startTone(ToneGenerator.TONE_PROP_BEEP2, 300)
      toneRelease = Runnable { releaseReadyTone() }.also { main.postDelayed(it, 350) }
    } catch (_: RuntimeException) { releaseReadyTone() }
    try {
      if (Build.VERSION.SDK_INT >= 31) {
        val vibrator = getSystemService(VibratorManager::class.java)?.defaultVibrator
        if (vibrator?.hasVibrator() == true) {
          val pulse = VibrationEffect.createOneShot(120, VibrationEffect.DEFAULT_AMPLITUDE)
          if (Build.VERSION.SDK_INT >= 33) {
            vibrator.vibrate(pulse, VibrationAttributes.Builder()
              .setUsage(VibrationAttributes.USAGE_COMMUNICATION_REQUEST).build())
          } else {
            vibrator.vibrate(pulse, AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_ASSISTANT).build())
          }
        }
      }
    } catch (_: RuntimeException) { /* Optional feedback must not fail recognition. */ }
  }

  private fun releaseCommand() {
    commandDeadline?.let { main.removeCallbacks(it) }; commandDeadline = null
    supportDeadline?.let { main.removeCallbacks(it) }; supportDeadline = null
    // Detach before cancel/destroy: a synchronous stale callback is no longer active.
    val speech = recognizer
    recognizer = null
    try { speech?.cancel() } catch (_: RuntimeException) { }
    try { speech?.destroy() } catch (_: RuntimeException) { }
    releaseReadyTone()
  }

  private fun restart(current: Run, delay: Long = 300) {
    if (run !== current || current.cancelled.get() || worker != null) return
    releaseCommand()
    WakeCaptureLease.release(OWNER)
    pendingExpiry?.let { main.removeCallbacks(it) }; pendingExpiry = null
    restartTask?.let { main.removeCallbacks(it) }
    status = "Hands-free mode on; preparing wake listening"
    updateNotice("Preparing wake listening. Stop anytime.")
    restartTask = Runnable {
      restartTask = null
      if (run !== current || current.cancelled.get()) return@Runnable
      if (!WakeCaptureLease.acquire(OWNER)) { stopCheck("Another microphone operation is active; restart hands-free when ready"); return@Runnable }
      wakeLock?.acquire(600000)
      worker = Thread({ listen(current) }, "contexify-wake-probe").also { it.start() }
    }.also { main.postDelayed(it, delay) }
  }

  private fun stopCheck(message: String) {
    val current = run
    if (current != null) synchronized(current) { current.cancelled.set(true) }
    status = message
    clearResult()
    if (worker == null && current != null) finish(current)
    if (current == null) stopSelf()
  }

  private fun finish(current: Run) {
    if (run !== current) return
    current.cancelled.set(true)
    deadline?.let { main.removeCallbacks(it) }; deadline = null
    pendingExpiry?.let { main.removeCallbacks(it) }; pendingExpiry = null
    restartTask?.let { main.removeCallbacks(it) }; restartTask = null
    renewLock?.let { main.removeCallbacks(it) }; renewLock = null
    current.mailbox?.clear()
    releaseCommand()
    if (wakeLock?.isHeld == true) wakeLock?.release()
    wakeLock = null
    run = null
    running = false
    WakeCaptureLease.release(OWNER)
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onTaskRemoved(rootIntent: Intent?) { stopCheck("App dismissed; no automatic restart"); super.onTaskRemoved(rootIntent) }
  override fun onDestroy() {
    unregisterReceiver(screenOff)
    if (run != null) stopCheck("Service stopped; no automatic restart")
    if (instance === this) instance = null
    super.onDestroy()
  }
}
