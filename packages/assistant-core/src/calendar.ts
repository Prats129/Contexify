import { clockTimerCommand } from "./alarms";

export interface CalendarEventDraft {
  title: string;
  day: string;
  time: string;
  durationMinutes: number | null;
}

const calendarRequest = /^(?:please\s+)?(?:add|create|schedule)\s+/i;
const otherDeviceRequest =
  /^(?:(?:a|an|the)\s+)?(?:alarm|reminder|timer|task)\b/i;
const eventDetails =
  /^(.+?)\s+(?:on\s+)?(today|tomorrow|\d{4}-\d{2}-\d{2})\s+at\s+(\d{1,2}|[a-z]{3,9})(?::([0-5]\d))?\s*([ap]\.?m\.?)?(?:\s+for\s+(.+))?$/i;
const units = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const tens = [
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

function spokenNumber(text: string): number | undefined {
  const [first, second, ...extra] = text.toLowerCase().split(/[ -]+/);
  if (extra.length) return undefined;
  const unit = units.indexOf(first);
  if (unit >= 0 && second === undefined) return unit;
  const ten = tens.indexOf(first);
  const remainder = second === undefined ? 0 : units.indexOf(second);
  if (ten >= 0 && remainder >= 0 && remainder < 10)
    return (ten + 2) * 10 + remainder;
  return undefined;
}

/** Undefined is unrelated input. Null is a calendar request that needs clarification. */
export function calendarEventCommand(
  text: string,
): CalendarEventDraft | null | undefined {
  const command = text.trim();
  if (!calendarRequest.test(command)) return undefined;
  const details = command
    .replace(calendarRequest, "")
    .replace(/[.!]$/, "")
    .replace(/\s+in\s+(?:(?:my|the)\s+)?calendar$/i, "");
  if (otherDeviceRequest.test(details)) return undefined;
  const match = details.length <= 240 ? eventDetails.exec(details) : null;
  if (!match)
    return /\b(calendar|event|appointment|meeting)\b/i.test(details)
      ? null
      : undefined;
  const [, name, day, hours, minutes, meridiem, duration] = match;
  const title = name
    .trim()
    .replace(/^(?:a|an)\s+/i, "")
    .normalize("NFC");
  const titleLength = Array.from(title).length;
  if (
    titleLength < 1 ||
    titleLength > 120 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(title)
  )
    return null;
  const hour = /^\d+$/.test(hours) ? Number(hours) : spokenNumber(hours);
  if (
    hour === undefined ||
    (meridiem
      ? hour < 1 || hour > 12
      : !/^\d{2}$/.test(hours) || !minutes || hour > 23)
  )
    return null;
  const clockHour = meridiem
    ? (hour % 12) + (meridiem[0].toLowerCase() === "p" ? 12 : 0)
    : hour;
  const spokenDuration = duration?.match(
    /^([a-z]+(?:[ -][a-z]+)?)\s+(hours?|minutes?)$/i,
  );
  const durationValue = spokenDuration
    ? spokenNumber(spokenDuration[1])
    : undefined;
  const normalizedDuration =
    spokenDuration && durationValue !== undefined
      ? `${durationValue} ${spokenDuration[2]}`
      : duration;
  const parsed = normalizedDuration
    ? clockTimerCommand(`set a timer for ${normalizedDuration}`)
    : null;
  if (duration && (!parsed || parsed.duration_seconds % 60 !== 0)) return null;
  return {
    title,
    day: day.toLowerCase(),
    time: `${String(clockHour).padStart(2, "0")}:${minutes ?? "00"}`,
    durationMinutes: parsed ? parsed.duration_seconds / 60 : null,
  };
}
