import { AppState, PermissionsAndroid, Platform } from "react-native";
import {
  DEFAULT_WAKE_KEYWORD,
  WakePermissionRequired,
  type ForegroundWakeAdapter,
} from "@contexify/assistant-core";
import { assistantWake } from "../../modules/assistant-wake";

let sequence = 0;
let inferenceBusy = false;
const SAMPLES_PER_CHUNK = 1600;
const LIVE_PREPARATION_SAMPLES = 8000;

/** Lazy load: no Sherpa import/native lookup on web, iOS or disabled builds. */
export function mobileWakeAvailable(enabled: boolean): boolean {
  if (!enabled || Platform.OS !== "android") return false;
  try {
    return assistantWake()?.available() === true;
  } catch {
    return false;
  }
}

export function createMobileWakeAdapter(): ForegroundWakeAdapter {
  return {
    async listen(signal, onListening) {
      if (inferenceBusy || signal.aborted || AppState.currentState !== "active")
        throw new Error("Wake unavailable");
      const native = assistantWake();
      if (!native?.available()) throw new Error("Wake unavailable");
      inferenceBusy = true;
      const id = `wake-${++sequence}-${Date.now()}`;
      const stop = () => {
        void native.stop(id).catch(() => {});
      };
      signal.addEventListener("abort", stop, { once: true });
      let engine: (typeof import("@siteed/sherpa-onnx.rn"))["default"] | null =
        null;
      const current = () =>
        !signal.aborted && AppState.currentState === "active";
      try {
        // Permission must already have been granted through explicit OS setup.
        // A system permission dialog must not resurrect a canceled wake session.
        if (
          !(await PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ))
        )
          throw new WakePermissionRequired();
        if (!current()) return false;
        engine = (await import("@siteed/sherpa-onnx.rn")).default;
        const modelDir = await native.prepareModel();
        if (!current()) return false;
        const initialized = await engine.KWS.init({
          modelDir,
          modelType: "zipformer2",
          numThreads: 1,
          debug: false,
          modelFiles: {
            encoder: "encoder.onnx",
            decoder: "decoder.onnx",
            joiner: "joiner.onnx",
            tokens: "tokens.txt",
          },
          keywordsFile: "keywords.txt",
          keywordsScore: 1.5,
          keywordsThreshold: 0.25,
          maxActivePaths: 4,
          numTrailingBlanks: 2,
        });
        if (!initialized.success)
          throw new Error("Wake initialization unavailable");
        // Keep the newly initialized stream intact: resetting after artificial
        // silence retains feature history and can change subsequent detection.
        if (!current()) return false;
        await native.start(id);
        if (!current()) return false;
        let listening = false,
          preparationSamples = 0;
        while (current() && native.isRecording(id)) {
          const samples = await native.readSamples(id);
          if (!current()) return false;
          if (samples.length) {
            if (samples.length > SAMPLES_PER_CHUNK)
              throw new Error("Wake capture unavailable");
            for (const sample of samples) {
              if (!Number.isFinite(sample) || Math.abs(sample) > 1)
                throw new Error("Wake capture unavailable");
            }
            const result = await engine.KWS.acceptWaveform(16000, samples);
            if (!result.success) throw new Error("Wake inference unavailable");
            // Prepare with the first half-second of real microphone input.
            // No artificial samples or stream reset enter the live path.
            if (!listening) {
              preparationSamples += samples.length;
              if (preparationSamples >= LIVE_PREPARATION_SAMPLES && current()) {
                listening = true;
                onListening();
              }
            }
            if (
              listening &&
              current() &&
              result.detected &&
              result.keyword === DEFAULT_WAKE_KEYWORD
            )
              return true;
          }
          // A full read means audio is queued: drain it without an added pause.
          // Keep pacing when caught up so silence/partial reads do not busy-poll.
          if (samples.length < SAMPLES_PER_CHUNK)
            await new Promise((resolve) => setTimeout(resolve, 70));
        }
        return false;
      } finally {
        signal.removeEventListener("abort", stop);
        try {
          await native.stop(id);
        } finally {
          try {
            if (engine && !(await engine.KWS.release()).released)
              throw new Error("Wake cleanup unavailable");
          } finally {
            inferenceBusy = false;
          }
        }
      }
    },
  };
}
