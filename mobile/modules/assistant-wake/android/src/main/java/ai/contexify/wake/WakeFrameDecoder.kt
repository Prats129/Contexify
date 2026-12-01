package ai.contexify.wake

/** Inspect each decoded frame: a later frame must not hide an earlier match. */
internal fun drainWakeFrames(
  active: () -> Boolean,
  ready: () -> Boolean,
  decodeKeyword: () -> String,
  onFrame: () -> Unit,
): Boolean {
  var frames = 0
  while (active() && ready()) {
    check(++frames <= 128) { "Wake decoder made no bounded progress" }
    val keyword = decodeKeyword()
    onFrame()
    if (active() && keyword == "HELLO_WORLD") return true
  }
  return false
}
