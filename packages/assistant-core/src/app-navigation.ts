import { calendarEventCommand, type CalendarEventDraft } from "./calendar";

export interface AppScreenRequest {
  target: "maps_search" | "maps_directions" | "spotify_content";
  value: string;
}

export type AssistantControlEntry =
  | "settings"
  | "commands"
  | "alarms"
  | "reminders"
  | "recovery";

export function assistantControlEntry(
  text: string,
): AssistantControlEntry | undefined {
  const request = text.toLowerCase().trim().replace(/[.!]$/, "");
  if (
    /^(?:open|show|manage) (?:my )?(?:clock )?alarms?$/.test(request) ||
    /^(?:set|create) (?:an? )?alarm$/.test(request)
  )
    return "alarms";
  if (
    /^(?:open|show|manage) (?:my )?reminders?$/.test(request) ||
    /^(?:add|create) (?:a )?reminder$/.test(request)
  )
    return "reminders";
  if (/^(?:check|show|review) (?:my )?previous actions$/.test(request))
    return "recovery";
  if (
    request === "open assistant settings" ||
    request === "enable device controls"
  )
    return "settings";
  if (request === "open local commands") return "commands";
}

const mapsSearch =
  /^(?:find|search(?: for)?)\s+(.+?)\s+(?:in|on)\s+(?:google\s+)?maps$/i;
const mapsSearchFirst = /^search\s+(?:google\s+)?maps\s+for\s+(.+)$/i;
const mapsDirections =
  /^(?:show(?: me)?|open|get)\s+(?:the\s+)?directions\s+to\s+(.+?)(?:\s+(?:in|on|using)\s+(?:google\s+)?maps)?$/i;
const otherMapsApp = /\s+(?:in|on|using)\s+(?:waze|(?:apple|bing)\s+maps)$/i;
const chainedAction =
  /\bthen\s+(?:add|call|create|open|schedule|send|set|turn)\b/i;
const spotifyCommand =
  /^open\s+(?:this\s+spotify\s+link\s+)?((?:https:\/\/open\.spotify\.com\/|spotify:)\S*)$/i;
const spotifyWeb =
  /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(track|album|artist|playlist)\/([a-z\d]{22})(?:[?#]\S*)?$/i;
const spotifyUri = /^spotify:(track|album|artist|playlist):([a-z\d]{22})$/i;

/** Undefined leaves unrelated commands alone. Null describes an unsupported destination. */
export function appScreenCommand(
  text: string,
): AppScreenRequest | null | undefined {
  const command = text.trim().replace(/[.!]$/, "").trim();
  const spotify = spotifyCommand.exec(command)?.[1];
  if (spotify) {
    const match =
      spotify.length <= 2048 &&
      (spotifyWeb.exec(spotify) ?? spotifyUri.exec(spotify));
    return match
      ? {
          target: "spotify_content",
          value: `${match[1].toLowerCase()}:${match[2]}`,
        }
      : null;
  }
  const search = (mapsSearchFirst.exec(command) ??
    mapsSearch.exec(command))?.[1];
  const directions = search ? undefined : mapsDirections.exec(command)?.[1];
  const place = search ?? directions;
  if (!place) return undefined;
  const value = place.trim();
  if (otherMapsApp.test(value) || chainedAction.test(value)) return null;
  if (
    !value ||
    value.length > 120 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    return null;
  return { target: search ? "maps_search" : "maps_directions", value };
}

/** Calendar drafts and app links use the same validation in Talk and private wake. */
export function androidAppCommand(
  text: string,
):
  | { kind: "calendar"; draft: CalendarEventDraft }
  | { kind: "app"; request: AppScreenRequest }
  | { kind: "invalid"; message: string }
  | undefined {
  const draft = calendarEventCommand(text);
  if (draft === null)
    return {
      kind: "invalid",
      message: "Include a title, date and time for the Calendar event.",
    };
  if (draft !== undefined) return { kind: "calendar", draft };
  const request = appScreenCommand(text);
  if (request === null)
    return {
      kind: "invalid",
      message: "Enter a place for Google Maps or a full Spotify content link.",
    };
  if (request !== undefined) return { kind: "app", request };
}
