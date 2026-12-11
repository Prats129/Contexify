import type { SystemControlAction } from "./contracts";
import { dataRecord } from "./validation";

export type SystemTarget = SystemControlAction["target"];

const playbackTargets = {
  media_play: "Play",
  media_pause: "Pause",
  media_next: "Next track",
  media_previous: "Previous track",
} as const;

const targets = {
  flashlight_on: "Turn on the flashlight",
  flashlight_off: "Turn off the flashlight",
  wifi_settings: "Android Wi-Fi settings",
  bluetooth_settings: "Android Bluetooth settings",
  ...playbackTargets,
} satisfies Record<SystemTarget, string>;

export function isMediaPlaybackTarget(
  target: SystemTarget,
): target is keyof typeof playbackTargets {
  return Object.prototype.hasOwnProperty.call(playbackTargets, target);
}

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
  const playback = command.replace(/^please /, "");
  if (/^(?:play|resume)(?: (?:the )?(?:music|media|playback))?$/.test(playback))
    return "media_play";
  if (/^pause(?: (?:the )?(?:music|media|playback))?$/.test(playback))
    return "media_pause";
  if (
    /^(?:next (?:track|song)|skip (?:this |the )?(?:track|song))$/.test(
      playback,
    )
  )
    return "media_next";
  if (/^previous (?:track|song)$/.test(playback)) return "media_previous";
  return undefined;
}

export function systemControlMessage(
  target: SystemTarget,
  outcome: string,
): string {
  switch (outcome) {
    case "verified":
      if (target === "flashlight_on") return "Flashlight is on.";
      if (target === "flashlight_off") return "Flashlight is off.";
      return "Could not verify the result. Check your device before trying again.";
    case "handoff_requested":
      if (isMediaPlaybackTarget(target))
        return `${playbackTargets[target]} sent to Android. Check your media player.`;
      return `${targets[target]} requested. Change the setting in Android.`;
    case "cancelled":
      return "Android action cancelled.";
    case "failed":
    case "unsupported":
      if (isMediaPlaybackTarget(target))
        return "Media controls are unavailable. Use your player directly.";
      return "This Android action is unavailable right now.";
    default:
      return "Could not verify the result. Check your device before trying again.";
  }
}
