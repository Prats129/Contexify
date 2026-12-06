// Offline tests of the real security/storage modules, with no OS or network access.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("../frontend/node_modules/typescript");
const { webcrypto } = require("node:crypto");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const volumeSupport = createTypeScriptLoader()(
  "mobile/src/services/assistant_volume.ts",
);
const brightnessSupport = createTypeScriptLoader()(
  "mobile/src/services/assistant_brightness.ts",
);

function load(filename, imports, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    URL,
    Date,
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    TextEncoder,
    crypto: webcrypto,
    require: (name) => {
      if (name === "./assistant_volume") return volumeSupport;
      if (name === "./assistant_brightness") return brightnessSupport;
      if (name === "@contexify/assistant-core")
        return createTypeScriptLoader()("packages/assistant-core/src/index.ts");
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
    ...globals,
  });
  return exports;
}

function storageFixture() {
  const legacy = new Map(),
    encrypted = new Map();
  const asyncStorage = {
    getItem: async (key) => legacy.get(key) ?? null,
    removeItem: async (key) => {
      legacy.delete(key);
    },
  };
  const secure = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    isAvailableAsync: async () => true,
    getItemAsync: async (key) => encrypted.get(key) ?? null,
    setItemAsync: async (key, value, options) => {
      assert.equal(options.keychainAccessible, 6);
      encrypted.set(key, value);
    },
    deleteItemAsync: async (key) => {
      encrypted.delete(key);
    },
  };
  const platform = { OS: "android" };
  const storage = load("mobile/src/services/credential_storage.ts", {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: asyncStorage,
    },
    "expo-secure-store": secure,
    "react-native": { Platform: platform },
  }).credentialStorage;
  return { legacy, encrypted, secure, platform, storage };
}

const authKey = "contexify_auth_session";
const session = () =>
  JSON.stringify({
    access_token: "fixture-credential-32-characters-long",
    host: "https://api.fixture.invalid",
    expires_at: Date.now() / 1000 + 600,
    is_guest: false,
  });

test("native credentials migrate once and leave no plaintext copy", async () => {
  const fixture = storageFixture();
  const value = session();
  fixture.legacy.set(authKey, value);
  assert.equal(await fixture.storage.get(), value);
  assert.equal(fixture.encrypted.get(authKey), value);
  assert.equal(fixture.legacy.has(authKey), false);
  fixture.legacy.set(authKey, "stale backup credential");
  assert.equal(await fixture.storage.get(), value);
  assert.equal(fixture.legacy.has(authKey), false);
  await fixture.storage.clear();
  assert.equal(fixture.encrypted.has(authKey), false);
});

test("malformed expired or untrusted legacy sessions cannot migrate", async () => {
  for (const value of [
    "bad json",
    "{}",
    JSON.stringify({ ...JSON.parse(session()), expires_at: 1 }),
    JSON.stringify({
      ...JSON.parse(session()),
      host: "https://secret@evil.invalid",
    }),
  ]) {
    const fixture = storageFixture();
    fixture.legacy.set(authKey, value);
    assert.equal(await fixture.storage.get(), null);
    assert.equal(fixture.legacy.has(authKey), false);
    assert.equal(fixture.encrypted.size, 0);
  }
});

test("missing keychain and write failures never fall back to plaintext", async () => {
  const fixture = storageFixture();
  fixture.legacy.set(authKey, session());
  fixture.secure.isAvailableAsync = async () => false;
  await assert.rejects(
    fixture.storage.get(),
    /Secure credential storage is unavailable/,
  );
  assert.equal(fixture.legacy.size, 0);
  fixture.secure.isAvailableAsync = async () => true;
  fixture.secure.setItemAsync = async () => {
    throw new Error("keychain locked");
  };
  await assert.rejects(fixture.storage.set(session()), /keychain locked/);
  assert.equal(fixture.legacy.size, 0);
});

test("logout waits for migration and removes both copies", async () => {
  const fixture = storageFixture();
  fixture.legacy.set(authKey, session());
  const reading = fixture.storage.get();
  const clearing = fixture.storage.clear();
  await Promise.all([reading, clearing]);
  assert.equal(await fixture.storage.get(), null);
  assert.equal(fixture.encrypted.size, 0);
  assert.equal(fixture.legacy.size, 0);
});

test("failed or incomplete credential migration removes plaintext and requires sign-in", async () => {
  for (const incomplete of [false, true]) {
    const fixture = storageFixture();
    fixture.legacy.set(authKey, session());
    fixture.secure.setItemAsync = async () => {
      if (!incomplete) throw new Error("write failed");
      // Simulate an acknowledged write whose keychain readback is absent.
    };
    await assert.rejects(fixture.storage.get(), /Credential migration failed/);
    assert.equal(fixture.legacy.size, 0);
    assert.equal(fixture.encrypted.size, 0);
  }
});

test("mobile web credentials stay in memory and erase restored plaintext", async () => {
  const fixture = storageFixture();
  fixture.platform.OS = "web";
  fixture.legacy.set(authKey, session());
  assert.equal(await fixture.storage.get(), null);
  await fixture.storage.set(session());
  assert.equal(fixture.legacy.size, 0);
  assert.equal(fixture.encrypted.size, 0);
  assert.ok(await fixture.storage.get());
});

function webFixture() {
  const calls = [];
  let account = "fresh-login";
  let respond = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      csrf_token: "csrf-not-a-credential",
      expires_at: Date.now() / 1000 + 900,
    }),
  });
  const security = load(
    "frontend/src/services/assistant_security.ts",
    {},
    {
      window: { location: { origin: "https://web.fixture.invalid" } },
      fetch: async (url, options) => {
        calls.push({ url, options });
        return respond(url, options);
      },
    },
  ).createAssistantWebSecurity(
    async () => "https://api.fixture.invalid",
    async () => ({ Authorization: `Bearer ${account}` }),
  );
  return {
    calls,
    security,
    respond: (next) => {
      respond = next;
    },
    switchAccount: () => {
      account = "another-login";
    },
  };
}

test("web assistant uses cookie plus CSRF and only bootstraps with account bearer", async () => {
  const fixture = webFixture();
  await fixture.security.enable();
  await fixture.security.status();
  assert.equal(
    fixture.calls[0].options.headers.Authorization,
    "Bearer fresh-login",
  );
  const check = fixture.calls[1];
  assert.equal(check.options.credentials, "include");
  assert.equal(check.options.redirect, "error");
  assert.equal(check.options.headers["X-CSRF-Token"], "csrf-not-a-credential");
  assert.equal(check.options.headers.Authorization, undefined);
  await fixture.security.disable();
  await assert.rejects(fixture.security.status(), /Enable assistant security/);
});

test("web rejects an API origin without HTTPS before fetching", async () => {
  const security = load(
    "frontend/src/services/assistant_security.ts",
    {},
    {
      fetch: () => assert.fail("No insecure request"),
    },
  ).createAssistantWebSecurity(
    async () => "http://api.fixture.invalid",
    async () => ({}),
  );
  await assert.rejects(security.enable(), /HTTPS/);
});

test("late browser bootstrap after disable cannot restore local authority", async () => {
  const fixture = webFixture();
  let finish;
  fixture.respond(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const enabling = fixture.security.enable();
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  await fixture.security.disable();
  finish({
    ok: true,
    json: async () => ({
      csrf_token: "stale",
      expires_at: Date.now() / 1000 + 900,
    }),
  });
  await assert.rejects(enabling, /session changed/);
  await assert.rejects(fixture.security.status(), /Enable assistant security/);
});

test("native security rejects a cross-host restored binding before device signing", async () => {
  const security = load(
    "mobile/src/services/assistant_security.ts",
    {
      "expo-secure-store": {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
        getItemAsync: async () =>
          JSON.stringify({
            userId: "u1",
            host: "https://old.fixture.invalid",
            installationId: "old",
            deviceId: "old",
          }),
      },
      "react-native": { Platform: { OS: "android" } },
      "../../modules/assistant-device-security": {
        deviceSecurity: () => assert.fail("Must not use a restored key"),
      },
    },
    { fetch: () => assert.fail("Must not send restored authority") },
  ).createAssistantDeviceSecurity(
    async () => "https://new.fixture.invalid",
    async () => ({}),
  );
  await assert.rejects(
    security.openSession("u1"),
    /Enroll this account and device/,
  );
});

test("web rejects a late bootstrap after the signed-in account changes", async () => {
  const fixture = webFixture();
  fixture.respond(async () => {
    fixture.switchAccount();
    return {
      ok: true,
      json: async () => ({
        csrf_token: "old-account",
        expires_at: Date.now() / 1000 + 900,
      }),
    };
  });
  await assert.rejects(fixture.security.enable(), /session changed/);
  await assert.rejects(fixture.security.status(), /Enable assistant security/);
});

test("web never reads an old account's device list after switching login", async () => {
  const fixture = webFixture();
  await fixture.security.enable();
  fixture.switchAccount();
  await assert.rejects(fixture.security.devices(), /sign-in changed/);
  assert.equal(fixture.calls.length, 1);
});

test("web discards a private response if the account changes while its body arrives", async () => {
  const fixture = webFixture();
  await fixture.security.enable();
  fixture.respond(async () => ({
    ok: true,
    status: 200,
    json: async () => {
      fixture.switchAccount();
      return [{ device_id: "private-old-account" }];
    },
  }));
  await assert.rejects(fixture.security.devices(), /sign-in changed/);
});

test("native discards a late response after the parent login changes", async () => {
  let account = "first-login";
  const security = load(
    "mobile/src/services/assistant_security.ts",
    {
      "expo-secure-store": {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
        getItemAsync: async () =>
          JSON.stringify({
            userId: "u1",
            host: "https://api.fixture.invalid",
            installationId: "fixture",
            deviceId: "fixture",
          }),
      },
      "react-native": { Platform: { OS: "android" } },
      "../../modules/assistant-device-security": {
        deviceSecurity: () =>
          assert.fail("Do not sign after an account change"),
      },
    },
    {
      fetch: async () => ({
        ok: true,
        json: async () => {
          account = "another-login";
          return { challenge_id: "old-account", payload: "old-account" };
        },
      }),
    },
  ).createAssistantDeviceSecurity(
    async () => "https://api.fixture.invalid",
    async () => ({ Authorization: `Bearer ${account}` }),
  );
  await assert.rejects(security.openSession("u1"), /sign-in changed/);
});

function nativeLiveFixture(options = {}) {
  const saved = new Map(),
    calls = [],
    deleted = [];
  const installation = "11111111-1111-4111-8111-111111111111";
  const device = "22222222-2222-4222-8222-222222222222";
  let account = "signed-in-fixture",
    keys = 0;
  const security = load("mobile/src/services/assistant_security.ts", {
    "expo-secure-store": {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
      getItemAsync: async (key) => saved.get(key) ?? null,
      setItemAsync: async (key, value) => saved.set(key, value),
      deleteItemAsync: async (key) => saved.delete(key),
    },
    "react-native": { Platform: { OS: "android" } },
    "../../modules/assistant-device-security": {
      deviceSecurity: () => ({
        createKey: async () => {
          keys++;
          await options.beforeKey?.();
          return { installation_id: installation, public_key: "synthetic-key" };
        },
        deleteKey: async (value) => deleted.push(value),
        signChallenge: async () => "synthetic-proof",
      }),
    },
  }, {
    process: { env: { EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED: "false" } },
    fetch: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      return {
        ok: true,
        json: async () => path.endsWith("/challenge")
          ? { challenge_id: "synthetic-challenge", payload: "synthetic-payload" }
          : path.endsWith("/enrollment")
            ? { device_id: device }
            : {
                scope: "security:manage",
                access_token: "synthetic-token",
                expires_at: Date.now() / 1000 + 600,
              },
      };
    },
  }).createAssistantDeviceSecurity(
    async () => "https://api.fixture.invalid",
    async () => account ? { Authorization: `Bearer ${account}` } : {},
  );
  return {
    security, saved, calls, deleted,
    keys: () => keys,
    switchAccount(value = "another-login") {
      account = value;
    },
  };
}

test("Android Live registers a conversation-only phone once without enabling device execution", async () => {
  const f = nativeLiveFixture();
  assert.equal(f.keys(), 0);
  const signal = new AbortController().signal;
  const first = await f.security.conversationContext("alice", signal);
  assert.equal(first.deviceId, "22222222-2222-4222-8222-222222222222");
  assert.equal(f.keys(), 1);
  assert.equal(f.saved.size, 1);
  assert.equal(f.calls.length, 4);
  const second = await f.security.conversationContext("alice", signal);
  await second.check(signal);
  assert.equal(second.deviceId, first.deviceId);
  assert.equal(f.keys(), 1);
  assert.equal(f.calls.length, 6);
  await assert.rejects(
    f.security.enableVolume("alice"),
    /explicitly enabled Android build/,
  );
});

test("command planning still requires prior enrollment instead of silently registering a phone", async () => {
  const f = nativeLiveFixture();
  await assert.rejects(
    f.security.planningContext("alice", new AbortController().signal),
    /Enroll/,
  );
  assert.equal(f.keys(), 0);
  assert.equal(f.calls.length, 0);
});

test("guest, signed-out and already-cancelled Live starts never register a phone", async () => {
  for (const mode of ["guest", "signed-out", "cancelled"]) {
    const f = nativeLiveFixture();
    const abort = new AbortController();
    if (mode === "signed-out") f.switchAccount("");
    if (mode === "cancelled") abort.abort();
    await assert.rejects(
      f.security.conversationContext(
        mode === "guest" ? "guest_alice" : "alice", abort.signal,
      ),
      /Enroll/,
    );
    assert.equal(f.keys(), 0, mode);
    assert.equal(f.calls.length, 0, mode);
  }
});

for (const mode of ["abort", "account-change"]) {
  test(`Live setup ${mode} during key creation discards the key without opening a security session`, async () => {
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const f = nativeLiveFixture({ beforeKey: () => pending });
    const abort = new AbortController();
    const result = f.security.conversationContext("alice", abort.signal);
    const rejected = assert.rejects(result, /cancelled|sign-in changed/);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.keys(), 1);
    if (mode === "abort") abort.abort();
    else f.switchAccount();
    release();
    await rejected;
    assert.equal(f.calls.length, 0);
    assert.equal(f.saved.size, 0);
    assert.deepEqual(f.deleted, ["11111111-1111-4111-8111-111111111111"]);
  });
}

test("Live setup does not replace another account's existing phone binding", async () => {
  const f = nativeLiveFixture();
  await f.security.conversationContext("alice", new AbortController().signal);
  const before = [...f.saved];
  const count = f.calls.length;
  await assert.rejects(
    f.security.conversationContext("bob", new AbortController().signal),
    /binding differs/,
  );
  assert.deepEqual([...f.saved], before);
  assert.equal(f.keys(), 1);
  assert.equal(f.calls.length, count);
});
