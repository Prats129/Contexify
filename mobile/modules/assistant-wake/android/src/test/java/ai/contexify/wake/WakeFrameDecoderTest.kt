package ai.contexify.wake

import org.junit.Assert.*
import org.junit.Test

class WakeFrameDecoderTest {
  @Test fun preservesMatchBeforeLaterEmptyFrames() {
    val outputs = listOf("", "HELLO_WORLD", "")
    var index = 0
    assertTrue(drainWakeFrames({ true }, { index < outputs.size }, { outputs[index++] }, {}))
    assertEquals(2, index)
  }

  @Test fun cancelledDecoderNeverStartsAnotherFrame() {
    var active = true
    var frames = 0
    assertFalse(drainWakeFrames({ active }, { true }, { frames++; active = false; "HELLO_WORLD" }, {}))
    assertEquals(1, frames)
  }

  @Test fun unreviewedKeywordDoesNotWake() {
    var ready = true
    assertFalse(drainWakeFrames({ true }, { ready }, { ready = false; "OTHER" }, {}))
  }

  @Test(expected = IllegalStateException::class) fun nonProgressingDecoderIsBounded() {
    drainWakeFrames({ true }, { true }, { "" }, {})
  }

  @Test fun microphoneOwnershipCannotBeReleasedByAnotherSession() {
    try {
      assertTrue(WakeCaptureLease.acquire("test-foreground"))
      assertFalse(WakeCaptureLease.acquire("test-background"))
      WakeCaptureLease.release("test-background")
      assertFalse(WakeCaptureLease.acquire("test-background"))
      WakeCaptureLease.release("test-foreground")
      assertTrue(WakeCaptureLease.acquire("test-background"))
    } finally {
      WakeCaptureLease.release("test-foreground")
      WakeCaptureLease.release("test-background")
    }
  }

  @Test fun separatelyConstructedEqualRequestIdReleasesItsLease() {
    val acquired = String(charArrayOf('f', 'o', 'r', 'e'))
    val reconstructed = String(charArrayOf('f', 'o', 'r', 'e'))
    assertNotSame(acquired, reconstructed)
    try {
      assertTrue(WakeCaptureLease.acquire(acquired))
      WakeCaptureLease.release(reconstructed)
      assertTrue(WakeCaptureLease.acquire("next-session"))
    } finally {
      WakeCaptureLease.release(acquired)
      WakeCaptureLease.release("next-session")
    }
  }
}
