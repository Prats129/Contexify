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

/** User-started, bounded microphone service. No assistant role, UI launch or effects. */
class WakeProbeService : Service() {
  companion object {
    const val START = "ai.contexify.wake.PROBE_START"
    const val STOP = "ai.contexify.wake.PROBE_STOP"
    const val OWNER = "background-wake"
    private const val CHANNEL = "wake-probe"
    private const val NOTICE = 4201
    private val main = Handler(Looper.getMainLooper())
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
  }

  private class Run {
    val cancelled = AtomicBoolean(false)
    var deadline = 0L
  }
  private var run: Run? = null // Main-thread ownership; worker only observes its cancellation.
  private var worker: Thread? = null
  private var recognizer: SpeechRecognizer? = null
  private var tone: ToneGenerator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var deadline: Runnable? = null
  private var commandDeadline: Runnable? = null
  private var supportDeadline: Runnable? = null
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (recognizer != null) stopCheck("Screen locked; command capture cancelled")
    }
  }

  override fun onCreate() {
    super.onCreate()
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
    if (intent?.action != START || !enabled(this) || run != null) {
      if (run == null) stopSelf()
      return START_NOT_STICKY
    }
    if (!WakeCaptureLease.acquire(OWNER)) {
      status = "Another microphone operation is active"
      stopSelf()
      return START_NOT_STICKY
    }
    val current = Run()
    run = current
    running = true
    clearResult()
    summary = ""
    try {
      check(checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
      val notifications = getSystemService(NotificationManager::class.java)
      check(notifications.areNotificationsEnabled())
      notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Wake compatibility check", NotificationManager.IMPORTANCE_LOW))
      check(notifications.getNotificationChannel(CHANNEL).importance != NotificationManager.IMPORTANCE_NONE)
      startForeground(NOTICE, notification("Preparing local wake model"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      status = "Preparing local wake model"
      wakeLock = getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Contexify:WakeProbe").also { it.acquire(85000) }
      deadline = Runnable { stopCheck("Time limit reached; microphone stopping") }
        .also { main.postDelayed(it, 80000) }
      worker = Thread({ listen(current) }, "contexify-wake-probe").also { it.start() }
    } catch (_: RuntimeException) {
      stopCheck("Android refused microphone startup; check microphone and notification permissions")
    }
    return START_NOT_STICKY
  }

  private fun notification(message: String): Notification {
    val stop = PendingIntent.getService(this, 0,
      Intent(this, WakeProbeService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle("Contexify local wake check")
      .setContentText(message).setOngoing(true).setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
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
      current.deadline = SystemClock.elapsedRealtime() + 60000
      val active = { !current.cancelled.get() && SystemClock.elapsedRealtime() < current.deadline }
      val pcm = ShortArray(1600)
      var nextSummary = 0L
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
        if (now >= nextSummary) {
          // Query the OS at most once per second, not for every PCM buffer.
          silenced = silenced || audio.activeRecordingConfiguration?.isClientSilenced == true
          synchronized(current) {
            if (!current.cancelled.get()) {
              val db = if (peak == 0) "silent" else "${(20 * log10(peak / 32768.0)).toInt()} dBFS"
              summary = "Audio ${samples / 16000}s; peak $db; decoded frames $decoded; Android silenced: $silenced"
              status = if (samples < 8000) "Preparing microphone" else "Waiting for Hello world - ${((current.deadline - now) / 1000).coerceAtLeast(0)}s left"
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
      recorder?.release()
      stream?.release()
      spotter?.release()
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
      finish(current)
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
      fun active() = run === current && !current.cancelled.get()
      var language = ""
      speech.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          if (!active()) return
          if (getSystemService(KeyguardManager::class.java).isDeviceLocked) { stopCheck("Locked; command capture cancelled"); return }
          status = "Wake detected - speak a harmless command after the beep ($language)"
          updateNotice("Speak your test command now. No action will execute.")
          tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 65).also { it.startTone(ToneGenerator.TONE_PROP_BEEP, 180) }
        }
        override fun onResults(results: Bundle?) {
          if (!active()) return
          if (getSystemService(KeyguardManager::class.java).isDeviceLocked) { stopCheck("Locked; command discarded"); return }
          transcript = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.take(500) ?: ""
          status = if (transcript.isEmpty()) "No command captured" else "Command captured locally; no device action performed"
          main.postDelayed(expireResult, 90000)
          finish(current)
        }
        override fun onError(error: Int) {
          if (active()) {
            status = if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
              "Wake detected; on-device English ($language) is unavailable (Android error 13)"
            else "Wake detected; Android command speech error $error"
            finish(current)
          }
        }
        override fun onBeginningOfSpeech() { }
        override fun onRmsChanged(rmsdB: Float) { }
        override fun onBufferReceived(buffer: ByteArray?) { }
        override fun onEndOfSpeech() { }
        override fun onPartialResults(partialResults: Bundle?) { }
        override fun onEvent(eventType: Int, params: Bundle?) { }
      })
      status = "Wake detected; starting local command microphone"
      updateNotice("Wake detected; preparing local command capture")
      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      commandDeadline = Runnable { stopCheck("Command capture timed out; no action performed") }
        .also { main.postDelayed(it, 15000) }
      var settled = false
      fun start(installed: List<String>) {
        if (settled || !active() || recognizer !== speech) return
        settled = true
        supportDeadline?.let { main.removeCallbacks(it) }; supportDeadline = null
        if (getSystemService(KeyguardManager::class.java).isDeviceLocked) {
          stopCheck("Locked; command capture cancelled")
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
    commandDeadline?.let { main.removeCallbacks(it) }; commandDeadline = null
    supportDeadline?.let { main.removeCallbacks(it) }; supportDeadline = null
    recognizer?.cancel(); recognizer?.destroy(); recognizer = null
    tone?.release(); tone = null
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
    super.onDestroy()
  }
}
