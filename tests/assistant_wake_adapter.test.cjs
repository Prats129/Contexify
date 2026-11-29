const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");

function fixture({
  platform = "android",
  keyword = "HELLO_WORLD",
  permission = true,
  failRelease = false,
} = {}) {
  const calls = [],
    state = { currentState: "active" };
  let recording = false,
    frames = 0;
  const native = {
    available: () => true,
    prepareModel: async () => "/private/bundled/model",
    start: async () => {
      recording = true;
      calls.push("start");
    },
    isRecording: () => recording && frames < 5,
    readSamples: async () => {
      frames++;
      return new Array(1600).fill(frames === 5 ? 0.5 : 0);
    },
    stop: async () => {
      recording = false;
      calls.push("stop");
    },
  };
  const engine = {
    KWS: {
      init: async () => ({ success: true }),
      resetStream: async () =>
        assert.fail(
          "The fresh recognition stream must not be reset during preparation",
        ),
      acceptWaveform: async (_, samples) => ({
        success: true,
        detected: samples[0] === 0.5,
        keyword,
      }),
      release: async () => {
        calls.push("release");
        return { released: !failRelease };
      },
    },
  };
  const load = createTypeScriptLoader({
    "react-native": {
      Platform: { OS: platform },
      AppState: state,
      PermissionsAndroid: {
        PERMISSIONS: { RECORD_AUDIO: "record_audio" },
        check: async () => permission,
      },
    },
    "../../modules/assistant-wake": { assistantWake: () => native },
    "@siteed/sherpa-onnx.rn": { __esModule: true, default: engine },
  });
  const module = load("mobile/src/services/assistant_wake.ts");
  return { ...module, native, engine, calls, state };
}

test("real mobile adapter releases capture and engine before reporting only the approved keyword", async () => {
  for (const keyword of ["HELLO_WORLD", "HEY_CONTEXIFY", "HEY_ASSISTANT"]) {
    const f = fixture({ keyword });
    const detected = await f
      .createMobileWakeAdapter()
      .listen(new AbortController().signal, () => f.calls.push("ready"));
    assert.equal(detected, keyword === "HELLO_WORLD");
    assert.deepEqual(f.calls, ["start", "ready", "stop", "release"]);
  }
});

test("the reviewed model keyword matches the shared phrase and excludes old wake aliases", () => {
  const { DEFAULT_WAKE_PHRASE, DEFAULT_WAKE_KEYWORD } =
    createTypeScriptLoader()("packages/assistant-core/src/wake.ts");
  const line = fs
    .readFileSync(
      path.join(__dirname, "../mobile/modules/assistant-wake/keywords.txt"),
      "utf8",
    )
    .trim();
  const [encoded, keyword] = line.split(" @");
  assert.equal(keyword, DEFAULT_WAKE_KEYWORD);
  assert.equal(
    encoded.replaceAll(" ", "").replaceAll("▁", " ").trim(),
    DEFAULT_WAKE_PHRASE.toUpperCase(),
  );
  assert.ok(!line.includes("HEY_CONTEXIFY") && !line.includes("HEY_ASSISTANT"));
});

test("listening-ready follows real audio input without artificial prefill or a live-stream reset", async () => {
  const f = fixture();
  const accept = f.engine.KWS.acceptWaveform;
  let samplesFed = 0,
    ready = 0;
  f.engine.KWS.acceptWaveform = async (rate, samples) => {
    assert.ok(
      f.calls.includes("start"),
      "No synthetic warm-up audio may precede native capture",
    );
    samplesFed += samples.length;
    return accept(rate, samples);
  };
  assert.equal(
    await f
      .createMobileWakeAdapter()
      .listen(new AbortController().signal, () => {
        ready++;
        assert.equal(samplesFed, 8000);
      }),
    true,
  );
  assert.equal(ready, 1);
});

test("cancelling live preparation never announces readiness or hands over the microphone", async () => {
  const f = fixture();
  const controller = new AbortController();
  let finish;
  f.native.readSamples = () =>
    new Promise((done) => {
      finish = done;
    });
  const running = f
    .createMobileWakeAdapter()
    .listen(controller.signal, () => assert.fail("Late readiness"));
  while (!finish) await new Promise((done) => setImmediate(done));
  controller.abort();
  finish(new Array(1600).fill(0.5));
  assert.equal(await running, false);
  assert.deepEqual(f.calls.slice(-2), ["stop", "release"]);
});

test("cleanup failure and missing microphone permission fail closed", async () => {
  for (const options of [{ failRelease: true }, { permission: false }]) {
    const f = fixture(options);
    await assert.rejects(
      f
        .createMobileWakeAdapter()
        .listen(new AbortController().signal, () => {}),
    );
    assert.ok(f.calls.includes("stop"));
    if (options.permission === false) assert.ok(!f.calls.includes("start"));
  }
});

test("canceled model loading cannot open a microphone, and unsupported platforms do not enable wake", async () => {
  const f = fixture();
  let finish;
  f.native.prepareModel = () =>
    new Promise((done) => {
      finish = done;
    });
  const controller = new AbortController();
  const running = f
    .createMobileWakeAdapter()
    .listen(controller.signal, () => assert.fail());
  while (!finish) await new Promise((done) => setImmediate(done));
  controller.abort();
  finish("/private/bundled/model");
  assert.equal(await running, false);
  assert.ok(!f.calls.includes("start"));
  for (const platform of ["ios", "web"])
    assert.equal(fixture({ platform }).mobileWakeAvailable(true), false);
});

test("queued audio is drained before a bounded recorder buffer loses speech", async (t) => {
  let elapsed = 0,
    recording = false,
    consumed = 0,
    dropped = 0,
    phraseSamples = 0;
  const samplesPerMs = 16;
  const capacity = 6400; // The app's 12800-byte minimum PCM16 recorder buffer.
  const phraseStart = 64000,
    phraseEnd = phraseStart + 16000;
  t.mock.method(global, "setTimeout", (callback, delay) => {
    elapsed += delay;
    queueMicrotask(callback);
    return { unref() {} };
  });
  const native = {
    available: () => true,
    prepareModel: async () => "/private/bundled/model",
    start: async () => {
      recording = true;
    },
    isRecording: () => recording && elapsed < 8000,
    readSamples: async () => {
      const produced = elapsed * samplesPerMs;
      const oldest = Math.max(consumed, produced - capacity);
      dropped += oldest - consumed;
      consumed = oldest;
      const count = Math.min(1600, produced - consumed);
      return Array.from({ length: count }, () => {
        const sample = consumed++;
        return sample >= phraseStart && sample < phraseEnd ? 0.5 : 0;
      });
    },
    stop: async () => {
      recording = false;
    },
  };
  const engine = {
    KWS: {
      init: async () => ({ success: true }),
      resetStream: async () => ({ success: true }),
      acceptWaveform: async (_, samples) => {
        let detected = false;
        if (recording) {
          for (const sample of samples) {
            phraseSamples = sample === 0.5 ? phraseSamples + 1 : 0;
            if (phraseSamples >= 16000) detected = true;
          }
          elapsed += 40; // Decode/bridge/UI work, independently of the polling delay.
        }
        return {
          success: true,
          detected,
          keyword: detected ? "HELLO_WORLD" : "",
        };
      },
      release: async () => ({ released: true }),
    },
  };
  const load = createTypeScriptLoader({
    "react-native": {
      Platform: { OS: "android" },
      AppState: { currentState: "active" },
      PermissionsAndroid: {
        PERMISSIONS: { RECORD_AUDIO: "record_audio" },
        check: async () => true,
      },
    },
    "../../modules/assistant-wake": { assistantWake: () => native },
    "@siteed/sherpa-onnx.rn": { __esModule: true, default: engine },
  });
  const { createMobileWakeAdapter } = load(
    "mobile/src/services/assistant_wake.ts",
  );
  const detected = await createMobileWakeAdapter().listen(
    new AbortController().signal,
    () => {},
  );
  assert.equal(
    detected,
    true,
    `Speech lost under decode load; dropped ${dropped} samples`,
  );
  assert.equal(dropped, 0);
  assert.equal(recording, false);
});

test("full-buffer draining still cancels before accepting a late keyword", async () => {
  const f = fixture();
  const controller = new AbortController();
  let reads = 0;
  f.native.readSamples = async () => new Array(1600).fill(0.2);
  f.engine.KWS.acceptWaveform = async (_, samples) => {
    if (samples[0] !== 0.2)
      return { success: true, detected: false, keyword: "" };
    reads++;
    if (reads === 2) controller.abort();
    return { success: true, detected: reads === 2, keyword: "HELLO_WORLD" };
  };
  assert.equal(
    await f.createMobileWakeAdapter().listen(controller.signal, () => {}),
    false,
  );
  assert.equal(reads, 2);
  assert.deepEqual(f.calls.slice(-2), ["stop", "release"]);
});

test("invalid PCM is rejected before it reaches Sherpa and cleanup still completes", async () => {
  for (const samples of [[NaN], [Infinity], [1.01], new Array(1601).fill(0)]) {
    const f = fixture();
    f.native.readSamples = async () => samples;
    await assert.rejects(
      f
        .createMobileWakeAdapter()
        .listen(new AbortController().signal, () => {}),
    );
    assert.deepEqual(f.calls.slice(-2), ["stop", "release"]);
  }
});
