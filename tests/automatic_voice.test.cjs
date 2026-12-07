const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const fs = require("node:fs");
const ts = require("../frontend/node_modules/typescript");

function startupFixture(choice, stopped = false) {
  const source = fs.readFileSync("mobile/App.tsx", "utf8");
  const tree = ts.createSourceFile(
    "App.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let implementation;
  const visit = (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.left.getText(tree) === "resumeAutomaticWake.current"
    )
      implementation = node.right.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  assert.ok(implementation);
  let arms = 0,
    accesses = 0;
  const manager = {
    chat: null,
    async arm(chat, signal, prepared) {
      assert.equal(signal.aborted, false);
      assert.ok(prepared.context);
      arms++;
      this.chat = chat;
    },
  };
  const ports = {
    currentUserRef: { current: { id: "alice" } },
    handsFreeLiveRef: { current: manager },
    isAuthReady: true,
    liveChatIdRef: { current: null },
    autoWakePausedRef: { current: false },
    autoWakeBusyRef: { current: false },
    autoWakeSetupRef: { current: null },
    authVersionRef: { current: 0 },
    automaticVoiceScopeRef: { current: "" },
    AppState: { currentState: "active" },
    getApiBaseUrl: async () => "https://fixture.invalid",
    automaticVoiceKey: (user, origin) => user + origin,
    readAutomaticVoice: async () => choice,
    assistantWake: () => ({ automaticWakeStopped: () => stopped }),
    updateAutomaticVoice: async () => {},
    apiService: {
      assistantSecurity: {
        backgroundConversationContext: async () => {
          accesses++;
          return { expiresAt: Date.now() + 86400000 };
        },
      },
    },
    conversationStore: { active: {}, patch: () => {} },
    resolveWakeChat: async () => "saved",
    AbortController,
  };
  const compiled = ts.transpileModule("module.exports = " + implementation, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const output = { exports: null };
  new Function("module", ...Object.keys(ports), compiled)(
    output,
    ...Object.values(ports),
  );
  return { start: output.exports, ports, counts: () => ({ arms, accesses }) };
}

test("app startup restores approved automatic wake once, including its last voice chat", async () => {
  const f = startupFixture({
    allowed: true,
    automaticWake: true,
    lastChat: "saved",
  });
  await Promise.all([f.start(), f.start()]);
  assert.deepEqual(f.counts(), { arms: 1, accesses: 1 });
  assert.equal(f.ports.handsFreeLiveRef.current.chat, "saved");
});

test("startup never starts capture without approval, after Stop, while signed out or in background", async () => {
  for (const [choice, stopped] of [
    [null, false],
    [{ allowed: true, automaticWake: false }, false],
    [{ allowed: true, automaticWake: true }, true],
  ]) {
    const f = startupFixture(choice, stopped);
    await f.start();
    assert.deepEqual(f.counts(), { arms: 0, accesses: 0 });
  }
  const f = startupFixture({ allowed: true, automaticWake: true });
  f.ports.AppState.currentState = "background";
  await f.start();
  f.ports.AppState.currentState = "active";
  f.ports.currentUserRef.current = null;
  await f.start();
  assert.equal(f.counts().arms, 0);
});

test("a manual Live session starting during restore prevents the late automatic microphone start", async () => {
  const f = startupFixture({
    allowed: true,
    automaticWake: true,
    lastChat: "saved",
  });
  let release;
  f.ports.apiService.assistantSecurity.backgroundConversationContext = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const pending = f.start();
  await new Promise((resolve) => setImmediate(resolve));
  f.ports.liveChatIdRef.current = "manual-chat";
  release({ expiresAt: Date.now() + 86400000 });
  await pending;
  assert.equal(f.counts().arms, 0);
});

test("automatic voice preferences remain scoped, versioned and preserve an explicit Stop", async () => {
  const values = new Map();
  const store = {
    getItem: async (k) => values.get(k) ?? null,
    setItem: async (k, v) => {
      values.set(k, v);
    },
  };
  const voice = createTypeScriptLoader({
    "@react-native-async-storage/async-storage": store,
  })("mobile/src/services/automatic_voice.ts");
  const key = voice.automaticVoiceKey("alice", "https://fixture.invalid/");
  assert.equal(await voice.readAutomaticVoice(key), null);
  await Promise.all([
    voice.updateAutomaticVoice(key, {
      allowed: true,
      automaticWake: true,
      background: true,
      lastChat: "saved",
    }),
    voice.updateAutomaticVoice(key, { automaticWake: false }),
  ]);
  assert.deepEqual(await voice.readAutomaticVoice(key), {
    policy: 1,
    allowed: true,
    automaticWake: false,
    background: true,
    lastChat: "saved",
  });
  assert.equal(
    await voice.readAutomaticVoice(
      voice.automaticVoiceKey("bob", "https://fixture.invalid"),
    ),
    null,
  );
  assert.equal(
    await voice.readAutomaticVoice(
      voice.automaticVoiceKey("alice", "https://other.invalid"),
    ),
    null,
  );
  values.set(
    key,
    JSON.stringify({
      policy: 0,
      allowed: true,
      automaticWake: true,
      lastChat: "saved",
    }),
  );
  assert.equal(await voice.readAutomaticVoice(key), null);
});

function accessFixture() {
  const origin = "https://fixture.invalid",
    values = new Map(),
    requests = [];
  const device = "11111111-1111-4111-8111-111111111111";
  let authorization = "Bearer parent-fixture";
  values.set(
    "contexify_assistant_binding_v1",
    JSON.stringify({
      userId: "alice",
      host: origin,
      deviceId: device,
      installationId: device,
    }),
  );
  values.set(
    "contexify_conversation_access_v1",
    JSON.stringify({
      userId: "alice",
      host: origin,
      deviceId: device,
      token: "synthetic-conversation-only-token-1234567890",
      expiresAt: Date.now() + 86400000,
    }),
  );
  const core = createTypeScriptLoader()("packages/assistant-core/src/index.ts");
  const api = createTypeScriptLoader({
    "expo-secure-store": {
      getItemAsync: async (k) => values.get(k) ?? null,
      setItemAsync: async (k, v) => values.set(k, v),
      deleteItemAsync: async (k) => values.delete(k),
    },
    "react-native": { Platform: { OS: "android" } },
    "../../modules/assistant-device-security": { deviceSecurity: () => ({}) },
    "@contexify/assistant-core": {
      ...core,
      planningJson: async (url, request) => {
        requests.push({ url, request });
        return {};
      },
    },
  })("mobile/src/services/assistant_security.ts").createAssistantDeviceSecurity(
    async () => origin,
    async () => ({ Authorization: authorization }),
  );
  return {
    api,
    values,
    requests,
    changeLogin: () => {
      authorization = "Bearer changed-fixture";
    },
  };
}

test("restoring conversation-only access opens no network connection until a wake requests a ticket", async () => {
  const f = accessFixture(),
    signal = new AbortController().signal;
  const context = await f.api.backgroundConversationContext("alice", signal);
  assert.equal(f.requests.length, 0);
  assert.ok(context.expiresAt > Date.now() + 900000);
  await context.request("/sessions", { consent: true }, signal);
  assert.equal(
    f.requests[0].url,
    "https://fixture.invalid/api/v1/assistant/conversation/sessions",
  );
  assert.match(
    f.requests[0].request.headers.Authorization,
    /synthetic-conversation-only-token/,
  );
  await assert.rejects(context.request("/device-session", {}, signal));
  f.changeLogin();
  await assert.rejects(context.check(signal));
  assert.equal(f.requests.length, 1);
});

test("automatic voice rejects another account and removes access locally before best-effort revocation", async () => {
  const f = accessFixture();
  await assert.rejects(
    f.api.backgroundConversationContext("bob", new AbortController().signal),
  );
  await f.api.disableBackgroundConversation();
  assert.equal(f.values.has("contexify_conversation_access_v1"), false);
  assert.equal(
    f.requests[0].url,
    "https://fixture.invalid/api/v1/assistant/conversation/background-access/revoke",
  );
  await assert.rejects(
    f.api.backgroundConversationContext("alice", new AbortController().signal),
  );
});
