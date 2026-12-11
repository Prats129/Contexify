/* Verify Android build inputs without running dependency hooks or downloading files. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const manifest = require("../native-dependencies.json");

const MOBILE_ROOT = path.resolve(__dirname, "..");
const PACKAGE = "node_modules/@siteed/sherpa-onnx.rn";

function fail(reason) {
  throw new Error(
    `Native dependency verification failed: ${reason}. Restore reviewed project files; for dependencies, reinstall with npm ci --ignore-scripts. Do not run the vendor installer.`,
  );
}

function relativeParts(value) {
  if (typeof value !== "string" || !value || /[\\:]/.test(value))
    fail("invalid path");
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === ".."))
    fail("invalid path");
  return parts;
}

function checkedPath(root, relative, directory = false) {
  let current = root;
  const parts = relativeParts(relative);
  for (let index = -1; index < parts.length; index++) {
    if (index >= 0) current = path.join(current, parts[index]);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      fail("missing input");
    }
    if (stat.isSymbolicLink()) fail("linked input");
    const isDirectory = index < parts.length - 1 || directory;
    if (isDirectory ? !stat.isDirectory() : !stat.isFile())
      fail("unexpected input type");
  }
  return current;
}

function readJson(root, relative) {
  const file = checkedPath(root, relative);
  if (fs.statSync(file).size > 4 * 1024 * 1024) fail("oversized metadata");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fail("invalid metadata");
  }
}

function verifyInstallPolicy(mobileRoot) {
  const file = checkedPath(mobileRoot, ".npmrc");
  if (fs.statSync(file).size > 1024) fail("unexpected npm policy");
  const lines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[#;]/.test(line));
  if (
    lines.length !== 2 ||
    !lines.includes("engine-strict=true") ||
    !lines.includes("ignore-scripts=true")
  )
    fail("unexpected npm policy");
}

// EAS excludes .npmrc to avoid uploading credentials. Recreate only public policy
// before dependency installation; never overwrite an existing/custom file.
function installPolicy({ mobileRoot = MOBILE_ROOT } = {}) {
  checkedPath(mobileRoot, "package.json");
  const file = path.join(mobileRoot, ".npmrc");
  if (!fs.existsSync(file))
    fs.writeFileSync(file, "engine-strict=true\nignore-scripts=true\n", {
      flag: "wx",
    });
  verifyInstallPolicy(mobileRoot);
}

function verifyNativeDependencies({
  mobileRoot = MOBILE_ROOT,
  lock = manifest,
} = {}) {
  verifyInstallPolicy(mobileRoot);
  if (!lock || typeof lock !== "object") fail("invalid native lock");
  const entries = lock.android_files;
  if (
    lock.schema_version !== 1 ||
    lock.wrapper?.name !== "@siteed/sherpa-onnx.rn" ||
    ![
      lock.wrapper.version,
      lock.sherpa_version,
      lock.onnx_runtime_version,
    ].every((v) => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v)) ||
    typeof lock.wrapper.npm_integrity !== "string" ||
    !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(lock.wrapper.npm_integrity) ||
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 128
  )
    fail("invalid native lock");
  const expected = new Set();
  const sources = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") fail("invalid native lock entry");
    relativeParts(entry.target);
    relativeParts(entry.source);
    if (
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size <= 0 ||
      entry.size > 32 * 1024 * 1024 ||
      expected.has(entry.target) ||
      sources.has(entry.source)
    )
      fail("invalid native lock entry");
    if (
      !entry.target.startsWith("android/src/main/jniLibs/") &&
      !entry.target.startsWith("prebuilt/include/") &&
      entry.target !== "prebuilt/android/build-metadata.json"
    )
      fail("unexpected native target");
    expected.add(entry.target);
    sources.add(entry.source);
  }

  const app = readJson(mobileRoot, "package.json");
  const npmLock = readJson(mobileRoot, "package-lock.json");
  const installed = readJson(mobileRoot, `${PACKAGE}/package.json`);
  const locked = npmLock.packages?.[PACKAGE];
  if (
    app.dependencies?.[lock.wrapper.name] !== lock.wrapper.version ||
    installed.name !== lock.wrapper.name ||
    installed.version !== lock.wrapper.version ||
    installed.sherpaOnnxVersion !== lock.sherpa_version ||
    locked?.version !== lock.wrapper.version ||
    locked?.integrity !== lock.wrapper.npm_integrity
  )
    fail("wrapper or npm lock mismatch");

  const packageRoot = checkedPath(mobileRoot, PACKAGE, true);
  for (const entry of entries) {
    const file = checkedPath(packageRoot, entry.target);
    if (
      fs.statSync(file).size !== entry.size ||
      crypto
        .createHash("sha256")
        .update(fs.readFileSync(file))
        .digest("hex") !== entry.sha256
    )
      fail("changed native input");
  }
  const metadata = readJson(
    packageRoot,
    "prebuilt/android/build-metadata.json",
  );
  if (
    metadata.sherpaOnnxVersion !== lock.sherpa_version ||
    metadata.onnxRuntimeVersion !== lock.onnx_runtime_version
  )
    fail("native version mismatch");

  // Extra headers can shadow approved includes; extra JNI libraries can be packaged.
  let visited = 0;
  function walk(relative) {
    const directory = checkedPath(packageRoot, relative, true);
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      if (++visited > 1024) fail("unexpected native tree size");
      const child = `${relative}/${item.name}`;
      if (item.isSymbolicLink()) fail("linked native input");
      if (item.isDirectory()) walk(child);
      else if (!item.isFile() || !expected.has(child))
        fail("unapproved native input");
    }
  }
  walk("android/src/main/jniLibs");
  walk("prebuilt/include");

  const notices = lock.android_notices;
  if (
    !notices ||
    notices.onnx_runtime_version !== lock.onnx_runtime_version ||
    notices.sherpa_version !== lock.sherpa_version ||
    !/^[a-f0-9]{40}$/.test(notices.source_commit) ||
    !Array.isArray(notices.files) ||
    !notices.files.length ||
    notices.files.length > 32
  )
    fail("invalid native notices lock");
  const noticePaths = new Set();
  for (const entry of notices.files) {
    if (
      !entry ||
      typeof entry.path !== "string" ||
      !entry.path.startsWith(
        "modules/assistant-wake/licenses/assistant-wake-notices/",
      ) ||
      !/^[a-f0-9]{64}$/.test(entry.sha256_lf) ||
      noticePaths.has(entry.path)
    )
      fail("invalid native notice entry");
    noticePaths.add(entry.path);
    const file = checkedPath(mobileRoot, entry.path);
    const size = fs.statSync(file).size;
    if (!size || size > 2 * 1024 * 1024) fail("invalid native notice size");
    // Git checkouts on Windows may use CRLF. Preserve every other source byte.
    const bytes = fs.readFileSync(file).toString("utf8").replace(/\r\n/g, "\n");
    if (
      crypto.createHash("sha256").update(bytes).digest("hex") !==
      entry.sha256_lf
    )
      fail("changed native notice");
  }
  for (const name of [
    "ONNXRUNTIME-MIT.txt",
    "ONNXRUNTIME-THIRD-PARTY-NOTICES.txt",
    "SHERPA-THIRD-PARTY-NOTICES.txt",
    "ANDROID-RUNTIME-THIRD-PARTY-NOTICES.txt",
  ]) {
    if (
      !noticePaths.has(
        `modules/assistant-wake/licenses/assistant-wake-notices/${name}`,
      )
    )
      fail("missing required native notice");
  }
  return {
    verified_files: entries.length,
    verified_notices: notices.files.length,
    sherpa_version: lock.sherpa_version,
    onnx_runtime_version: lock.onnx_runtime_version,
  };
}

module.exports = { installPolicy, verifyNativeDependencies };

if (require.main === module) {
  try {
    if (process.argv.length === 3 && process.argv[2] === "--install-policy") {
      installPolicy();
      console.log(
        "Public mobile install policy verified; dependency install hooks remain disabled.",
      );
    } else {
      if (process.argv.length !== 2) fail("unexpected arguments");
      const result = verifyNativeDependencies();
      console.log(
        `Verified ${result.verified_files} pinned Android native inputs and ${result.verified_notices} notice files; no downloads or install hooks used.`,
      );
    }
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Native dependency verification failed.",
    );
    process.exitCode = 1;
  }
}
