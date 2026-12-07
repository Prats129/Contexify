import { requireOptionalNativeModule, type EventSubscription } from "expo";

export interface LiveWakeState {
  running: boolean;
  phase: "waiting" | "activating" | "live" | "ending" | "stopped";
  ownerUserId?: string;
  chatSessionId?: string;
  sessionId?: string;
  id?: string;
  muted?: boolean;
  message: string;
}

export interface AssistantWakeModule {
  liveWakeState?(owner: string): LiveWakeState;
  newLiveWakeId?(): string;
  automaticWakeStopped?(owner: string): boolean;
  setAutomaticWakeStopped?(owner: string, stopped: boolean): Promise<void>;
  stopLiveWake?(owner: string, sessionId: string): Promise<void>;
  armLiveWake?(
    owner: string,
    chat: string,
    expiresAt: number,
    consent: boolean,
    sessionId: string,
  ): Promise<void>;
  claimLiveWake?(owner: string, id: string): Promise<boolean>;
  liveWakeCaptureAllowed?(owner: string, id: string): boolean;
  readyLiveWake?(owner: string, id: string): Promise<void>;
  requestLiveWake?(owner: string): Promise<void>;
  updateLiveWake?(
    owner: string,
    id: string,
    phase: string,
    muted: boolean,
  ): Promise<void>;
  completeLiveWake?(
    owner: string,
    id: string,
    successful: boolean,
  ): Promise<void>;
  addListener?(
    name: "onLiveWake",
    callback: (state: LiveWakeState) => void,
  ): EventSubscription;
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
