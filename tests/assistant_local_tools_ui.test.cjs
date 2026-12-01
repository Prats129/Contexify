const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("microphone permission checks cannot double-start or resurrect revoked diagnostics", async (t) => {
  const checked = deferred();
  let checks = 0,
    captures = 0;
  const ui = assistantUI(
    "android",
    { theme: {}, onClose() {} },
    "WakePerformanceCheck",
    {
      permissions: {
        PERMISSIONS: { RECORD_AUDIO: "record_audio" },
        check() {
          checks++;
          return checked.promise;
        },
        request() {
          assert.fail("unexpected permission dialog");
        },
      },
      performance: {
        measureWakePerformance() {
          captures++;
          assert.fail("capture after consent withdrawal");
        },
      },
    },
  );
  t.after(() => ui.unmount());
  ui.find("Pressable", "Allow the microphone").props.onPress();
  ui.render();
  const start = ui.find("Pressable", "Start wake sample").props.onPress;
  start();
  start();
  assert.equal(checks, 1);
  ui.render();
  ui.find("Pressable", "Allow the microphone").props.onPress();
  ui.render();
  checked.resolve(true);
  await ui.flush();
  assert.equal(captures, 0);
  assert.equal(
    ui.find("Pressable", "Allow the microphone").props.accessibilityState
      .checked,
    false,
  );
});

test("leaving or closing diagnostics cancels measurement without presenting a late result", async () => {
  for (const reason of ["background", "close"]) {
    const completed = deferred();
    let signal,
      closed = 0;
    const ui = assistantUI(
      "android",
      {
        theme: {},
        onClose() {
          closed++;
        },
      },
      "WakePerformanceCheck",
      {
        performance: {
          measureWakePerformance(_kind, consent, current) {
            assert.equal(consent, true);
            signal = current;
            return completed.promise;
          },
        },
      },
    );
    ui.find("Pressable", "Start quiet baseline").props.onPress();
    ui.render();
    assert.equal(signal.aborted, false);
    if (reason === "background") ui.emit("change", "background");
    else ui.find("Pressable", "Close").props.onPress();
    assert.equal(signal.aborted, true);
    completed.resolve({});
    await ui.flush();
    assert.doesNotMatch(ui.text(), /Sample 1|Sample finished/);
    assert.equal(closed, reason === "close" ? 1 : 0);
    ui.unmount();
  }
});

test("notice reader loads only selected bundled IDs and handles older binaries", async () => {
  const calls = [];
  const pending = deferred();
  const ui = assistantUI(
    "android",
    { theme: {}, onClose() {} },
    "OpenSourceNotices",
    {
      nativeWake: {
        assistantWake: () => ({
          readNotice(id) {
            calls.push(id);
            return id === "android"
              ? pending.promise
              : Promise.resolve("Current notice");
          },
        }),
      },
    },
  );
  assert.deepEqual(calls, ["android"]);
  ui.find("Pressable", "Sherpa dependencies").props.onPress();
  ui.render();
  await ui.flush();
  pending.resolve("Stale notice");
  await ui.flush();
  assert.deepEqual(calls, ["android", "sherpa"]);
  assert.deepEqual(ui.find("FlatList").props.data, ["Current notice"]);
  ui.unmount();
  const old = assistantUI(
    "android",
    { theme: {}, onClose() {} },
    "OpenSourceNotices",
    {
      nativeWake: { assistantWake: () => ({}) },
    },
  );
  await old.flush();
  assert.match(old.text(), /Please update the Android app/);
  old.unmount();
});
