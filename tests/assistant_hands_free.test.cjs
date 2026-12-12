const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");

function settings(
  t,
  permissions,
  androidVersion,
  initialRunning = false,
  onStartLive,
) {
  let starts = 0,
    stops = 0;
  const native = {
    handsFreeStatus: () => ({
      available: true,
      running: initialRunning,
      message: "Not started",
    }),
    async startHandsFree(owner, consent) {
      assert.equal(owner, "alice");
      assert.equal(consent, true);
      starts++;
    },
    async stopHandsFree() {
      stops++;
    },
  };
  const ui = assistantUI(
    "android",
    { theme: {}, ownerUserId: "alice", onClose() {}, onStartLive },
    "HandsFreeMode",
    {
      nativeWake: { assistantWake: () => native },
      permissions,
      androidVersion,
    },
  );
  t.after(() => ui.unmount());
  const press = (label) => {
    const button =
      ui.find("TouchableOpacity", label) || ui.find("Pressable", label);
    assert.ok(button, label);
    if (!button.props.disabled) button.props.onPress();
    ui.render();
  };
  return {
    ui,
    native,
    press,
    get starts() {
      return starts;
    },
    get stops() {
      return stops;
    },
  };
}

test("hands-free needs explicit consent; closing settings and Home keep an established session on", async (t) => {
  const f = settings(t);
  f.press("Turn on");
  assert.equal(f.starts, 0);
  f.press("Allow ongoing");
  f.press("Turn on");
  await f.ui.flush();
  assert.equal(f.starts, 1);
  f.ui.emit("change", "background");
  assert.equal(f.stops, 0);
  f.ui.emit("change", "active");
  f.press("Close");
  f.ui.unmount();
  assert.equal(f.stops, 0);
});

test("explicit Stop clears consent and requires a new user start", async (t) => {
  const f = settings(t);
  f.press("Allow ongoing");
  f.press("Turn on");
  await f.ui.flush();
  f.press("Stop hands-free");
  await f.ui.flush();
  assert.equal(f.stops, 1);
  assert.equal(f.ui.find("TouchableOpacity", "Turn on").props.disabled, true);
});

test("reopening settings reflects the current native opt-in and never starts another session", (t) => {
  const f = settings(t, undefined, undefined, true);
  assert.equal(
    f.ui.find("Pressable", "Allow ongoing").props.accessibilityState.checked,
    true,
  );
  assert.equal(f.starts, 0);
  assert.equal(f.ui.find("TouchableOpacity", "Turn on").props.disabled, true);
});

for (const notification of [false, true])
  test(`${notification ? "notification" : "microphone"} permission setup never auto-starts`, async (t) => {
    let requests = 0;
    const f = settings(
      t,
      {
        PERMISSIONS: { RECORD_AUDIO: "mic", POST_NOTIFICATIONS: "notice" },
        check: async (permission) => notification && permission === "mic",
        request: async () => {
          requests++;
          return "granted";
        },
      },
      notification ? 33 : 31,
    );
    f.press("Allow ongoing");
    f.press("Turn on");
    await f.ui.flush();
    assert.equal(requests, 1);
    assert.equal(f.starts, 0);
    assert.equal(f.ui.find("TouchableOpacity", "Turn on").props.disabled, true);
  });

test("a pending native start completing after Close is stopped", async (t) => {
  const f = settings(t);
  let resolve;
  f.native.startHandsFree = () =>
    new Promise((done) => {
      resolve = done;
    });
  f.press("Allow ongoing");
  f.press("Turn on");
  await f.ui.flush();
  f.press("Close");
  resolve();
  await f.ui.flush();
  assert.ok(f.stops >= 1);
});

test("automatic voice uses one explicit Enable button without repeated consent checkboxes", async (t) => {
  let starts = 0;
  const f = settings(t, undefined, undefined, false, async () => {
    starts++;
  });
  assert.equal(f.ui.find("Pressable", "Allow ongoing"), undefined);
  assert.equal(f.ui.find("Pressable", "Allow Live audio"), undefined);
  f.press("Enable automatic voice");
  await f.ui.flush();
  assert.equal(starts, 1);
  assert.equal(f.starts, 0);
  assert.equal(f.stops, 0);
});

test("closing an unfinished Live setup aborts its scope without a global native Stop", async (t) => {
  let signal, release;
  const f = settings(t, undefined, undefined, false, (value) => {
    signal = value;
    return new Promise((done) => {
      release = done;
    });
  });
  f.press("Enable automatic voice");
  await f.ui.flush();
  assert.ok(signal && !signal.aborted);
  f.press("Close");
  assert.equal(signal.aborted, true);
  release();
  await f.ui.flush();
  f.ui.unmount();
  assert.equal(f.stops, 0);
  assert.equal(f.starts, 0);
});

function handoff(
  t,
  command = { id: "one", text: "set volume to 40%", ownerUserId: "alice" },
) {
  let change,
    running = true,
    takes = 0,
    stops = 0;
  const completed = [],
    received = [];
  const state = {
    currentState: "active",
    addEventListener: (_, fn) => {
      change = fn;
      return { remove() {} };
    },
  };
  const native = {
    handsFreeStatus: () => ({ running }),
    takeHandsFreeCommand: async () => {
      takes++;
      return command;
    },
    completeHandsFreeCommand: async (owner, id) => {
      completed.push({ owner, id });
    },
    stopHandsFree: async () => {
      stops++;
    },
  };
  const load = createTypeScriptLoader({
    "react-native": { Platform: { OS: "android" }, AppState: state },
    "../../modules/assistant-wake": { assistantWake: () => native },
  });
  const service = load("mobile/src/services/assistant_hands_free.ts");
  const subscription = service.subscribeHandsFreeCommands("alice", (command) =>
    received.push(command),
  );
  t.after(() => subscription.dispose());
  return {
    native,
    received,
    completed,
    subscription,
    get takes() {
      return takes;
    },
    get stops() {
      return stops;
    },
    set running(value) {
      running = value;
    },
    change(value) {
      state.currentState = value;
      change(value);
    },
  };
}
const flush = () => new Promise((done) => setImmediate(done));

test("foreground handoff is not redelivered while approval is open; Home releases the cancelled flow", async (t) => {
  const f = handoff(t);
  await flush();
  assert.equal(f.received.length, 1);
  f.subscription.closeCommand("older-command");
  assert.equal(
    f.completed.length,
    0,
    "a stale flow cannot complete a newer handoff",
  );
  f.change("active");
  await flush();
  assert.equal(f.takes, 1);
  f.change("background");
  assert.deepEqual(f.completed, [{ owner: "alice", id: "one" }]);
  assert.equal(f.received.at(-1), null);
});

test("a late take after foreground loss is completed without opening or executing", async (t) => {
  const f = handoff(t);
  f.change("background");
  await flush();
  assert.equal(f.received.filter(Boolean).length, 0);
  assert.equal(f.completed.length, 1);
});

test("an account mismatch stops capture and never imports text", async (t) => {
  const f = handoff(t, { id: "wrong", text: "private", ownerUserId: "bob" });
  await flush();
  assert.equal(f.received.length, 0);
  assert.equal(f.stops, 1);
});

test("notification Stop clears the imported command on the next active check", async (t) => {
  const f = handoff(t);
  await flush();
  f.running = false;
  f.change("active");
  await flush();
  assert.equal(f.received.at(-1), null);
});

test("sign-out/disposal stops native capture and prevents late delivery", async (t) => {
  const f = handoff(t);
  f.subscription.dispose();
  await flush();
  assert.equal(f.received.length, 0);
  assert.ok(f.stops >= 1);
});

test("a local hands-free command uses the existing exact-change executor once without AI consent", async (t) => {
  const old = process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
  process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = "true";
  t.after(() => {
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
    else process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = old;
  });
  const calls = [],
    completed = [];
  const command = {
    id: "one",
    text: "set volume to 40%",
    ownerUserId: "alice",
  };
  const ui = assistantUI("android", {
    theme: {},
    onClose() {},
    voiceAllowed: true,
    volumeUserId: "alice",
    handsFreeCommand: command,
    onHandsFreeCommandComplete: (id) => completed.push(id),
    volumeControls: {
      enableVolume: async () => {},
      cancel() {},
      async changeVolume(user, percent) {
        calls.push({ user, percent });
        return { outcome: "cancelled" };
      },
    },
  });
  t.after(() => ui.unmount());
  await ui.flush();
  assert.deepEqual(calls, [{ user: "alice", percent: 40 }]);
  ui.render({ handsFreeCommand: { ...command } });
  await ui.flush();
  assert.equal(calls.length, 1);
  assert.match(ui.text(), /Volume change cancelled/);
  assert.deepEqual(completed, ["one"]);
  ui.render({
    handsFreeCommand: { ...command, id: "two", text: "set volume to 50%" },
  });
  await ui.flush();
  assert.deepEqual(calls, [
    { user: "alice", percent: 40 },
    { user: "alice", percent: 50 },
  ]);
  assert.deepEqual(completed, ["one", "two"]);
});

test("ending the imported hands-free scope cancels an outstanding native request", async (t) => {
  const old = process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
  process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = "true";
  t.after(() => {
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
    else process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = old;
  });
  let finish,
    cancelled = 0;
  const ui = assistantUI("android", {
    theme: {},
    onClose() {},
    voiceAllowed: true,
    volumeUserId: "alice",
    handsFreeCommand: {
      id: "one",
      text: "set volume to 40%",
      ownerUserId: "alice",
    },
    volumeControls: {
      enableVolume: async () => {},
      cancel() {
        cancelled++;
      },
      changeVolume: () =>
        new Promise((done) => {
          finish = done;
        }),
    },
  });
  t.after(() => ui.unmount());
  await ui.flush();
  const before = cancelled;
  ui.render({ handsFreeCommand: null });
  await ui.flush();
  assert.ok(cancelled > before);
  finish({
    outcome: "verified",
    requested_percent: 40,
    observed_percent: 40,
    receipt_recorded: true,
  });
  await ui.flush();
  assert.doesNotMatch(ui.text(), /Media volume verified/);
});

test("a different account's hands-free command never reaches the executor", async (t) => {
  const ui = assistantUI("android", {
    theme: {},
    onClose() {},
    voiceAllowed: true,
    volumeUserId: "alice",
    handsFreeCommand: {
      id: "wrong",
      text: "set volume to 40%",
      ownerUserId: "bob",
    },
  });
  t.after(() => ui.unmount());
  await ui.flush();
  assert.equal(ui.find("TextInput"), undefined);
  assert.ok(ui.find("TouchableOpacity", "Local commands"));
  ui.find("TouchableOpacity", "Local commands").props.onPress();
  ui.render();
  assert.equal(ui.find("TextInput").props.value, "");
});

test("a new handoff waits for an interrupted native request to settle instead of losing the command", async (t) => {
  const old = process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
  process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = "true";
  t.after(() => {
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
    else process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = old;
  });
  const calls = [],
    completed = [];
  let finishFirst;
  const command = {
    id: "one",
    text: "set volume to 40%",
    ownerUserId: "alice",
  };
  const ui = assistantUI("android", {
    theme: {},
    onClose() {},
    voiceAllowed: true,
    volumeUserId: "alice",
    handsFreeCommand: command,
    onHandsFreeCommandComplete: (id) => completed.push(id),
    volumeControls: {
      enableVolume: async () => {},
      cancel() {},
      changeVolume(user, percent) {
        calls.push(percent);
        return calls.length === 1
          ? new Promise((done) => {
              finishFirst = done;
            })
          : Promise.resolve({ outcome: "cancelled" });
      },
    },
  });
  t.after(() => ui.unmount());
  await ui.flush();
  ui.emit("change", "background");
  ui.render({ handsFreeCommand: null });
  ui.emit("change", "active");
  ui.render({
    handsFreeCommand: { ...command, id: "two", text: "set volume to 50%" },
  });
  await ui.flush();
  assert.deepEqual(calls, [40]);
  finishFirst({
    outcome: "verified",
    requested_percent: 40,
    observed_percent: 40,
  });
  await ui.flush();
  assert.deepEqual(calls, [40, 50]);
  assert.deepEqual(completed, ["two"]);
  assert.doesNotMatch(ui.text(), /Media volume verified at 40/);
});
