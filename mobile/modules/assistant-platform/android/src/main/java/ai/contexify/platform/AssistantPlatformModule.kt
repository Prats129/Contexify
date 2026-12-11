package ai.contexify.platform

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.Telephony
import android.telecom.TelecomManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/** Local contact lookup, calls, and OS handoffs. This module makes no network requests. */
class AssistantPlatformModule : Module() {
  private data class Target(val component: ComponentName, val version: Long, val updated: Long, val signers: List<String>)
  private data class Request(val id: String, val promise: Promise, val picker: Boolean, val code: Int, val deadline: Long)
  private val handler = Handler(Looper.getMainLooper())
  private var request: Request? = null
  private var dialog: AlertDialog? = null
  private var timeout: Runnable? = null
  private var codes = 0x4c00
  private fun context(): Context = requireNotNull(appContext.reactContext)
  @Suppress("DEPRECATION")
  private fun enabled(): Boolean = context().packageName == "ai.contexify.app.assistantvolumetest" &&
    context().packageManager.getApplicationInfo(context().packageName, PackageManager.GET_META_DATA)
      .metaData?.getBoolean("ai.contexify.assistant.EXECUTION_ENABLED", false) == true
  private fun foreground(): Activity {
    check(enabled())
    val activity = requireNotNull(appContext.currentActivity)
    val keyguard = context().getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    check(!keyguard.isDeviceLocked && !activity.isFinishing && !activity.isDestroyed &&
      (activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true)
    return activity
  }

  private fun findVoiceContacts(name: String): Map<String, Any> {
    check(enabled())
    val ctx = context()
    check(ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED)
    val query = name.trim().lowercase(Locale.ROOT)
    require(query.isNotEmpty() && query.length <= 80)
    val uri = Phone.CONTENT_FILTER_URI.buildUpon().appendPath(name.trim())
      .appendQueryParameter(Phone.SEARCH_PHONE_NUMBER_KEY, "false").build()
    val columns = arrayOf(Phone.CONTACT_ID, Phone.DISPLAY_NAME, Phone.NORMALIZED_NUMBER, Phone.NUMBER, Phone.TYPE, Phone.LABEL)
    val entries = linkedMapOf<Pair<Long, String>, Map<String, String>>()
    var scanned = 0
    var refine = false
    ctx.contentResolver.query(uri, columns, null, null, null)?.use { rows ->
      while (rows.moveToNext()) {
        if (++scanned > 100) {
          refine = true
          break
        }
        val display = rows.getString(1)?.trim() ?: continue
        val normalized = display.lowercase(Locale.ROOT)
        if (normalized != query && !normalized.startsWith("$query ")) continue
        val raw = rows.getString(3)?.trim() ?: ""
        val number = rows.getString(2) ?: raw.replace(Regex("[ ()-]"), "")
        if (!Regex("\\+?[0-9 ()-]+").matches(raw) || !Regex("\\+[1-9][0-9]{7,14}").matches(number)) {
          refine = true
          continue
        }
        val label = Phone.getTypeLabel(ctx.resources, rows.getInt(4), rows.getString(5)).toString()
        entries[rows.getLong(0) to number] = mapOf(
          "name" to display.take(80), "label" to label.take(24), "number" to number,
        )
        if (entries.size > 4) {
          refine = true
          break
        }
      }
    }
    return mapOf("entries" to if (refine) emptyList() else entries.values.toList(), "refine" to refine)
  }

  private fun resolveReviewedActivity(activity: Activity, intent: Intent, packageId: String): Intent? {
    val candidate = Intent(intent).setPackage(packageId)
    val handler = activity.packageManager.resolveActivity(candidate, PackageManager.MATCH_DEFAULT_ONLY)
      ?.activityInfo ?: return null
    if (handler.packageName != packageId || !handler.exported || !handler.enabled ||
      !handler.applicationInfo.enabled) return null
    return candidate.setClassName(packageId, handler.name)
  }

  private fun calendarEditor(activity: Activity, event: CalendarDraft.Event?): Intent? {
    val intent = Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
    val preferred = intent.resolveActivity(activity.packageManager)
    val options = listOf("com.google.android.calendar", "com.samsung.android.calendar", "com.android.calendar")
      .mapNotNull { packageId ->
        resolveReviewedActivity(activity, intent, packageId)?.apply {
          event?.let {
            putExtra(CalendarContract.Events.TITLE, it.title)
            putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, it.start)
            it.end?.let { end -> putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end) }
          }
        }
      }
    if (options.isEmpty()) return null
    options.firstOrNull { it.component == preferred }?.let { return it }
    if (options.size == 1) return options.single()
    return Intent.createChooser(options.first(), "Open in Calendar")
      .putExtra(Intent.EXTRA_INITIAL_INTENTS, options.drop(1).toTypedArray())
  }

  private fun resolveCalendarDraft(encoded: String): CalendarDraft.Event {
    require(encoded.toByteArray(Charsets.UTF_8).size <= 2048)
    val draft = JSONObject(encoded)
    require(draft.keys().asSequence().toSet() == setOf("title", "day", "time", "durationMinutes"))
    require(listOf("title", "day", "time").all { draft.get(it) is String })
    val duration = draft.get("durationMinutes")
    require(duration == JSONObject.NULL || duration is Int)
    return CalendarDraft(draft.getString("title"), draft.getString("day"), draft.getString("time"),
      duration as? Int).resolve(Instant.now(), ZoneId.systemDefault())
  }
  private fun intent(draft: CommunicationDraft) = if (draft.kind == "dial")
    Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", draft.number, null))
    else if (draft.kind == "whatsapp") Intent(Intent.ACTION_VIEW,
      Uri.Builder().scheme("https").authority("wa.me").appendPath(draft.number.drop(1))
        .appendQueryParameter("text", draft.body).build())
    else Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", draft.number, null)).putExtra("sms_body", draft.body)
  private fun decodeCommunicationDraft(encoded: String): CommunicationDraft {
    require(encoded.toByteArray(Charsets.UTF_8).size <= 8192)
    val json = JSONObject(encoded)
    require(json.keys().asSequence().toSet() == setOf("kind", "number", "body"))
    require(listOf("kind", "number", "body").all { json.get(it) is String })
    return CommunicationDraft(json.getString("kind"), json.getString("number"), json.getString("body"))
  }
  @Suppress("DEPRECATION")
  private fun target(draft: CommunicationDraft): Target {
    val manager = context().packageManager
    val packageId = if (draft.kind == "dial")
      (context().getSystemService(Context.TELECOM_SERVICE) as TelecomManager).defaultDialerPackage
      else if (draft.kind == "whatsapp") "com.whatsapp"
      else Telephony.Sms.getDefaultSmsPackage(context())
    check(!packageId.isNullOrEmpty())
    val component = requireNotNull(manager.resolveActivity(intent(draft).setPackage(packageId), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo)
    check(component.packageName == packageId && component.exported && component.enabled && component.applicationInfo.enabled)
    val info = manager.getPackageInfo(packageId, if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)
    val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
    val signers = requireNotNull(signatures).map { signature -> MessageDigest.getInstance("SHA-256")
      .digest(signature.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) } }.sorted()
    check(signers.isNotEmpty())
    return Target(ComponentName(packageId, component.name),
      if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong(), info.lastUpdateTime, signers)
  }
  private fun finish(result: Any, closePicker: Boolean = false) {
    val current = request ?: return
    request = null
    timeout?.let { handler.removeCallbacks(it) }; timeout = null
    dialog?.setOnDismissListener(null); dialog?.dismiss(); dialog = null
    if (closePicker && current.picker) {
      @Suppress("DEPRECATION")
      try { appContext.currentActivity?.finishActivity(current.code) } catch (_: RuntimeException) { /* The activity may already be gone. */ }
    }
    current.promise.resolve(result)
  }
  private fun cancel(id: String? = null) {
    val current = request ?: return
    if (id != null && current.id != id) return
    finish(if (current.picker) mapOf("outcome" to "outcome_unknown", "number" to null) else "outcome_unknown", true)
  }
  private fun begin(id: String, promise: Promise, picker: Boolean, expiresAt: Double? = null): Request {
    foreground()
    require(id.matches(Regex("communication-[0-9]+-[0-9]+")) && id.length <= 100)
    check(request == null)
    // Never reuse a picker request code in this process: ignore late activity results.
    check(codes < 0x7fff)
    val remaining = expiresAt?.let {
      require(it.isFinite())
      val left = it - System.currentTimeMillis().toDouble()
      require(left > 0 && left <= 185000)
      minOf(60000.0, left).toLong().coerceAtLeast(1)
    } ?: 60000L
    val current = Request(id, promise, picker, ++codes, SystemClock.elapsedRealtime() + remaining)
    request = current
    timeout = Runnable { if (request === current) cancel(current.id) }.also { handler.postDelayed(it, remaining) }
    return current
  }
  private fun selected(current: Request, uri: Uri, attempts: Int = 0) {
    if (request !== current || SystemClock.elapsedRealtime() >= current.deadline) return
    // onActivityResult may precede onResume. Never read/return private data while locked/backgrounded.
    if (runCatching { foreground() }.isFailure) {
      if (attempts < 10) handler.postDelayed({ selected(current, uri, attempts + 1) }, 100)
      else cancel(current.id)
      return
    }
    try {
      require(uri.scheme == "content" && uri.authority == ContactsContract.AUTHORITY &&
        context().contentResolver.getType(uri) == ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
      val number = context().contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null)?.use { cursor ->
        require(cursor.moveToFirst())
        cursor.getString(0)
      }
      require(number != null && number.length in 1..64 && number.matches(Regex("[+0-9 ()-]+")))
      finish(mapOf("outcome" to "selected", "number" to number))
    } catch (_: RuntimeException) { cancel(current.id) }
  }
  private fun open(id: String, encoded: String, promise: Promise, expiresAt: Double? = null) {
      try {
        val draft = decodeCommunicationDraft(encoded)
        val destination = target(draft)
        val current = begin(id, promise, false, expiresAt)
        dialog = AlertDialog.Builder(foreground()).setTitle(if (draft.kind == "dial") "Open phone request?" else "Open message composer?")
          .setMessage("Number: ${draft.number}\n" + (if (draft.kind != "dial") "\nMessage:\n${draft.body}\n" else "") +
            "\nApp: ${destination.component.packageName}\n\nReview again in the phone app and tap Call or Send yourself. Charges may apply. The phone app may retain this information; Contexify sign-out cannot remove it.")
          .setNegativeButton("Cancel") { _, _ -> if (request === current) finish("cancelled") }
          .setPositiveButton("Open") { _, _ ->
            if (request === current) {
              try {
                val activity = foreground()
                check(SystemClock.elapsedRealtime() < current.deadline && target(draft) == destination)
                activity.startActivity(intent(draft).setComponent(destination.component))
                finish("handoff_requested")
              } catch (_: RuntimeException) { finish("outcome_unknown") }
            }
          }.create().also { popup ->
            popup.setOnDismissListener { if (request === current) finish("cancelled") }
            popup.setCanceledOnTouchOutside(false)
            popup.show()
          }
      } catch (_: JSONException) {
        promise.reject("ERR_COMMUNICATION_INPUT", "Review the number and message.", null)
      } catch (_: RuntimeException) {
        if (request?.id == id) cancel(id)
        else promise.reject("ERR_COMMUNICATION_UNAVAILABLE", "Request unavailable. Review the number and default Phone or Messages app.", null)
      }
  }
  override fun definition() = ModuleDefinition {
    Name("AssistantPlatform")
    AsyncFunction("findVoiceContacts") { name: String -> findVoiceContacts(name) }
    AsyncFunction("dispatchVoiceCommunication") { encoded: String ->
      val activity = foreground()
      check(request == null)
      val draft = decodeCommunicationDraft(encoded)
      if (draft.kind == "dial") {
        check(activity.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED)
        val telecom = activity.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
        telecom.placeCall(Uri.fromParts("tel", draft.number, null), Bundle())
      } else {
        activity.startActivity(intent(draft).setComponent(target(draft).component))
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openAndroidAppScreen") { target: String, value: String ->
      check(request == null)
      val activity = foreground()
      val destination = try {
        AppScreenRequest.resolve(target, value)
      } catch (_: IllegalArgumentException) {
        return@AsyncFunction "invalid_destination"
      }
      val intent = resolveReviewedActivity(activity,
        Intent(Intent.ACTION_VIEW, Uri.parse(destination.uri)), destination.packageId)
        ?: return@AsyncFunction "unavailable"
      try {
        activity.startActivity(intent)
        "screen_requested"
      } catch (_: ActivityNotFoundException) {
        "unavailable"
      } catch (_: SecurityException) {
        "unavailable"
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openAndroidCalendarEditor") { encoded: String? ->
      check(Build.VERSION.SDK_INT >= 26 && request == null)
      val activity = foreground()
      val event = try {
        encoded?.let(::resolveCalendarDraft)
      } catch (_: IllegalArgumentException) {
        return@AsyncFunction "invalid_draft"
      } catch (_: DateTimeException) {
        return@AsyncFunction "invalid_draft"
      } catch (_: JSONException) {
        return@AsyncFunction "invalid_draft"
      }
      val intent = calendarEditor(activity, event) ?: return@AsyncFunction "unavailable"
      try {
        activity.startActivity(intent)
        "editor_requested"
      } catch (_: ActivityNotFoundException) {
        "unavailable"
      } catch (_: SecurityException) {
        "unavailable"
      }
    }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground { if (request?.picker != true) cancel() }
    OnActivityDestroys { cancel() }
    OnDestroy { handler.post { cancel() } }
    OnActivityResult { _, result ->
      val current = request
      if (current != null && current.picker && current.code == result.requestCode) {
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_CANCELED)
          finish(mapOf("outcome" to "cancelled", "number" to null))
        else if (result.resultCode == Activity.RESULT_OK && uri != null) selected(current, uri)
        else cancel(current.id)
      }
    }
    AsyncFunction("communicationSupport") { ->
      val active = runCatching { foreground() }.isSuccess
      fun can(kind: String) = active && runCatching { target(CommunicationDraft(kind, "+12025550123", if (kind == "dial") "" else "test")) }.isSuccess
      mapOf("picker" to (active && context().packageManager.resolveActivity(Intent(Intent.ACTION_PICK).setType(ContactsContract.CommonDataKinds.Phone.CONTENT_TYPE), PackageManager.MATCH_DEFAULT_ONLY) != null),
        "dial" to can("dial"), "sms" to can("sms"), "whatsapp" to can("whatsapp"))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("pickPhoneNumber") { id: String, promise: Promise ->
      try {
        val current = begin(id, promise, true)
        @Suppress("DEPRECATION")
        foreground().startActivityForResult(Intent(Intent.ACTION_PICK).setType(ContactsContract.CommonDataKinds.Phone.CONTENT_TYPE), current.code)
      } catch (_: RuntimeException) {
        if (request?.id == id) cancel(id)
        else promise.reject("ERR_CONTACT_PICKER", "Contact picker unavailable. Enter a number manually.", null)
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openCommunication") { id: String, encoded: String, promise: Promise ->
      open(id, encoded, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openPlannedCommunication") { id: String, encoded: String, expiresAt: Double, promise: Promise ->
      open(id, encoded, promise, expiresAt)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelCommunicationRequest") { id: String -> cancel(id) }.runOnQueue(Queues.MAIN)
  }
}
