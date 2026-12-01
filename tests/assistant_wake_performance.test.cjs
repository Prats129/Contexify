const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");

function fixture(options = {}) {
  const listeners = new Set();
  const state = {
    currentState: "active",
    addEventListener(_, listener) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  let snapshots = 0,
    listens = 0,
    captureSignal;
  const native = {
    available: () => true,
    async performanceSnapshot(consent) {
      assert.equal(consent, true);
      const n = snapshots++;
      return {
        elapsed_ms: n * 1000,
        cpu_ms: n * 10,
        pss_kib: 100 + n,
        native_heap_bytes: 1000 + n,
        sample_cost_ms: 2,
        charge_uah: 10000 - n,
        charging: false,
        recording: options.kind !== "baseline" && n === 1,
        ...options.sample?.(n),
      };
    },
  };
  if (options.oldBinary) delete native.performanceSnapshot;
  const load = createTypeScriptLoader({
    "react-native": { AppState: state },
    "../../modules/assistant-wake": { assistantWake: () => native },
    "./assistant_wake": {
      createMobileWakeAdapter: () => ({
        async listen(signal, ready) {
          listens++;
          captureSignal = signal;
          ready();
          if (options.listen) return options.listen(signal);
          await Promise.resolve();
          return true;
        },
      }),
    },
  });
  return {
    measure: load("mobile/src/services/assistant_wake_performance.ts")
      .measureWakePerformance,
    state,
    listeners,
    get snapshots() {
      return snapshots;
    },
    get listens() {
      return listens;
    },
    get captureSignal() {
      return captureSignal;
    },
    background() {
      state.currentState = "background";
      for (const fn of listeners) fn("background");
    },
  };
}

test("performance check rejects missing consent, background and old binaries before capture", async () => {
  for (const mode of ["consent", "background", "oldBinary", "aborted"]) {
    const f = fixture({ oldBinary: mode === "oldBinary" });
    const controller = new AbortController();
    if (mode === "background") f.background();
    if (mode === "aborted") controller.abort();
    await assert.rejects(
      f.measure("wake", mode !== "consent", controller.signal, () => {}),
    );
    assert.equal(f.snapshots, 0);
    assert.equal(f.listens, 0);
    assert.equal(f.listeners.size, 0);
  }
});

test("wake sample exposes only aggregate numbers after capture cleanup", async () => {
  const f = fixture();
  let ready = 0;
  const result = await f.measure(
    "wake",
    true,
    new AbortController().signal,
    () => ready++,
  );
  assert.equal(ready, 1);
  assert.equal(f.listens, 1);
  assert.equal(f.snapshots, 3);
  assert.equal(result.detected, true);
  assert.equal(result.cpu_ms, 20);
  assert.equal(result.listening_pss_kib, 101);
  assert.equal(result.charge_used_uah, 2);
  assert.deepEqual(
    Object.keys(result).sort(),
    [
      "kind",
      "duration_ms",
      "cpu_ms",
      "before_pss_kib",
      "listening_pss_kib",
      "after_pss_kib",
      "native_heap_delta_bytes",
      "charge_used_uah",
      "listening_ms",
      "detected",
      "sample_cost_ms",
    ].sort(),
  );
  assert.equal(f.captureSignal.aborted, true);
  assert.equal(f.listeners.size, 0);
});

test("quiet baseline never starts wake capture or requires microphone permission", async (t) => {
  const original = global.setTimeout;
  global.setTimeout = (fn, delay, ...args) =>
    original(fn, delay === 30000 ? 1 : delay, ...args);
  t.after(() => {
    global.setTimeout = original;
  });
  const f = fixture({ kind: "baseline" });
  const result = await f.measure(
    "baseline",
    true,
    new AbortController().signal,
    () => assert.fail("baseline listening"),
  );
  assert.equal(f.listens, 0);
  assert.equal(f.snapshots, 2);
  assert.equal(result.detected, null);
  assert.equal(result.listening_pss_kib, null);
  assert.equal(result.listening_ms, null);
});

test("unsupported or charging counters are inconclusive; invalid memory/capture states fail closed", async () => {
  for (const sample of [
    () => ({ charge_uah: null }),
    () => ({ charging: true }),
  ]) {
    const f = fixture({ sample });
    const result = await f.measure(
      "wake",
      true,
      new AbortController().signal,
      () => {},
    );
    assert.equal(result.charge_used_uah, null);
  }
  for (const sample of [
    () => ({ pss_kib: NaN }),
    () => ({ recording: true }),
    (n) => (n === 2 ? { recording: true } : {}),
    (n) => (n === 0 ? { elapsed_ms: 1000 } : n === 2 ? { elapsed_ms: 0 } : {}),
  ]) {
    const f = fixture({ sample });
    await assert.rejects(
      f.measure("wake", true, new AbortController().signal, () => {}),
    );
    assert.equal(f.listeners.size, 0);
  }
});

test("consent cancellation or leaving aborts capture and discards incomplete measurements", async () => {
  for (const reason of ["cancel", "background"]) {
    let released;
    const f = fixture({
      listen: (signal) =>
        new Promise((resolve) => {
          released = () => resolve(false);
          signal.addEventListener("abort", released, { once: true });
        }),
    });
    const controller = new AbortController();
    const pending = f.measure("wake", true, controller.signal, () => {
      queueMicrotask(() =>
        reason === "cancel" ? controller.abort() : f.background(),
      );
    });
    await assert.rejects(pending, /stopped/);
    assert.equal(f.captureSignal.aborted, true);
    assert.equal(f.listeners.size, 0);
    released();
  }
});
