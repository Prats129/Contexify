import { requireOptionalNativeModule } from "expo";

export interface WakePerformanceSnapshot {
  elapsed_ms: number;
  cpu_ms: number;
  pss_kib: number;
  native_heap_bytes: number;
  charge_uah: number | null;
  charging: boolean;
  recording: boolean;
  sample_cost_ms: number;
}

export interface AssistantWakeModule {
  handsFreeStatus?(ownerUserId: string): {
    available: boolean;
    running: boolean;
    message: string;
  };
  startHandsFree?(ownerUserId: string, consent: boolean): Promise<void>;
  stopHandsFree?(): Promise<void>;
  takeHandsFreeCommand?(ownerUserId: string): Promise<HandsFreeCommand | null>;
  completeHandsFreeCommand?(
    ownerUserId: string,
    commandId: string,
  ): Promise<void>;
  backgroundProbeStatus?(): {
    available: boolean;
    running: boolean;
    message: string;
    summary: string;
    transcript: string;
  };
  startBackgroundProbe?(consent: boolean): Promise<void>;
  stopBackgroundProbe?(): Promise<void>;
  /** Public bundled legal text only; absent in older binaries. */
  readNotice?(noticeId: string): Promise<string>;
  /** Explicit local diagnostics only; no audio, identifiers or persistence. */
  performanceSnapshot?(consent: boolean): Promise<WakePerformanceSnapshot>;
  available(): boolean;
  prepareModel(): Promise<string>;
  start(requestId: string): Promise<void>;
  /** Up to 1600 normalized mono samples per read (100 ms at 16 kHz). */
  readSamples(requestId: string): Promise<number[]>;
  stop(requestId: string): Promise<void>;
  isRecording(requestId: string): boolean;
}

export interface HandsFreeCommand {
  id: string;
  text: string;
  ownerUserId: string;
}

export function assistantWake(): AssistantWakeModule | null {
  return requireOptionalNativeModule<AssistantWakeModule>("AssistantWake");
}
