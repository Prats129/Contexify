import { dataRecord, validateAction, type AssistantAction } from "./validation";
import { PlanningError, type PlanningContext } from "./planning";
import type {
  ClockTimerAction,
  ConversationConsent,
  SystemControlAction,
} from "./contracts";
import { validateClockTimerAction } from "./alarms";
import { validateSystemControlAction } from "./system-controls";

export interface ConversationContext extends PlanningContext {
  /** Existing authenticated authority ceiling; never a refresh token. */
  expiresAt?: number;
  socketUrl: string;
  check(signal: AbortSignal): Promise<void>;
}
export interface ConversationAccess {
  prepareBackgroundConversation?(
    userId: string,
    chat: string,
    signal: AbortSignal,
  ): Promise<ConversationContext>;
  backgroundConversationContext?(
    userId: string,
    signal: AbortSignal,
  ): Promise<ConversationContext>;
  disableBackgroundConversation?(): Promise<void>;
  conversationContext(
    userId: string,
    signal: AbortSignal,
  ): Promise<ConversationContext>;
}
export type ConversationOutcome =
  | "verified"
  | "handoff_requested"
  | "failed"
  | "cancelled"
  | "outcome_unknown"
  | "unsupported";
type ConversationAction =
  | AssistantAction
  | SystemControlAction
  | ClockTimerAction;
type ConversationActionPhase = "acting" | "approval" | "return_to_app";
const actionMessages: Record<ConversationActionPhase, string> = {
  acting: "Applying device action.",
  approval: "Microphone paused. Review the Android confirmation.",
  return_to_app: "Open Contexify to apply the action.",
};
export interface ConversationAudio {
  prepare?(): Promise<void>;
  start(
    onPCM: (pcm: ArrayBuffer) => void,
    onError: () => void,
    onPlaybackIdle: () => void,
  ): Promise<void>;
  play(pcm: ArrayBuffer): void;
  flush(): void;
  pauseCapture(paused: boolean): Promise<void>;
  isPlaying(): boolean;
  close(): Promise<void>;
}
export interface ConversationState {
  muted?: boolean;
  phase:
    | "idle"
    | "connecting"
    | "listening"
    | "processing"
    | "responding"
    | ConversationActionPhase
    | "error";
  message: string;
  turns: readonly {
    role: "user" | "assistant";
    text: string;
    id?: string;
    created_at?: string;
  }[];
  searches?: readonly ConversationSearch[];
}

export function conversationActionPending(
  phase: ConversationState["phase"],
): boolean {
  return (
    phase === "acting" || phase === "approval" || phase === "return_to_app"
  );
}

export interface ConversationSearch {
  id: string;
  query: string;
  status: "searching" | "complete" | "unavailable" | "limited" | "cancelled";
  sources: readonly { title: string; url: string }[];
}

/** Source links are display data, never arbitrary URL/deep-link commands. */
export function isPublicConversationUrl(value: string): boolean {
  try {
    if (!value || value.length > 2048 || /[\s\\\u0000-\u001f]/.test(value))
      return false;
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (!url.port || ["80", "443"].includes(url.port)) &&
      url.hostname.includes(".") &&
      !/(?:^|\.)(?:localhost|local|internal)$/.test(url.hostname) &&
      !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(
        url.hostname,
      )
    );
  } catch {
    return false;
  }
}

function searchEvent(value: unknown): ConversationSearch {
  const item = dataRecord(
    value,
    ["type", "id", "query", "status", "sources"],
    ["type", "id", "query", "status", "sources"],
  );
  if (
    typeof item.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(item.id) ||
    typeof item.query !== "string" ||
    !item.query.trim() ||
    item.query.length > 256 ||
    !["searching", "complete", "unavailable", "limited", "cancelled"].includes(
      item.status as string,
    ) ||
    !Array.isArray(item.sources) ||
    item.sources.length > 4 ||
    (item.status !== "complete" && item.sources.length !== 0) ||
    (item.status === "complete" && item.sources.length === 0)
  )
    throw Error("Invalid search evidence.");
  const sources = item.sources.map((source: unknown) => {
    const entry = dataRecord(source, ["title", "url"], ["title", "url"]);
    if (
      typeof entry.title !== "string" ||
      !entry.title.trim() ||
      entry.title.length > 300 ||
      typeof entry.url !== "string" ||
      entry.url.length > 2048 ||
      /[\s\\\u0000-\u001f]/.test(entry.url)
    )
      throw Error("Invalid source link.");
    if (!isPublicConversationUrl(entry.url))
      throw Error("Invalid source destination.");
    return { title: entry.title, url: entry.url };
  });
  return {
    id: item.id,
    query: item.query,
    status: item.status,
    sources,
  } as ConversationSearch;
}

export function conversationPath(path: string): string {
  if (
    !["/sessions", "/background-access", "/background-access/revoke"].includes(
      path,
    )
  )
    throw Error("Invalid conversation path.");
  return "/api/v1/assistant/conversation" + path;
}

/** PCM16 little endian. No base64 copy or platform byte-order assumptions. */
export function encodeConversationPCM(samples: Float32Array): ArrayBuffer {
  const result = new ArrayBuffer(samples.length * 2);
  const view = new DataView(result);
  for (let index = 0; index < samples.length; index++) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(
      index * 2,
      Math.round(value * (value < 0 ? 32768 : 32767)),
      true,
    );
  }
  return result;
}
export function decodeConversationPCM(pcm: ArrayBuffer): Float32Array {
  if (!pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > 9600)
    throw Error("Invalid conversation audio.");
  const view = new DataView(pcm);
  return Float32Array.from(
    { length: pcm.byteLength / 2 },
    (_, index) => view.getInt16(index * 2, true) / 32768,
  );
}

/** One Live connection; an optional owned chat survives connection cleanup. */
export function createConversationSession(options: {
  connect(signal: AbortSignal): Promise<ConversationContext>;
  audio: ConversationAudio;
  webSearch?: boolean;
  chatSessionId?: string;
  onHistoryChanged?: () => void;
  onEndRequested?: () => void;
  onUserTurn?: (text: string) => void;
  socket?: (url: string) => WebSocket;
  actionPhase?: (action: ConversationAction) => ConversationActionPhase;
  action?: (
    action: ConversationAction,
    id: string,
    expiresAt: number,
    signal: AbortSignal,
    phase: ConversationActionPhase,
    beginApplying: () => void,
  ) => Promise<ConversationOutcome>;
}) {
  let state: ConversationState = { phase: "idle", message: "", turns: [] };
  let generation = 0;
  let disposed = false;
  let controller: AbortController | null = null;
  let socket: WebSocket | null = null;
  let cleanup: Promise<void> = Promise.resolve();
  let audioSetup: Promise<void> = Promise.resolve();
  let actionController: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checkTimer: ReturnType<typeof setInterval> | undefined;
  let finishResolve: ((saved: boolean) => void) | null = null;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  let finishPromise: Promise<boolean> | null = null;
  let saveAcknowledged = false;
  let captureChange: Promise<void> = Promise.resolve();
  function syncCapture() {
    const epoch = generation;
    captureChange = captureChange
      .catch(() => {})
      .then(async () => {
        if (epoch === generation && controller && !finishResolve)
          await options.audio.pauseCapture(
            Boolean(state.muted) || !!actionController,
          );
      });
    return captureChange;
  }
  const listeners = new Set<() => void>();
  function update(patch: Partial<ConversationState>) {
    const next = { ...state, ...patch };
    if (
      next.phase === state.phase &&
      next.message === state.message &&
      next.turns === state.turns &&
      next.searches === state.searches &&
      next.muted === state.muted
    )
      return;
    state = next;
    if (!disposed) for (const listener of listeners) listener();
  }
  function stop(
    message = options.chatSessionId
      ? "Voice ended. Saved messages remain in this chat."
      : "Conversation ended. Session context cleared.",
    failed = false,
  ) {
    generation++;
    clearTimeout(finishTimer);
    const completeFinish = finishResolve;
    finishResolve = null;
    finishPromise = null;
    clearTimeout(timer);
    clearInterval(checkTimer);
    controller?.abort();
    controller = null;
    actionController?.abort();
    actionController = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
      socket = null;
    }
    try {
      options.audio.flush();
    } catch {
      /* Close still owns resource release. */
    }
    // Release partial setup immediately, then wait before reusing this adapter.
    // A pending OS start must never deactivate a newer session.
    cleanup = Promise.allSettled([
      cleanup,
      audioSetup,
      options.audio.close(),
    ]).then(() => {});
    update({
      phase: failed ? "error" : "idle",
      message,
      turns: [],
      searches: [],
      muted: false,
    });
    completeFinish?.(!failed);
  }
  function fail() {
    stop(
      "Live conversation stopped or is unavailable. No action will retry automatically.",
      true,
    );
  }
  return {
    whenClosed: () => cleanup,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async setMuted(muted: boolean) {
      if (disposed || !controller || finishResolve) return;
      const epoch = generation;
      update({ muted });
      try {
        await syncCapture();
      } catch {
        if (controller && epoch === generation) fail();
      }
    },
    async start(consent: boolean) {
      if (disposed || !consent || !["idle", "error"].includes(state.phase))
        return;
      const epoch = ++generation;
      const current = new AbortController();
      controller = current;
      const valid = () =>
        !disposed && generation === epoch && !current.signal.aborted;
      const seen = new Set<string>();
      update({
        phase: "connecting",
        message: "Connecting live conversation…",
        turns: [],
        searches: [],
      });
      timer = setTimeout(
        () => {
          if (valid()) fail();
        },
        options.chatSessionId ? 35000 : 25000,
      );
      try {
        await cleanup;
        if (!valid()) return;
        audioSetup = options.audio.prepare?.() ?? Promise.resolve();
        await audioSetup;
        if (!valid()) return;
        const context = await options.connect(current.signal);
        if (!valid()) return;
        const url = new URL(context.socketUrl);
        if (
          url.protocol !== "wss:" ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          url.pathname !== "/api/v1/assistant/conversation/stream"
        )
          throw Error("Invalid conversation origin.");
        const ticket = dataRecord(
          await context.request(
            "/sessions",
            {
              consent: true,
              consent_policy_version: 1,
              data_scope: "non_sensitive_live_audio",
              ...(options.chatSessionId
                ? {
                    chat_session_id: options.chatSessionId,
                    history_consent: true as const,
                  }
                : {}),
            } satisfies ConversationConsent,
            current.signal,
          ),
          [
            "session_id",
            "ticket",
            "expires_at",
            "connect_before",
            "protocol_version",
          ],
          [
            "session_id",
            "ticket",
            "expires_at",
            "connect_before",
            "protocol_version",
          ],
        );
        if (!valid()) return;
        if (
          typeof ticket.ticket !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(ticket.ticket) ||
          typeof ticket.session_id !== "string" ||
          ticket.protocol_version !== 1 ||
          typeof ticket.expires_at !== "number" ||
          !Number.isFinite(ticket.expires_at) ||
          typeof ticket.connect_before !== "number" ||
          ticket.connect_before * 1000 <= Date.now() ||
          ticket.expires_at * 1000 <= Date.now()
        )
          throw Error("Invalid conversation ticket.");
        const ws = (options.socket ?? ((address) => new WebSocket(address)))(
          url.href,
        );
        socket = ws;
        ws.binaryType = "arraybuffer";
        let ready = false;
        let userTurn = "";
        let responseComplete = false;
        let endRequested = false;
        let checkPending = false;
        const send = (value: object) => {
          if (valid() && ws.readyState === 1) ws.send(JSON.stringify(value));
        };
        ws.onopen = () => {
          if (valid())
            send({
              ticket: ticket.ticket,
              ...(options.webSearch ? { web_search: true } : {}),
              ...(options.onEndRequested ? { voice_end: true } : {}),
            });
        };
        ws.onclose = () => {
          if (!valid()) return;
          if (finishResolve) {
            options.onHistoryChanged?.();
            if (saveAcknowledged) stop();
            else
              stop(
                "Voice ended, but saving could not be confirmed. Reload this chat to check its last saved turn.",
                true,
              );
          } else fail();
        };
        ws.onerror = () => {
          if (valid()) fail();
        };
        ws.onmessage = (event) => {
          if (!valid()) return;
          try {
            if (event.data instanceof ArrayBuffer) {
              if (!ready) throw Error("Audio before consent readiness.");
              if (finishResolve) return;
              if (!actionController) {
                responseComplete = false;
                options.audio.play(event.data);
                update({
                  phase: "responding",
                  message: "Assistant speaking. You can interrupt.",
                });
              }
              return;
            }
            if (typeof event.data !== "string" || event.data.length > 16384)
              throw Error("Invalid live event.");
            const value = JSON.parse(event.data);
            if (!value || typeof value !== "object")
              throw Error("Invalid live event.");
            if (value.type === "ready") {
              if (
                options.chatSessionId &&
                value.chat_session_id !== options.chatSessionId
              )
                throw Error("Live connection belongs to a different chat.");
              if (
                ready ||
                value.protocol_version !== 1 ||
                value.session_id !== ticket.session_id
              )
                throw Error("Invalid conversation session.");
              if (options.webSearch && value.web_search !== true) {
                stop(
                  "This backend needs the conversation search update. No microphone was started.",
                  true,
                );
                return;
              }
              ready = true;
              clearTimeout(timer);
              timer = setTimeout(
                () => {
                  if (!valid()) return;
                  if (options.onEndRequested) options.onEndRequested();
                  else stop();
                },
                Math.max(
                  0,
                  (ticket.expires_at as number) * 1000 -
                    Date.now() -
                    (options.onEndRequested ? 6000 : 0),
                ),
              );
              audioSetup = options.audio.start(
                (pcm) => {
                  if (
                    !valid() ||
                    finishResolve ||
                    state.muted ||
                    actionController ||
                    ws.readyState !== 1
                  )
                    return;
                  if (
                    ws.bufferedAmount > 64000 ||
                    !pcm.byteLength ||
                    pcm.byteLength > 6400 ||
                    pcm.byteLength % 2
                  ) {
                    fail();
                    return;
                  }
                  ws.send(pcm);
                },
                () => {
                  if (valid()) fail();
                },
                () => {
                  if (
                    valid() &&
                    responseComplete &&
                    !actionController &&
                    state.phase === "responding"
                  )
                    update({
                      phase: "listening",
                      message: "Listening for your next turn…",
                    });
                },
              );
              void audioSetup
                .then(() => {
                  if (valid() && state.muted) return syncCapture();
                })
                .then(() => {
                  if (valid() && state.phase === "connecting")
                    update({
                      phase: "listening",
                      message:
                        "Listening. Speak naturally; Stop ends the session.",
                    });
                })
                .catch(() => {
                  if (valid()) fail();
                });
              // Client account/host changes cancel too; server also rechecks its authority.
              checkTimer = setInterval(() => {
                if (checkPending || !valid()) return;
                checkPending = true;
                void context
                  .check(current.signal)
                  .catch(() => {
                    if (valid()) fail();
                  })
                  .finally(() => {
                    checkPending = false;
                  });
              }, 2000);
            } else if (!ready) throw Error("Live session is not ready.");
            else if (value.type === "saved") {
              if (
                !options.chatSessionId ||
                value.chat_session_id !== options.chatSessionId
              )
                throw Error("Invalid saved chat acknowledgement.");
              saveAcknowledged = true;
            } else if (value.type === "history_changed") {
              if (
                !options.chatSessionId ||
                value.chat_session_id !== options.chatSessionId
              )
                throw Error("Invalid saved chat update.");
              options.onHistoryChanged?.();
            } else if (value.type === "web_search") {
              if (!options.webSearch)
                throw Error("Search consent is unavailable.");
              const event = searchEvent(value);
              const searches = [...(state.searches ?? [])];
              const index = searches.findIndex((item) => item.id === event.id);
              if (index < 0) {
                if (event.status !== "searching")
                  throw Error("Search did not start.");
                searches.push(event);
              } else {
                if (searches[index].query !== event.query)
                  throw Error("Search changed.");
                if (searches[index].status !== "searching") return;
                searches[index] = event;
              }
              update({ searches: searches.slice(-3) });
            } else if (value.type === "transcript") {
              if (
                !["user", "assistant"].includes(value.role) ||
                typeof value.text !== "string" ||
                value.text.length > 4096
              )
                throw Error("Invalid transcript.");
              if (options.onUserTurn && value.role === "user")
                userTurn = (userTurn + value.text).slice(0, 1025);
              const turns = state.turns.map((turn) => ({ ...turn }));
              if (options.chatSessionId) {
                if (
                  typeof value.message_id !== "string" ||
                  !/^[a-f0-9-]{36}$/.test(value.message_id) ||
                  typeof value.created_at !== "string" ||
                  !Number.isFinite(Date.parse(value.created_at))
                )
                  throw Error("Invalid saved transcript identity.");
                const existing = turns.find(
                  (turn) => turn.id === value.message_id,
                );
                if (existing) {
                  if (
                    existing.role !== value.role ||
                    existing.created_at !== value.created_at ||
                    existing.text.length + value.text.length > 32000
                  )
                    throw Error("Saved transcript changed.");
                  existing.text += value.text;
                } else
                  turns.push({
                    id: value.message_id,
                    created_at: value.created_at,
                    role: value.role,
                    text: value.text,
                  });
                turns.sort((a, b) =>
                  (a.created_at ?? "").localeCompare(b.created_at ?? ""),
                );
                update({
                  turns: turns.slice(-12),
                  ...(value.role === "user" && !actionController
                    ? {
                        phase: "processing" as const,
                        message: "Thinking about your question...",
                      }
                    : {}),
                });
                return;
              }
              const last = turns[turns.length - 1];
              if (last?.role === value.role)
                last.text = (last.text + value.text).slice(-4096);
              else turns.push({ role: value.role, text: value.text });
              update({
                turns: turns.slice(-12),
                ...(value.role === "user" && !actionController
                  ? {
                      phase: "processing" as const,
                      message: "Thinking about your question...",
                    }
                  : {}),
              });
            } else if (value.type === "interrupted") {
              responseComplete = true;
              userTurn = "";
              options.audio.flush();
              update({
                ...(actionController
                  ? {}
                  : { phase: "listening", message: "Listening…" }),
                searches: state.searches?.map((item) =>
                  item.status === "searching"
                    ? { ...item, status: "cancelled", sources: [] }
                    : item,
                ),
              });
            } else if (value.type === "turn_complete") {
              responseComplete = true;
              const completedUserTurn = userTurn;
              userTurn = "";
              if (!actionController && !finishResolve && completedUserTurn)
                options.onUserTurn?.(completedUserTurn);
              if (finishResolve) return;
              if (!actionController && !options.audio.isPlaying())
                update({
                  phase: "listening",
                  message: "Listening for your next turn…",
                });
            } else if (value.type === "action") {
              if (finishResolve) return;
              const action =
                value.action?.capability_id === "system.control"
                  ? validateSystemControlAction(value.action)
                  : value.action?.capability_id === "clock.timer"
                    ? validateClockTimerAction(value.action)
                    : validateAction(value.action);
              if (
                actionController ||
                typeof value.id !== "string" ||
                !/^[a-f0-9-]{36}$/.test(value.id) ||
                seen.has(value.id) ||
                seen.size >= 64 ||
                typeof value.expires_at !== "number" ||
                !Number.isFinite(value.expires_at) ||
                value.expires_at * 1000 <= Date.now()
              )
                throw Error("Invalid action proposal.");
              seen.add(value.id);
              const pending = new AbortController();
              const phase = options.actionPhase?.(action) ?? "approval";
              actionController = pending;
              options.audio.flush();
              update({
                phase,
                message: actionMessages[phase],
              });
              const deadline = setTimeout(
                () => pending.abort(),
                Math.max(0, value.expires_at * 1000 - Date.now()),
              );
              void (async () => {
                let outcome: ConversationOutcome = "unsupported";
                try {
                  await syncCapture();
                  await context.check(current.signal);
                  if (valid() && !pending.signal.aborted && options.action)
                    outcome = await options.action(
                      action,
                      value.id,
                      value.expires_at,
                      pending.signal,
                      phase,
                      () => {
                        if (
                          valid() &&
                          actionController === pending &&
                          !pending.signal.aborted &&
                          state.phase === "return_to_app"
                        )
                          update({
                            phase: "acting",
                            message: actionMessages.acting,
                          });
                      },
                    );
                } catch {
                  outcome = "outcome_unknown";
                } finally {
                  clearTimeout(deadline);
                }
                if (!valid() || actionController !== pending || finishResolve)
                  return;
                actionController = null;
                send({ type: "action_result", id: value.id, outcome });
                await syncCapture();
                if (valid())
                  update({
                    phase: "listening",
                    message: `Action result: ${outcome}. Listening…`,
                  });
              })().catch(() => {
                if (valid()) fail();
              });
            } else if (value.type === "cancel_action") {
              if (!Array.isArray(value.ids))
                throw Error("Invalid cancellation.");
              // Pending native cancellation never means rollback of a committed action.
              actionController?.abort();
            } else if (
              value.type === "end_conversation" &&
              options.onEndRequested
            ) {
              dataRecord(value, ["type"], ["type"]);
              if (endRequested) return;
              endRequested = true;
              options.onEndRequested();
            } else if (value.type === "error") {
              stop(
                value.code === "quota_exhausted"
                  ? "Free Gemini quota reached. Conversation stopped; no paid fallback."
                  : "Live conversation is unavailable. Check sign-in, connection and free model access.",
                true,
              );
            } else throw Error("Unknown live event.");
          } catch {
            fail();
          }
        };
      } catch (error) {
        if (valid()) {
          if (error instanceof PlanningError && error.status === 401) {
            stop(
              "Please sign in again, then start voice. Your saved chat will remain.",
              true,
            );
          } else fail();
        }
      }
    },
    stop: () => stop(),
    finish(): Promise<boolean> {
      if (finishPromise) return finishPromise;
      if (!options.chatSessionId || !socket || socket.readyState !== 1) {
        stop();
        return cleanup.then(() => true);
      }
      const ws = socket;
      saveAcknowledged = false;
      const finished = new Promise<boolean>((resolve) => {
        finishResolve = resolve;
      });
      try {
        options.audio.flush();
      } catch {
        /* The native output may already be gone; close still must release capture. */
      }
      cleanup = Promise.allSettled([
        cleanup,
        audioSetup,
        options.audio.close(),
      ]).then(() => {});
      actionController?.abort();
      update({ message: "Ending voice and saving this chat…" });
      try {
        ws.send(JSON.stringify({ type: "stop" }));
      } catch {
        options.onHistoryChanged?.();
        stop(
          "Voice ended, but saving could not be confirmed. Reload this chat to check its last saved turn.",
          true,
        );
        return finished.then(async () => {
          await cleanup;
          return false;
        });
      }
      finishTimer = setTimeout(() => {
        options.onHistoryChanged?.();
        stop(
          "Voice ended. Reload this chat to check its last saved turn.",
          true,
        );
      }, 5000);
      finishPromise = finished.then(async (saved) => {
        await cleanup;
        return saved;
      });
      return finishPromise;
    },
    dispose() {
      disposed = true;
      stop();
      listeners.clear();
    },
  };
}
