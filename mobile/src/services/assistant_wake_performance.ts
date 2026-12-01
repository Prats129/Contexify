import { AppState } from "react-native";
import {
  assistantWake,
  type WakePerformanceSnapshot,
} from "../../modules/assistant-wake";
import { createMobileWakeAdapter } from "./assistant_wake";

export interface WakePerformanceResult {
  kind: "baseline" | "wake";
  duration_ms: number;
  cpu_ms: number;
  before_pss_kib: number;
  listening_pss_kib: number | null;
  after_pss_kib: number;
  native_heap_delta_bytes: number;
  charge_used_uah: number | null;
  listening_ms: number | null;
  detected: boolean | null;
  sample_cost_ms: number;
}

function validate(value: WakePerformanceSnapshot): WakePerformanceSnapshot {
  for (const name of [
    "elapsed_ms",
    "cpu_ms",
    "pss_kib",
    "native_heap_bytes",
    "sample_cost_ms",
  ] as const) {
    if (
      typeof value?.[name] !== "number" ||
      !Number.isFinite(value[name]) ||
      value[name] < 0
    )
      throw new Error("Invalid performance sample");
  }
  if (
    typeof value.charging !== "boolean" ||
    typeof value.recording !== "boolean" ||
    (value.charge_uah !== null &&
      (!Number.isFinite(value.charge_uah) || value.charge_uah < 0))
  )
    throw new Error("Invalid performance sample");
  return value;
}

/** Bounded, volatile diagnostics. Reuses wake capture without ASR/planning/actions. */
export async function measureWakePerformance(
  kind: "baseline" | "wake",
  consent: boolean,
  signal: AbortSignal,
  onListening: () => void,
): Promise<WakePerformanceResult> {
  if (
    !consent ||
    !["baseline", "wake"].includes(kind) ||
    signal.aborted ||
    AppState.currentState !== "active"
  )
    throw new Error("Local check requires current consent and foreground");
  const native = assistantWake();
  if (!native?.available() || typeof native.performanceSnapshot !== "function")
    throw new Error("Local check requires a compatible build");
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const lifecycle = AppState.addEventListener("change", (state) => {
    if (state !== "active") abort();
  });
  const deadline = setTimeout(abort, 45000);
  const snapshot = async () => {
    if (controller.signal.aborted) throw new Error("Local check stopped");
    const sample = validate(await native.performanceSnapshot!(true));
    if (controller.signal.aborted) throw new Error("Local check stopped");
    return sample;
  };

  const collect = async (): Promise<WakePerformanceResult> => {
    const before = await snapshot();
    if (before.recording) throw new Error("Another wake capture is active");
    const phase: {
      sample: Promise<WakePerformanceSnapshot | null> | null;
      readyAt: number | null;
    } = {
      sample: null,
      readyAt: null,
    };
    let detected: boolean | null = null;
    if (kind === "baseline") {
      await new Promise<void>((resolve, reject) => {
        const stopped = () => {
          clearTimeout(timer);
          reject(new Error("Local check stopped"));
        };
        const timer = setTimeout(() => {
          controller.signal.removeEventListener("abort", stopped);
          resolve();
        }, 30000);
        controller.signal.addEventListener("abort", stopped, { once: true });
      });
    } else {
      detected = await createMobileWakeAdapter().listen(
        controller.signal,
        () => {
          if (controller.signal.aborted) return;
          phase.readyAt = performance.now();
          phase.sample = snapshot().catch(() => null);
          onListening();
        },
      );
    }
    const stoppedAt = performance.now();
    const active = phase.sample ? await phase.sample : null;
    const after = await snapshot();
    if (after.recording) throw new Error("Wake capture has not released");
    if (after.elapsed_ms < before.elapsed_ms || after.cpu_ms < before.cpu_ms)
      throw new Error("Inconsistent performance sample");
    const charge =
      before.charge_uah !== null &&
      after.charge_uah !== null &&
      !before.charging &&
      !after.charging &&
      before.charge_uah >= after.charge_uah
        ? before.charge_uah - after.charge_uah
        : null;
    return {
      kind,
      duration_ms: after.elapsed_ms - before.elapsed_ms,
      cpu_ms: after.cpu_ms - before.cpu_ms,
      before_pss_kib: before.pss_kib,
      listening_pss_kib: active?.recording ? active.pss_kib : null,
      after_pss_kib: after.pss_kib,
      native_heap_delta_bytes:
        after.native_heap_bytes - before.native_heap_bytes,
      charge_used_uah: charge,
      listening_ms:
        phase.readyAt === null ? null : Math.max(0, stoppedAt - phase.readyAt),
      detected,
      sample_cost_ms:
        before.sample_cost_ms +
        after.sample_cost_ms +
        (active?.sample_cost_ms ?? 0),
    };
  };

  try {
    return await Promise.race([
      collect(),
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Local check stopped")),
          { once: true },
        ),
      ),
    ]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
    lifecycle.remove();
    controller.abort();
  }
}
