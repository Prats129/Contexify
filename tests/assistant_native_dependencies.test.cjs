const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const {
  installPolicy,
  verifyNativeDependencies,
} = require("../mobile/scripts/check-native-dependencies.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "contexify-native-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pkg = path.join(root, "node_modules/@siteed/sherpa-onnx.rn");
  function write(relative, value) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  }
  const integrity = `sha512-${Buffer.alloc(64, 1).toString("base64")}`;
  const version = "2.0.1";
  write(".npmrc", fs.readFileSync("mobile/.npmrc"));
  write(
    "package.json",
    JSON.stringify({ dependencies: { "@siteed/sherpa-onnx.rn": version } }),
  );
  write(
    "package-lock.json",
    JSON.stringify({
      packages: {
        "node_modules/@siteed/sherpa-onnx.rn": { version, integrity },
      },
    }),
  );
  write(
    "node_modules/@siteed/sherpa-onnx.rn/package.json",
    JSON.stringify({
      name: "@siteed/sherpa-onnx.rn",
      version,
      sherpaOnnxVersion: version,
    }),
  );
  const files = {
    "android/src/main/jniLibs/arm64-v8a/fixture.so": "native fixture",
    "prebuilt/include/fixture.h": "header fixture",
    "prebuilt/android/build-metadata.json": JSON.stringify({
      sherpaOnnxVersion: version,
      onnxRuntimeVersion: "1.28.2",
    }),
  };
  const lock = {
    schema_version: 1,
    wrapper: {
      name: "@siteed/sherpa-onnx.rn",
      version,
      npm_integrity: integrity,
    },
    sherpa_version: version,
    onnx_runtime_version: "1.28.2",
    android_files: [],
    android_notices: {
      onnx_runtime_version: "1.28.2",
      sherpa_version: version,
      source_commit: "1".repeat(40),
      files: [],
    },
  };
  for (const name of [
    "ONNXRUNTIME-MIT.txt",
    "ONNXRUNTIME-THIRD-PARTY-NOTICES.txt",
    "SHERPA-THIRD-PARTY-NOTICES.txt",
    "ANDROID-RUNTIME-THIRD-PARTY-NOTICES.txt",
  ]) {
    const relative = `modules/assistant-wake/licenses/assistant-wake-notices/${name}`;
    const text = `License fixture for ${name}\n`;
    write(relative, text);
    lock.android_notices.files.push({
      path: relative,
      sha256_lf: crypto.createHash("sha256").update(text).digest("hex"),
    });
  }
  for (const [target, payload] of Object.entries(files)) {
    write(`node_modules/@siteed/sherpa-onnx.rn/${target}`, payload);
    lock.android_files.push({
      source: `prebuilt/android/${path.basename(target)}`,
      target,
      size: Buffer.byteLength(payload),
      sha256: crypto.createHash("sha256").update(payload).digest("hex"),
    });
  }
  return {
    root,
    pkg,
    lock,
    write,
    check: () => verifyNativeDependencies({ mobileRoot: root, lock }),
  };
}

test("verified native inputs pass without a network or installer dependency", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.check(), {
    verified_files: 3,
    verified_notices: 4,
    sherpa_version: "2.0.1",
    onnx_runtime_version: "1.28.2",
  });
});

test("missing or changed bundled notices fail, including a removed lock entry", (t) => {
  const f = fixture(t);
  const file = path.join(f.root, f.lock.android_notices.files[0].path);
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, "Replaced terms\n");
  assert.throws(f.check, /changed native notice/);
  fs.unlinkSync(file);
  assert.throws(f.check, /missing input/);
  fs.writeFileSync(file, original);
  f.lock.android_notices.files.shift();
  assert.throws(f.check, /missing required native notice/);
});

test("native notices accept Windows checkout line endings without accepting text changes", (t) => {
  const f = fixture(t);
  const file = path.join(f.root, f.lock.android_notices.files[1].path);
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replace(/\n/g, "\r\n"));
  f.check();
  fs.appendFileSync(file, "extra\r\n");
  assert.throws(f.check, /changed native notice/);
});

test("notice version drift and paths outside the asset boundary fail closed", (t) => {
  const f = fixture(t);
  f.lock.android_notices.onnx_runtime_version = "1.28.1";
  assert.throws(f.check, /invalid native notices lock/);
  f.lock.android_notices.onnx_runtime_version = "1.28.2";
  f.lock.android_notices.sherpa_version = "2.0.0";
  assert.throws(f.check, /invalid native notices lock/);
  f.lock.android_notices.sherpa_version = "2.0.1";
  f.lock.android_notices.files[0].path =
    "modules/assistant-wake/licenses/assistant-wake-notices/../outside.txt";
  assert.throws(f.check, /invalid path/);
});

test("EAS bootstrap creates only public install policy and refuses overrides", (t) => {
  const f = fixture(t);
  const file = path.join(f.root, ".npmrc");
  fs.unlinkSync(file);
  installPolicy({ mobileRoot: f.root });
  assert.match(
    fs.readFileSync(file, "utf8"),
    /^engine-strict=true\nignore-scripts=true\n$/,
  );
  f.check();
  fs.writeFileSync(
    file,
    "registry=https://fixture.invalid\nignore-scripts=false\n",
  );
  const before = fs.readFileSync(file);
  assert.throws(
    () => installPolicy({ mobileRoot: f.root }),
    /unexpected npm policy/,
  );
  assert.deepEqual(fs.readFileSync(file), before);
  assert.throws(f.check, /unexpected npm policy/);
});

test("missing and same-size tampered libraries fail without repairing files", (t) => {
  const f = fixture(t);
  const file = path.join(f.pkg, f.lock.android_files[0].target);
  fs.writeFileSync(file, "native fixturE");
  assert.throws(f.check, /changed native input/);
  assert.equal(fs.readFileSync(file, "utf8"), "native fixturE");
  fs.unlinkSync(file);
  assert.throws(f.check, /missing input/);
  assert.equal(fs.existsSync(file), false);
});

test("wrapper version or npm integrity substitutions fail", (t) => {
  const f = fixture(t);
  f.write(
    "package-lock.json",
    JSON.stringify({
      packages: {
        "node_modules/@siteed/sherpa-onnx.rn": {
          version: "2.0.1",
          integrity: "sha512-other",
        },
      },
    }),
  );
  assert.throws(f.check, /wrapper or npm lock mismatch/);
  f.write(
    "package.json",
    JSON.stringify({ dependencies: { "@siteed/sherpa-onnx.rn": "2.0.2" } }),
  );
  assert.throws(f.check, /wrapper or npm lock mismatch/);
});

test("extra JNI libraries and shadow headers are rejected", (t) => {
  const f = fixture(t);
  for (const relative of [
    "android/src/main/jniLibs/arm64-v8a/extra.so",
    "prebuilt/include/shadow.h",
  ]) {
    const file = path.join(f.pkg, relative);
    fs.writeFileSync(file, "unapproved");
    assert.throws(f.check, /unapproved native input/);
    fs.unlinkSync(file);
  }
});

test("a linked include directory cannot substitute for approved inputs", (t) => {
  const f = fixture(t);
  const include = path.join(f.pkg, "prebuilt/include");
  const target = path.join(f.root, "linked-headers");
  fs.renameSync(include, target);
  fs.symlinkSync(
    target,
    include,
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.throws(f.check, /linked input/);
});

test("traversal, duplicate targets and malformed native lock records fail", (t) => {
  const f = fixture(t);
  const original = f.lock.android_files[0].target;
  f.lock.android_files[0].target = "../outside.so";
  assert.throws(f.check, /invalid path/);
  f.lock.android_files[0].target = original;
  f.lock.android_files.push({ ...f.lock.android_files[0] });
  assert.throws(f.check, /invalid native lock entry/);
  f.lock.android_files.pop();
  f.lock.android_files[0].size = Number.MAX_SAFE_INTEGER;
  assert.throws(f.check, /invalid native lock entry/);
});

test("Expo prebuild verifies Android inputs even when wake activation is off", () => {
  let action;
  let verified;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync("mobile/plugins/with-assistant-wake.js", "utf8"),
    {
      module,
      require(name) {
        if (name === "node:fs") return { mkdirSync() {}, writeFileSync() {} };
        if (name === "node:path") return path;
        if (name === "../scripts/check-native-dependencies.cjs")
          return {
            verifyNativeDependencies(options) {
              verified = options.mobileRoot;
            },
          };
        assert.equal(name, "expo/config-plugins");
        return {
          withDangerousMod(config, [platform, callback]) {
            assert.equal(platform, "android");
            action = callback;
            return config;
          },
          withAndroidManifest(config) {
            return config;
          },
          withProjectBuildGradle(config) {
            return config;
          },
        };
      },
    },
  );
  const config = {};
  assert.equal(module.exports(config, { enabled: false }), config);
  const mod = {
    modRequest: {
      projectRoot: "fixture-mobile",
      platformProjectRoot: "fixture-mobile/android",
    },
  };
  assert.equal(action(mod), mod);
  assert.equal(verified, "fixture-mobile");
});

test("wake prebuild disables test components and microphone-service permissions on production rebuild", () => {
  let manifestAction, resourceAction, written;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync("mobile/plugins/with-assistant-wake.js", "utf8"),
    {
      module,
      require(name) {
        if (name === "node:path") return path;
        if (name === "node:fs")
          return {
            mkdirSync() {},
            writeFileSync(_, text) {
              written = text;
            },
          };
        if (name === "../scripts/check-native-dependencies.cjs")
          return { verifyNativeDependencies() {} };
        assert.equal(name, "expo/config-plugins");
        return {
          withDangerousMod(config, [, action]) {
            resourceAction = action;
            return config;
          },
          withAndroidManifest(config, action) {
            manifestAction = action;
            return config;
          },
          withProjectBuildGradle(config) {
            return config;
          },
        };
      },
    },
  );
  const mod = {
    modRequest: {
      projectRoot: "fixture",
      platformProjectRoot: "fixture/android",
    },
    modResults: {
      manifest: {
        application: [{}],
        "uses-permission": [
          { $: { "android:name": "android.permission.INTERNET" } },
        ],
      },
    },
  };
  module.exports({}, { enabled: true });
  manifestAction(mod);
  resourceAction(mod);
  assert.match(written, />true</);
  assert.ok(
    mod.modResults.manifest["uses-permission"].some(
      (x) =>
        x.$["android:name"] ===
        "android.permission.FOREGROUND_SERVICE_MICROPHONE",
    ),
  );
  module.exports({}, { enabled: false });
  manifestAction(mod);
  resourceAction(mod);
  assert.match(written, />false</);
  assert.deepEqual(
    Array.from(
      mod.modResults.manifest["uses-permission"],
      (x) => x.$["android:name"],
    ),
    ["android.permission.INTERNET"],
  );
});
