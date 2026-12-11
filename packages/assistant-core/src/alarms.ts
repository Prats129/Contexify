import { dataRecord } from "./validation";
import type { ClockTimerAction } from "./contracts";

export interface AlarmDraft {
  kind: "set_alarm" | "show_alarms";
  time: string;
  label: string;
  days: number[];
  clock: "auto" | "samsung" | "google" | "android";
}
export interface AlarmHandoffResult {
  protocol_version: 1;
  request_kind: AlarmDraft["kind"] | "set_timer";
  outcome: "handoff_requested" | "failed" | "outcome_unknown" | "cancelled";
  package_id: string;
  receipt_recorded: boolean;
}
export function alarmDraft(value: unknown): AlarmDraft {
  const fields = ["kind", "time", "label", "days", "clock"];
  const row = dataRecord(value, fields, fields);
  if (
    !["set_alarm", "show_alarms"].includes(String(row.kind)) ||
    !["auto", "samsung", "google", "android"].includes(String(row.clock)) ||
    typeof row.time !== "string" ||
    typeof row.label !== "string" ||
    Array.from(row.label).length > 120 ||
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(row.label) ||
    !Array.isArray(row.days) ||
    row.days.length > 7 ||
    new Set(row.days).size !== row.days.length ||
    row.days.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
    (row.kind === "set_alarm"
      ? !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)
      : row.time !== "" || row.label !== "" || row.days.length !== 0)
  )
    throw Error("Review the alarm time, label, days and selected Clock.");
  return {
    ...row,
    label: row.label.trim().normalize("NFC"),
    days: [...row.days].sort(),
  } as AlarmDraft;
}
export function alarmHandoffResult(
  value: unknown,
  kind: AlarmHandoffResult["request_kind"],
  clock: AlarmDraft["clock"] = "auto",
): AlarmHandoffResult {
  const fields = [
    "protocol_version",
    "request_kind",
    "outcome",
    "package_id",
    "receipt_recorded",
  ];
  const row = dataRecord(value, fields, fields);
  const selected = {
    auto: null,
    samsung: "com.sec.android.app.clockpackage",
    google: "com.google.android.deskclock",
    android: "com.android.deskclock",
  }[clock];
  if (
    row.protocol_version !== 1 ||
    row.request_kind !== kind ||
    (selected !== null && row.package_id !== selected) ||
    !["handoff_requested", "failed", "outcome_unknown", "cancelled"].includes(
      String(row.outcome),
    ) ||
    ![
      "com.google.android.deskclock",
      "com.android.deskclock",
      "com.sec.android.app.clockpackage",
    ].includes(String(row.package_id)) ||
    typeof row.receipt_recorded !== "boolean" ||
    (row.outcome === "cancelled" && row.receipt_recorded)
  )
    throw Error(
      "Invalid Clock handoff evidence. Check Clock before making a new request.",
    );
  return row as unknown as AlarmHandoffResult;
}
export function describeAlarmHandoff(result: AlarmHandoffResult): string {
  switch (result.outcome) {
    case "handoff_requested":
      return (
        (result.request_kind === "show_alarms"
          ? "Clock alarm-list handoff requested. Review, change or cancel alarms in Clock."
          : result.request_kind === "set_timer"
            ? "Timer sent to Clock. Check Clock to confirm it started."
            : "Clock handoff requested. Check the time, sound and enabled state in Clock. Contexify cannot verify that an alarm was created.") +
        (result.receipt_recorded
          ? ""
          : " The server receipt is unavailable. Do not repeat the request automatically.")
      );
    case "cancelled":
      return "Request cancelled before sending to Clock.";
    case "outcome_unknown":
      return "Outcome unknown. Clock may have received this request. Check Clock before making another request.";
    default:
      return "Clock handoff failed. Check the selected Clock and app settings before trying a new request.";
  }
}

const clockNames = {
  "google clock": "google",
  "android clock": "android",
  "samsung clock": "samsung",
} as const;

export function validateClockTimerAction(value: unknown): ClockTimerAction {
  const fields = [
    "capability_id",
    "schema_version",
    "duration_seconds",
    "clock",
  ];
  const action = dataRecord(value, fields, [
    "capability_id",
    "duration_seconds",
  ]);
  const duration = action.duration_seconds;
  const clock = action.clock ?? "auto";
  if (
    action.capability_id !== "clock.timer" ||
    (action.schema_version !== undefined && action.schema_version !== 1) ||
    typeof duration !== "number" ||
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > 86400 ||
    action.clock === null ||
    typeof clock !== "string" ||
    !["auto", "google", "samsung", "android"].includes(clock)
  )
    throw Error(
      "A Clock timer needs an exact duration from 1 second to 24 hours.",
    );
  return {
    capability_id: "clock.timer",
    schema_version: 1,
    duration_seconds: duration,
    clock: clock as AlarmDraft["clock"],
  };
}

/** Undefined is unrelated input. Null is a timer request missing exact supported arguments. */
export function clockTimerCommand(
  text: string,
): ClockTimerAction | null | undefined {
  const command = text
    .trim()
    .replace(/[.!]$/, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const prefix = /^(?:set|start)(?: (?:a|the))? timer\b/;
  const suffix = / (?:in|using) (google clock|android clock|samsung clock)$/;
  const clockName = suffix.exec(command)?.[1] as
    | keyof typeof clockNames
    | undefined;
  const draft = command.replace(suffix, "");
  let duration = /^(?:set|start)(?: (?:a|the))? timer for (.+)$/.exec(
    draft,
  )?.[1];
  const adjective =
    /^(?:set|start)(?: a)? (\d{1,5})[- ](hours?|minutes?|seconds?) timer$/.exec(
      draft,
    );
  if (adjective) duration = `${adjective[1]} ${adjective[2]}`;
  if (!duration) return prefix.test(draft) ? null : undefined;
  const parts =
    /^(?:(\d{1,5}) hours? ?)?(?:(\d{1,5}) minutes? ?)?(?:(\d{1,5}) seconds?)?$/.exec(
      duration.replace(/ and /g, " "),
    );
  if (!parts) return null;
  const seconds =
    Number(parts[1] ?? 0) * 3600 +
    Number(parts[2] ?? 0) * 60 +
    Number(parts[3] ?? 0);
  if (seconds < 1 || seconds > 86400) return null;
  return {
    capability_id: "clock.timer",
    duration_seconds: seconds,
    clock: clockName ? clockNames[clockName] : "auto",
  };
}

export function describeClockTimerOutcome(outcome: string): string {
  switch (outcome) {
    case "handoff_requested":
      return "Timer sent to Clock. Check Clock to confirm it started.";
    case "cancelled":
      return "Timer request cancelled.";
    case "unsupported":
      return "Choose an installed Samsung, Google or Android Clock, or open Clock manually.";
    case "failed":
      return "Clock could not receive the timer request.";
    default:
      return "Check Clock before trying again. The timer result could not be confirmed.";
  }
}
