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
