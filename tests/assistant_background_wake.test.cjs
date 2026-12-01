const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");

function fixture(t, permissions, androidVersion) {
  let starts = 0,
    stops = 0;
  const native = {
    backgroundProbeStatus: () => ({
      available: true,
      running: false,
      message: "Not started",
      summary: "",
      transcript: "",
    }),
    async startBackgroundProbe(consent) {
      assert.equal(consent, true);
      starts++;
    },
    async stopBackgroundProbe() {
      stops++;
    },
  };
  const ui = assistantUI(
    "android",
    { theme: {}, onClose() {} },
    "BackgroundWakeCheck",
    {
      nativeWake: { assistantWake: () => native },
      permissions,
      androidVersion,
    },
  );
  t.after(() => ui.unmount());
  const press = (label) => {
    const button = ui.find("Pressable", label);
    assert.ok(button, label);
    if (!button.props.disabled) button.props.onPress();
    ui.render();
  };
  return {
    ui,
    press,
    get starts() {
      return starts;
    },
    get stops() {
      return stops;
    },
  };
}

test("no default-assistant selection is needed; capture still requires explicit consent/start", async (t) => {
  const f = fixture(t);
  f.press("Start 60-second");
  assert.equal(f.starts, 0);
  assert.equal(f.ui.find("Pressable", "Select default"), undefined);
  assert.equal(f.starts, 0);
  f.press("Allow background");
  f.press("Start 60-second");
  await f.ui.flush();
  assert.equal(f.starts, 1);
  f.ui.emit("change", "background");
  assert.equal(
    f.stops,
    0,
    "explicit bounded background capture must survive Home",
  );
  f.ui.emit("change", "active");
  f.press("Stop microphone");
  await f.ui.flush();
  assert.equal(f.stops, 1);
  assert.equal(f.ui.find("Pressable", "Start 60-second").props.disabled, true);
});

test("a delayed native start after Close is immediately stopped", async (t) => {
  let resolve,
    stops = 0;
  const native = {
    backgroundProbeStatus: () => ({
      available: true,
      running: false,
      message: "Not started",
    }),
    startBackgroundProbe: () =>
      new Promise((done) => {
        resolve = done;
      }),
    async stopBackgroundProbe() {
      stops++;
    },
  };
  const ui = assistantUI(
    "android",
    { theme: {}, onClose() {} },
    "BackgroundWakeCheck",
    {
      nativeWake: { assistantWake: () => native },
    },
  );
  t.after(() => ui.unmount());
  ui.find("Pressable", "Allow background").props.onPress();
  ui.render();
  ui.find("Pressable", "Start 60-second").props.onPress();
  await ui.flush();
  ui.find("Pressable", "Close").props.onPress();
  resolve();
  await ui.flush();
  assert.ok(stops >= 2);
});

test("granting Android permission never auto-starts the microphone", async (t) => {
  let requests = 0;
  const f = fixture(t, {
    PERMISSIONS: { RECORD_AUDIO: "microphone" },
    check: async () => false,
    request: async () => {
      requests++;
      return "granted";
    },
  });
  f.press("Allow background");
  f.press("Start 60-second");
  await f.ui.flush();
  assert.equal(requests, 1);
  assert.equal(f.starts, 0);
  assert.equal(f.ui.find("Pressable", "Start 60-second").props.disabled, true);
});

test("notification permission setup also requires a fresh Start and consent", async (t) => {
  const requested = [];
  const f = fixture(
    t,
    {
      PERMISSIONS: {
        RECORD_AUDIO: "microphone",
        POST_NOTIFICATIONS: "notifications",
      },
      check: async (permission) => permission === "microphone",
      request: async (permission) => {
        requested.push(permission);
        return "granted";
      },
    },
    33,
  );
  f.press("Allow background");
  f.press("Start 60-second");
  await f.ui.flush();
  assert.deepEqual(requested, ["notifications"]);
  assert.equal(f.starts, 0);
  assert.equal(f.ui.find("Pressable", "Start 60-second").props.disabled, true);
});

test("closing while permission check is pending cannot resurrect capture", async (t) => {
  let resolve;
  const f = fixture(t, {
    PERMISSIONS: { RECORD_AUDIO: "microphone" },
    check: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  f.press("Allow background");
  f.press("Start 60-second");
  f.ui.unmount();
  resolve(true);
  await new Promise((done) => setImmediate(done));
  assert.equal(f.starts, 0);
  assert.ok(f.stops >= 1);
});
