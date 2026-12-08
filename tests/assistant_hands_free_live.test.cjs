const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const id = "11111111-1111-4111-8111-111111111111";
function fixture(t, prepare) {
  let listener,
    stops = 0,
    claims = 0,
    starts = 0,
    readies = 0;
  const received = [],
    completed = [];
  let onAppState;
  const appState = {
    currentState: "active",
    addEventListener(_name, fn) {
      onAppState = fn;
      return { remove() {} };
    },
  };
  const context = {
    expiresAt: Date.now() + 600000,
    check: async (signal) => {
      if (signal.aborted) throw Error("cancelled");
    },
  };
  let scope = "22222222-2222-4222-8222-222222222222",
    scopeCount = 0;
  const native = {
    newLiveWakeId: () => {
      scopeCount++;
      scope = "22222222-2222-4222-8222-" + (222222222221 + scopeCount);
      return scope;
    },
    addListener(name, callback) {
      listener = callback;
      return { remove() {} };
    },
    async armLiveWake(owner, chat, expiry, consent, sessionId) {
      assert.equal(owner, "alice");
      assert.equal(consent, true);
      assert.equal(sessionId, scope);
      starts++;
    },
    async stopLiveWake(owner) {
      assert.equal(owner, "alice");
      stops++;
    },
    async claimLiveWake() {
      claims++;
      return true;
    },
    async readyLiveWake() {
      readies++;
    },
    async completeLiveWake(owner, value, success) {
      completed.push({ owner, id: value, success });
    },
  };
  const load = createTypeScriptLoader({
    "react-native": { Platform: { OS: "android" }, AppState: appState },
    "../../modules/assistant-wake": { assistantWake: () => native },
  });
  const manager = load(
    "mobile/src/services/assistant_hands_free_live.ts",
  ).createHandsFreeLive(
    "alice",
    {
      conversationContext: prepare ?? (async () => context),
    },
    (value) => received.push(value),
  );
  t.after(() => manager.dispose());
  return {
    manager,
    native,
    received,
    completed,
    context,
    appState,
    change: (value) => {
      appState.currentState = value;
      onAppState(value);
    },
    emit: (overrides = {}) =>
      listener({
        running: true,
        sessionId: scope,
        ownerUserId: "alice",
        chatSessionId: "chat",
        id,
        phase: "activating",
        message: "connecting",
        ...overrides,
      }),
    counts: () => ({ stops, claims, starts, readies }),
  };
}
test("wake uses prepared short-lived authority and delivers exactly one Live activation in background", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  assert.equal(f.received.length, 0);
  f.appState.currentState = "background";
  f.emit();
  f.emit();
  await tick();
  assert.equal(f.counts().claims, 1);
  const activation = f.received[0];
  assert.equal(activation.context, f.context);
  assert.equal(activation.chat, "chat");
  activation.controls.ready();
  activation.controls.ready();
  assert.equal(f.counts().readies, 1);
  await activation.controls.complete(true);
  await activation.controls.complete(true);
  assert.deepEqual(f.completed, [{ owner: "alice", id, success: true }]);
  assert.equal(f.manager.chat, "chat");
  assert.equal(f.received.at(-1), null);
});
test("setup cancellation never starts a late microphone service", async (t) => {
  let resolve;
  const f = fixture(
    t,
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const abort = new AbortController();
  const pending = f.manager.arm("chat", abort.signal);
  abort.abort();
  resolve(f.context);
  await assert.rejects(pending);
  assert.equal(f.counts().starts, 0);
  assert.equal(f.received.filter(Boolean).length, 0);
});
test("foreign owners cannot activate, and authority expiry disarms instead of renewing in background", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  f.emit({ ownerUserId: "bob" });
  await tick();
  assert.equal(f.counts().claims, 0);
  f.emit({ phase: "stopped", running: false });
  await tick();
  assert.equal(f.manager.chat, null);
  f.emit();
  await tick();
  assert.equal(f.counts().claims, 0);
});
test("stopping during an in-flight claim discards its late completion", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  let release;
  f.native.claimLiveWake = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  f.emit();
  await tick();
  f.manager.stop();
  release(true);
  await tick();
  assert.equal(f.received.filter(Boolean).length, 0);
  assert.deepEqual(f.completed, [{ owner: "alice", id, success: false }]);
});
test("missing or expired authority cannot arm Live", async (t) => {
  for (const expiry of [undefined, Date.now() - 1]) {
    const f = fixture(t);
    f.context.expiresAt = expiry;
    await assert.rejects(f.manager.arm("chat"));
    assert.equal(f.counts().starts, 0);
  }
});

test("wake Live rearming waits for the existing save-and-close operation, including repeated End", async (t) => {
  const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
  let control,
    resolveFinish,
    options,
    notify,
    finishes = 0;
  let snapshot = { phase: "idle", message: "", turns: [] };
  const completions = [];
  const signal = new AbortController();
  const ui = assistantUI(
    "android",
    {
      theme: {},
      controls: {},
      userId: "alice",
      chatSessionId: "chat",
      initialConsent: { background: true },
      wakeActivation: {
        id,
        owner: "alice",
        chat: "chat",
        context: {},
        signal: signal.signal,
        controls: {
          subscribe(callback) {
            control = callback;
            return () => {};
          },
          ready() {},
          update() {},
          async complete(success) {
            completions.push(success);
          },
        },
      },
      onClose() {},
    },
    "AssistantConversation",
    {
      conversationAudio: {
        createMobileConversationAudio: () => ({}),
        requestConversationMicrophone: () =>
          assert.fail("a wake handoff cannot prompt from background"),
      },
      conversationFactory(value) {
        options = value;
        return {
          getSnapshot: () => snapshot,
          subscribe(fn) {
            notify = fn;
            return () => {};
          },
          async start() {
            snapshot = { ...snapshot, phase: "listening" };
            notify();
          },
          finish() {
            finishes++;
            snapshot = { ...snapshot, phase: "idle" };
            notify();
            return new Promise((resolve) => {
              resolveFinish = resolve;
            });
          },
          whenClosed: async () => {},
          stop() {},
          dispose() {},
        };
      },
    },
  );
  t.after(() => ui.unmount());
  await ui.flush();
  assert.equal(options.chatSessionId, "chat");
  control({ phase: "ending" });
  options.onEndRequested();
  await ui.flush();
  assert.equal(finishes, 1);
  assert.deepEqual(completions, []);
  resolveFinish(true);
  await ui.flush();
  assert.deepEqual(completions, [true]);
});

test("late cancelled setup cannot disarm a newer successful session", async (t) => {
  let resolve,
    context,
    calls = 0;
  const f = fixture(t, async () =>
    ++calls === 1
      ? new Promise((done) => {
          resolve = done;
        })
      : context,
  );
  context = f.context;
  const old = f.manager.arm("old-chat");
  f.manager.stop();
  await f.manager.arm("chat");
  resolve(context);
  await assert.rejects(old);
  assert.equal(f.manager.chat, "chat");
  assert.equal(f.counts().starts, 1);
});
test("local foreground-service lifetime stays bounded even if server/device clocks differ", async (t) => {
  const f = fixture(t);
  f.context.expiresAt = Date.now() + 910000;
  let expiry;
  f.native.armLiveWake = async (_owner, _chat, value) => {
    expiry = value;
  };
  await f.manager.arm("chat");
  assert.ok(expiry <= Date.now() + 900000);
  assert.ok(expiry > Date.now() + 890000);
});

test("returning to the app reconciles a missed native stop without restarting voice", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  f.native.liveWakeState = () => ({
    running: false,
    phase: "stopped",
    message: "Service stopped",
  });
  f.change("background");
  f.change("active");
  await tick();
  assert.equal(f.manager.chat, null);
  assert.equal(f.received.filter(Boolean).length, 0);
});
test("transcript updates do not repeatedly post the same notification state", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  f.emit();
  await tick();
  let updates = 0;
  f.native.updateLiveWake = async () => {
    updates++;
  };
  const activation = f.received.find(Boolean);
  activation.controls.ready();
  activation.controls.update({ phase: "responding", message: "", turns: [] });
  activation.controls.update({
    phase: "responding",
    message: "",
    turns: [{ role: "assistant", text: "next chunk" }],
  });
  assert.equal(updates, 1);
  await activation.controls.complete(true);
  f.emit();
  await tick();
  assert.equal(f.counts().claims, 1);
});

test("a late native-start resolution cancels only its own session, never a newer one", async (t) => {
  const f = fixture(t);
  let release;
  const stopped = [];
  f.native.stopLiveWake = async (_owner, scope) => {
    stopped.push(scope);
  };
  f.native.armLiveWake = () =>
    new Promise((done) => {
      release = done;
    });
  const old = f.manager.arm("old-chat");
  await tick();
  f.manager.stop();
  f.native.armLiveWake = async () => {};
  await f.manager.arm("chat");
  release();
  await old;
  assert.equal(f.manager.chat, "chat");
  assert.ok(stopped.length >= 1);
  assert.ok(
    stopped.every((value) => value === "22222222-2222-4222-8222-222222222222"),
  );
});

test("prepared conversation-only access keeps local wake beyond the old management ceiling and resolves its last chat at detection", async (t) => {
  const f = fixture(t);
  let expiry,
    resolves = 0;
  f.context.expiresAt = Date.now() + 86400000;
  f.native.armLiveWake = async (_owner, _chat, value) => {
    expiry = value;
  };
  await f.manager.arm("chat", undefined, {
    context: f.context,
    resolveChat: async (chat) => {
      resolves++;
      assert.equal(chat, "chat");
      return "recovered-chat";
    },
  });
  assert.equal(resolves, 0);
  assert.equal(expiry, f.context.expiresAt);
  f.emit();
  await tick();
  assert.equal(resolves, 1);
  assert.equal(f.received.find(Boolean).chat, "recovered-chat");
  assert.equal(f.manager.chat, "recovered-chat");
});

test("Stop during chat recovery cannot claim a microphone or deliver a late activation", async (t) => {
  const f = fixture(t);
  let release;
  await f.manager.arm("chat", undefined, {
    context: f.context,
    resolveChat: () =>
      new Promise((done) => {
        release = done;
      }),
  });
  f.emit();
  await tick();
  f.manager.stop();
  release("late-chat");
  await tick();
  assert.equal(f.counts().claims, 0);
  assert.equal(f.received.filter(Boolean).length, 0);
});

test("cancellation during authority validation cannot overwrite a newer armed chat", async (t) => {
  const f = fixture(t);
  let release;
  f.context.check = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const old = f.manager.arm("old-chat");
  await tick();
  f.manager.stop();
  f.context.check = async () => {};
  await f.manager.arm("chat");
  release();
  await assert.rejects(old);
  assert.equal(f.manager.chat, "chat");
  assert.equal(f.counts().starts, 1);
});

test("late notification failure from an old activation cannot stop a newer armed session", async (t) => {
  const f = fixture(t);
  await f.manager.arm("chat");
  f.emit();
  await tick();
  let rejectReady;
  f.native.readyLiveWake = () =>
    new Promise((_resolve, reject) => {
      rejectReady = reject;
    });
  f.received.find(Boolean).controls.ready();
  f.manager.stop();
  await f.manager.arm("new-chat");
  rejectReady(Error("old service stopped"));
  await tick();
  assert.equal(f.manager.chat, "new-chat");
});
