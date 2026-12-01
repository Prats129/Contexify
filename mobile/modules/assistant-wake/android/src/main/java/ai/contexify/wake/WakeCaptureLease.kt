package ai.contexify.wake

import java.util.concurrent.atomic.AtomicReference

/** Serialize microphone owners across the existing foreground and service paths. */
internal object WakeCaptureLease {
  private val owner = AtomicReference<String?>(null)
  fun acquire(id: String): Boolean = owner.compareAndSet(null, id)
  fun release(id: String) {
    // AtomicReference CAS compares identity; reconstructed request IDs compare
    // by value first, then CAS the exact owner object to preserve concurrency.
    val current = owner.get()
    if (current == id) owner.compareAndSet(current, null)
  }
}
