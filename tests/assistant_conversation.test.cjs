const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const loadCore = createTypeScriptLoader();
const { PlanningError } = loadCore("packages/assistant-core/src/planning.ts");
const {
  createConversationSession,
  encodeConversationPCM,
  decodeConversationPCM,
  isPublicConversationUrl,
} = loadCore("packages/assistant-core/src/conversation.ts");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const { systemCommand, systemControlMessage } = loadCore(
  "packages/assistant-core/src/system-controls.ts",
);

test("local system commands accept exact targets and describe settings as a handoff", () => {
  assert.equal(systemCommand("Turn on the flashlight."), "flashlight_on");
  assert.equal(systemCommand("Turn the torch off!"), "flashlight_off");
  assert.equal(systemCommand("Open Wi-Fi settings"), "wifi_settings");
  assert.equal(systemCommand("Open Bluetooth settings"), "bluetooth_settings");
  assert.equal(
    systemCommand("Open Wi-Fi settings then turn Wi-Fi off"),
    undefined,
  );
  assert.match(
    systemControlMessage("wifi_settings", "handoff_requested"),
    /Change the setting in Android/,
  );
});

test("media requests target the current player without assuming playback changed", () => {
  for (const [text, target] of [
    ["Play music", "media_play"],
    ["Please pause playback", "media_pause"],
    ["Skip this track", "media_next"],
    ["Previous song", "media_previous"],
  ])
    assert.equal(systemCommand(text), target);
  for (const text of [
    "Play Spotify",
    "Play my playlist",
    "Pause the Assistant",
    "Pause music then skip this track",
  ])
    assert.equal(systemCommand(text), undefined);
  assert.equal(
    systemControlMessage("media_next", "handoff_requested"),
    "Next track sent to Android. Check your media player.",
  );
});

test("Live passes a structured settings target through the existing approval callback", async () => {
  const seen = [];
  const f = fixture({
    async action(action) {
      seen.push(action.target);
      return "handoff_requested";
    },
  });
  try {
    const ws = await f.ready();
    const id = "11111111-1111-4111-8111-111111111111";
    ws.emit({
      type: "action",
      id,
      expires_at: Date.now() / 1000 + 30,
      action: { capability_id: "system.control", target: "wifi_settings" },
    });
    await tick();
    assert.deepEqual(seen, ["wifi_settings"]);
    assert.deepEqual(JSON.parse(ws.sent.at(-1)), {
      type: "action_result",
      id,
      outcome: "handoff_requested",
    });
  } finally {
    f.session.dispose();
  }
});

function fixture(overrides = {}) {
  const sockets = [];
  let captured,
    audioError,
    checks = 0,
    closed = 0,
    flushed = 0;
  const played = [],
    pauses = [];
  let playbackIdle;
  const id = "12345678-1234-4234-8234-123456789abc";
  const context = {
    userId: "synthetic",
    deviceId: "device",
    socketUrl: "wss://api.fixture.invalid/api/v1/assistant/conversation/stream",
    async check() {
      checks++;
    },
    async request(path, body) {
      assert.equal(path, "/sessions");
      assert.equal(body.data_scope, "non_sensitive_live_audio");
      return {
        session_id: id,
        ticket: "a".repeat(43),
        expires_at: Date.now() / 1000 + 600,
        connect_before: Date.now() / 1000 + 30,
        protocol_version: 1,
      };
    },
  };
  class Socket {
    readyState = 1;
    bufferedAmount = 0;
    sent = [];
    onopen;
    onmessage;
    onclose;
    onerror;
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
    }
    emit(value) {
      this.onmessage?.({
        data: value instanceof ArrayBuffer ? value : JSON.stringify(value),
      });
    }
  }
  const session = createConversationSession({
    connect: async () => context,
    socket: () => {
      const ws = new Socket();
      sockets.push(ws);
      return ws;
    },
    audio: {
      async start(callback, error, idle) {
        captured = callback;
        audioError = error;
        playbackIdle = idle;
      },
      play(pcm) {
        played.push(pcm);
      },
      flush() {
        flushed++;
        played.length = 0;
      },
      isPlaying: () => played.length > 0,
      async pauseCapture(value) {
        pauses.push(value);
      },
      async close() {
        closed++;
      },
    },
    ...overrides,
  });
  async function ready() {
    await session.start(true);
    const ws = sockets.at(-1);
    ws.onopen();
    assert.deepEqual(JSON.parse(ws.sent[0]), {
      ticket: "a".repeat(43),
      ...(overrides.webSearch ? { web_search: true } : {}),
      ...(overrides.onEndRequested ? { voice_end: true } : {}),
    });
    ws.emit({
      type: "ready",
      protocol_version: 1,
      session_id: id,
      web_search: !!overrides.webSearch,
      ...(overrides.chatSessionId
        ? { chat_session_id: overrides.chatSessionId }
        : {}),
    });
    await tick();
    return ws;
  }
  return {
    session,
    sockets,
    context,
    ready,
    played,
    pauses,
    capture: (pcm) => captured(pcm),
    error: () => audioError(),
    playbackFinished() {
      played.length = 0;
      playbackIdle();
    },
    counters: () => ({ closed, flushed, checks }),
    id,
  };
}

test("no connection without explicit consent; PCM is little endian and clipped", async () => {
  const f = fixture();
  await f.session.start(false);
  assert.equal(f.sockets.length, 0);
  const pcm = encodeConversationPCM(Float32Array.of(-2, 0, 2));
  assert.equal(new DataView(pcm).getInt16(0, true), -32768);
  assert.equal(new DataView(pcm).getInt16(4, true), 32767);
  assert.equal(decodeConversationPCM(pcm)[1], 0);
  assert.throws(() => decodeConversationPCM(new ArrayBuffer(3)));
  f.session.dispose();
});

test("saved chat admission requires explicit history consent and matching ready identity", async () => {
  const f = fixture({ chatSessionId: "owned-chat" });
  const request = f.context.request;
  f.context.request = async (path, body) => {
    assert.equal(body.chat_session_id, "owned-chat");
    assert.equal(body.history_consent, true);
    return request(path, body);
  };
  await f.ready();
  f.session.dispose();
  const wrong = fixture({ chatSessionId: "owned-chat" });
  await wrong.session.start(true);
  wrong.sockets[0].onopen();
  wrong.sockets[0].emit({
    type: "ready",
    protocol_version: 1,
    session_id: wrong.id,
    chat_session_id: "another-chat",
  });
  assert.equal(wrong.session.getSnapshot().phase, "error");
  wrong.session.dispose();
});

for (const stage of ["bootstrap", "ticket"]) {
  test(`Live startup ${stage} authentication failure asks for sign-in and releases audio`, async () => {
    let attempts = 0;
    const reject = async () => {
      attempts++;
      throw new PlanningError(
        "private response body must not be displayed",
        401,
      );
    };
    const f = fixture(stage === "bootstrap" ? { connect: reject } : {});
    if (stage === "ticket") f.context.request = reject;
    try {
      await f.session.start(true);
      await tick();
      assert.equal(f.session.getSnapshot().phase, "error");
      assert.match(
        f.session.getSnapshot().message,
        /sign in again.*saved chat will remain/i,
      );
      assert.doesNotMatch(f.session.getSnapshot().message, /private response/);
      assert.equal(f.counters().closed, 1);
      assert.equal(f.sockets.length, 0);
      assert.equal(attempts, 1);
    } finally {
      f.session.dispose();
    }
  });
}

test("ending saved voice closes the microphone before waiting for server persistence", async () => {
  let updates = 0;
  const f = fixture({
    chatSessionId: "owned-chat",
    onHistoryChanged: () => updates++,
  });
  const ws = await f.ready();
  const before = ws.sent.length;
  const finished = f.session.finish();
  assert.equal(f.session.finish(), finished);
  f.capture(new ArrayBuffer(320));
  assert.equal(ws.sent.length, before + 1);
  assert.deepEqual(JSON.parse(ws.sent.at(-1)), { type: "stop" });
  ws.emit(new ArrayBuffer(320));
  assert.equal(f.played.length, 0);
  await tick();
  assert.equal(f.counters().closed, 1);
  ws.emit({ type: "history_changed", chat_session_id: "owned-chat" });
  ws.emit({ type: "saved", chat_session_id: "owned-chat" });
  ws.onclose();
  assert.equal(await finished, true);
  assert.equal(f.session.getSnapshot().phase, "idle");
  assert.match(f.session.getSnapshot().message, /Saved messages remain/);
  assert.equal(updates, 2);
  f.session.dispose();
});

test("saved transcript IDs restore logical order without merging adjacent turns", async () => {
  const f = fixture({ chatSessionId: "owned-chat" });
  const ws = await f.ready();
  ws.emit({
    type: "transcript",
    role: "assistant",
    text: "Four.",
    message_id: "00000000-0000-4000-8000-000000000002",
    created_at: "2026-12-05T00:00:00.000002",
  });
  ws.emit({
    type: "transcript",
    role: "user",
    text: "Two plus two?",
    message_id: "00000000-0000-4000-8000-000000000001",
    created_at: "2026-12-05T00:00:00.000001",
  });
  ws.emit({
    type: "transcript",
    role: "user",
    text: "And three?",
    message_id: "00000000-0000-4000-8000-000000000003",
    created_at: "2026-12-05T00:00:01.000001",
  });
  assert.deepEqual(
    f.session.getSnapshot().turns.map((turn) => turn.text),
    ["Two plus two?", "Four.", "And three?"],
  );
  f.session.dispose();
});

test("a closed connection without a saved acknowledgement does not claim successful saving", async () => {
  const f = fixture({ chatSessionId: "owned-chat" });
  const ws = await f.ready();
  const finished = f.session.finish();
  ws.onclose();
  assert.equal(await finished, false);
  assert.equal(f.session.getSnapshot().phase, "error");
  assert.match(
    f.session.getSnapshot().message,
    /saving could not be confirmed/,
  );
  f.session.dispose();
});

test("saved sources permit public web links and reject private/deep-link destinations", () => {
  assert.equal(isPublicConversationUrl("https://www.nasa.gov/"), true);
  for (const url of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://127.0.0.1/",
    "https://10.0.0.1/",
    "https://host.internal/",
    "https://user:pass@example.com/",
    "intent://app",
    "https://example.com:9000/",
  ]) {
    assert.equal(isPublicConversationUrl(url), false);
  }
});

for (const saved of [true, false]) {
  test(`web: Keyboard waits for saved-chat finalization (${saved ? "confirmed" : "unconfirmed"})`, async () => {
    const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
    let finish,
      options,
      closed = 0;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const ui = assistantUI(
      "web",
      {
        access: {},
        userId: "synthetic",
        chatSessionId: "owned-chat",
        onClose() {
          closed++;
        },
      },
      "AssistantConversation",
      {
        conversationAudio: { createBrowserConversationAudio: () => ({}) },
        conversationFactory(value) {
          options = value;
          return {
            getSnapshot: () => ({ phase: "listening", message: "", turns: [] }),
            subscribe: () => () => {},
            finish: () => pending,
            stop() {},
            dispose() {},
          };
        },
      },
    );
    try {
      assert.equal(options.chatSessionId, "owned-chat");
      assert.equal(options.action, undefined);
      ui.find("button", "End").props.onClick();
      await ui.flush();
      assert.equal(closed, 0);
      finish(saved);
      await ui.flush();
      assert.equal(closed, saved ? 1 : 0);
    } finally {
      ui.unmount();
    }
  });
}

test("web: leaving a saved voice page stops capture and returning refreshes history without restarting", () => {
  const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
  let stopped = 0,
    refreshed = 0,
    started = 0;
  const ui = assistantUI(
    "web",
    {
      access: {},
      userId: "synthetic",
      chatSessionId: "owned-chat",
      onHistoryChanged() {
        refreshed++;
      },
      onClose() {},
    },
    "AssistantConversation",
    {
      conversationAudio: { createBrowserConversationAudio: () => ({}) },
      conversationFactory() {
        return {
          getSnapshot: () => ({ phase: "listening", message: "", turns: [] }),
          subscribe: () => () => {},
          stop() {
            stopped++;
          },
          start() {
            started++;
          },
          dispose() {},
        };
      },
    },
  );
  try {
    ui.emit("pagehide");
    assert.equal(stopped, 1);
    ui.emit("visibilitychange");
    assert.equal(refreshed, 2);
    assert.equal(started, 0);
  } finally {
    ui.unmount();
  }
});

test("duplex capture and playback, follow-up turns, interruption flush, stop clears context", async () => {
  const f = fixture();
  const ws = await f.ready();
  f.capture(new ArrayBuffer(3200));
  assert.ok(ws.sent.at(-1) instanceof ArrayBuffer);
  ws.emit({ type: "transcript", role: "user", text: "Tell me a public story" });
  ws.emit({ type: "transcript", role: "assistant", text: "Once" });
  ws.emit(new ArrayBuffer(960));
  assert.equal(f.session.getSnapshot().phase, "responding");
  ws.emit({ type: "turn_complete" });
  assert.equal(f.session.getSnapshot().phase, "responding"); // Generation is not audible completion.
  f.playbackFinished();
  assert.equal(f.session.getSnapshot().phase, "listening");
  f.capture(new ArrayBuffer(3200)); // Input remains open while output plays.
  const before = f.counters().flushed;
  ws.emit({ type: "interrupted" });
  assert.ok(f.counters().flushed > before);
  assert.equal(f.session.getSnapshot().phase, "listening");
  ws.emit({ type: "transcript", role: "user", text: "Make it shorter" });
  assert.equal(f.session.getSnapshot().turns.length, 3);
  f.session.stop();
  await tick();
  assert.deepEqual(f.session.getSnapshot().turns, []);
  assert.equal(ws.readyState, 3);
  assert.equal(f.counters().closed, 1);
  f.session.dispose();
});

test("a local mode switch receives only a completed user turn", async () => {
  const received = [];
  const { ready, session } = fixture({
    onUserTurn: (text) => received.push(text),
  });
  const ws = await ready();
  ws.emit({ type: "transcript", role: "user", text: "Private " });
  ws.emit({ type: "transcript", role: "user", text: "command." });
  ws.emit({ type: "transcript", role: "assistant", text: "Okay." });
  assert.deepEqual(received, []);
  ws.emit({ type: "turn_complete" });
  ws.emit({ type: "turn_complete" });
  ws.emit({ type: "transcript", role: "user", text: "Private command" });
  ws.emit({ type: "interrupted" });
  ws.emit({ type: "turn_complete" });
  assert.deepEqual(received, ["Private command."]);
  session.dispose();
});

test("late replies and audio cannot cross stop/restart generations", async () => {
  const f = fixture();
  const old = await f.ready();
  const late = old.onmessage;
  f.session.stop();
  await f.ready();
  late({
    data: JSON.stringify({
      type: "transcript",
      role: "assistant",
      text: "stale",
    }),
  });
  assert.deepEqual(f.session.getSnapshot().turns, []);
  f.session.dispose();
});

test("validated model action uses approval port once; capture is paused; real receipt returned", async () => {
  let actions = 0,
    resolve;
  const f = fixture({
    action: async (action) => {
      actions++;
      assert.equal(action.percent, 40);
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  const ws = await f.ready();
  const event = {
    type: "action",
    id: f.id,
    expires_at: Date.now() / 1000 + 60,
    action: { capability_id: "media_volume.set", percent: 40 },
  };
  ws.emit(event);
  await tick();
  assert.equal(actions, 1);
  assert.equal(f.session.getSnapshot().phase, "approval");
  const count = ws.sent.length;
  f.capture(new ArrayBuffer(3200));
  assert.equal(ws.sent.length, count);
  resolve("cancelled");
  await tick();
  assert.deepEqual(JSON.parse(ws.sent.at(-1)), {
    type: "action_result",
    id: f.id,
    outcome: "cancelled",
  });
  assert.deepEqual(f.pauses, [true, false]);
  ws.emit(event);
  await tick();
  assert.equal(actions, 1);
  assert.equal(f.session.getSnapshot().phase, "error");
  f.session.dispose();
});

test("a hands-free action pauses capture while waiting for the app and stays in progress through interruption", async () => {
  let complete, apply;
  const f = fixture({
    actionPhase: () => "return_to_app",
    async action(_action, _id, _expiry, _signal, phase, beginApplying) {
      assert.equal(phase, "return_to_app");
      apply = beginApplying;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  });
  try {
    const ws = await f.ready();
    ws.emit({
      type: "action",
      id: f.id,
      expires_at: Date.now() / 1000 + 30,
      action: { capability_id: "media_volume.set", percent: 40 },
    });
    await tick();
    assert.equal(f.session.getSnapshot().phase, "return_to_app");
    ws.emit({ type: "interrupted" });
    assert.equal(f.session.getSnapshot().phase, "return_to_app");
    assert.deepEqual(f.pauses, [true]);
    apply();
    assert.equal(f.session.getSnapshot().phase, "acting");
    ws.emit({ type: "interrupted" });
    assert.equal(f.session.getSnapshot().phase, "acting");
    assert.deepEqual(f.pauses, [true]);
    complete("verified");
    await tick();
    assert.deepEqual(JSON.parse(ws.sent.at(-1)), {
      type: "action_result",
      id: f.id,
      outcome: "verified",
    });
    assert.deepEqual(f.pauses, [true, false]);
    assert.equal(f.session.getSnapshot().phase, "listening");
  } finally {
    f.session.dispose();
  }
});

test("stop cancels outstanding native approval and suppresses its late result", async () => {
  let signal, resolve;
  const f = fixture({
    action: async (_action, _id, _expiry, value) => {
      signal = value;
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  const ws = await f.ready();
  ws.emit({
    type: "action",
    id: f.id,
    expires_at: Date.now() / 1000 + 60,
    action: { capability_id: "brightness.set_app", percent: 30 },
  });
  await tick();
  const sent = ws.sent.length;
  f.session.stop();
  assert.equal(signal.aborted, true);
  resolve("outcome_unknown");
  await tick();
  assert.equal(ws.sent.length, sent);
  f.session.dispose();
});

test("invalid/out-of-range action, capture backpressure and quota errors fail closed", async () => {
  let actions = 0;
  const f = fixture({
    action: async () => {
      actions++;
      return "verified";
    },
  });
  let ws = await f.ready();
  ws.emit({
    type: "action",
    id: f.id,
    expires_at: Date.now() / 1000 + 60,
    action: { capability_id: "media_volume.set", percent: 90 },
  });
  assert.equal(actions, 0);
  assert.equal(f.session.getSnapshot().phase, "error");
  ws = await f.ready();
  ws.bufferedAmount = 64001;
  f.capture(new ArrayBuffer(3200));
  assert.equal(f.session.getSnapshot().phase, "error");
  ws = await f.ready();
  ws.emit({ type: "error", code: "quota_exhausted" });
  assert.match(f.session.getSnapshot().message, /no paid fallback/);
  assert.equal(f.sockets.length, 3); // No reconnect or model fallback.
  f.session.dispose();
});

test("view memory stays bounded across a long conversation", async () => {
  const f = fixture(),
    ws = await f.ready();
  for (let index = 0; index < 40; index++)
    ws.emit({
      type: "transcript",
      role: index % 2 ? "assistant" : "user",
      text: "x".repeat(4096),
    });
  assert.equal(f.session.getSnapshot().turns.length, 12);
  assert.ok(
    f.session.getSnapshot().turns.every((turn) => turn.text.length <= 4096),
  );
  f.session.dispose();
});

test("Stop releases partial recorder setup immediately and discards a late start", async () => {
  let finish,
    released = 0;
  const f = fixture({
    audio: {
      start: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      play() {},
      flush() {},
      isPlaying: () => false,
      async pauseCapture() {},
      async close() {
        released++;
      },
    },
  });
  await f.ready();
  f.session.stop();
  assert.equal(released, 1);
  finish();
  await tick();
  assert.equal(f.session.getSnapshot().phase, "idle");
  assert.deepEqual(f.session.getSnapshot().turns, []);
  f.session.dispose();
});

test("web-search consent negotiates sources in the same voice session and clears them on Stop", async () => {
  const f = fixture({ webSearch: true });
  const ws = await f.ready();
  try {
    const event = {
      type: "web_search",
      id: f.id,
      query: "public update",
      status: "searching",
      sources: [],
    };
    ws.emit(event);
    f.capture(new ArrayBuffer(3200));
    assert.equal(ws.sent.at(-1).byteLength, 3200);
    ws.emit({
      ...event,
      status: "complete",
      sources: [
        { title: "Primary source", url: "https://source.example/update" },
      ],
    });
    ws.emit({
      type: "transcript",
      role: "assistant",
      text: "Based on the search excerpt.",
    });
    ws.emit({ type: "turn_complete" });
    assert.equal(
      f.session.getSnapshot().searches[0].sources[0].title,
      "Primary source",
    );
    assert.equal(f.sockets.length, 1);
    assert.equal(f.session.getSnapshot().phase, "listening");
    f.session.stop();
    assert.deepEqual(f.session.getSnapshot().searches, []);
  } finally {
    f.session.dispose();
  }
});

test("interruption discards late search results; failed searches preserve ordinary conversation", async () => {
  const f = fixture({ webSearch: true });
  const ws = await f.ready();
  try {
    const event = {
      type: "web_search",
      id: f.id,
      query: "public update",
      status: "searching",
      sources: [],
    };
    ws.emit(event);
    ws.emit({ type: "interrupted" });
    ws.emit({
      ...event,
      status: "complete",
      sources: [{ title: "Late", url: "https://source.example/late" }],
    });
    assert.equal(f.session.getSnapshot().searches[0].status, "cancelled");
    assert.deepEqual(f.session.getSnapshot().searches[0].sources, []);
    const next = { ...event, id: "22345678-1234-4234-8234-123456789abc" };
    ws.emit(next);
    ws.emit({ ...next, status: "unavailable" });
    ws.emit({
      type: "transcript",
      role: "assistant",
      text: "I could not verify that online. What else would you like to discuss?",
    });
    assert.equal(f.session.getSnapshot().phase, "listening");
    assert.equal(f.sockets.length, 1);
  } finally {
    f.session.dispose();
  }
});

test("unnegotiated search and unsafe source links fail closed without opening a URL", async () => {
  for (const url of [
    "javascript:alert(1)",
    "https://localhost/private",
    "http://127.0.0.1",
    "https://user:pass@source.example",
    "https://192.168.1.1",
    "https://source.example:1234",
  ]) {
    const f = fixture({ webSearch: true });
    try {
      const ws = await f.ready();
      const event = {
        type: "web_search",
        id: f.id,
        query: "public",
        status: "searching",
        sources: [],
      };
      ws.emit(event);
      ws.emit({
        ...event,
        status: "complete",
        sources: [{ title: "Unsafe", url }],
      });
      assert.equal(f.session.getSnapshot().phase, "error", url);
      assert.deepEqual(f.session.getSnapshot().searches, []);
    } finally {
      f.session.dispose();
    }
  }
  const f = fixture();
  try {
    const ws = await f.ready();
    ws.emit({
      type: "web_search",
      id: f.id,
      query: "public",
      status: "searching",
      sources: [],
    });
    assert.equal(f.session.getSnapshot().phase, "error");
  } finally {
    f.session.dispose();
  }
});

test("search-enabled client refuses an older backend before microphone capture", async () => {
  const f = fixture({ webSearch: true });
  try {
    await f.session.start(true);
    const ws = f.sockets.at(-1);
    ws.onopen();
    ws.emit({ type: "ready", protocol_version: 1, session_id: f.id });
    assert.equal(f.session.getSnapshot().phase, "error");
    assert.match(
      f.session.getSnapshot().message,
      /backend needs the conversation search update/,
    );
    assert.equal(f.counters().closed, 1);
  } finally {
    f.session.dispose();
  }
});

for (const platform of ["android", "web"]) {
  test(
    platform +
      ": Live publishes source state to the unified chat without duplicating links in controls",
    () => {
      const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
      let options,
        stopped = 0;
      let published;
      const opened = [];
      const ui = assistantUI(
        platform,
        {
          userId: "synthetic",
          controls: {},
          access: {},
          theme: {},
          onClose() {},
          onStateChange(state) {
            published = state;
          },
        },
        "AssistantConversation",
        {
          conversationAudio: {
            createMobileConversationAudio: () => ({}),
            createBrowserConversationAudio: () => ({}),
          },
          linking: {
            async openURL(url) {
              opened.push(url);
            },
          },
          conversationFactory(value) {
            options = value;
            return {
              getSnapshot: () => ({
                phase: "listening",
                message: "",
                turns: [],
                searches: [
                  {
                    id: "synthetic",
                    query: "public update",
                    status: "complete",
                    sources: [
                      {
                        title: "Primary source",
                        url: "https://source.example/update",
                      },
                    ],
                  },
                ],
              }),
              subscribe: () => () => {},
              stop() {
                stopped++;
              },
              dispose() {},
            };
          },
        },
      );
      try {
        assert.equal(options.webSearch, true);
        assert.equal(
          published.searches[0].sources[0].url,
          "https://source.example/update",
        );
        assert.equal(ui.find("a"), undefined);
        assert.equal(ui.find("Modal"), undefined);
        assert.deepEqual(opened, []);
        assert.equal(stopped, 0);
      } finally {
        ui.unmount();
      }
    },
  );
}

test("Android Live action reaches the existing executor with a valid expiry and cancels on abort", async () => {
  const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
  let options,
    resolve,
    cancelled = 0;
  const executions = [];
  const controls = {
    conversationContext: async () => {},
    supportsPlan: (plan) => plan.expires_at > Date.now() / 1000,
    executePlan(userId, plan) {
      executions.push({ userId, plan });
      return new Promise((done) => {
        resolve = done;
      });
    },
    cancel() {
      cancelled++;
    },
  };
  const ui = assistantUI(
    "android",
    { userId: "synthetic", controls, theme: {}, onClose() {} },
    "AssistantConversation",
    {
      conversationAudio: { createMobileConversationAudio: () => ({}) },
      conversationFactory(value) {
        options = value;
        return {
          getSnapshot: () => ({ phase: "idle", message: "", turns: [] }),
          subscribe: () => () => {},
          stop() {},
          dispose() {},
        };
      },
    },
  );
  try {
    const expiry = Date.now() / 1000 + 60;
    const abort = new AbortController();
    const action = {
      capability_id: "media_volume.set",
      schema_version: 1,
      percent: 40,
    };
    const result = options.action(
      action,
      "12345678-1234-4234-8234-123456789abc",
      expiry,
      abort.signal,
    );
    assert.equal(executions.length, 1);
    assert.equal(executions[0].userId, "synthetic");
    assert.equal(executions[0].plan.expires_at, expiry);
    assert.deepEqual(executions[0].plan.steps[0].action, action);
    abort.abort();
    assert.equal(cancelled, 1);
    resolve({ steps: [{ state: "cancelled" }] });
    assert.equal(await result, "cancelled");
  } finally {
    ui.unmount();
  }
});

test("user mute gates PCM immediately and survives approval and interruption", async () => {
  let resolveAction;
  const f = fixture({
    action: () =>
      new Promise((resolve) => {
        resolveAction = resolve;
      }),
  });
  try {
    const ws = await f.ready();
    await f.session.setMuted(true);
    const before = ws.sent.length;
    f.capture(new ArrayBuffer(3200));
    assert.equal(ws.sent.length, before);
    ws.emit({
      type: "action",
      id: f.id,
      expires_at: Date.now() / 1000 + 60,
      action: { capability_id: "media_volume.set", percent: 40 },
    });
    await tick();
    resolveAction("cancelled");
    await tick();
    assert.equal(f.session.getSnapshot().muted, true);
    assert.equal(f.pauses.at(-1), true);
    ws.emit({ type: "interrupted" });
    assert.equal(f.session.getSnapshot().muted, true);
    await f.session.setMuted(false);
    f.capture(new ArrayBuffer(3200));
    assert.ok(ws.sent.at(-1) instanceof ArrayBuffer);
  } finally {
    f.session.dispose();
  }
});

test("unmuting during native approval cannot resume microphone transmission", async () => {
  let finish;
  const f = fixture({
    action: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  try {
    const ws = await f.ready();
    ws.emit({
      type: "action",
      id: f.id,
      expires_at: Date.now() / 1000 + 60,
      action: { capability_id: "media_volume.set", percent: 40 },
    });
    await tick();
    await f.session.setMuted(false);
    assert.equal(f.pauses.at(-1), true);
    const count = ws.sent.length;
    f.capture(new ArrayBuffer(3200));
    assert.equal(ws.sent.length, count);
    finish("cancelled");
    await tick();
    assert.equal(f.pauses.at(-1), false);
  } finally {
    f.session.dispose();
  }
});

test("a socket closing during End releases audio and reports unconfirmed saving", async () => {
  const f = fixture({ chatSessionId: "owned-chat" });
  try {
    const ws = await f.ready();
    ws.send = () => {
      throw Error("Socket closed");
    };
    assert.equal(await f.session.finish(), false);
    assert.match(
      f.session.getSnapshot().message,
      /saving could not be confirmed/,
    );
    assert.equal(f.session.getSnapshot().phase, "error");
  } finally {
    f.session.dispose();
  }
});

for (const platform of ["web", "android"])
  test(
    platform + ": late End acknowledgement cannot close a new voice owner",
    async () => {
      const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
      let resolveEnd,
        closed = 0;
      const pending = new Promise((resolve) => {
        resolveEnd = resolve;
      });
      const ui = assistantUI(
        platform,
        {
          access: {},
          controls: {},
          theme: {},
          userId: "synthetic",
          chatSessionId: "chat",
          onClose() {
            closed++;
          },
        },
        "AssistantConversation",
        {
          conversationAudio: {
            createBrowserConversationAudio: () => ({}),
            createMobileConversationAudio: () => ({}),
          },
          conversationFactory: () => ({
            getSnapshot: () => ({ phase: "listening", message: "", turns: [] }),
            subscribe: () => () => {},
            finish: () => pending,
            stop() {},
            dispose() {},
          }),
        },
      );
      const button = ui.find(
        platform === "web" ? "button" : "TouchableOpacity",
        "End",
      );
      (button.props.onClick ?? button.props.onPress)();
      ui.unmount();
      resolveEnd(true);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(closed, 0);
    },
  );

test("End still releases capture when Android has already removed its playback queue", async () => {
  let closed = 0;
  const f = fixture({
    chatSessionId: "owned-chat",
    audio: {
      start: async () => {},
      play() {},
      flush() {
        throw Error("Output already closed");
      },
      pauseCapture: async () => {},
      isPlaying: () => false,
      close: async () => {
        closed++;
      },
    },
  });
  try {
    const ws = await f.ready();
    const ending = f.session.finish();
    assert.ok(closed > 0);
    ws.emit({ type: "saved", chat_session_id: "owned-chat" });
    ws.onclose();
    assert.equal(await ending, true);
  } finally {
    f.session.dispose();
  }
});

test("voice termination is capability-negotiated and never treated as a device action", async () => {
  let ends = 0;
  const f = fixture({
    onEndRequested() {
      ends++;
    },
  });
  const ws = await f.ready();
  ws.emit({ type: "end_conversation" });
  ws.emit({ type: "end_conversation" });
  assert.equal(ends, 1);
  assert.equal(f.session.getSnapshot().phase, "listening");
  f.session.dispose();
  await f.session.whenClosed();
});
test("an unnegotiated voice-termination event fails closed", async () => {
  const f = fixture();
  const ws = await f.ready();
  ws.emit({ type: "end_conversation" });
  assert.equal(f.session.getSnapshot().phase, "error");
  f.session.dispose();
});
