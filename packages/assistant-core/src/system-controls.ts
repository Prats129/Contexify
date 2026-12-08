import type { SystemControlAction } from "./contracts";
import { dataRecord } from "./validation";

export type SystemTarget = SystemControlAction["target"];

const targets = {
  flashlight_on: "Turn on the flashlight",
  flashlight_off: "Turn off the flashlight",
  wifi_settings: "Android Wi-Fi settings",
  bluetooth_settings: "Android Bluetooth settings",
} satisfies Record<SystemTarget, string>;

export function isSystemTarget(value: unknown): value is SystemTarget {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(targets, value)
  );
}

export function validateSystemControlAction(
  value: unknown,
): SystemControlAction {
  const action = dataRecord(
    value,
    ["capability_id", "schema_version", "target"],
    ["capability_id", "target"],
  );
  if (
    action.capability_id !== "system.control" ||
    (action.schema_version !== undefined && action.schema_version !== 1) ||
    !isSystemTarget(action.target)
  )
    throw Error("Unsupported Android system action.");
  return {
    capability_id: "system.control",
    schema_version: 1,
    target: action.target,
  };
}

export function systemCommand(text: string): SystemTarget | undefined {
  const command = text
    .trim()
    .replace(/[.!]$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (
    /^(?:turn (?:the )?(?:flashlight|torch) on|turn on (?:the )?(?:flashlight|torch))$/.test(
      command,
    )
  )
    return "flashlight_on";
  if (
    /^(?:turn (?:the )?(?:flashlight|torch) off|turn off (?:the )?(?:flashlight|torch))$/.test(
      command,
    )
  )
    return "flashlight_off";
  if (/^open (?:android )?wi-?fi settings$/.test(command))
    return "wifi_settings";
  if (/^open (?:android )?bluetooth settings$/.test(command))
    return "bluetooth_settings";
  return undefined;
}

export function systemControlMessage(
  target: SystemTarget,
  outcome: string,
): string {
  switch (outcome) {
    case "verified":
      return target === "flashlight_on"
        ? "Flashlight is on."
        : "Flashlight is off.";
    case "handoff_requested":
      return `${targets[target]} requested. Change the setting in Android.`;
    case "cancelled":
      return "Android action cancelled.";
    case "failed":
    case "unsupported":
      return "This Android action is unavailable right now.";
    default:
      return "Could not verify the result. Check your device before trying again.";
  }
}
