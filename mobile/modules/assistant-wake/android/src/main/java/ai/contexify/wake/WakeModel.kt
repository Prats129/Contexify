package ai.contexify.wake

import android.content.Context
import android.util.AtomicFile
import java.io.File

/** The same compiled, verified assets for foreground and background inference. */
internal object WakeModel {
  @Synchronized fun prepare(context: Context): String {
    val directory = File(context.filesDir, "assistant-wake-model")
    check(directory.isDirectory || directory.mkdirs())
    for (name in listOf("encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt", "keywords.txt")) {
      val file = AtomicFile(File(directory, name))
      val output = file.startWrite()
      try {
        context.assets.open("assistant-wake/$name").use { it.copyTo(output) }
        file.finishWrite(output)
      } catch (error: java.io.IOException) {
        file.failWrite(output)
        throw error
      }
    }
    return directory.absolutePath
  }
}
