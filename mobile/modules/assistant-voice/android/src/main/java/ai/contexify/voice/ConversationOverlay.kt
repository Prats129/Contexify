package ai.contexify.voice

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.TextView
import android.widget.FrameLayout

/** Presentation only. Never owns audio, transcripts, network, permissions or actions. Main thread only. */
internal class ConversationOverlay(private val context: Context, private val onOpen: () -> Unit) {
  private val windows = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private var bubble: FrameLayout? = null
  private var enabled = false
  private var background = false
  private var muted = false
  private var approvalPending = false
  private var registered = false
  private var x = 16
  private var y = 160
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == Intent.ACTION_SCREEN_OFF) hide() else refresh()
    }
  }

  fun permitted(): Boolean = Build.VERSION.SDK_INT >= 26 && Settings.canDrawOverlays(context)

  fun update(active: Boolean, isMuted: Boolean, pending: Boolean = false) {
    enabled = active
    muted = isMuted
    approvalPending = active && pending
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
    approvalPending = false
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

  private fun appearance(view: FrameLayout) {
    (view.getChildAt(0) as VoiceMark).update(muted)
    view.getChildAt(1).visibility = if (approvalPending) View.VISIBLE else View.GONE
    view.contentDescription = when {
      approvalPending -> "Action confirmation required. Return to Contexify to review"
      muted -> "Contexify voice muted. Return to conversation"
      else -> "Return to Contexify voice conversation"
    }
  }

  private fun refresh() {
    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    if (!enabled || !background || !permitted() || keyguard.isDeviceLocked) {
      hide()
      return
    }
    bubble?.let {
      appearance(it)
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
    val view = FrameLayout(context).apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      addView(VoiceMark(context).apply {
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      }, FrameLayout.LayoutParams(size, size))
      addView(TextView(context).apply {
        text = "!"
        textSize = 13f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(Color.rgb(146, 57, 69))
          setStroke(dp(2), Color.WHITE)
        }
      }, FrameLayout.LayoutParams(dp(22), dp(22), Gravity.TOP or Gravity.END))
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
    appearance(view)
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

  private class VoiceMark(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var muted = false

    fun update(value: Boolean) {
      if (muted == value) return
      muted = value
      invalidate()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
      super.onConfigurationChanged(newConfig)
      invalidate()
    }

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      val dp = resources.displayMetrics.density
      val x = width / 2f
      val y = height / 2f
      val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
        Configuration.UI_MODE_NIGHT_YES
      paint.color = if (dark) 0xff526b82.toInt() else 0xffcbd5dd.toInt()
      canvas.drawCircle(x, y, 27 * dp, paint)
      paint.color = if (dark) 0xff182839.toInt() else Color.WHITE
      canvas.drawCircle(x, y, 26 * dp, paint)
      paint.color = if (dark) 0xffafcaff.toInt() else 0xff164daa.toInt()
      if (muted) {
        bar(canvas, x - 4 * dp, y, 14f, dp)
        bar(canvas, x + 4 * dp, y, 14f, dp)
      } else {
        heights.forEachIndexed { index, height ->
          bar(canvas, x + (index - 2) * 5 * dp, y, height, dp)
        }
      }
    }

    private fun bar(canvas: Canvas, x: Float, y: Float, height: Float, dp: Float) {
      val halfHeight = height * dp / 2
      canvas.drawRoundRect(x - dp, y - halfHeight, x + dp, y + halfHeight, dp, dp, paint)
    }

    private companion object {
      val heights = floatArrayOf(8f, 14f, 20f, 13f, 8f)
    }
  }
}
