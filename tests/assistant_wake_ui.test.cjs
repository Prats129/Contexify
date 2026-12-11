const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");

function permissionFixture(t, options = {}) {
  let granted = false,
    requests = 0,
    captures = 0;
  const ui = assistantUI(
    options.platform ?? "android",
    {
      theme: {},
      voiceAllowed: true,
      volumeUserId: "test-owner",
      onClose() {},
      volumeControls: {
        cancel() {},
        async planningContext() {
          assert.fail("Unexpected AI request");
        },
      },
    },
    "AssistantPreview",
    {
      permissions: {
        PERMISSIONS: { RECORD_AUDIO: "record_audio" },
        RESULTS: {
          GRANTED: "granted",
          DENIED: "denied",
          NEVER_ASK_AGAIN: "never_ask_again",
        },
        check: async () => granted,
        request: async () => {
          requests++;
          const result = await (options.request?.() ?? "granted");
          granted = result === "granted";
          return result;
        },
      },
      voice: {
        availability: async () => ({
          recognition: true,
          synthesis: false,
          message: "ready",
        }),
        listen: async () => {
          captures++;
          return "set volume to 50%";
        },
        stop() {},
        cancel() {},
        dispose() {},
        speak: async () => {},
      },
    },
  );
  const localCommands = ui.find("TouchableOpacity", "Local commands");
  if (localCommands) {
    localCommands.props.onPress();
    ui.render();
  }
  t.after(() => ui.unmount());
  return {
    ui,
    get requests() {
      return requests;
    },
    get captures() {
      return captures;
    },
  };
}

test("Android permission setup grants no session consent and never starts speech or AI", async (t) => {
  const previous = process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
  process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = "true";
  t.after(() => {
    if (previous === undefined)
      delete process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED;
    else process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED = previous;
  });
  const f = permissionFixture(t);
  await f.ui.flush();
  assert.equal(f.requests, 0);
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props.disabled,
    true,
  );
  f.ui.find("TouchableOpacity", "Grant microphone access").props.onPress();
  await f.ui.flush();
  assert.equal(f.requests, 1);
  assert.equal(f.captures, 0);
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props
      .accessibilityState.checked,
    false,
  );
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow AI planning").props.accessibilityState
      .checked,
    false,
  );
  assert.equal(
    f.ui.find("TouchableOpacity", "Use microphone").props.disabled,
    true,
  );
  f.ui.find("TouchableOpacity", "Allow the microphone").props.onPress();
  f.ui.render();
  assert.equal(
    f.ui.find("TouchableOpacity", "Use microphone").props.disabled,
    false,
  );
  assert.ok(f.ui.find("TouchableOpacity", "Review command"));
});

test("denied or blocked Android permission keeps speech disabled and typed commands available", async (t) => {
  for (const result of ["denied", "never_ask_again"]) {
    const f = permissionFixture(t, { request: async () => result });
    await f.ui.flush();
    f.ui.find("TouchableOpacity", "Grant microphone access").props.onPress();
    await f.ui.flush();
    assert.equal(
      f.ui.find("TouchableOpacity", "Use microphone").props.disabled,
      true,
    );
    assert.equal(f.captures, 0);
    if (result === "never_ask_again")
      assert.match(f.ui.text(), /Android Settings/);
    f.ui.find("TextInput").props.onChangeText("set volume to 50%");
    f.ui.render();
    assert.equal(
      f.ui.find("TouchableOpacity", "Review command").props.disabled,
      false,
    );
  }
});

test("a permission dialog returning from background cannot restore session consent or start capture", async (t) => {
  let finish;
  const f = permissionFixture(t, {
    request: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  await f.ui.flush();
  f.ui.find("TouchableOpacity", "Grant microphone access").props.onPress();
  f.ui.find("TouchableOpacity", "Grant microphone access").props.onPress();
  assert.equal(f.requests, 1);
  f.ui.emit("change", "background");
  f.ui.emit("change", "active");
  await f.ui.flush(); // The foreground permission check may precede the dialog result.
  finish("granted");
  await f.ui.flush();
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props.disabled,
    false,
  );
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props
      .accessibilityState.checked,
    false,
  );
  assert.equal(f.captures, 0);
});

test("late permission results are discarded after Close, sign-out or unmount", async (t) => {
  for (const change of ["close", "signout", "unmount"]) {
    let finish;
    const f = permissionFixture(t, {
      request: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await f.ui.flush();
    f.ui.find("TouchableOpacity", "Grant microphone access").props.onPress();
    if (change === "close")
      f.ui.find("TouchableOpacity", "Close").props.onPress();
    if (change === "signout")
      f.ui.render({ voiceAllowed: false, volumeUserId: undefined });
    if (change === "unmount") f.ui.unmount();
    finish("granted");
    if (change !== "unmount") {
      await f.ui.flush();
      assert.doesNotMatch(f.ui.text(), /Microphone access granted/);
      assert.equal(
        f.ui.find("TouchableOpacity", "Use microphone").props.disabled,
        true,
      );
    }
    assert.equal(f.captures, 0);
  }
});

test("Android permission setup is not exposed on iOS", async (t) => {
  const f = permissionFixture(t, { platform: "ios" });
  await f.ui.flush();
  assert.equal(
    f.ui.find("TouchableOpacity", "Grant microphone access"),
    undefined,
  );
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props.disabled,
    false,
  );
  assert.equal(f.requests, 0);
});
