package ai.contexify.voice

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.TextView

/** Presentation only. Never owns audio, transcripts, network, permissions or actions. Main thread only. */
internal class ConversationOverlay(private val context: Context, private val onOpen: () -> Unit) {
  private val windows = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private var bubble: TextView? = null
  private var enabled = false
  private var background = false
  private var muted = false
  private var registered = false
  private var x = 16
  private var y = 160
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == Intent.ACTION_SCREEN_OFF) hide() else refresh()
    }
  }

  fun permitted(): Boolean = Build.VERSION.SDK_INT >= 26 && Settings.canDrawOverlays(context)

  fun update(active: Boolean, isMuted: Boolean) {
    enabled = active
    muted = isMuted
    if (enabled && !registered) {
      val filter = IntentFilter().apply {
        addAction(Intent.ACTION_SCREEN_OFF)
        addAction(Intent.ACTION_USER_PRESENT)
      }
      if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED)
      else context.registerReceiver(screen, filter)
      registered = true
    } else if (!enabled && registered) {
      context.unregisterReceiver(screen)
      registered = false
    }
    refresh()
  }

  fun background(value: Boolean) {
    background = value
    refresh()
  }

  fun close() {
    enabled = false
    hide()
    if (registered) {
      context.unregisterReceiver(screen)
      registered = false
    }
  }

  private fun dp(value: Int) = (value * context.resources.displayMetrics.density).toInt()

  private fun hide() {
    val view = bubble ?: return
    bubble = null
    runCatching { windows.removeViewImmediate(view) }
  }

  private fun refresh() {
    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    if (!enabled || !background || !permitted() || keyguard.isDeviceLocked) {
      hide()
      return
    }
    bubble?.let {
      it.text = if (muted) "Ⅱ" else "≋"
      it.contentDescription = if (muted) "Contexify voice muted. Return to conversation" else "Return to Contexify voice conversation"
      return
    }
    val size = dp(64)
    val metrics = context.resources.displayMetrics
    val layout = WindowManager.LayoutParams(
      size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
      android.graphics.PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.END
      x = dp(this@ConversationOverlay.x)
      y = dp(this@ConversationOverlay.y).coerceAtMost((metrics.heightPixels - size).coerceAtLeast(0))
      setTitle("Contexify voice control")
    }
    val view = TextView(context).apply {
      text = if (muted) "Ⅱ" else "≋"
      textSize = 32f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      contentDescription = if (muted) "Contexify voice muted. Return to conversation" else "Return to Contexify voice conversation"
      background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.rgb(110, 194, 255), Color.rgb(60, 87, 213))).apply { cornerRadius = size.toFloat() }
      elevation = dp(8).toFloat()
      setOnClickListener {
        if (keyguard.isDeviceLocked || !enabled || bubble == null || !permitted()) return@setOnClickListener
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return@setOnClickListener
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        // Direct user tap only: no unsolicited background activity launch.
        runCatching {
          context.startActivity(launch)
          onOpen()
        }
      }
    }
    var startX = 0f
    var startY = 0f
    var originalX = 0
    var originalY = 0
    var dragging = false
    val slop = ViewConfiguration.get(context).scaledTouchSlop
    view.setOnTouchListener { _, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          startX = event.rawX; startY = event.rawY
          originalX = layout.x; originalY = layout.y; dragging = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - startX
          val dy = event.rawY - startY
          if (kotlin.math.abs(dx) > slop || kotlin.math.abs(dy) > slop) dragging = true
          if (dragging) {
            layout.x = (originalX - dx.toInt()).coerceIn(0, (metrics.widthPixels - size).coerceAtLeast(0))
            layout.y = (originalY + dy.toInt()).coerceIn(0, (metrics.heightPixels - size).coerceAtLeast(0))
            runCatching { windows.updateViewLayout(view, layout) }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!dragging) view.performClick()
          x = (layout.x / metrics.density).toInt()
          y = (layout.y / metrics.density).toInt()
          true
        }
        MotionEvent.ACTION_CANCEL -> true
        else -> false
      }
    }
    try {
      windows.addView(view, layout)
      bubble = view
    } catch (_: Exception) {
      // Permission can be revoked at any time. Notification controls still work.
      hide()
    }
  }
}
