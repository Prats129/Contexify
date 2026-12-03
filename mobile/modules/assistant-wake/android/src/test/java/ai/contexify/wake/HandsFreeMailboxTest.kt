package ai.contexify.wake

import org.junit.Assert.*
import org.junit.Test

class HandsFreeMailboxTest {
  @Test fun commandIsBoundToOwnerAndDeliveredOnce() {
    val mailbox = HandsFreeMailbox("alice")
    val command = requireNotNull(mailbox.offer("set volume to 40%", 100))
    assertNull(mailbox.take("bob", 101))
    assertEquals(command.id, mailbox.take("alice", 101)?.id)
    assertNull(mailbox.take("alice", 102))
    assertFalse(mailbox.complete("bob", command.id))
    assertFalse(mailbox.complete("alice", "old-command"))
    assertTrue(mailbox.complete("alice", command.id))
    assertNotNull(mailbox.offer("set volume to 50%", 103))
  }

  @Test fun pendingCommandCannotBeOverwrittenOrCompletedBeforeDelivery() {
    val mailbox = HandsFreeMailbox("alice")
    val command = requireNotNull(mailbox.offer("first", 0))
    assertNull(mailbox.offer("second", 1))
    assertFalse(mailbox.complete("alice", command.id))
    assertEquals("first", mailbox.take("alice", 2)?.text)
  }

  @Test fun expiredUnopenedCommandIsNeverDeliveredAndCanRearm() {
    val mailbox = HandsFreeMailbox("alice")
    mailbox.offer("first", 0)
    assertNull(mailbox.take("alice", 90000))
    assertTrue(mailbox.expire(90000))
    assertNotNull(mailbox.offer("new", 90001))
  }

  @Test fun openApprovalDoesNotRearmOnPendingExpiry() {
    val mailbox = HandsFreeMailbox("alice")
    mailbox.offer("first", 0)
    mailbox.take("alice", 1)
    assertFalse(mailbox.expire(90000))
    assertNull(mailbox.offer("second", 90001))
  }

  @Test fun stopDiscardsContentAndStaleCompletionCannotResume() {
    val mailbox = HandsFreeMailbox("alice")
    val command = requireNotNull(mailbox.offer("first", 0))
    mailbox.take("alice", 1)
    mailbox.clear()
    assertNull(mailbox.take("alice", 2))
    assertFalse(mailbox.complete("alice", command.id))
    assertFalse(mailbox.expire(90000))
  }

  @Test fun oversizedOrEmptySpeechCannotBecomeAPendingCommand() {
    val mailbox = HandsFreeMailbox("alice")
    assertNull(mailbox.offer(" ", 0))
    assertNull(mailbox.offer("x".repeat(501), 0))
  }
}
