import {
  decodeConversationPCM,
  encodeConversationPCM,
  type ConversationAudio,
} from "@contexify/assistant-core";

/** Native browser audio only. The RN audio package and its WASM build are not needed. */
export function createBrowserConversationAudio(): ConversationAudio {
  let epoch = 0;
  let context: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let capture: AudioWorkletNode | null = null;
  let input: MediaStreamAudioSourceNode | null = null;
  let nextTime = 0;
  const playing = new Set<AudioBufferSourceNode>();
  let playbackIdle = () => {};
  function flush() {
    for (const node of playing) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        /* A failed start may leave an unscheduled node. */
      }
      node.disconnect();
    }
    playing.clear();
    nextTime = context?.currentTime ?? 0;
  }
  return {
    async prepare() {
      const version = ++epoch;
      if (
        !window.isSecureContext ||
        !navigator.mediaDevices?.getUserMedia ||
        !window.AudioWorkletNode
      )
        throw Error(
          "Live voice requires a secure browser with microphone support.",
        );
      context = new AudioContext({
        sampleRate: 16000,
        latencyHint: "interactive",
      });
      // Called directly from the user's Start gesture, before networking awaits.
      await context.resume();
      if (version !== epoch) return;
      const selected = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (version !== epoch) {
        selected.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = selected;
      if (context.sampleRate !== 16000)
        throw Error("The browser did not provide the required capture rate.");
      await context.audioWorklet.addModule(
        new URL("../audio/conversation-worklet.js?no-inline", import.meta.url),
      );
    },
    async start(onPCM, onError, onPlaybackIdle) {
      playbackIdle = onPlaybackIdle;
      if (
        !context ||
        !stream ||
        document.visibilityState !== "visible" ||
        !document.hasFocus()
      )
        throw Error("Foreground microphone permission required.");
      context.onstatechange = () => {
        if (context?.state === "suspended") onError();
      };
      stream.getTracks().forEach((track) => {
        track.onended = onError;
      });
      capture = new AudioWorkletNode(context, "contexify-conversation-capture");
      capture.onprocessorerror = onError;
      capture.port.onmessage = ({ data }) => {
        if (document.visibilityState !== "visible" || !document.hasFocus()) {
          onError();
          return;
        }
        if (!(data instanceof ArrayBuffer) || data.byteLength !== 6400) {
          onError();
          return;
        }
        onPCM(encodeConversationPCM(new Float32Array(data)));
      };
      input = context.createMediaStreamSource(stream);
      input.connect(capture);
      // The worklet's output is silent; input is never monitored to the speaker.
      capture.connect(context.destination);
    },
    play(pcm) {
      if (!context || context.state !== "running")
        throw Error("Audio playback is unavailable.");
      const samples = decodeConversationPCM(pcm);
      const startAt = Math.max(nextTime, context.currentTime);
      if (startAt - context.currentTime + samples.length / 24000 > 30)
        throw Error("Playback exceeded its buffer limit.");
      const buffer = context.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(new Float32Array(samples), 0);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.onended = () => {
        playing.delete(node);
        node.disconnect();
        if (!playing.size) playbackIdle();
      };
      playing.add(node);
      node.start(startAt);
      nextTime = startAt + buffer.duration;
    },
    flush,
    isPlaying: () => playing.size > 0,
    async pauseCapture(paused) {
      stream?.getAudioTracks().forEach((track) => {
        track.enabled = !paused;
      });
    },
    async close() {
      epoch++;
      stream?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      for (const release of [
        flush,
        () => capture?.port.close(),
        () => capture?.disconnect(),
        () => input?.disconnect(),
      ]) {
        try {
          release();
        } catch {
          /* Continue releasing independent browser audio resources. */
        }
      }
      const old = context;
      if (old) old.onstatechange = null;
      context = null;
      stream = null;
      capture = null;
      input = null;
      if (old && old.state !== "closed") await old.close();
    },
  };
}
