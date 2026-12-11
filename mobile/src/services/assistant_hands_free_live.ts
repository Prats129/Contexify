import { AppState, Platform } from "react-native";
import {
  conversationActionPending,
  type ConversationContext,
  type ConversationState,
} from "@contexify/assistant-core";
import {
  assistantWake,
  type LiveWakeState,
} from "../../modules/assistant-wake";
import type { DeviceControls } from "./assistant_device_controls";

export interface WakeLiveActivation {
  id: string;
  owner: string;
  chat: string;
  context: ConversationContext;
  signal: AbortSignal;
  controls: {
    subscribe(listener: (state: LiveWakeState) => void): () => void;
    ready(): void;
    update(state: ConversationState): void;
    complete(successful: boolean): Promise<void>;
  };
}

export function handsFreeLiveAvailable(): boolean {
  try {
    const native = Platform.OS === "android" ? assistantWake() : null;
    return (
      Number(Platform.Version) >= 31 &&
      process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true" &&
      [
        native?.liveWakeState,
        native?.newLiveWakeId,
        native?.automaticWakeStopped,
        native?.setAutomaticWakeStopped,
        native?.armLiveWake,
        native?.stopLiveWake,
        native?.requestLiveWake,
        native?.updateLiveWake,
        native?.claimLiveWake,
        native?.liveWakeCaptureAllowed,
        native?.completeLiveWake,
        native?.readyLiveWake,
        native?.addListener,
      ].every((method) => typeof method === "function")
    );
  } catch {
    return false;
  }
}

/** Control plane only: the existing Live component owns audio, history and actions. */
export function createHandsFreeLive(
  owner: string,
  controls: DeviceControls,
  receive: (activation: WakeLiveActivation | null) => void,
  onStopped: (message: string, userStopped?: boolean) => void = () => {},
) {
  const native = assistantWake();
  let disposed = false,
    epoch = 0,
    pending = false;
  let pendingEpoch: number | null = null;
  let arm: {
    chat: string;
    sessionId: string;
    context: ConversationContext;
    abort: AbortController;
    resolvedChat?: string;
    resolveChat?: (chat: string, signal: AbortSignal) => Promise<string>;
  } | null = null;
  let active: WakeLiveActivation | null = null;
  let activationAbort: AbortController | null = null;
  let lastState: LiveWakeState | null = null;
  let lastActivationId: string | null = null;
  const listeners = new Set<(state: LiveWakeState) => void>();
  const stop = (expectedSession?: string) => {
    if (expectedSession && arm?.sessionId !== expectedSession) return;
    const sessionId = arm?.sessionId;
    epoch++;
    pending = false;
    pendingEpoch = null;
    arm?.abort.abort();
    arm = null;
    activationAbort?.abort();
    active = null;
    listeners.clear();
    receive(null);
    if (sessionId)
      void native?.stopLiveWake?.(owner, sessionId).catch(() => {});
  };
  const stateChanged = async (state: LiveWakeState) => {
    if (disposed || !arm) return;
    if (!state.running && !state.sessionId) {
      onStopped(
        state.message,
        state.message === "Stopped; no automatic restart",
      );
      stop();
      return;
    }
    if (state.sessionId !== arm.sessionId) return;
    if (active && state.id && state.id !== active.id) return;
    if (state.ownerUserId !== undefined && state.ownerUserId !== owner) return;
    if (state.phase === "stopped" || !state.running) {
      onStopped(
        state.message,
        state.message === "Stopped; no automatic restart",
      );
      stop();
      return;
    }
    if (state.chatSessionId !== arm.chat) {
      stop();
      return;
    }
    lastState = state;
    for (const listener of listeners) listener(state);
    if (
      state.phase !== "activating" ||
      active ||
      pending ||
      state.id === lastActivationId
    )
      return;
    if (typeof state.id !== "string" || !/^[a-f0-9-]{36}$/.test(state.id)) {
      stop();
      return;
    }
    pending = true;
    const version = epoch,
      armed = arm,
      id = state.id;
    pendingEpoch = version;
    try {
      await armed.context.check(armed.abort.signal);
      const chat = armed.resolveChat
        ? await armed.resolveChat(
            armed.resolvedChat ?? armed.chat,
            armed.abort.signal,
          )
        : armed.chat;
      if (version !== epoch || disposed) return;
      armed.resolvedChat = chat;
      if (!(await native?.claimLiveWake?.(owner, id)))
        throw Error("Wake handoff unavailable.");
      if (version !== epoch || disposed) {
        await native?.completeLiveWake?.(owner, id, false);
        return;
      }
      const abort = new AbortController();
      activationAbort = abort;
      let completed = false,
        ready = false;
      let appearance = "";
      const activation: WakeLiveActivation = {
        id,
        owner,
        chat,
        context: armed.context,
        signal: abort.signal,
        controls: {
          subscribe(listener) {
            listeners.add(listener);
            if (lastState?.id === id) listener(lastState);
            return () => {
              listeners.delete(listener);
            };
          },
          ready() {
            if (active === activation && !ready) {
              ready = true;
              appearance = "listening:false";
              void native?.readyLiveWake?.(owner, id).catch(() => {
                if (version === epoch && active === activation) stop();
              });
            }
          },
          update(state) {
            const actionPending = conversationActionPending(state.phase);
            if (
              active !== activation ||
              !ready ||
              (!actionPending &&
                !["listening", "processing", "responding"].includes(
                  state.phase,
                ))
            )
              return;
            const muted = Boolean(state.muted) || actionPending;
            const key = `${state.phase}:${muted}`;
            if (appearance === key) return;
            appearance = key;
            void native
              ?.updateLiveWake?.(owner, id, state.phase, muted)
              .catch(() => {
                if (version === epoch && active === activation) stop();
              });
          },
          async complete(successful) {
            if (completed) return;
            completed = true;
            if (active !== activation || version !== epoch) return;
            if (successful) {
              try {
                await armed.context.check(armed.abort.signal);
              } catch {
                successful = false;
              }
            }
            if (active !== activation || version !== epoch) return;
            active = null;
            activationAbort = null;
            listeners.clear();
            receive(null);
            try {
              await native?.completeLiveWake?.(owner, id, successful);
              if (!successful && version === epoch) stop();
            } catch {
              if (version === epoch) stop();
            }
          },
        },
      };
      lastActivationId = id;
      active = activation;
      receive(activation);
    } catch {
      if (version === epoch) {
        onStopped(
          "Hands-free Live could not start. Check sign-in and connection, then enable it again.",
        );
        stop();
      }
    } finally {
      if (pendingEpoch === version) {
        pending = false;
        pendingEpoch = null;
      }
    }
  };
  const subscription = native?.addListener?.("onLiveWake", (state) => {
    void stateChanged(state);
  });
  const lifecycle = AppState.addEventListener("change", (next) => {
    if (next !== "active" || !arm) return;
    try {
      const state = native?.liveWakeState?.(owner);
      if (state) void stateChanged(state);
    } catch {
      stop();
    }
  });
  return {
    get chat() {
      return arm?.resolvedChat ?? arm?.chat ?? null;
    },
    async activate() {
      if (arm && !active) await native?.requestLiveWake?.(owner);
    },
    async arm(
      chat: string,
      signal?: AbortSignal,
      prepared?: {
        context: ConversationContext;
        resolveChat?: (chat: string, signal: AbortSignal) => Promise<string>;
      },
    ) {
      if (
        disposed ||
        signal?.aborted ||
        pending ||
        arm ||
        AppState.currentState !== "active" ||
        !controls.conversationContext
      )
        throw Error("Stop hands-free before enabling a new chat.");
      pending = true;
      const abort = new AbortController(),
        version = ++epoch;
      pendingEpoch = version;
      const cancel = () => {
        if (version === epoch) {
          abort.abort();
          stop();
        }
      };
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
      try {
        const context =
          prepared?.context ??
          (await controls.conversationContext(owner, abort.signal));
        const authorityExpiry = context.expiresAt;
        if (version !== epoch || disposed || AppState.currentState !== "active")
          throw Error("Setup cancelled.");
        if (
          typeof authorityExpiry !== "number" ||
          !Number.isFinite(authorityExpiry) ||
          authorityExpiry <= Date.now() + 5000
        )
          throw Error("Fresh short-lived sign-in is required.");
        const expiresAt = prepared
          ? authorityExpiry
          : Math.min(authorityExpiry, Date.now() + 900000);
        await context.check(abort.signal);
        if (version !== epoch || disposed || AppState.currentState !== "active")
          throw Error("Setup cancelled.");
        const sessionId = native?.newLiveWakeId?.();
        if (typeof sessionId !== "string" || !/^[a-f0-9-]{36}$/.test(sessionId))
          throw Error("Compatible wake service required.");
        arm = {
          chat,
          sessionId,
          context,
          abort,
          resolveChat: prepared?.resolveChat,
        };
        await native?.armLiveWake?.(owner, chat, expiresAt, true, sessionId);
        if (version !== epoch || disposed) {
          await native?.stopLiveWake?.(owner, sessionId);
          return;
        }
        return sessionId;
      } catch (error) {
        abort.abort();
        if (version === epoch) stop();
        throw error;
      } finally {
        signal?.removeEventListener("abort", cancel);
        if (pendingEpoch === version) {
          pending = false;
          pendingEpoch = null;
        }
        if (lastState) void stateChanged(lastState);
      }
    },
    stop,
    dispose() {
      disposed = true;
      subscription?.remove();
      lifecycle.remove();
      stop();
    },
  };
}
