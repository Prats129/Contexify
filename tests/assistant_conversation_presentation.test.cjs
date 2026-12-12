const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const { assistantUI } = require("./helpers/assistant_ui_fixture.cjs");
const {
  conversationConsentKey,
  readConversationConsent,
  writeConversationConsent,
  projectConversationMessages,
  summarizeConversationActions,
} = createTypeScriptLoader()(
  "packages/assistant-core/src/conversation-presentation.ts",
);

test("action updates preserve distinct attempts and result order without duplicate lines", () => {
  const make = (id, outcome = "verified", evidence = "recorded_receipt") => ({
    id,
    capability_id: "media_volume.set",
    outcome,
    evidence,
  });
  const original = [
    make("one", "outcome_unknown", "client_report"),
    make("one"),
    make("two"),
    make("three", "cancelled"),
    make("four"),
  ];
  const snapshot = JSON.stringify(original);
  const result = summarizeConversationActions(original);
  assert.deepEqual(
    result.map(({ outcome, count }) => ({ outcome, count })),
    [
      { outcome: "verified", count: 2 },
      { outcome: "cancelled", count: 1 },
      { outcome: "verified", count: 1 },
    ],
  );
  assert.equal(JSON.stringify(original), snapshot);
  assert.deepEqual(summarizeConversationActions(), []);
  assert.equal(
    summarizeConversationActions([
      make("one"),
      make("two", "verified", "client_report"),
    ]).length,
    2,
  );
});

test("remembered consent is explicit, policy-versioned and scoped to account, backend and chat", () => {
  assert.equal(readConversationConsent(null), null);
  for (const invalid of [
    "{}",
    "true",
    "bad-json",
    '{"policy":1,"allowed":true,"background":true}',
    '{"policy":2,"allowed":false,"background":true}',
  ])
    assert.equal(readConversationConsent(invalid), null);
  assert.deepEqual(readConversationConsent(writeConversationConsent(false)), {
    background: false,
  });
  const key = conversationConsentKey("alice", "https://api.example/", "one");
  assert.equal(
    key,
    conversationConsentKey("alice", "https://api.example", "one"),
  );
  for (const args of [
    ["bob", "https://api.example", "one"],
    ["alice", "https://other.example", "one"],
    ["alice", "https://api.example", "two"],
  ])
    assert.notEqual(key, conversationConsentKey(...args));
});

test("live projection orders delayed user transcripts, deduplicates checkpoints and preserves authoritative final metadata", () => {
  const first = {
    id: "user",
    role: "user",
    content: "Hi",
    created_at: "2026-12-06T01:00:00Z",
    state: "streaming",
  };
  const final = {
    id: "assistant",
    role: "assistant",
    content: "Hello",
    created_at: "2026-12-06T01:00:01Z",
    state: "complete",
    metadata: { actions: ["verified"] },
  };
  const saved = [first, final];
  const result = projectConversationMessages(
    saved,
    [
      {
        id: "assistant",
        role: "assistant",
        text: "Hell",
        created_at: final.created_at,
      },
      {
        id: "user",
        role: "user",
        text: "Hi there",
        created_at: first.created_at,
      },
    ],
    "chat",
  );
  assert.deepEqual(
    result.map((row) => row.id),
    ["user", "assistant"],
  );
  assert.equal(result[0].content, "Hi there");
  assert.equal(result[1], final);
  assert.equal(saved[0].content, "Hi");
  assert.equal(projectConversationMessages(result, [], "chat").length, 2);
});

for (const platform of ["web", "android"]) {
  function setup(initialConsent, saved = true, windowDimensions) {
    let forgotten = 0;
    let starts = 0,
      stops = 0,
      ends = 0,
      callback;
    let voiceOptions;
    let state = { phase: "idle", message: "Ready", turns: [] };
    const session = {
      getSnapshot: () => state,
      subscribe(fn) {
        callback = fn;
        return () => {};
      },
      async start(allowed) {
        assert.equal(allowed, true);
        starts++;
        state = { ...state, phase: "listening" };
        callback();
      },
      stop() {
        stops++;
      },
      async finish() {
        ends++;
        state = { ...state, phase: "idle" };
        callback();
        return saved;
      },
      dispose() {},
      async setMuted(muted) {
        state = { ...state, muted };
        callback();
      },
    };
    const ui = assistantUI(
      platform,
      {
        userId: "synthetic",
        chatSessionId: "chat",
        controls: {},
        access: {},
        theme: {},
        initialConsent,
        onClose() {},
        onRemember: async () => {},
        onForget: async () => {
          forgotten++;
        },
      },
      "AssistantConversation",
      {
        windowDimensions,
        conversationFactory: (options) => {
          voiceOptions = options;
          return session;
        },
        conversationAudio: {
          createMobileConversationAudio: () => ({}),
          createBrowserConversationAudio: () => ({}),
          requestConversationMicrophone: async () => true,
        },
      },
    );
    return {
      ui,
      counts: () => ({ starts, stops, ends }),
      forgotten: () => forgotten,
      say: (text) => voiceOptions.onUserTurn?.(text),
      publish(phase) {
        state = { ...state, phase };
        callback();
        ui.render();
      },
    };
  }
  const kind = platform === "web" ? "button" : "TouchableOpacity";
  const press = (ui, label) => {
    const node = ui.find(kind, label);
    assert.ok(node, label);
    (node.props.onClick ?? node.props.onPress)();
  };
  if (platform === "android") {
    test("private commands stay in Talk before starting Live audio", async () => {
      const f = setup(null);
      const destinations = [];
      f.ui.render({
        privateCommandsAvailable: true,
        onClose: (privateCommands) => destinations.push(privateCommands),
      });
      press(f.ui, "Voice options");
      f.ui.render();
      press(f.ui, "Private command");
      await f.ui.flush();
      assert.ok(f.ui.find("PrivateVoiceCommand"));
      assert.deepEqual(destinations, []);
      assert.equal(f.counts().starts, 0);
    });

    test("the spoken cue drains Live before private capture and can resume the chat", async () => {
      const f = setup({ background: false });
      f.ui.render({ privateCommandsAvailable: true });
      await f.ui.flush();
      f.say("Private command with Rahul");
      assert.equal(f.counts().ends, 0);
      f.say("Private command.");
      assert.equal(f.ui.find("PrivateVoiceCommand"), undefined);
      await f.ui.flush();
      const privateMode = f.ui.find("PrivateVoiceCommand");
      assert.ok(privateMode);
      assert.equal(f.counts().ends, 1);
      const originalStarts = f.counts().starts;
      privateMode.props.onExit(true);
      await f.ui.flush();
      assert.equal(f.ui.find("PrivateVoiceCommand"), undefined);
      assert.equal(f.counts().starts, originalStarts + 1);
    });

    test("Talk opens a requested reminder screen after Live finishes", async () => {
      const f = setup({ background: false });
      f.ui.render({ privateCommandsAvailable: true });
      await f.ui.flush();
      f.say("Show my reminders.");
      assert.equal(f.ui.find("AssistantControlPanel"), undefined);
      await f.ui.flush();
      assert.equal(f.ui.find("AssistantControlPanel").props.entry, "reminders");
      assert.equal(f.counts().ends, 1);
      f.ui.unmount();
    });

    test("Live wake completes its active session before opening a foreground controls screen", async () => {
      const f = setup(null);
      const events = [];
      f.ui.render({
        privateCommandsAvailable: true,
        onWakeControlEntry: (entry) => events.push(entry),
        wakeActivation: {
          id: "wake-test",
          signal: new AbortController().signal,
          controls: {
            subscribe: () => () => {},
            update() {},
            ready() {},
            async complete(saved) {
              events.push(saved);
            },
          },
        },
      });
      f.say("Show my alarms.");
      assert.deepEqual(events, []);
      await f.ui.flush();
      assert.deepEqual(events, [true, "alarms"]);
      f.ui.unmount();
    });
  }
  if (platform === "android")
    test("Android: compact voice controls keep their touch targets at narrow and large-text sizes", async () => {
      const contains = (node, target) =>
        node === target ||
        (Array.isArray(node)
          ? node.some((child) => contains(child, target))
          : node?.props && contains(node.props.children, target));

      for (const [width, fontScale, direction] of [
        [360, 1, "column"],
        [480, 1, "row"],
        [480, 1.6, "column"],
        [220, 1, "column"],
      ]) {
        const { ui, publish } = setup({ background: true }, true, {
          width,
          fontScale,
        });
        try {
          await ui.flush();
          publish("connecting");
          const dock = ui.render().props.children;
          const status = ui.find("Text", "Connecting");
          const menu = ui.find(kind, "Voice options");
          const end = ui.find(kind, "End");
          assert.ok(status && menu && end);
          assert.ok(!contains(end, "End"));
          assert.equal(end.props.accessibilityLabel, "End");
          for (const control of [menu, end]) {
            assert.equal(control.props.style.minWidth, 48);
            assert.equal(control.props.style.minHeight, 48);
          }
          assert.equal(dock.props.style.alignSelf, "center");
          assert.equal(dock.props.style.width, "100%");
          assert.equal(ui.render().props.style.paddingHorizontal, 16);
          const dockRow = dock.props.children
            .flat(Infinity)
            .find((row) => contains(row, end));
          assert.equal(dockRow.props.style.flexDirection, direction);
          const [statusGroup, controls] = dockRow.props.children;
          assert.ok(contains(statusGroup, status));
          assert.ok(contains(controls, menu) && contains(controls, end));
          assert.equal(controls.props.style.justifyContent, "center");
        } finally {
          ui.unmount();
        }
      }
    });
  if (platform === "android")
    test("Android: voice options take their content height and keep active controls reachable", async () => {
      const { ui } = setup({ background: true }, true, { height: 340 });
      try {
        await ui.flush();
        press(ui, "Voice options");
        await ui.flush();
        const options = ui.find("ScrollView");
        assert.ok(options);
        assert.equal(options.props.style.flexGrow, 0);
        assert.ok(options.props.style.maxHeight <= 170);
        const row = ui.find(kind, "Reset consent");
        assert.ok(row);
        assert.equal(row.props.style.minHeight, 48);
        assert.equal(row.props.style.justifyContent, "flex-start");
        assert.ok(ui.find(kind, "End"));
      } finally {
        ui.unmount();
      }
    });
  if (platform === "android")
    test("Android: minimized confirmation badge clears when the request ends without restarting voice", async () => {
      const f = setup({ background: true });
      try {
        await f.ui.flush();
        press(f.ui, "Minimize");
        await f.ui.flush();
        f.publish("approval");
        assert.match(f.ui.text(), /Approval needed/);
        assert.equal(f.ui.find(kind, "Mute microphone").props.disabled, true);
        assert.ok(f.ui.find(kind, "Expand, confirmation required"));
        assert.match(f.ui.text(), /!/);
        press(f.ui, "Expand, confirmation required");
        await f.ui.flush();
        assert.ok(f.ui.find(kind, "End"));
        press(f.ui, "Minimize");
        await f.ui.flush();
        f.publish("listening");
        assert.ok(f.ui.find(kind, "Expand"));
        assert.equal(
          f.ui.find(kind, "Expand, confirmation required"),
          undefined,
        );
        assert.deepEqual(f.counts(), { starts: 1, stops: 0, ends: 0 });
      } finally {
        f.ui.unmount();
      }
    });
  test(
    platform +
      ": first start is explicit and remembered consent starts exactly once",
    async () => {
      const first = setup(null);
      try {
        await first.ui.flush();
        assert.equal(first.counts().starts, 0);
        assert.equal(
          first.ui.find(kind, "Start conversation").props.disabled,
          platform !== "android",
        );
        assert.equal(first.ui.find("Modal"), undefined);
        assert.equal(first.ui.find("dialog"), undefined);
        if (platform === "android") {
          press(first.ui, "Start conversation");
          await first.ui.flush();
          assert.equal(first.counts().starts, 1);
        }
      } finally {
        first.ui.unmount();
      }
      const returning = setup({ background: true });
      try {
        await returning.ui.flush();
        assert.equal(returning.counts().starts, 1);
      } finally {
        returning.ui.unmount();
      }
    },
  );
  test(
    platform +
      ": consent reset is honored even if the last save was not acknowledged",
    async () => {
      const f = setup({ background: true }, false);
      try {
        await f.ui.flush();
        press(f.ui, "Voice options");
        await f.ui.flush();
        press(f.ui, "Reset consent");
        await f.ui.flush();
        assert.equal(f.forgotten(), 1);
        assert.equal(
          f.ui.find(kind, "Start conversation").props.disabled,
          platform !== "android",
        );
      } finally {
        f.ui.unmount();
      }
    },
  );
  test(
    platform +
      ": options are hidden when empty and show visible action labels when available",
    async () => {
      const first = setup(null);
      try {
        await first.ui.flush();
        assert.equal(first.ui.find(kind, "Voice options"), undefined);
        if (platform === "android") {
          press(first.ui, "Background voice: Off");
          await first.ui.flush();
          press(first.ui, "Voice options");
          await first.ui.flush();
          assert.match(first.ui.text(), /Enable floating control/);
        }
      } finally {
        first.ui.unmount();
      }
      const active = setup({ background: true });
      try {
        await active.ui.flush();
        press(active.ui, "Voice options");
        await active.ui.flush();
        assert.match(active.ui.text(), /Reset consent/);
        assert.ok(active.ui.find(kind, "End"));
      } finally {
        active.ui.unmount();
      }
    },
  );
  if (platform === "android")
    test("Android without background consent stops on background without restarting", async () => {
      const f = setup({ background: false });
      try {
        await f.ui.flush();
        f.ui.emit("change", "background");
        f.ui.emit("change", "active");
        assert.equal(f.counts().starts, 1);
        assert.equal(f.counts().stops, 1);
      } finally {
        f.ui.unmount();
      }
    });
  test(
    platform + ": minimize, mute and expand retain the same connection",
    async () => {
      const f = setup({ background: true });
      try {
        await f.ui.flush();
        press(f.ui, "Minimize");
        await f.ui.flush();
        assert.ok(f.ui.find(kind, "Expand"));
        assert.ok(f.ui.find(kind, "End"));
        assert.equal(f.ui.find(kind, "Voice options"), undefined);
        press(f.ui, platform === "android" ? "Mute microphone" : "Mute");
        await f.ui.flush();
        assert.match(f.ui.text(), /Microphone muted/);
        press(f.ui, "Expand");
        await f.ui.flush();
        assert.ok(f.ui.find(kind, "End"));
        assert.deepEqual(f.counts(), { starts: 1, stops: 0, ends: 0 });
        if (platform === "web") {
          f.ui.emit("blur");
          f.ui.emit("visibilitychange");
        } else {
          f.ui.emit("change", "background");
          f.ui.emit("change", "active");
        }
        assert.deepEqual(f.counts(), { starts: 1, stops: 0, ends: 0 });
      } finally {
        f.ui.unmount();
      }
    },
  );
}

async function checkBackgroundAction(handsFree) {
  let options,
    executions = 0;
  const action = { capability_id: "media_volume.set", percent: 40 };
  const prompts = [];
  const ui = assistantUI(
    "android",
    {
      userId: "synthetic",
      chatSessionId: "chat",
      theme: {},
      initialConsent: { background: true },
      onClose() {},
      wakeActivation: handsFree
        ? {
            id: "wake-fixture",
            signal: new AbortController().signal,
            controls: {
              ready() {},
              update() {},
              subscribe: () => () => {},
            },
          }
        : undefined,
      controls: {
        conversationContext: async () => {},
        supportsPlan: () => true,
        requiresActionConfirmation: (capability) =>
          capability !== "media_volume.set",
        cancel() {},
        executePlan: async (_userId, _plan, requirePrompt) => {
          executions++;
          prompts.push(requirePrompt);
          return { steps: [{ state: "verified" }] };
        },
      },
    },
    "AssistantConversation",
    {
      conversationAudio: {
        createMobileConversationAudio: () => ({}),
        requestConversationMicrophone: async () => true,
      },
      conversationFactory(value) {
        options = value;
        return {
          getSnapshot: () => ({ phase: "listening", message: "", turns: [] }),
          subscribe: () => () => {},
          start: async () => {},
          stop() {},
          dispose() {},
        };
      },
    },
  );
  try {
    await ui.flush();
    assert.equal(options.actionPhase(action), "acting");
    assert.equal(
      options.actionPhase({
        capability_id: "clock.timer",
        duration_seconds: 300,
      }),
      "approval",
    );
    ui.emit("change", "background");
    const phase = handsFree ? "return_to_app" : "approval";
    assert.equal(options.actionPhase(action), phase);
    const first = new AbortController();
    const cancelled = options.action(
      action,
      "12345678-1234-4234-8234-123456789abc",
      Date.now() / 1000 + 60,
      first.signal,
      phase,
      () => assert.fail("cancelled action cannot start"),
    );
    assert.equal(executions, 0);
    first.abort();
    assert.equal(await cancelled, "cancelled");
    const next = new AbortController();
    let applying = 0;
    const waiting = options.action(
      action,
      "12345678-1234-4234-8234-123456789abc",
      Date.now() / 1000 + 60,
      next.signal,
      phase,
      () => applying++,
    );
    assert.equal(executions, 0);
    ui.emit("change", "active");
    assert.equal(await waiting, "verified");
    assert.equal(executions, 1);
    assert.deepEqual(prompts, [!handsFree]);
    assert.equal(applying, handsFree ? 1 : 0);
  } finally {
    ui.unmount();
  }
}

test("Android manual Live background actions wait for foreground approval", () =>
  checkBackgroundAction(false));
test("Android hands-free Live resumes a low-risk action in the foreground without a second prompt", () =>
  checkBackgroundAction(true));

test("Android first-use permission popup does not cancel startup; End still cancels a pending grant", async () => {
  for (const cancel of [false, true]) {
    let grant,
      starts = 0,
      stops = 0;
    const permission = new Promise((resolve) => {
      grant = resolve;
    });
    const ui = assistantUI(
      "android",
      {
        userId: "synthetic",
        chatSessionId: "chat",
        controls: {},
        theme: {},
        initialConsent: { background: false },
        onClose() {},
      },
      "AssistantConversation",
      {
        conversationAudio: {
          createMobileConversationAudio: () => ({}),
          requestConversationMicrophone: () => permission,
        },
        conversationFactory: () => ({
          getSnapshot: () => ({ phase: "idle", message: "", turns: [] }),
          subscribe: () => () => {},
          start: async () => {
            starts++;
          },
          stop: () => {
            stops++;
          },
          finish: async () => true,
          dispose() {},
        }),
      },
    );
    try {
      await ui.flush();
      ui.emit("change", "inactive");
      assert.equal(stops, 0);
      if (cancel)
        ui.find("TouchableOpacity", "Close voice controls").props.onPress();
      ui.emit("change", "active");
      grant(true);
      await ui.flush();
      assert.equal(starts, cancel ? 0 : 1);
    } finally {
      ui.unmount();
    }
  }
});

test("Android floating control follows the existing background session and is cleared on End/unmount", async () => {
  const updates = [];
  let open,
    returned = 0;
  let phase = "listening",
    publish;
  const ui = assistantUI(
    "android",
    {
      userId: "synthetic",
      chatSessionId: "chat",
      controls: {},
      theme: {},
      initialConsent: { background: true },
      onClose() {},
      onReturnToChat() {
        returned++;
      },
    },
    "AssistantConversation",
    {
      nativeVoice: {
        canShowConversationOverlay: async () => true,
        setConversationOverlay: async (...args) => {
          updates.push(args);
        },
        addListener: (_, fn) => {
          open = fn;
          return { remove() {} };
        },
      },
      conversationAudio: {
        createMobileConversationAudio: () => ({}),
        requestConversationMicrophone: async () => true,
      },
      conversationFactory: () => ({
        getSnapshot: () => ({ phase, message: "", turns: [] }),
        subscribe: (callback) => {
          publish = callback;
          return () => {};
        },
        start: async () => {},
        stop() {},
        finish: async () => true,
        dispose() {},
      }),
    },
  );
  await ui.flush();
  assert.deepEqual(updates.at(-1), [true, false, false]);
  phase = "approval";
  publish();
  await ui.flush();
  assert.deepEqual(updates.at(-1), [true, true, true]);
  open();
  await ui.flush();
  assert.equal(returned, 1);
  phase = "listening";
  publish();
  await ui.flush();
  assert.deepEqual(updates.at(-1), [true, false, false]);
  phase = "approval";
  publish();
  await ui.flush();
  ui.find("TouchableOpacity", "End").props.onPress();
  await ui.flush();
  assert.deepEqual(updates.at(-1), [false, false]);
  ui.unmount();
  assert.deepEqual(updates.at(-1), [false, false]);
});
