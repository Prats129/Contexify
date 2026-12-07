package ai.contexify.wake

import java.util.UUID

/** Main-thread mutations and synchronized bridge reads. No credentials, audio or transcripts. */
internal class LiveWakeSession(val owner: String, val chat: String, val expiresAt: Long, val sessionId: String = UUID.randomUUID().toString()) {
  enum class Phase { WAITING, ACTIVATING, LIVE, ENDING, STOPPED }
  @Volatile var phase = Phase.WAITING
    private set
  @Volatile var activation: String? = null
    private set
  private var claimed = false
  private var rearmAt = 0L

  init { require(owner.isNotBlank() && owner.length <= 128 && chat.isNotBlank() && chat.length <= 128) }
  @Synchronized fun valid(now: Long) = phase != Phase.STOPPED && now < expiresAt
  @Synchronized fun detect(now: Long): String? {
    if (!valid(now) || phase != Phase.WAITING || now < rearmAt) return null
    activation = UUID.randomUUID().toString()
    claimed = false
    phase = Phase.ACTIVATING
    return activation
  }
  @Synchronized fun claim(user: String, id: String, now: Long): Boolean {
    if (user != owner || id != activation || !valid(now) || phase != Phase.ACTIVATING || claimed) return false
    claimed = true
    return true
  }
  @Synchronized fun allowsCapture(user: String, id: String, now: Long) = user == owner && id == activation &&
    claimed && valid(now) && phase in listOf(Phase.ACTIVATING, Phase.LIVE)
  @Synchronized fun ready(user: String, id: String, now: Long): Boolean {
    if (!allowsCapture(user, id, now) || phase != Phase.ACTIVATING) return false
    phase = Phase.LIVE
    return true
  }
  @Synchronized fun ending(user: String, id: String): Boolean {
    if (user != owner || id != activation || phase !in listOf(Phase.ACTIVATING, Phase.LIVE)) return false
    phase = Phase.ENDING
    return true
  }
  @Synchronized fun complete(user: String, id: String, now: Long, successful: Boolean): Boolean {
    if (user != owner || id != activation || phase !in listOf(Phase.ACTIVATING, Phase.LIVE, Phase.ENDING)) return false
    if (!successful || !valid(now)) { stop(); return false }
    activation = null
    claimed = false
    rearmAt = now + 2000
    phase = Phase.WAITING
    return true
  }
  @Synchronized fun stop() { phase = Phase.STOPPED; claimed = false }
}
