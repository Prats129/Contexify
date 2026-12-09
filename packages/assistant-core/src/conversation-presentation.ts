import type { ConversationState } from "./conversation";

export function conversationStatus(state: ConversationState): string {
  switch (state.phase) {
    case "connecting":
      return "Connecting…";
    case "approval":
      return "Approval needed · Mic paused";
    case "acting":
      return "Applying action…";
    case "return_to_app":
      return "Open Contexify to continue";
    case "processing":
      return state.muted ? "Thinking · Mic muted" : "Thinking…";
    case "responding":
      return state.muted ? "Speaking · Mic muted" : "Speaking";
    case "listening":
      return state.muted ? "Microphone muted" : "Listening";
    default:
      return state.message || "Voice is off";
  }
}

export function conversationActionLabel(action: {
  capability_id: string;
  outcome: string;
  evidence?: string;
  count: number;
}): string {
  const name =
    action.capability_id === "media_volume.set"
      ? "Media volume"
      : action.capability_id === "brightness.set_app"
        ? "App brightness"
        : action.capability_id === "application.open"
          ? "Open app"
          : action.capability_id === "system.control"
            ? "Android control"
            : action.capability_id === "clock.timer"
              ? "Clock timer"
              : "Device action";
  const result =
    action.outcome === "outcome_unknown"
      ? "Result unknown"
      : action.outcome === "handoff_requested"
        ? action.capability_id === "clock.timer"
          ? "Sent to Clock"
          : "Sent to app"
        : action.outcome.replace(/_/g, " ");
  const evidence =
    action.evidence === "client_report" ? " · No device receipt" : "";
  return `${name} · ${result}${evidence}${action.count > 1 ? ` · ${action.count} actions` : ""}`;
}

/** Preferences are not credentials. Scope consent to this account, origin and chat. */
export function conversationConsentKey(
  userId: string,
  origin: string,
  chatId?: string,
) {
  return (
    "contexify.live-consent.v2:" +
    JSON.stringify([userId, origin.replace(/\/+$/, ""), chatId ?? null])
  );
}
export function readConversationConsent(
  value: string | null,
): { background: boolean } | null {
  if (value && value.length > 256) return null;
  try {
    const record = JSON.parse(value ?? "null");
    return record?.policy === 2 &&
      record.allowed === true &&
      typeof record.background === "boolean"
      ? { background: record.background }
      : null;
  } catch {
    return null;
  }
}
export function writeConversationConsent(background: boolean) {
  return JSON.stringify({ policy: 2, allowed: true, background });
}

/** Keep the latest result per action, grouping only adjacent identical updates. */
export function summarizeConversationActions<
  T extends {
    id: string;
    capability_id: string;
    outcome: string;
    evidence?: string;
  },
>(actions?: readonly T[] | null): Array<T & { count: number }> {
  const summaries: Array<T & { count: number }> = [];
  for (const action of new Map(
    (actions ?? []).map((item) => [item.id, item]),
  ).values()) {
    const previous = summaries[summaries.length - 1];
    if (
      previous?.capability_id === action.capability_id &&
      previous.outcome === action.outcome &&
      previous.evidence === action.evidence
    )
      previous.count++;
    else summaries.push({ ...action, count: 1 });
  }
  return summaries;
}

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
  session_id?: string;
  origin?: string;
  state?: string;
};
/** UI projection only; SQL remains authoritative. Never append duplicate transcript rows. */
export function projectConversationMessages<T extends Message>(
  saved: readonly T[],
  turns: ConversationState["turns"],
  chatId: string,
): T[] {
  const result = new Map(saved.map((message) => [message.id, message]));
  for (const turn of turns) {
    if (!turn.id || !turn.created_at) continue;
    const existing = result.get(turn.id);
    if (
      existing &&
      (existing.state !== "streaming" ||
        existing.content.length > turn.text.length)
    )
      continue;
    result.set(turn.id, {
      ...existing,
      id: turn.id,
      role: turn.role,
      content: turn.text,
      created_at: turn.created_at,
      session_id: chatId,
      origin: "voice",
      state: "streaming",
    } as T);
  }
  // Preserve existing historical order for legacy rows without timestamps.
  return [...result.values()].sort((a, b) =>
    a.created_at && b.created_at
      ? a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
      : 0,
  );
}
