const assert = require("node:assert/strict");
const { test } = require("node:test");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");

function setup(t, platform, extra = {}, env = {}) {
  for (const name of [
    "EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED",
    "EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED",
  ]) {
    const previous = process.env[name];
    process.env[name] = env[name] ?? "true";
    t.after(() =>
      previous === undefined
        ? delete process.env[name]
        : (process.env[name] = previous),
    );
  }
  let captures = 0,
    connections = 0;
  const controls = {
    conversationContext: async () => {
      connections++;
    },
    enableVolume: async () => {},
    cancel() {},
    changeVolume: async () => ({ outcome: "cancelled" }),
  };
  const voice = {
    availability: async () => ({
      recognition: true,
      synthesis: false,
      message: "synthetic availability",
    }),
    listen: async () => {
      captures++;
      return "synthetic";
    },
    stop() {},
    cancel() {},
    dispose() {},
    speak: async () => {},
  };
  const ui = assistantUI(
    platform,
    {
      theme: {},
      onClose() {},
      voiceAllowed: true,
      volumeUserId: "alice",
      volumeControls: controls,
      planningUserId: "alice",
      planningAccess: controls,
      ...extra,
    },
    "AssistantPreview",
    { voiceEnabled: true, androidVersion: 37, voice },
  );
  t.after(() => ui.unmount());
  const type = platform === "android" ? "TouchableOpacity" : "button";
  function click(label) {
    const node = ui.find(type, label);
    assert.ok(node, label);
    assert.notEqual(node.props.disabled, true, label);
    (platform === "android" ? node.props.onPress : node.props.onClick)();
    ui.render();
  }
  return { ui, click, counters: () => ({ captures, connections }) };
}

test("Android device tools home keeps private tools without starting another Live conversation", async (t) => {
  const f = setup(t, "android");
  await f.ui.flush();
  assert.match(f.ui.text(), /Use Talk in chat/);
  for (const label of [
    "Alarms in Clock",
    "Reminders and settings",
    "Calls and messages",
    "Local commands",
  ])
    assert.ok(f.ui.find("TouchableOpacity", label), label);
  assert.equal(f.ui.find("TouchableOpacity", "Talk naturally"), undefined);
  assert.equal(f.ui.find("TextInput"), undefined);
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});

test("Android returning to device tools clears local command text and microphone consent", async (t) => {
  const f = setup(t, "android");
  await f.ui.flush();
  f.click("Local commands");
  f.ui.find("TextInput").props.onChangeText("set volume to 40%");
  f.ui.render();
  f.click("Allow the microphone");
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props
      .accessibilityState.checked,
    true,
  );
  f.click("Back to device tools");
  f.click("Local commands");
  assert.equal(f.ui.find("TextInput").props.value, "");
  assert.equal(
    f.ui.find("TouchableOpacity", "Allow the microphone").props
      .accessibilityState.checked,
    false,
  );
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});

test("Web command preview remains local by default with no duplicate Live launcher", async (t) => {
  const f = setup(t, "web");
  await f.ui.flush();
  assert.match(f.ui.text(), /Command preview/);
  assert.ok(f.ui.find("textarea"));
  assert.equal(f.ui.find("input").props.checked, false);
  assert.equal(f.ui.find("button", "Talk naturally"), undefined);
  assert.equal(f.ui.find("AssistantConversation"), undefined);
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});

test("Android hands-free handoff still opens commands and dispatches once through the existing executor", async (t) => {
  const calls = [];
  const f = setup(t, "android", {
    handsFreeCommand: {
      id: "synthetic-one",
      ownerUserId: "alice",
      text: "set volume to 40%",
    },
    volumeControls: {
      conversationContext: async () => {},
      enableVolume: async () => {},
      cancel() {},
      async changeVolume(user, percent) {
        calls.push({ user, percent });
        return { outcome: "cancelled" };
      },
    },
  });
  await f.ui.flush();
  assert.ok(f.ui.find("TextInput"));
  assert.equal(f.ui.find("TouchableOpacity", "Talk naturally"), undefined);
  assert.deepEqual(calls, [{ user: "alice", percent: 40 }]);
  assert.match(f.ui.text(), /Volume change cancelled/);
});

test("signed-out web users retain typed preview without a misleading live-voice entry", async (t) => {
  const f = setup(t, "web", { voiceAllowed: false });
  await f.ui.flush();
  assert.equal(f.ui.find("button", "Talk naturally"), undefined);
  assert.ok(f.ui.find("textarea"));
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});

test("Android conversation-only builds keep local preview without enabling device controls", async (t) => {
  const f = setup(
    t,
    "android",
    {},
    { EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED: "false" },
  );
  await f.ui.flush();
  assert.equal(
    f.ui.find("TouchableOpacity", "Enable device controls on this device"),
    undefined,
  );
  assert.equal(f.ui.find("TouchableOpacity", "Talk naturally"), undefined);
  f.click("Local commands");
  assert.ok(f.ui.find("TextInput"));
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});

test("Android private tools remain reachable and return to Device tools without recording", async (t) => {
  const f = setup(t, "android");
  await f.ui.flush();
  for (const [label, screen] of [
    ["Alarms in Clock", "AlarmManager"],
    ["Reminders and settings", "ReminderManager"],
    ["Calls and messages", "CommunicationManager"],
  ]) {
    f.click(label);
    const child = f.ui.find(screen);
    assert.ok(child, label);
    child.props.onClose();
    f.ui.render();
    assert.ok(f.ui.find("TouchableOpacity", "Local commands"));
  }
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});
