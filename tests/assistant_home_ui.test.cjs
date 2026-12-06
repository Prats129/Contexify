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

for (const platform of ["android", "web"]) {
  test(
    platform +
      ": home offers two clear choices without opening microphone or provider sessions",
    async (t) => {
      const f = setup(t, platform);
      await f.ui.flush();
      assert.match(f.ui.text(), /Talk naturally/);
      assert.match(f.ui.text(), /Commands and tools/);
      assert.equal(
        f.ui.find(platform === "android" ? "TextInput" : "textarea"),
        undefined,
      );
      assert.equal(
        f.ui.find(
          platform === "android" ? "TouchableOpacity" : "button",
          "Use microphone",
        ),
        undefined,
      );
      assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
      f.click("Talk naturally");
      assert.ok(f.ui.find("AssistantConversation"));
      assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
      f.ui.find("AssistantConversation").props.onClose();
      f.ui.render();
      assert.match(f.ui.text(), /Commands and tools/);
    },
  );

  test(
    platform +
      ": returning home clears command text and session microphone consent",
    async (t) => {
      const f = setup(t, platform);
      await f.ui.flush();
      f.click("Commands and tools");
      const field = f.ui.find(
        platform === "android" ? "TextInput" : "textarea",
      );
      assert.ok(field);
      if (platform === "android") {
        field.props.onChangeText("set volume to 40%");
        f.ui.render();
        f.click("Allow the microphone");
      } else {
        field.props.onChange({ target: { value: "set volume to 40%" } });
        f.ui.find("input").props.onChange({ target: { checked: true } });
        f.ui.render();
      }
      f.click("Back to assistant");
      f.click("Commands and tools");
      assert.equal(
        f.ui.find(platform === "android" ? "TextInput" : "textarea").props
          .value,
        "",
      );
      const consent =
        platform === "android"
          ? f.ui.find("TouchableOpacity", "Allow the microphone").props
              .accessibilityState.checked
          : f.ui.find("input").props.checked;
      assert.equal(consent, false);
      assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
    },
  );
}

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

test("Android conversation-only builds offer Talk without enabling device controls", async (t) => {
  const f = setup(
    t,
    "android",
    {},
    {
      EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED: "false",
    },
  );
  await f.ui.flush();
  assert.ok(f.ui.find("TouchableOpacity", "Talk naturally"));
  assert.equal(
    f.ui.find("TouchableOpacity", "Enable device controls on this device"),
    undefined,
  );
  f.click("Talk naturally");
  assert.ok(f.ui.find("AssistantConversation"));
  assert.deepEqual(f.counters(), { captures: 0, connections: 0 });
});
