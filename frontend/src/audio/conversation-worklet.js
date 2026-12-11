/* global AudioWorkletProcessor, registerProcessor */
// Mono capture in bounded 100 ms frames; never writes or retains a recording.
class ConversationCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(1600);
    this.offset = 0;
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples)
      for (let index = 0; index < samples.length; index++) {
        this.frame[this.offset++] = samples[index];
        if (this.offset === this.frame.length) {
          this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
          this.frame = new Float32Array(1600);
          this.offset = 0;
        }
      }
    return true;
  }
}
registerProcessor("contexify-conversation-capture", ConversationCapture);
