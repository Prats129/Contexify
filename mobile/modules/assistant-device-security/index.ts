import { requireOptionalNativeModule } from "expo";

export interface DeviceKey {
  installation_id: string;
  public_key: string;
}

export interface PercentExecutionResult {
  outcome: "verified" | "failed" | "outcome_unknown" | "cancelled";
  requested_percent: number;
  observed_percent: number | null;
  receipt_recorded: boolean;
}

export type VolumeExecutionResult = PercentExecutionResult;

interface SecurityModule {
  appleAlarmSupport?(): boolean;
  appleTimerSupport?(): boolean;
  requestAppleAlarmPermission?(): Promise<boolean>;
  readAppleAlarms?(
    origin: string,
    userId: string,
    installationId: string,
    token: string,
  ): Promise<unknown>;
  executeAppleAlarm?(
    origin: string,
    userId: string,
    installationId: string,
    token: string,
    kind: string,
    delivery: string,
    payload: string,
  ): Promise<unknown>;
  alarmHandoffSupport?(): boolean;
  executeAlarmHandoff?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    payload: string,
  ): Promise<unknown>;
  cancelAlarmHandoffs?(): Promise<void>;
  executeClockTimer?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    payload: string,
    operationId: string,
    expiresAt: number,
  ): Promise<unknown>;
  reminderSupport?(): boolean;
  readReminders?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
  ): Promise<unknown>;
  executeReminder?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    kind: string,
    payload: string,
  ): Promise<unknown>;
  listSavedReminders?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    after: string | null,
  ): Promise<unknown>;
  saveReminderCopy?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    id: string,
  ): Promise<unknown>;
  requestReminderNotifications?(): Promise<unknown>;
  cancelReminders?(): Promise<void>;
  clearReminders?(): Promise<void>;
  /** Compiled support only; never grants authority. Missing on older binaries. */
  operationCapabilitiesV2?(): unknown;
  systemControlsVersion?(): number;
  requiresActionConfirmation?(
    capability: string,
    target: string | null,
    stepCount: number,
  ): boolean;
  createApplicationPlanId?(): string;
  executeSystemControl?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    target: string | { target: string; allowUnprompted: true },
    operationId: string,
    expiresAt: number,
  ): Promise<unknown>;
  executePlanV2?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    planJson: string,
    allowUnprompted?: true,
  ): Promise<unknown>;
  reconcilePlansV2?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
  ): Promise<unknown>;
  readVolumeContext?(
    origin: string,
    userId: string,
    installationId: string,
  ): Promise<unknown>;
  executeVolumeFromContext?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    percent: number,
    contextId: string,
    allowUnprompted?: true,
  ): Promise<unknown>;
  executeVolume?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    percent: number,
    allowUnprompted?: true,
  ): Promise<unknown>;
  cancelVolume?(): Promise<void>;
  executeBrightness?(
    origin: string,
    userId: string,
    installationId: string,
    managementToken: string,
    percent: number,
    allowUnprompted?: true,
  ): Promise<unknown>;
  cancelBrightness?(): Promise<void>;
  /** Android-only, read-only hints. A report never grants execution authority. */
  deviceControlReadiness?(): Promise<unknown>;
  createKey(origin: string, userId: string): Promise<DeviceKey>;
  signChallenge(installationId: string, payload: string): Promise<string>;
  deleteKey(installationId: string): Promise<void>;
  confirmSimulation(
    installationId: string,
    payload: string,
  ): Promise<string | null>;
  signSimulationStep(installationId: string, payload: string): Promise<string>;
}

export function deviceSecurity(): SecurityModule {
  const native = requireOptionalNativeModule<SecurityModule>(
    "AssistantDeviceSecurity",
  );
  if (!native)
    throw new Error(
      "Device security requires an updated native development or release build.",
    );
  return native;
}
