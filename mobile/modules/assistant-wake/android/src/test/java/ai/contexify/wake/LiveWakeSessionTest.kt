package ai.contexify.wake

import org.junit.Assert.*
import org.junit.Test

class LiveWakeSessionTest {
  @Test fun activationIsSingleUseAndBoundToOwner() {
    val session = LiveWakeSession("alice", "chat", 100000)
    val id = requireNotNull(session.detect(0))
    assertNull(session.detect(1))
    assertFalse(session.claim("bob", id, 1))
    assertFalse(session.claim("alice", "stale", 1))
    assertTrue(session.claim("alice", id, 1))
    assertFalse(session.claim("alice", id, 2))
    assertTrue(session.ready("alice", id, 2))
    assertNull(session.detect(3))
  }
  @Test fun cleanupAndCooldownPrecedeFreshActivation() {
    val session = LiveWakeSession("alice", "chat", 100000)
    val id = requireNotNull(session.detect(0))
    assertTrue(session.claim("alice", id, 1))
    assertTrue(session.ending("alice", id))
    assertFalse(session.allowsCapture("alice", id, 2))
    assertNull(session.detect(3))
    assertTrue(session.complete("alice", id, 4, true))
    assertNull(session.detect(2003))
    val next = requireNotNull(session.detect(2004))
    assertNotEquals(id, next)
    assertFalse(session.claim("alice", id, 2005))
  }
  @Test fun expiryStopAndFailureNeverRearm() {
    for (reason in listOf("expiry", "stop", "failure")) {
      val session = LiveWakeSession("alice", "chat", 100)
      val id = requireNotNull(session.detect(0))
      session.claim("alice", id, 1)
      if (reason == "stop") session.stop()
      assertFalse(session.complete("alice", id, if (reason == "expiry") 100 else 2, reason != "failure"))
      assertFalse(session.allowsCapture("alice", id, 101))
      assertNull(session.detect(2100))
    }
  }
  @Test fun wrongCompletionCannotResumeAnotherConversation() {
    val session = LiveWakeSession("alice", "chat", 10000)
    val id = requireNotNull(session.detect(0))
    assertFalse(session.complete("bob", id, 1, true))
    assertFalse(session.complete("alice", "stale", 1, true))
    assertEquals(LiveWakeSession.Phase.ACTIVATING, session.phase)
    assertFalse(session.allowsCapture("alice", id, 1))
  }
}
