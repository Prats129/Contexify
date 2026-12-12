package ai.contexify.security

import android.app.AlertDialog
import android.content.res.ColorStateList
import android.content.res.Configuration
import kotlin.math.roundToInt

/** Styles the existing native window without changing its buttons or listeners. */
internal fun AlertDialog.applyStudioApprovalStyle(destructive: Boolean = false) {
  val resources = context.resources
  val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
    Configuration.UI_MODE_NIGHT_YES
  val primary = if (dark) 0xffafcaff.toInt() else 0xff164daa.toInt()
  val danger = if (dark) 0xffffb2be.toInt() else 0xff923945.toInt()
  val target = (48 * resources.displayMetrics.density).roundToInt()
  listOf(AlertDialog.BUTTON_NEGATIVE, AlertDialog.BUTTON_POSITIVE).forEach { which ->
    val button = getButton(which) ?: return@forEach
    val disabledState = intArrayOf(-android.R.attr.state_enabled)
    val inactive = button.textColors.getColorForState(disabledState, button.currentTextColor)
    val active = if (destructive && which == AlertDialog.BUTTON_POSITIVE) danger else primary
    button.minimumHeight = maxOf(button.minimumHeight, target)
    button.minimumWidth = maxOf(button.minimumWidth, target)
    button.setTextColor(ColorStateList(arrayOf(disabledState, intArrayOf()), intArrayOf(inactive, active)))
  }
}
