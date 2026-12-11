const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("../frontend/node_modules/typescript");

const base = require("../mobile/app.json").expo;
const profiles = require("../mobile/eas.json").build;
function config(env = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync("mobile/app.config.js", "utf8"), {
    module,
    process: { env },
    URL,
    require(name) {
      if (name === "./eas.json") return { build: profiles };
      assert.equal(name, "./app.json");
      return { expo: base };
    },
  });
  return JSON.parse(JSON.stringify(module.exports()));
}

function withoutPlatformPlugin(value) {
  return {
    ...value,
    android: {
      ...value.android,
      blockedPermissions: value.android.blockedPermissions.includes(
        "android.permission.SYSTEM_ALERT_WINDOW",
      )
        ? value.android.blockedPermissions
        : [
            "android.permission.SYSTEM_ALERT_WINDOW",
            ...value.android.blockedPermissions,
          ],
    },
    plugins: value.plugins.filter(
      (item) =>
        item !== "./plugins/with-assistant-live-audio" &&
        (!Array.isArray(item) ||
          ![
            "./plugins/with-assistant-live-audio",
            "./plugins/with-assistant-platform",
            "./plugins/with-assistant-wake",
            "./plugins/with-assistant-execution",
            "react-native-audio-api",
          ].includes(item[0])),
    ),
  };
}

test("normal app identity, backend profiles and existing plugins are preserved", () => {
  assert.deepEqual(withoutPlatformPlugin(config()), base);
  assert.deepEqual(
    withoutPlatformPlugin(
      config({
        APP_VARIANT: "production",
        EXPO_PUBLIC_ASSISTANT_NATIVE_TEST: "false",
      }),
    ),
    base,
  );
  assert.equal(profiles.preview.env.EXPO_PUBLIC_APP_ENV, "production");
  assert.equal(
    profiles.preview.env.EXPO_PUBLIC_API_URL,
    profiles.production.env.EXPO_PUBLIC_API_URL,
  );
  for (const profile of [profiles.preview, profiles.production]) {
    assert.equal(profile.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED, "true");
    assert.equal(profile.autoIncrement, true);
    const normal = config(profile.env);
    assert.deepEqual(withoutPlatformPlugin(normal), base);
    assert.equal(
      normal.plugins.find(
        (plugin) =>
          Array.isArray(plugin) &&
          plugin[0] === "./plugins/with-assistant-execution",
      )[1].enabled,
      false,
    );
    assert.equal(
      normal.plugins.find(
        (plugin) =>
          Array.isArray(plugin) &&
          plugin[0] === "./plugins/with-assistant-wake",
      )[1].enabled,
      false,
    );
  }
});

test("live audio reuses the microphone service without extra codecs or task-removal restart", () => {
  const plugin = config(profiles.preview.env).plugins.find(
    (value) => Array.isArray(value) && value[0] === "react-native-audio-api",
  );
  assert.equal(plugin[1].enableFFmpeg, false);
  assert.equal(plugin[1].disableStaticExternalLibs, true);
  assert.equal(plugin[1].iosBackgroundMode, false);
  assert.equal(
    config().plugins.find(
      (value) => Array.isArray(value) && value[0] === "react-native-audio-api",
    )[1].androidForegroundService,
    false,
  );
  assert.equal(plugin[1].androidForegroundService, true);
  assert.deepEqual(plugin[1].androidFSTypes, ["microphone"]);
  assert.equal(plugin[1].androidFSStopWithTask, true);
  assert.deepEqual(plugin[1].androidPermissions, [
    "android.permission.RECORD_AUDIO",
    "android.permission.MODIFY_AUDIO_SETTINGS",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MICROPHONE",
    "android.permission.POST_NOTIFICATIONS",
  ]);
});

test("live-audio build integration preserves host configuration and is idempotent", () => {
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync("mobile/plugins/with-assistant-live-audio.js", "utf8"),
    {
      module,
      require(name) {
        assert.equal(name, "expo/config-plugins");
        return {
          withProjectBuildGradle: (value, action) => action(value),
          withAndroidManifest: (value, action) => action(value),
        };
      },
    },
  );
  const original = "// retained host configuration\n";
  const config = { modResults: { language: "groovy", contents: original } };
  const result = module.exports(config);
  assert.ok(result.modResults.contents.startsWith(original));
  const once = result.modResults.contents;
  assert.equal(module.exports(result).modResults.contents, once);
  result.modResults.manifest = {
    "uses-permission": [
      { $: { "android:name": "android.permission.RECORD_AUDIO" } },
      {
        $: {
          "android:name": "android.permission.SYSTEM_ALERT_WINDOW",
          "tools:node": "remove",
        },
      },
    ],
  };
  module.exports(result, { enabled: true });
  module.exports(result, { enabled: true });
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.modResults.manifest["uses-permission"])),
    [
      { $: { "android:name": "android.permission.RECORD_AUDIO" } },
      { $: { "android:name": "android.permission.SYSTEM_ALERT_WINDOW" } },
    ],
  );
  assert.throws(() =>
    module.exports({ modResults: { language: "kotlin", contents: original } }),
  );
});

test("Android variants block broad storage; only Live-enabled builds permit the opt-in floating control", () => {
  const variants = [
    config(),
    config(profiles.production.env),
    config(profiles["assistant-verification"].env),
    config({
      ...profiles["assistant-volume-verification"].env,
      ASSISTANT_VOLUME_TEST_API_ORIGIN: "https://volume.fixture.invalid",
      EXPO_PUBLIC_API_URL: "https://volume.fixture.invalid",
    }),
  ];
  const unnecessary = [
    "android.permission.SYSTEM_ALERT_WINDOW",
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
  ];
  const {
    addBlockedPermissions,
  } = require("../mobile/node_modules/@expo/config-plugins/build/android/Permissions");
  for (const variant of variants) {
    const blocked = variant.android.blockedPermissions;
    const liveOverlay = variant.plugins.find(
      (item) =>
        Array.isArray(item) &&
        item[0] === "./plugins/with-assistant-live-audio",
    )[1].enabled;
    assert.equal(
      blocked.includes("android.permission.SYSTEM_ALERT_WINDOW"),
      !liveOverlay,
    );
    for (const permission of unnecessary.filter(
      (permission) =>
        !liveOverlay || !permission.endsWith("SYSTEM_ALERT_WINDOW"),
    ))
      assert.ok(blocked.includes(permission), variant.name);
    assert.ok(!blocked.includes("android.permission.RECORD_AUDIO"));
    for (const name of ["READ_CONTACTS", "CALL_PHONE"]) {
      assert.equal(
        variant.android.permissions?.includes(`android.permission.${name}`) ??
          false,
        variant.android.package === "ai.contexify.app.assistantvolumetest" &&
          liveOverlay,
      );
    }
    if (variant.android.package !== "ai.contexify.app.assistantverification") {
      for (const permission of [
        "INTERNET",
        "MODIFY_AUDIO_SETTINGS",
        "POST_NOTIFICATIONS",
        "RECEIVE_BOOT_COMPLETED",
      ]) {
        assert.ok(!blocked.includes(`android.permission.${permission}`));
      }
      assert.ok(!blocked.includes("com.android.alarm.permission.SET_ALARM"));
    }
    // Exercise Expo's installed manifest transform: dependency grants are replaced
    // with merger removal directives, while legitimate microphone access survives.
    const microphone = {
      $: { "android:name": "android.permission.RECORD_AUDIO" },
    };
    const manifest = {
      manifest: {
        "uses-permission": [
          ...unnecessary.map((permission) => ({
            $: { "android:name": permission },
          })),
          microphone,
        ],
      },
    };
    const transformed = addBlockedPermissions(manifest, blocked);
    const permissions = transformed.manifest["uses-permission"];
    for (const permission of unnecessary) {
      assert.deepEqual(
        permissions.filter((entry) => entry.$["android:name"] === permission),
        [
          {
            $: {
              "android:name": permission,
              ...(blocked.includes(permission)
                ? { "tools:node": "remove" }
                : {}),
            },
          },
        ],
      );
    }
    assert.ok(permissions.includes(microphone));
    const snapshot = JSON.parse(JSON.stringify(transformed));
    assert.deepEqual(addBlockedPermissions(transformed, blocked), snapshot);
  }
});

test("wake native opt-in is restricted to the signed-in test build configuration", () => {
  const wake = (value) =>
    value.plugins.find(
      (item) =>
        Array.isArray(item) && item[0] === "./plugins/with-assistant-wake",
    )[1];
  assert.equal(wake(config()).enabled, false);
  assert.equal(
    wake(config(profiles["assistant-verification"].env)).enabled,
    false,
  );
  assert.equal(
    wake(
      config({
        ...profiles["assistant-volume-verification"].env,
        ASSISTANT_VOLUME_TEST_API_ORIGIN: "https://volume.fixture.invalid",
        EXPO_PUBLIC_API_URL: "https://volume.fixture.invalid",
      }),
    ).enabled,
    true,
  );
  assert.equal(
    require("../mobile/react-native.config.js").dependencies[
      "@siteed/sherpa-onnx.rn"
    ].platforms.ios,
    null,
  );
});

test("Apple companion wiring is confined to isolated native test variants", () => {
  const plugin = (value) =>
    value.plugins.find(
      (item) =>
        Array.isArray(item) && item[0] === "./plugins/with-assistant-platform",
    );
  assert.deepEqual(plugin(config())[1], {
    enabled: false,
    voiceEnabled: false,
  });
  assert.deepEqual(
    plugin(config({ EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED: "true" }))[1],
    { enabled: false, voiceEnabled: false },
  );
  const offline = config(profiles["assistant-verification"].env);
  assert.equal(plugin(offline)[1].enabled, false);
  const online = config({
    ...profiles["assistant-volume-verification"].env,
    ASSISTANT_VOLUME_TEST_API_ORIGIN: "https://volume.fixture.invalid",
    EXPO_PUBLIC_API_URL: "https://volume.fixture.invalid",
  });
  assert.equal(plugin(online)[1].enabled, true);
});

test("verification config has its own identity, no OTA and no app network permission", () => {
  const profile = profiles["assistant-verification"];
  assert.equal(
    profile.extends,
    undefined,
    "Test builds must not inherit a production API target.",
  );
  assert.equal(
    new URL(profile.env.EXPO_PUBLIC_API_URL).hostname,
    "assistant-verification.invalid",
  );
  const isolated = config(profile.env);
  assert.equal(isolated.name, "Contexify Assistant Test");
  assert.equal(
    isolated.android.package,
    "ai.contexify.app.assistantverification",
  );
  assert.notEqual(isolated.android.package, base.android.package);
  assert.notEqual(isolated.ios.bundleIdentifier, base.ios.bundleIdentifier);
  assert.notEqual(isolated.scheme, base.scheme);
  assert.equal(isolated.updates.enabled, false);
  assert.ok(
    isolated.android.blockedPermissions.includes("android.permission.INTERNET"),
  );
  assert.ok(
    isolated.android.blockedPermissions.includes(
      "android.permission.MODIFY_AUDIO_SETTINGS",
    ),
  );
  assert.ok(
    isolated.android.blockedPermissions.includes(
      "com.android.alarm.permission.SET_ALARM",
    ),
  );
  assert.ok(
    isolated.android.blockedPermissions.includes(
      "android.permission.ACCESS_NETWORK_STATE",
    ),
  );
  assert.ok(
    !isolated.plugins.includes("@react-native-google-signin/google-signin"),
  );
  assert.deepEqual(
    withoutPlatformPlugin(config()),
    base,
    "Evaluating the test variant must not mutate normal app settings.",
  );
});

test("shared execution opt-in is a native config change and cannot enable the offline app", () => {
  const enabled = config({
    ...profiles["assistant-volume-verification"].env,
    ASSISTANT_VOLUME_TEST_API_ORIGIN: "https://volume.fixture.invalid",
    EXPO_PUBLIC_API_URL: "https://volume.fixture.invalid",
  });
  assert.equal(
    enabled.plugins.find(
      (plugin) =>
        Array.isArray(plugin) &&
        plugin[0] === "./plugins/with-assistant-execution",
    )[1].enabled,
    true,
  );
  assert.equal(enabled.android.package, "ai.contexify.app.assistantvolumetest");
  assert.notEqual(enabled.android.package, base.android.package);
  assert.equal(enabled.updates.enabled, false);
  assert.throws(
    () => config({ EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED: "true" }),
    /restricted to the separate test variant/,
  );
  assert.throws(
    () =>
      config({
        ...profiles["assistant-verification"].env,
        EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED: "true",
      }),
    /cannot enable device actions/,
  );
});

test("online volume variant fails before a build if the test backend is missing or production", () => {
  const profile = profiles["assistant-volume-verification"];
  assert.equal(profile.extends, undefined);
  for (const origin of [
    undefined,
    "http://volume.fixture.invalid",
    "https://volume.fixture.invalid/path",
    profiles.production.env.EXPO_PUBLIC_API_URL,
  ]) {
    assert.throws(
      () =>
        config({
          ...profile.env,
          ASSISTANT_VOLUME_TEST_API_ORIGIN: origin,
          EXPO_PUBLIC_API_URL: origin,
        }),
      /separate HTTPS test API origin/,
    );
  }
  assert.throws(
    () =>
      config({
        ...profile.env,
        ASSISTANT_VOLUME_TEST_API_ORIGIN: "https://volume.fixture.invalid",
        EXPO_PUBLIC_API_URL: profiles.production.env.EXPO_PUBLIC_API_URL,
      }),
    /matching public API URL/,
  );
});

test("native manifest opt-in is explicit, preserves other metadata and is idempotent", () => {
  let transform;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync("mobile/plugins/with-assistant-execution.js", "utf8"),
    {
      module,
      require(name) {
        assert.equal(name, "expo/config-plugins");
        return {
          withAndroidManifest(config, callback) {
            transform = callback;
            return config;
          },
        };
      },
    },
  );
  module.exports({}, { enabled: true });
  const manifest = {
    $: {},
    application: [
      {
        $: {},
        "meta-data": [
          {
            $: {
              "android:name": "other-metadata",
              "android:value": "preserved",
            },
          },
          {
            $: {
              "android:name": "ai.contexify.assistant.EXECUTION_ENABLED",
              "android:value": "false",
            },
          },
        ],
      },
    ],
  };
  const mod = { modResults: { manifest } };
  transform(mod);
  transform(mod);
  assert.equal(manifest.application[0]["meta-data"].length, 2);
  assert.equal(
    manifest.application[0]["meta-data"][0].$["android:value"],
    "preserved",
  );
  assert.equal(
    manifest.application[0]["meta-data"][1].$["android:value"],
    "true",
  );
  assert.equal(
    manifest.application[0]["meta-data"][1].$["tools:replace"],
    "android:value",
  );
  assert.equal(manifest.$["xmlns:tools"], "http://schemas.android.com/tools");
  // Reusing a previously enabled generated project must explicitly turn execution off.
  module.exports({});
  transform(mod);
  transform(mod);
  assert.equal(manifest.application[0]["meta-data"].length, 2);
  assert.equal(
    manifest.application[0]["meta-data"][1].$["android:value"],
    "false",
  );
  assert.equal(
    manifest.application[0]["meta-data"][0].$["android:value"],
    "preserved",
  );
  assert.throws(
    () => module.exports({}, { enabled: "true" }),
    /must be boolean/,
  );
});

test("mismatched test-entry/native-identity flags fail the build configuration", () => {
  for (const env of [
    { APP_VARIANT: "assistant-verification" },
    { EXPO_PUBLIC_ASSISTANT_NATIVE_TEST: "true" },
    { APP_VARIANT: "production", EXPO_PUBLIC_ASSISTANT_NATIVE_TEST: "true" },
    {
      APP_VARIANT: "assistant-verification",
      EXPO_PUBLIC_ASSISTANT_NATIVE_TEST: "false",
    },
  ])
    assert.throws(
      () => config(env),
      /both the isolated native variant and test entry/,
    );
});

test("verification entry never imports the normal app, accounts or backend transport", () => {
  for (const testMode of [true, false]) {
    const imported = [];
    const registered = [];
    const sentinel = {};
    const code = ts.transpileModule(
      fs.readFileSync("mobile/index.ts", "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
        },
      },
    ).outputText;
    vm.runInNewContext(code, {
      exports: {},
      process: { env: { EXPO_PUBLIC_ASSISTANT_NATIVE_TEST: String(testMode) } },
      require(name) {
        imported.push(name);
        if (name === "expo")
          return {
            registerRootComponent: (component) => registered.push(component),
          };
        assert.equal(
          name,
          testMode ? "./src/testing/AssistantNativeVerificationApp" : "./App",
        );
        return { default: sentinel };
      },
    });
    assert.deepEqual(registered, [sentinel]);
    assert.equal(imported.length, 2);
  }
});

test("native-version and package versions match and separate Live from the old runtime", () => {
  assert.equal(base.version, "1.4.4");
  assert.equal(base.runtimeVersion.policy, "appVersion");
  assert.equal(require("../mobile/package.json").version, base.version);
  const lock = require("../mobile/package-lock.json");
  assert.equal(lock.version, base.version);
  assert.equal(lock.packages[""].version, base.version);
});

test("normal Talk entry stays unavailable on unsupported native platforms and guest sessions", () => {
  const source = ts.createSourceFile(
    "App.tsx",
    fs.readFileSync("mobile/App.tsx", "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let expression;
  function visit(node) {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(source) === "ChatInput"
    ) {
      const attribute = node.attributes.properties.find(
        (item) =>
          ts.isJsxAttribute(item) && item.name.getText(source) === "onTalk",
      );
      expression = attribute.initializer.expression.getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(expression);
  const script = ts.transpileModule(
    `const handler = ${expression}; if (handler) handler();`,
    {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    },
  ).outputText;
  for (const [os, version, user, expected] of [
    ["android", 31, { id: "signed-in-user" }, 1],
    ["android", 37, { id: "signed-in-user" }, 1],
    ["android", 30, { id: "signed-in-user" }, 0],
    ["ios", 37, { id: "signed-in-user" }, 0],
    ["android", 37, { id: "guest_synthetic" }, 0],
    ["android", 37, null, 0],
  ]) {
    let opened = 0;
    vm.runInNewContext(script, {
      Platform: { OS: os, Version: version },
      isAuthReady: true,
      currentUser: user,
      process: { env: { EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED: "true" } },
      openVoiceChat: () => {
        opened++;
      },
    });
    assert.equal(opened, expected, `${os} ${version}`);
  }
});
