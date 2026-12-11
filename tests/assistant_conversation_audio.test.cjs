const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const ts = require("../frontend/node_modules/typescript");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const tick = () => new Promise((resolve) => setImmediate(resolve));

function mobileFixture({
  deferNotice = false,
  autoFrame = true,
  deferPlaybackStart = false,
  failPlaybackStart = false,
  pendingRoute = false,
  wakeAllowed = false,
  selectedCategory = "Built-in Speaker",
  setAudioSessionActivity = async () => {},
} = {}) {
  const events = new Map(),
    notices = [],
    requests = [],
    recorders = [],
    contexts = [],
    routeRequests = [],
    rendered = [];
  let releaseNotice,
    releasePlayback,
    queueStarts = 0,
    route = pendingRoute ? null : { category: selectedCategory },
    active = 0;
  const appState = {
    currentState: "active",
    addEventListener(name, fn) {
      events.set(name, fn);
      return { remove: () => events.delete(name) };
    },
  };
  class AudioRecorder {
    constructor() {
      recorders.push(this);
    }
    onError() {}
    clearOnError() {}
    clearOnAudioReady() {}
    onAudioReady(_, callback) {
      this.frame = () =>
        callback({
          buffer: {
            sampleRate: 16000,
            numberOfChannels: 1,
            getChannelData: () => new Float32Array(1600),
          },
        });
      return { status: "success" };
    }
    async start() {
      active++;
      if (autoFrame) setImmediate(() => this.frame());
      return { status: "success" };
    }
    async stop() {
      active = 0;
    }
    async pause() {
      this.paused = true;
    }
    async resume() {
      this.paused = false;
    }
  }
  class AudioContext {
    state = "suspended";
    resumes = 0;
    constructor() {
      contexts.push(this);
    }
    async resume() {
      this.resumes++;
      if (deferPlaybackStart)
        await new Promise((resolve) => {
          releasePlayback = resolve;
        });
      if (failPlaybackStart) throw Error("Output startup failed");
      if (this.state !== "closed") this.state = "running";
    }
    createBuffer() {
      return {
        copyToChannel(samples) {
          this.samples = samples;
        },
      };
    }
    createBufferQueueSource() {
      const output = this;
      let started = false,
        id = 0;
      return {
        connect() {},
        start() {
          queueStarts++;
          started = true;
        },
        enqueueBuffer(buffer) {
          if (started && output.state === "running")
            rendered.push(buffer.samples);
          return String(++id);
        },
        stop() {},
        disconnect() {},
        clearBuffers() {},
      };
    }
    async close() {
      this.state = "closed";
    }
  }
  const notification = {
    addEventListener(name, callback) {
      events.set(name, callback);
      return { remove: () => events.delete(name) };
    },
    async show(value) {
      notices.push(["show", value]);
      if (deferNotice)
        await new Promise((resolve) => {
          releaseNotice = resolve;
        });
    },
    async hide() {
      notices.push(["hide"]);
    },
  };
  const load = createTypeScriptLoader({
    "react-native": {
      AppState: appState,
      Platform: { OS: "android", Version: 37 },
      PermissionsAndroid: {
        PERMISSIONS: { RECORD_AUDIO: "mic", POST_NOTIFICATIONS: "notice" },
        RESULTS: { GRANTED: "granted" },
        check: async () => true,
        request: async (name) => {
          requests.push(name);
          return "granted";
        },
      },
    },
    "../../modules/assistant-wake": {
      assistantWake: () => ({
        stopHandsFree: async () => {},
        stopBackgroundProbe: async () => {},
        liveWakeCaptureAllowed: () => wakeAllowed,
      }),
    },
    "react-native-audio-api": {
      AudioContext,
      AudioRecorder,
      RecordingNotificationManager: notification,
      AudioManager: {
        setSystemOptions() {},
        setAudioSessionActivity,
        getCommunicationDevice: async () => route,
        setCommunicationDevice: async (device) => {
          routeRequests.push(device);
        },
        observeAudioInterruptions() {},
        addSystemEventListener() {
          return { remove() {} };
        },
      },
    },
  });
  const exports = load("mobile/src/services/assistant_conversation_audio.ts");
  return {
    ...exports,
    events,
    notices,
    requests,
    recorders,
    contexts,
    routeRequests,
    rendered,
    queueStarts: () => queueStarts,
    selectSpeaker: () => {
      route = { category: "Built-in Speaker" };
    },
    releasePlayback: () => releasePlayback(),
    appState,
    active: () => active,
    releaseNotice: () => releaseNotice(),
  };
}

test("Android releases Live audio for a media command and never restores it after End", async () => {
  for (const endDuringCommand of [false, true]) {
    const activity = [];
    const f = mobileFixture({
      async setAudioSessionActivity(active) {
        activity.push(active);
      },
    });
    const audio = f.createMobileConversationAudio();
    await audio.start(
      () => {},
      () => {},
      () => {},
    );
    const result = await audio.withMediaPlayback(
      new AbortController().signal,
      async () => {
        assert.deepEqual(activity, [true, false]);
        if (endDuringCommand) await audio.close();
        return "handoff_requested";
      },
    );
    assert.equal(result, "handoff_requested");
    assert.deepEqual(activity, [true, false, !endDuringCommand]);
    if (!endDuringCommand) await audio.close();
  }
});

test("Android reports a failed Live audio restart after dispatch without retrying media", async () => {
  let activations = 0;
  let failures = 0;
  let dispatches = 0;
  const f = mobileFixture({
    async setAudioSessionActivity(active) {
      if (active && ++activations === 2) throw Error("Audio focus denied");
    },
  });
  const audio = f.createMobileConversationAudio();
  await audio.start(
    () => {},
    () => {
      failures++;
    },
    () => {},
  );
  await assert.rejects(
    audio.withMediaPlayback(new AbortController().signal, async () => {
      dispatches++;
      return "handoff_requested";
    }),
    /Audio focus denied/,
  );
  assert.equal(dispatches, 1);
  assert.equal(failures, 1);
  await audio.close();
});

test("Android background microphone and notification permissions are separately requested", async () => {
  const f = mobileFixture();
  assert.equal(await f.requestConversationMicrophone(false), true);
  assert.deepEqual(f.requests, ["mic"]);
  f.requests.length = 0;
  assert.equal(await f.requestConversationMicrophone(true), true);
  assert.deepEqual(f.requests, ["mic", "notice"]);
});

test("Android foreground voice shows no background notification; opted-in voice wires native controls and cleans up", async () => {
  const f = mobileFixture();
  const foreground = f.createMobileConversationAudio();
  await foreground.start(
    () => {},
    () => {},
    () => {},
  );
  assert.equal(f.notices.length, 0);
  await foreground.close();
  let muted,
    stopped = 0;
  const audio = f.createMobileConversationAudio({
    background: () => true,
    onMute: (value) => {
      muted = value;
    },
    onStop: () => {
      stopped++;
    },
  });
  await audio.start(
    () => {},
    () => {},
    () => {},
  );
  assert.equal(f.active(), 1);
  assert.equal(f.notices[0][1].showStopAction, true);
  assert.equal(f.notices[0][1].dismissible, true);
  f.events.get("recordingNotificationPause")();
  assert.equal(muted, true);
  f.events.get("recordingNotificationResume")();
  assert.equal(muted, false);
  f.events.get("recordingNotificationStop")();
  assert.equal(stopped, 1);
  f.appState.currentState = "background";
  await audio.pauseCapture(true);
  await audio.pauseCapture(false);
  assert.equal(f.recorders.at(-1).paused, false);
  await audio.close();
  assert.equal(f.active(), 0);
  assert.equal(f.events.size, 0);
  assert.equal(f.notices.at(-1)[0], "hide");
});

test("Android Stop drains an in-flight notification start without reopening microphone or leaving a notification", async () => {
  const f = mobileFixture({ deferNotice: true });
  const audio = f.createMobileConversationAudio({
    background: () => true,
    onMute() {},
    onStop() {},
  });
  const starting = audio.start(
    () => {},
    () => {},
    () => {},
  );
  await tick();
  assert.equal(f.notices.length, 1);
  const closing = audio.close();
  f.releaseNotice();
  await Promise.all([starting, closing]);
  assert.equal(f.active(), 0);
  assert.equal(f.events.size, 0);
  assert.equal(f.notices.at(-1)[0], "hide");
});

function browserFixture({ deferPermission = false } = {}) {
  let resolvePermission,
    contexts = 0,
    microphones = 0,
    stopped = 0,
    worklet;
  const track = {
    enabled: true,
    stop() {
      stopped++;
    },
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class AudioContext {
    state = "running";
    sampleRate = 16000;
    audioWorklet = { addModule: async () => {} };
    constructor() {
      contexts++;
    }
    async resume() {}
    async close() {
      this.state = "closed";
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
  }
  class AudioWorkletNode {
    port = { close() {} };
    constructor() {
      worklet = this;
    }
    connect() {}
    disconnect() {}
  }
  const navigator = {
    mediaDevices: {
      async getUserMedia() {
        microphones++;
        if (deferPermission)
          await new Promise((resolve) => {
            resolvePermission = resolve;
          });
        return stream;
      },
    },
  };
  const document = { visibilityState: "hidden", hasFocus: () => false };
  const source = fs
    .readFileSync(
      "frontend/src/services/assistant_conversation_audio.ts",
      "utf8",
    )
    .replaceAll(
      "import.meta.url",
      '"https://app.fixture.invalid/assets/module.js"',
    );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const module = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    "window",
    "navigator",
    "document",
    "AudioContext",
    "AudioWorkletNode",
    code,
  )(
    module,
    module.exports,
    () => createTypeScriptLoader()("packages/assistant-core/src/index.ts"),
    { isSecureContext: true, AudioWorkletNode },
    navigator,
    document,
    AudioContext,
    AudioWorkletNode,
  );
  return {
    audio: module.exports.createBrowserConversationAudio(),
    track,
    worklet: () => worklet,
    counts: () => ({ contexts, microphones, stopped }),
    release: () => resolvePermission(),
  };
}

test("Web audio preparation is reused and blur/hidden do not terminate healthy capture", async () => {
  const f = browserFixture();
  let packets = 0,
    errors = 0;
  await Promise.all([f.audio.prepare(), f.audio.prepare()]);
  assert.deepEqual(f.counts(), { contexts: 1, microphones: 1, stopped: 0 });
  await f.audio.start(
    () => {
      packets++;
    },
    () => {
      errors++;
    },
    () => {},
  );
  f.worklet().port.onmessage({ data: new ArrayBuffer(6400) });
  assert.equal(packets, 1);
  assert.equal(errors, 0);
  await f.audio.pauseCapture(true);
  assert.equal(f.track.enabled, false);
  await f.audio.pauseCapture(false);
  assert.equal(f.track.enabled, true);
  f.track.onended();
  assert.equal(errors, 1);
  await f.audio.close();
  assert.equal(f.counts().stopped, 1);
});

test("Web Stop during a permission prompt releases a late microphone grant", async () => {
  const f = browserFixture({ deferPermission: true });
  const starting = f.audio.prepare();
  await tick();
  await f.audio.close();
  f.release();
  await starting;
  assert.equal(f.counts().stopped, 1);
});

test("Android waits for the permission activity to resume and cancellation prevents a late start", async () => {
  for (const cancel of [false, true]) {
    const f = mobileFixture();
    const controller = new AbortController();
    let settled = false;
    const permission = f
      .requestConversationMicrophone(false, controller.signal)
      .then((result) => {
        settled = true;
        return result;
      });
    f.appState.currentState = "background";
    await tick();
    assert.equal(settled, false);
    if (cancel) controller.abort();
    else {
      f.appState.currentState = "active";
      f.events.get("change")("active");
    }
    assert.equal(await permission, !cancel);
    assert.equal(f.events.has("change"), false);
  }
});

test("Android readiness waits for real PCM callbacks; End cancels a cold start", async () => {
  for (const cancel of [false, true]) {
    const f = mobileFixture({ autoFrame: false });
    const audio = f.createMobileConversationAudio();
    let settled = false;
    const starting = audio
      .start(
        () => {},
        () => {},
        () => {},
      )
      .then(() => {
        settled = true;
      });
    await tick();
    assert.equal(f.active(), 1);
    assert.equal(settled, false);
    if (cancel) {
      const failure = assert.rejects(starting, /did not deliver audio/);
      await audio.close();
      await failure;
    } else {
      f.recorders.at(-1).frame();
      await starting;
      assert.equal(settled, true);
      await audio.close();
    }
    assert.equal(f.active(), 0);
  }
});

test("Android cold playback waits for output resume before accepting speech or claiming startup", async () => {
  const f = mobileFixture({ deferPlaybackStart: true });
  const audio = f.createMobileConversationAudio();
  const sent = [];
  let started = false;
  const starting = audio
    .start(
      (pcm) => sent.push(pcm),
      () => {},
      () => {},
    )
    .then(() => {
      started = true;
    });
  try {
    await tick();
    await tick();
    assert.equal(f.contexts[0].resumes, 1);
    assert.equal(started, false);
    f.recorders[0].frame();
    assert.equal(sent.length, 0);
    f.releasePlayback();
    await starting;
    f.recorders[0].frame();
    assert.equal(sent.length, 1);
    audio.play(new Int16Array([1000, -1000]).buffer);
    assert.equal(f.rendered.length, 1);
    assert.equal(f.contexts[0].state, "running");
  } finally {
    await audio.close();
  }
});

test("Android cold output failure rejects startup instead of silently recording without a voice", async () => {
  const f = mobileFixture({ failPlaybackStart: true });
  const audio = f.createMobileConversationAudio();
  const sent = [];
  try {
    await assert.rejects(
      audio.start(
        (pcm) => sent.push(pcm),
        () => {},
        () => {},
      ),
      /Output startup failed/,
    );
    assert.equal(sent.length, 0);
  } finally {
    await audio.close();
  }
  assert.equal(f.active(), 0);
  assert.equal(f.contexts[0].state, "closed");
});

test("Android verifies the selected speaker, rather than treating a requested route as ready", async () => {
  for (const cancel of [false, true]) {
    const f = mobileFixture({ pendingRoute: true });
    const audio = f.createMobileConversationAudio();
    let started = false;
    const starting = audio
      .start(
        () => {},
        () => {},
        () => {},
      )
      .then(() => {
        started = true;
      });
    try {
      await tick();
      await tick();
      assert.deepEqual(f.routeRequests, ["speaker"]);
      assert.equal(started, false);
      assert.equal(f.contexts[0].resumes, 0);
      if (cancel) await audio.close();
      else f.selectSpeaker();
      await starting;
      assert.equal(f.contexts[0].resumes, cancel ? 0 : 1);
    } finally {
      await audio.close();
    }
    assert.equal(f.active(), 0);
  }
});

test("End during cold output resume cannot start playback or transmit a late frame", async () => {
  const f = mobileFixture({ deferPlaybackStart: true });
  const audio = f.createMobileConversationAudio();
  const sent = [];
  const starting = audio.start(
    (pcm) => sent.push(pcm),
    () => {},
    () => {},
  );
  await tick();
  await tick();
  assert.equal(f.contexts[0].resumes, 1);
  await audio.close();
  f.releasePlayback();
  await starting;
  f.recorders[0].frame();
  assert.equal(f.queueStarts(), 0);
  assert.equal(sent.length, 0);
  assert.equal(f.active(), 0);
  assert.equal(f.contexts[0].state, "closed");
});

test("claimed wake activation can hand off in background without starting another notification service", async () => {
  const f = mobileFixture({ wakeAllowed: true });
  f.appState.currentState = "background";
  const audio = f.createMobileConversationAudio({
    background: () => true,
    onMute() {},
    onStop() {},
    wake: { owner: "alice", id: "activation" },
  });
  await audio.start(
    () => {},
    () => {},
    () => {},
  );
  assert.equal(f.active(), 1);
  assert.deepEqual(f.notices, []);
  assert.deepEqual(f.requests, []);
  await audio.close();
  assert.equal(f.active(), 0);
});
test("background audio cannot start without a current native wake claim", async () => {
  const f = mobileFixture();
  f.appState.currentState = "background";
  const audio = f.createMobileConversationAudio({
    background: () => true,
    onMute() {},
    onStop() {},
    wake: { owner: "alice", id: "stale" },
  });
  await assert.rejects(
    audio.start(
      () => {},
      () => {},
      () => {},
    ),
  );
  assert.equal(f.active(), 0);
  assert.deepEqual(f.notices, []);
  await audio.close();
});

test("an existing headset communication route is retained instead of forcing speaker output", async () => {
  const f = mobileFixture({ selectedCategory: "Bluetooth SCO" });
  const audio = f.createMobileConversationAudio();
  await audio.start(
    () => {},
    () => {},
    () => {},
  );
  assert.deepEqual(f.routeRequests, []);
  assert.equal(f.active(), 1);
  await audio.close();
});
