import type { PercentExecutionResult } from "../../modules/assistant-device-security";
import type {
  ConversationAccess,
  ConversationOutcome,
  SystemTarget,
  OperationPlan,
  OperationResult,
  PlanningAccess,
  ReminderDraft,
  ReminderSnapshot,
  ReminderResult,
  ReminderCopyPage,
  AlarmDraft,
  AlarmHandoffResult,
  ClockTimerAction,
  AppleAlarmDraft,
  AppleAlarmSnapshot,
} from "@contexify/assistant-core";

export interface DeviceControls {
  appleAlarmSupported?(): boolean;
  appleTimerSupported?(): boolean;
  readAppleAlarms?(userId: string): Promise<AppleAlarmSnapshot>;
  createAppleAlarm?(
    userId: string,
    draft: AppleAlarmDraft,
  ): Promise<ReminderResult>;
  cancelAppleAlarm?(userId: string, id: string): Promise<ReminderResult>;
  requestAppleAlarmPermission?(): Promise<boolean>;
  alarmHandoffSupported?(): boolean;
  requestAlarmHandoff?(
    userId: string,
    draft: AlarmDraft,
  ): Promise<AlarmHandoffResult>;
  supportsClockTimer?(): boolean;
  requestClockTimer?(
    userId: string,
    action: ClockTimerAction,
    operationId?: string,
    expiresAt?: number,
  ): Promise<ConversationOutcome>;
  reminderSupported?(): boolean;
  readReminders?(userId: string): Promise<ReminderSnapshot>;
  createReminder?(
    userId: string,
    draft: ReminderDraft,
  ): Promise<ReminderResult>;
  cancelReminder?(userId: string, id: string): Promise<ReminderResult>;
  setReminderStorage?(
    userId: string,
    mode: "device_only" | "account",
    revision: number,
  ): Promise<ReminderResult>;
  savedReminders?(userId: string, after?: string): Promise<ReminderCopyPage>;
  deleteSavedReminder?(userId: string, id: string): Promise<ReminderResult>;
  saveReminderCopy?(userId: string, id: string): Promise<void>;
  requestReminderNotifications?(): Promise<boolean>;
  supportsPlan?(plan: OperationPlan): boolean;
  requiresActionConfirmation?(
    capability: string,
    target?: SystemTarget,
    stepCount?: number,
  ): boolean;
  supportsExpandedAppCatalog?(): boolean;
  supportsSystemControl?(): boolean;
  supportsMediaPlayback?(): boolean;
  runSystemControl?(
    userId: string,
    target: SystemTarget,
    operationId?: string,
    expiresAt?: number,
    requirePrompt?: boolean,
  ): Promise<ConversationOutcome>;
  createApplicationPlanId?(): string | undefined;
  executePlan?(
    userId: string,
    plan: OperationPlan,
    requirePrompt?: boolean,
  ): Promise<OperationResult>;
  reconcilePlans?(userId: string): Promise<OperationResult[]>;
  readVolumeContext?(userId: string, signal: AbortSignal): Promise<unknown>;
  changeVolumeFromContext?(
    userId: string,
    percent: number,
    contextId: string,
    requirePrompt?: boolean,
  ): Promise<PercentExecutionResult>;
  planningContext?: PlanningAccess["planningContext"];
  conversationContext?: ConversationAccess["conversationContext"];
  prepareBackgroundConversation?: ConversationAccess["prepareBackgroundConversation"];
  backgroundConversationContext?: ConversationAccess["backgroundConversationContext"];
  disableBackgroundConversation?: ConversationAccess["disableBackgroundConversation"];
  enableVolume(userId: string): Promise<void>;
  changeVolume(
    userId: string,
    percent: number,
    requirePrompt?: boolean,
  ): Promise<PercentExecutionResult>;
  enableBrightness?(userId: string): Promise<void>;
  changeBrightness?(
    userId: string,
    percent: number,
    requirePrompt?: boolean,
  ): Promise<PercentExecutionResult>;
  cancel(): void;
}

export function percentControlResult(
  value: unknown,
  percent: number,
  exact = false,
): PercentExecutionResult {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid device-control result.");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw Error("Invalid device-control result.");
  const fields = Object.getOwnPropertyDescriptors(value);
  const keys = [
    "outcome",
    "requested_percent",
    "observed_percent",
    "receipt_recorded",
  ];
  if (
    Reflect.ownKeys(fields).length !== keys.length ||
    keys.some((key) => !fields[key] || !("value" in fields[key]))
  )
    throw Error("Invalid device-control result.");
  const data = Object.fromEntries(keys.map((key) => [key, fields[key].value]));
  if (
    !["verified", "failed", "outcome_unknown", "cancelled"].includes(
      data.outcome,
    ) ||
    data.requested_percent !== percent ||
    typeof data.receipt_recorded !== "boolean" ||
    (data.observed_percent !== null &&
      (!Number.isInteger(data.observed_percent) ||
        data.observed_percent < 0 ||
        data.observed_percent > 100)) ||
    (data.outcome === "verified" &&
      (data.observed_percent === null ||
        data.observed_percent > percent ||
        (exact && data.observed_percent !== percent))) ||
    (data.receipt_recorded && data.outcome === "cancelled")
  )
    throw Error("Invalid device-control result.");
  return data as unknown as PercentExecutionResult;
}
