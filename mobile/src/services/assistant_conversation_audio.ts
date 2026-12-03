import { AppState, PermissionsAndroid, Platform } from "react-native";
import type {
  AudioContext,
  AudioRecorder,
  AudioBufferQueueSourceNode,
} from "react-native-audio-api";
import {
  decodeConversationPCM,
  encodeConversationPCM,
  type ConversationAudio,
} from "@contexify/assistant-core";
import { assistantWake } from "../../modules/assistant-wake";

export async function requestConversationMicrophone(): Promise<boolean> {
  if (
    Platform.OS !== "android" ||
    Number(Platform.Version) < 31 ||
    AppState.currentState !== "active"
  )
    return false;
  return (
    (await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    )) === PermissionsAndroid.RESULTS.GRANTED
  );
}

/** Foreground Android full duplex; no recording file, background service or auto-restart. */
export function createMobileConversationAudio(): ConversationAudio {
  let epoch = 0;
  let recorder: AudioRecorder | null = null;
  let context: AudioContext | null = null;
  let queue: AudioBufferQueueSourceNode | null = null;
  let queuedFrames = 0;
  let audio: typeof import("react-native-audio-api") | null = null;
  let events: { remove(): void }[] = [];
  const buffers = new Map<string, number>();
  const flush = () => {
    queue?.clearBuffers();
    buffers.clear();
    queuedFrames = 0;
  };
  return {
    async start(onPCM, onError, onPlaybackIdle) {
      const generation = ++epoch;
      if (
        Platform.OS !== "android" ||
        Number(Platform.Version) < 31 ||
        AppState.currentState !== "active" ||
        !(await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ))
      )
        throw Error("Foreground microphone permission required.");
      // Stop the local recorder before opening the duplex recorder; never auto-rearm it.
      await assistantWake()?.stopHandsFree?.();
      await assistantWake()?.stopBackgroundProbe?.();
      if (generation !== epoch) return;
      const module = await import("react-native-audio-api");
      if (generation !== epoch) return;
      audio = module;
      module.AudioManager.setSystemOptions({
        android: { mode: "inCommunication", communicationDevice: "speaker" },
      });
      await module.AudioManager.setAudioSessionActivity(true);
      if (generation !== epoch) {
        await module.AudioManager.setAudioSessionActivity(false);
        return;
      }
      context = new module.AudioContext({
        sampleRate: 24000,
        androidOutputProfile: "voiceCommunication",
      });
      context.onerror = onError;
      queue = context.createBufferQueueSource();
      queue.connect(context.destination);
      queue.onbufferended = ({ bufferId }) => {
        if (generation !== epoch) return;
        const count = buffers.get(bufferId) ?? 0;
        buffers.delete(bufferId);
        queuedFrames = Math.max(0, queuedFrames - count);
        if (queuedFrames === 0) onPlaybackIdle();
      };
      queue.start();
      recorder = new module.AudioRecorder({
        androidInputPreset: "voiceCommunication",
      });
      recorder.onError(onError);
      const callbacks = recorder.onAudioReady(
        { sampleRate: 16000, bufferLength: 1600, channelCount: 1 },
        ({ buffer }) => {
          if (generation !== epoch) return;
          if (buffer.sampleRate !== 16000 || buffer.numberOfChannels !== 1) {
            onError();
            return;
          }
          const samples = buffer.getChannelData(0);
          for (let index = 0; index < samples.length; index += 1600)
            onPCM(encodeConversationPCM(samples.subarray(index, index + 1600)));
        },
      );
      if (callbacks.status !== "success")
        throw Error("Audio callbacks unavailable.");
      module.AudioManager.observeAudioInterruptions(true);
      events = [
        module.AudioManager.addSystemEventListener(
          "interruption",
          ({ type }) => {
            if (type === "began") onError();
          },
        ),
        module.AudioManager.addSystemEventListener(
          "routeChange",
          ({ reason }) => {
            if (
              reason === "OldDeviceUnavailable" ||
              reason === "NoSuitableRouteForCategory"
            )
              onError();
          },
        ),
      ];
      const activeRecorder = recorder;
      const result = await activeRecorder.start();
      if (generation !== epoch) {
        await activeRecorder.stop();
        return;
      }
      if (result.status !== "success")
        throw Error("Conversation microphone unavailable.");
    },
    play(pcm) {
      if (!context || !queue) throw Error("Conversation audio is closed.");
      const samples = decodeConversationPCM(pcm);
      if (queuedFrames + samples.length > 24000 * 30)
        throw Error("Playback exceeded its buffer limit.");
      const buffer = context.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(new Float32Array(samples), 0);
      const id = queue.enqueueBuffer(buffer);
      buffers.set(id, samples.length);
      queuedFrames += samples.length;
    },
    flush,
    isPlaying: () => queuedFrames > 0,
    async pauseCapture(paused) {
      if (!recorder) return;
      if (paused) await recorder.pause();
      else if (AppState.currentState === "active") await recorder.resume();
    },
    async close() {
      epoch++;
      for (const event of events) {
        try {
          event.remove();
        } catch {
          /* Release the microphone even if a listener already ended. */
        }
      }
      events = [];
      const oldRecorder = recorder,
        oldContext = context,
        oldAudio = audio,
        oldQueue = queue;
      recorder = null;
      context = null;
      queue = null;
      audio = null;
      buffers.clear();
      queuedFrames = 0;
      for (const release of [
        () => {
          if (oldQueue) oldQueue.onbufferended = null;
        },
        () => oldQueue?.clearBuffers(),
        () => oldQueue?.stop(),
        () => oldQueue?.disconnect(),
        () => oldRecorder?.clearOnAudioReady(),
        () => oldRecorder?.clearOnError(),
        () => {
          if (oldContext) oldContext.onerror = null;
        },
        () => oldAudio?.AudioManager.observeAudioInterruptions(false),
      ]) {
        try {
          release();
        } catch {
          /* Continue releasing independent native resources. */
        }
      }
      try {
        await oldRecorder?.stop();
      } finally {
        try {
          if (oldContext?.state !== "closed") await oldContext?.close();
        } finally {
          await oldAudio?.AudioManager.setAudioSessionActivity(false);
        }
      }
    },
  };
}
