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

export async function requestConversationMicrophone(
  background = false,
  signal?: AbortSignal,
): Promise<boolean> {
  if (
    Platform.OS !== "android" ||
    Number(Platform.Version) < 31 ||
    signal?.aborted ||
    AppState.currentState !== "active"
  )
    return false;
  const microphone =
    (await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    )) === PermissionsAndroid.RESULTS.GRANTED;
  if (!microphone || signal?.aborted) return false;
  if (
    background &&
    Number(Platform.Version) >= 33 &&
    (await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    )) !== PermissionsAndroid.RESULTS.GRANTED
  )
    return false;
  if (signal?.aborted) return false;
  // Android permission dialogs can resolve before React Native reports active.
  // Do not interpret that temporary inactive state as a user leaving voice.
  if (AppState.currentState === "active") return true;
  return new Promise<boolean>((resolve) => {
    const finish = (allowed: boolean) => {
      clearTimeout(timeout);
      subscription.remove();
      signal?.removeEventListener("abort", cancel);
      resolve(allowed);
    };
    const cancel = () => finish(false);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") finish(!signal?.aborted);
    });
    const timeout = setTimeout(cancel, 5000);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    else if (AppState.currentState === "active") finish(true);
  });
}

/** One duplex recorder. Background use is explicitly opted in; no files or automatic restart. */
export function createMobileConversationAudio(options?: {
  background(): boolean;
  onMute(muted: boolean): void;
  onStop(): void;
  wake?: { owner: string; id: string };
}): ConversationAudio & {
  withMediaPlayback<T>(
    signal: AbortSignal,
    dispatch: () => Promise<T>,
  ): Promise<T | "cancelled" | "unsupported">;
} {
  let epoch = 0;
  let recorder: AudioRecorder | null = null;
  let context: AudioContext | null = null;
  let queue: AudioBufferQueueSourceNode | null = null;
  let queuedFrames = 0;
  let audio: typeof import("react-native-audio-api") | null = null;
  let events: { remove(): void }[] = [];
  let notificationWork: Promise<void> = Promise.resolve();
  let mediaAudioTransition: Promise<void> = Promise.resolve();
  let onAudioFailure: (() => void) | undefined;
  let cancelReadiness: (() => void) | undefined;
  let playbackReady = false;
  const externalOutputs = new Set([
    "Wired Headset",
    "Wired Headphones",
    "Bluetooth SCO",
    "Bluetooth LE Headset",
    "USB Headset",
    "USB Device",
  ]);
  async function waitForOutput(
    module: typeof import("react-native-audio-api"),
    generation: number,
  ): Promise<boolean> {
    const deadline = Date.now() + 2000;
    let requested = false;
    while (generation === epoch) {
      const device = await module.AudioManager.getCommunicationDevice();
      if (generation !== epoch) return false;
      if (
        device?.category === "Built-in Speaker" ||
        (device && externalOutputs.has(device.category))
      )
        return true;
      if (Date.now() >= deadline)
        throw Error("Conversation speaker route unavailable.");
      if (!requested) {
        requested = true;
        await module.AudioManager.setCommunicationDevice("speaker");
        if (generation !== epoch) return false;
      }
      // Route selection is asynchronous on Android. Wait only during startup,
      // without raising volume or restarting a conversation to warm the device.
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          cancelReadiness = undefined;
          resolve();
        };
        const timer = setTimeout(done, 50);
        cancelReadiness = done;
      });
    }
    return false;
  }
  function showNotification(paused = false) {
    const generation = epoch;
    notificationWork = notificationWork
      .catch(() => {})
      .then(async () => {
        if (generation !== epoch || !audio) return;
        await audio.RecordingNotificationManager.show({
          title: "Contexify voice conversation",
          contentText: paused
            ? "Microphone paused. Tap to open Contexify."
            : "Microphone on. Tap to open Contexify; End stops voice.",
          paused,
          showStopAction: true,
          stopActionTitle: "End",
          pauseActionTitle: "Mute",
          resumeActionTitle: "Unmute",
          dismissible: true,
        });
      });
    return notificationWork;
  }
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
        (!options?.wake && AppState.currentState !== "active") ||
        (options?.wake &&
          assistantWake()?.liveWakeCaptureAllowed?.(
            options.wake.owner,
            options.wake.id,
          ) !== true) ||
        !(await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ))
      )
        throw Error("Foreground microphone permission required.");
      // A claimed wake activation keeps the already-started microphone service alive.
      // Ordinary Talk retains its existing explicit foreground lifecycle.
      if (!options?.wake) {
        await assistantWake()?.stopHandsFree?.();
        await assistantWake()?.stopBackgroundProbe?.();
      }
      if (generation !== epoch) return;
      const module = await import("react-native-audio-api");
      if (generation !== epoch) return;
      audio = module;
      onAudioFailure = onError;
      if (options?.background() && !options.wake) {
        events.push(
          module.RecordingNotificationManager.addEventListener(
            "recordingNotificationPause",
            () => options.onMute(true),
          ),
          module.RecordingNotificationManager.addEventListener(
            "recordingNotificationResume",
            () => options.onMute(false),
          ),
          module.RecordingNotificationManager.addEventListener(
            "recordingNotificationStop",
            () => options.onStop(),
          ),
        );
        await showNotification();
        if (generation !== epoch) {
          await module.RecordingNotificationManager.hide();
          return;
        }
      }
      const selectedOutput = await module.AudioManager.getCommunicationDevice();
      if (generation !== epoch) return;
      module.AudioManager.setSystemOptions({
        android: {
          mode: "inCommunication",
          communicationDevice:
            selectedOutput && externalOutputs.has(selectedOutput.category)
              ? "systemDefault"
              : "speaker",
        },
      });
      await module.AudioManager.setAudioSessionActivity(true);
      if (generation !== epoch) {
        await module.AudioManager.setAudioSessionActivity(false);
        return;
      }
      const output = new module.AudioContext({
        sampleRate: 24000,
        androidOutputProfile: "voiceCommunication",
      });
      context = output;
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
      recorder = new module.AudioRecorder({
        androidInputPreset: "voiceCommunication",
      });
      recorder.onError(onError);
      let receivedAudio = false;
      let firstFrame: (() => void) | undefined;
      const callbacks = recorder.onAudioReady(
        { sampleRate: 16000, bufferLength: 1600, channelCount: 1 },
        ({ buffer }) => {
          if (generation !== epoch) return;
          if (buffer.sampleRate !== 16000 || buffer.numberOfChannels !== 1) {
            onError();
            return;
          }
          const samples = buffer.getChannelData(0);
          if (samples.length) {
            receivedAudio = true;
            firstFrame?.();
          }
          if (!playbackReady) return;
          for (let index = 0; index < samples.length; index += 1600)
            onPCM(encodeConversationPCM(samples.subarray(index, index + 1600)));
        },
      );
      if (callbacks.status !== "success")
        throw Error("Audio callbacks unavailable.");
      module.AudioManager.observeAudioInterruptions(true);
      events.push(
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
      );
      const activeRecorder = recorder;
      const result = await activeRecorder.start();
      if (generation !== epoch) {
        await activeRecorder.stop();
        return;
      }
      if (
        options?.wake &&
        assistantWake()?.liveWakeCaptureAllowed?.(
          options.wake.owner,
          options.wake.id,
        ) !== true
      ) {
        await activeRecorder.stop();
        throw Error("Wake activation ended.");
      }
      if (result.status !== "success")
        throw Error("Conversation microphone unavailable.");
      // A successful native start is not proof callbacks are delivering audio.
      // Never show Listening while a first-time microphone setup is still cold.
      if (!receivedAudio)
        await new Promise<void>((resolve, reject) => {
          const settle = (failed: boolean) => {
            clearTimeout(timeout);
            firstFrame = undefined;
            cancelReadiness = undefined;
            if (failed) reject(Error("Microphone did not deliver audio."));
            else resolve();
          };
          const timeout = setTimeout(() => settle(true), 5000);
          firstFrame = () => settle(false);
          cancelReadiness = () => settle(true);
          if (generation !== epoch) settle(true);
        });
      if (!(await waitForOutput(module, generation))) return;
      // Source.start() can start the native driver implicitly but cannot report
      // asynchronous failure. Await the playback engine before accepting speech.
      await output.resume();
      if (generation !== epoch) return;
      if (output.state !== "running")
        throw Error("Conversation playback engine unavailable.");
      queue?.start();
      playbackReady = true;
    },
    play(pcm) {
      if (!context || !queue) throw Error("Conversation audio is closed.");
      if (playbackReady && context.state !== "running")
        throw Error("Conversation playback stopped.");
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
    async withMediaPlayback(signal, dispatch) {
      const generation = epoch;
      const manager = audio?.AudioManager;
      if (signal.aborted) return "cancelled";
      if (!manager || !playbackReady) return "unsupported";
      // Capture is already paused for the action. Release only our own voice
      // session so the native executor can still reject a real call.
      try {
        mediaAudioTransition = manager.setAudioSessionActivity(false);
        await mediaAudioTransition;
        if (signal.aborted || generation !== epoch) return "cancelled";
        return await dispatch();
      } finally {
        if (generation === epoch) {
          mediaAudioTransition = manager.setAudioSessionActivity(true);
          try {
            await mediaAudioTransition;
          } catch (error) {
            if (generation === epoch) onAudioFailure?.();
            throw error;
          }
        }
      }
    },
    async pauseCapture(paused) {
      if (!recorder) return;
      const generation = epoch;
      if (paused) await recorder.pause();
      else if (AppState.currentState === "active" || options?.background())
        await recorder.resume();
      if (generation === epoch && options?.background() && !options.wake)
        await showNotification(paused);
    },
    async close() {
      epoch++;
      playbackReady = false;
      onAudioFailure = undefined;
      cancelReadiness?.();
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
          try {
            await mediaAudioTransition.catch(() => {});
            await oldAudio?.AudioManager.setAudioSessionActivity(false);
          } finally {
            await notificationWork.catch(() => {});
            if (options?.background() && !options.wake)
              await oldAudio?.RecordingNotificationManager.hide();
          }
        }
      }
    },
  };
}
