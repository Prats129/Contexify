package ai.contexify.wake

import java.util.UUID

/** Main-thread, single-use handoff. Never persists speech or authorizes an action. */
internal class HandsFreeMailbox(val owner: String) {
  data class Command(val id: String, val text: String, val expiresAt: Long, var delivered: Boolean = false)
  private var pending: Command? = null

  fun offer(text: String, now: Long): Command? {
    if (pending != null || text.isBlank() || text.length > 500) return null
    return Command(UUID.randomUUID().toString(), text, now + 90000).also { pending = it }
  }

  fun take(user: String, now: Long): Command? {
    val command = pending ?: return null
    if (user != owner || command.delivered || now >= command.expiresAt) return null
    command.delivered = true
    return command
  }

  fun complete(user: String, id: String): Boolean {
    val command = pending ?: return false
    if (user != owner || command.id != id || !command.delivered) return false
    pending = null
    return true
  }

  fun expire(now: Long): Boolean {
    val command = pending ?: return false
    // An open approval flow stays paused until the foreground consumer releases it.
    if (command.delivered || now < command.expiresAt) return false
    pending = null
    return true
  }

  fun clear() { pending = null }
}
