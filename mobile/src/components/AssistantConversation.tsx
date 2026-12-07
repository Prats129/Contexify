import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { assistantVoice } from "../../modules/assistant-voice";
import {
  createConversationSession,
  operationPlan,
  type ConversationState,
} from "@contexify/assistant-core";
import {
  createMobileConversationAudio,
  requestConversationMicrophone,
} from "../services/assistant_conversation_audio";
import type { WakeLiveActivation } from "../services/assistant_hands_free_live";
import type { DeviceControls } from "../services/assistant_device_controls";
import type { AppTheme } from "../theme/colors";

export function AssistantConversation({
  userId,
  controls,
  theme,
  onClose,
  chatSessionId,
  onHistoryChanged,
  onStateChange,
  initialConsent,
  onRemember,
  onForget,
  onReturnToChat,
  wakeActivation,
}: {
  wakeActivation?: WakeLiveActivation | null;
  userId: string;
  controls: DeviceControls;
  theme: AppTheme;
  onClose(): void;
  chatSessionId?: string;
  onHistoryChanged?(): void;
  onStateChange?(state: ConversationState): void;
  initialConsent?: { background: boolean } | null;
  onRemember?(background: boolean): Promise<void>;
  onForget?(): Promise<void>;
  onReturnToChat?(): void;
}) {
  const ref = useRef<ReturnType<typeof createConversationSession> | null>(null);
  const callbacks = useRef({
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
    onReturnToChat,
  });
  callbacks.current = {
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
    onReturnToChat,
  };
  const epoch = useRef(0);
  const permissionRequest = useRef<AbortController | null>(null);
  const starting = useRef<ReturnType<typeof createConversationSession> | null>(
    null,
  );
  const finishingWake = useRef(false);
  const backgroundRef = useRef(initialConsent?.background ?? false);
  const [background, setBackground] = useState(backgroundRef.current);
  const [consent, setConsent] = useState(Boolean(initialConsent));
  const [busy, setBusy] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [details, setDetails] = useState(false);
  const [menu, setMenu] = useState(false);
  const [floating, setFloating] = useState(false);
  const [state, setState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  const active = !["idle", "error"].includes(state.phase);
  async function start(session = ref.current, confirmed = false) {
    if (!session || (!consent && !confirmed) || starting.current === session)
      return;
    if (confirmed) setConsent(true);
    starting.current = session;
    const version = ++epoch.current;
    setBusy(true);
    backgroundRef.current = background;
    const permission = new AbortController();
    permissionRequest.current = permission;
    try {
      const allowed = wakeActivation
        ? !wakeActivation.signal.aborted
        : await requestConversationMicrophone(background, permission.signal);
      if (version !== epoch.current) return;
      if (!allowed) {
        setState((current) => ({
          ...current,
          message:
            "Allow microphone access and, for background voice, notifications in Android settings.",
        }));
        return;
      }
      if (!wakeActivation) {
        try {
          await callbacks.current.onRemember?.(background);
        } catch {
          /* Consent still applies to this explicit start only. */
        }
      }
      if (version === epoch.current) await session.start(true);
    } finally {
      if (permissionRequest.current === permission)
        permissionRequest.current = null;
      if (starting.current === session) starting.current = null;
      if (version === epoch.current) setBusy(false);
    }
  }
  useEffect(() => {
    const session = createConversationSession({
      audio: createMobileConversationAudio({
        wake: wakeActivation
          ? { owner: userId, id: wakeActivation.id }
          : undefined,
        background: () => backgroundRef.current,
        onMute: (muted) => {
          void session.setMuted(muted);
        },
        onStop: () => {
          const version = epoch.current;
          void session.finish().then((saved) => {
            if (version !== epoch.current) return;
            callbacks.current.onHistoryChanged?.();
            if (saved) callbacks.current.onClose();
          });
        },
      }),
      connect: (signal) =>
        wakeActivation
          ? wakeActivation.context
              .check(signal)
              .then(() => wakeActivation.context)
          : controls.conversationContext!(userId, signal),
      webSearch: true,
      onEndRequested: wakeActivation
        ? () => {
            void finish();
          }
        : undefined,
      chatSessionId,
      onHistoryChanged: () => callbacks.current.onHistoryChanged?.(),
      async action(action, id, expiry, signal) {
        // A background proposal never launches approval UI over another app or a lock screen.
        if (AppState.currentState !== "active") {
          await new Promise<void>((resolve) => {
            const done = () => {
              listener.remove();
              signal.removeEventListener("abort", done);
              resolve();
            };
            const listener = AppState.addEventListener("change", (next) => {
              if (next === "active") done();
            });
            signal.addEventListener("abort", done, { once: true });
            if (signal.aborted || AppState.currentState === "active") done();
          });
        }
        if (
          signal.aborted ||
          AppState.currentState !== "active" ||
          !controls.executePlan
        )
          return "cancelled";
        const plan = operationPlan(id, 1, expiry * 1000, [{ action }]);
        if (!controls.supportsPlan?.(plan)) return "unsupported";
        const cancel = () => controls.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        try {
          if (signal.aborted) return "cancelled";
          const result = await controls.executePlan(userId, plan);
          const outcome = result.steps[0]?.state;
          return outcome === "pending" || outcome === "skipped"
            ? "failed"
            : (outcome ?? "outcome_unknown");
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      },
    });
    ref.current = session;
    let hadActive = false;
    let completed = false;
    const publish = () => {
      const next = session.getSnapshot();
      setState(next);
      callbacks.current.onStateChange?.(next);
      if (wakeActivation) {
        if (!["idle", "error"].includes(next.phase)) hadActive = true;
        if (next.phase === "listening") wakeActivation.controls.ready();
        wakeActivation.controls.update(next);
        if (
          hadActive &&
          ["idle", "error"].includes(next.phase) &&
          !completed &&
          !finishingWake.current
        ) {
          completed = true;
          void session
            .whenClosed()
            .then(() =>
              wakeActivation.controls.complete(next.phase !== "error"),
            );
        }
      }
    };
    publish();
    const unsubscribe = session.subscribe(publish);
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (
        next !== "active" &&
        !["idle", "error"].includes(session.getSnapshot().phase) &&
        (!backgroundRef.current ||
          (!wakeActivation && session.getSnapshot().phase === "connecting"))
      ) {
        epoch.current++;
        session.stop();
        setBusy(false);
        callbacks.current.onHistoryChanged?.();
      } else if (next === "active") callbacks.current.onHistoryChanged?.();
    });
    const wakeControl = wakeActivation?.controls.subscribe((control) => {
      if (control.phase === "ending") void finish();
      else if (
        control.phase === "live" &&
        typeof control.muted === "boolean" &&
        control.muted !== Boolean(session.getSnapshot().muted)
      )
        void session.setMuted(control.muted);
    });
    const stopWake = () => {
      epoch.current++;
      session.stop();
    };
    wakeActivation?.signal.addEventListener("abort", stopWake, { once: true });
    if (initialConsent) void start(session);
    return () => {
      epoch.current++;
      permissionRequest.current?.abort();
      wakeControl?.();
      wakeActivation?.signal.removeEventListener("abort", stopWake);
      unsubscribe();
      lifecycle.remove();
      session.dispose();
      ref.current = null;
    };
  }, [userId, controls, chatSessionId, wakeActivation?.id]);
  async function finish(reset = false) {
    if (finishingWake.current) return;
    finishingWake.current = true;
    const version = ++epoch.current;
    permissionRequest.current?.abort();
    setBusy(true);
    try {
      void assistantVoice()
        ?.setConversationOverlay?.(false, false)
        .catch(() => {});
      const saved = await ref.current?.finish();
      if (version !== epoch.current) return;
      callbacks.current.onHistoryChanged?.();
      if (wakeActivation)
        await wakeActivation.controls.complete(!reset && saved !== false);
      if (reset) {
        await callbacks.current.onForget?.();
        if (version !== epoch.current) return;
        setConsent(false);
        setMinimized(false);
        setMenu(false);
      } else if (saved !== false) callbacks.current.onClose();
    } catch {
      setState((current) => ({
        ...current,
        message:
          "Could not update saved voice choices. Try Reset consent again.",
      }));
    } finally {
      finishingWake.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const native = assistantVoice();
    let mounted = true;
    const refresh = () => {
      void native
        ?.canShowConversationOverlay?.()
        .then((allowed) => {
          if (mounted) setFloating(allowed);
        })
        .catch(() => {});
    };
    refresh();
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    const open = native?.setConversationOverlay
      ? native.addListener("onConversationOverlayOpen", () => {
          setMinimized(false);
          callbacks.current.onReturnToChat?.();
        })
      : undefined;
    return () => {
      mounted = false;
      lifecycle.remove();
      open?.remove();
      void native?.setConversationOverlay?.(false, false).catch(() => {});
    };
  }, []);
  useEffect(() => {
    void assistantVoice()
      ?.setConversationOverlay?.(
        floating &&
          backgroundRef.current &&
          active &&
          (Boolean(wakeActivation) || state.phase !== "connecting"),
        Boolean(state.muted) || state.phase === "approval",
        state.phase === "approval",
      )
      .catch(() => {});
  }, [floating, active, state.phase, state.muted]);

  function configureFloating() {
    const native = assistantVoice();
    if (!native?.requestConversationOverlay) {
      setState((current) => ({
        ...current,
        message: "Install the updated APK to enable the floating control.",
      }));
      return;
    }
    void native.requestConversationOverlay().catch(() => {
      setState((current) => ({
        ...current,
        message:
          "Allow display over other apps in Android settings. Notification controls remain available.",
      }));
    });
  }
  const button = (
    label: string,
    action: () => void,
    disabled = false,
    icon?: React.ComponentProps<typeof Feather>["name"],
    appearance: {
      danger?: boolean;
      label?: boolean;
      expanded?: boolean;
      badge?: boolean;
    } = {},
  ) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={
        appearance.badge ? `${label}, confirmation required` : label
      }
      accessibilityState={{
        disabled,
        ...(appearance.expanded === undefined
          ? {}
          : { expanded: appearance.expanded }),
      }}
      disabled={disabled}
      onPress={action}
      style={{
        minHeight: 48,
        minWidth: 48,
        paddingHorizontal: appearance.label ? 16 : icon ? 12 : 18,
        flexDirection: "row",
        gap: 10,
        alignItems: "center",
        justifyContent: appearance.label ? "flex-start" : "center",
        borderRadius: 28,
        backgroundColor: appearance.danger ? "#9f2538" : theme.bgCard,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      {icon && (
        <Feather
          name={icon}
          size={22}
          color={appearance.danger ? "#fff" : theme.textMain}
        />
      )}
      {(!icon || appearance.label) && (
        <Text
          style={{ color: theme.textMain, fontSize: 14, fontWeight: "600" }}
        >
          {label}
        </Text>
      )}
      {appearance.badge && (
        <View
          pointerEvents="none"
          accessible={false}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            minWidth: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: "#9f2538",
            borderWidth: 2,
            borderColor: theme.bgApp,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}>
            !
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
  const status = state.muted
    ? "Microphone muted"
    : state.phase === "approval"
      ? "Approve in Contexify - Mic paused"
      : state.phase === "connecting"
        ? "Connecting..."
        : state.phase === "responding"
          ? "Speaking - You can interrupt"
          : state.phase === "processing"
            ? "Thinking..."
            : state.phase === "listening"
              ? "Listening"
              : state.message || "Ready to talk";
  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingVertical: 10,
        gap: 8,
        borderTopWidth: 1,
        borderColor: theme.borderSubtle,
        backgroundColor: theme.bgApp,
      }}
    >
      {!active && !minimized && (
        <ScrollView style={{ maxHeight: 300 }}>
          <Text
            accessibilityRole="header"
            style={{ color: theme.textMain, fontSize: 19, fontWeight: "700" }}
          >
            Talk with Contexify
          </Text>
          {!consent && (
            <>
              <Text
                style={{
                  color: theme.textMuted,
                  fontSize: 13,
                  lineHeight: 19,
                  marginVertical: 6,
                }}
              >
                Google processes live audio and selected chat history; free-tier
                data may improve its products. Text is saved, recordings are
                not. Includes public web search. Non-sensitive use only.
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Start conversation accepts this choice for your voice chats on
                this phone. You can reset it in Voice options.
              </Text>
            </>
          )}
          {button(
            `Background voice: ${background ? "On" : "Off"}`,
            () => setBackground(!background),
            busy,
            undefined,
            { label: true },
          )}
          {background && (
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Up to 10 minutes - Uses microphone, data and battery.
            </Text>
          )}
          {background && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Floating button settings"
              disabled={busy}
              onPress={configureFloating}
              style={{ minHeight: 40, justifyContent: "center" }}
            >
              <Text style={{ color: theme.textMain, fontSize: 13 }}>
                {floating
                  ? "Floating button enabled - Settings"
                  : "Show a floating button - Set up"}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Privacy details"
            accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)}
            style={{ minHeight: 36, justifyContent: "center" }}
          >
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>
              {details ? "Hide details" : "Privacy details"}
            </Text>
          </TouchableOpacity>
          {details && (
            <Text
              style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19 }}
            >
              Public queries may go to Google News, Bing and DuckDuckGo.
              Transcripts and sources are saved in this chat. Every device
              action still needs approval. Starting securely registers this
              phone if needed without enabling actions. Background voice uses an
              ongoing notification with Mute and End. Closing this chat's
              controls does not end a background-enabled session.
            </Text>
          )}
        </ScrollView>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.textMuted, fontSize: 13, flex: 1 }}
        >
          {status}
        </Text>
        {!minimized &&
          (consent || background) &&
          button(
            "Voice options",
            () => setMenu(!menu),
            busy,
            "more-horizontal",
            { expanded: menu },
          )}
      </View>
      {menu && !minimized && (consent || background) && (
        <View style={{ gap: 4 }}>
          {background &&
            button(
              floating ? "Floating button settings" : "Enable floating control",
              configureFloating,
              busy || state.phase === "connecting",
              "external-link",
              { label: true },
            )}
          {background && !active && (
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Optional: allow display over other apps for a floating return
              button.
            </Text>
          )}
          {consent &&
            button(
              "Reset consent",
              () => {
                void finish(true);
              },
              busy,
              "shield",
              { label: true },
            )}
        </View>
      )}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        {active ? (
          <>
            {button(
              minimized ? "Expand" : "Minimize",
              () => setMinimized(!minimized),
              false,
              minimized ? "maximize-2" : "minimize-2",
              { badge: minimized && state.phase === "approval" },
            )}
            {!minimized &&
              button(
                "Keyboard / End voice",
                () => {
                  void finish();
                },
                busy,
                "type",
              )}
            {!minimized && (
              <View
                accessible
                accessibilityLabel={status}
                style={{
                  flex: 1,
                  maxWidth: 116,
                  height: 56,
                  borderRadius: 28,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: state.muted ? theme.bgCard : "#2864c9",
                }}
              >
                {state.phase === "connecting" ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Feather
                    name={state.muted ? "mic-off" : "activity"}
                    size={30}
                    color={state.muted ? theme.textMuted : "#fff"}
                  />
                )}
              </View>
            )}
            {button(
              state.muted ? "Unmute" : "Mute",
              () => {
                void ref.current?.setMuted(!state.muted);
              },
              busy || state.phase === "connecting",
              state.muted ? "mic-off" : "mic",
            )}
            {button(
              "End",
              () => {
                void finish();
              },
              busy,
              "x",
              { danger: true },
            )}
          </>
        ) : (
          <>
            {button(
              "Start conversation",
              () => {
                void start(ref.current, true);
              },
              busy,
            )}
            {button(
              "Keyboard / End voice",
              () => {
                void finish();
              },
              busy,
              "x",
            )}
          </>
        )}
      </View>
      {onReturnToChat &&
        button("Return to voice chat", onReturnToChat, false, "arrow-left", {
          label: true,
        })}
    </View>
  );
}
