import { dataRecord, validateAction, type AssistantAction } from "./validation";
import type { PlanningContext } from "./planning";
import type { ConversationConsent } from "./contracts";

export interface ConversationContext extends PlanningContext {
  socketUrl: string;
  check(signal: AbortSignal): Promise<void>;
}
export interface ConversationAccess {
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
  phase:
    | "idle"
    | "connecting"
    | "listening"
    | "responding"
    | "approval"
    | "error";
  message: string;
  turns: readonly { role: "user" | "assistant"; text: string }[];
}

export function conversationPath(path: string): string {
  if (path !== "/sessions") throw Error("Invalid conversation path.");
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

/** A distinct, memory-only session. Stale audio, actions and replies cannot cross sessions. */
export function createConversationSession(options: {
  connect(signal: AbortSignal): Promise<ConversationContext>;
  audio: ConversationAudio;
  socket?: (url: string) => WebSocket;
  action?: (
    action: AssistantAction,
    id: string,
    expiresAt: number,
    signal: AbortSignal,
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
  const listeners = new Set<() => void>();
  function update(patch: Partial<ConversationState>) {
    const next = { ...state, ...patch };
    if (
      next.phase === state.phase &&
      next.message === state.message &&
      next.turns === state.turns
    )
      return;
    state = next;
    if (!disposed) for (const listener of listeners) listener();
  }
  function stop(
    message = "Conversation ended. Session context cleared.",
    failed = false,
  ) {
    generation++;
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
    update({ phase: failed ? "error" : "idle", message, turns: [] });
  }
  function fail() {
    stop(
      "Live conversation stopped or is unavailable. No action will retry automatically.",
      true,
    );
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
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
      });
      timer = setTimeout(() => {
        if (valid()) fail();
      }, 25000);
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
        let responseComplete = false;
        let checkPending = false;
        const send = (value: object) => {
          if (valid() && ws.readyState === 1) ws.send(JSON.stringify(value));
        };
        ws.onopen = () => {
          if (valid()) send({ ticket: ticket.ticket });
        };
        ws.onclose = ws.onerror = () => {
          if (valid()) fail();
        };
        ws.onmessage = (event) => {
          if (!valid()) return;
          try {
            if (event.data instanceof ArrayBuffer) {
              if (!ready) throw Error("Audio before consent readiness.");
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
                ready ||
                value.protocol_version !== 1 ||
                value.session_id !== ticket.session_id
              )
                throw Error("Invalid conversation session.");
              ready = true;
              clearTimeout(timer);
              timer = setTimeout(
                () => {
                  if (valid()) stop();
                },
                Math.max(0, (ticket.expires_at as number) * 1000 - Date.now()),
              );
              audioSetup = options.audio.start(
                (pcm) => {
                  if (!valid() || actionController || ws.readyState !== 1)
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
                  if (valid())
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
            else if (value.type === "transcript") {
              if (
                !["user", "assistant"].includes(value.role) ||
                typeof value.text !== "string" ||
                value.text.length > 4096
              )
                throw Error("Invalid transcript.");
              const turns = state.turns.map((turn) => ({ ...turn }));
              const last = turns[turns.length - 1];
              if (last?.role === value.role)
                last.text = (last.text + value.text).slice(-4096);
              else turns.push({ role: value.role, text: value.text });
              update({ turns: turns.slice(-12) });
            } else if (value.type === "interrupted") {
              responseComplete = true;
              options.audio.flush();
              update({
                phase: actionController ? "approval" : "listening",
                message: "Listening…",
              });
            } else if (value.type === "turn_complete") {
              responseComplete = true;
              if (!actionController && !options.audio.isPlaying())
                update({
                  phase: "listening",
                  message: "Listening for your next turn…",
                });
            } else if (value.type === "action") {
              const action = validateAction(value.action);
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
              actionController = pending;
              options.audio.flush();
              update({
                phase: "approval",
                message:
                  "Microphone transmission paused. Review the native action approval.",
              });
              const deadline = setTimeout(
                () => pending.abort(),
                Math.max(0, value.expires_at * 1000 - Date.now()),
              );
              void (async () => {
                let outcome: ConversationOutcome = "unsupported";
                try {
                  await options.audio.pauseCapture(true);
                  await context.check(current.signal);
                  if (valid() && !pending.signal.aborted && options.action)
                    outcome = await options.action(
                      action,
                      value.id,
                      value.expires_at,
                      pending.signal,
                    );
                } catch {
                  outcome = "outcome_unknown";
                } finally {
                  clearTimeout(deadline);
                }
                if (!valid() || actionController !== pending) return;
                actionController = null;
                send({ type: "action_result", id: value.id, outcome });
                await options.audio.pauseCapture(false);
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
      } catch {
        if (valid()) fail();
      }
    },
    stop: () => stop(),
    dispose() {
      disposed = true;
      stop();
      listeners.clear();
    },
  };
}
