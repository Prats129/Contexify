import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  ScrollView,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import { assistantVoice } from "../../modules/assistant-voice";
import {
  createConversationSession,
  assistantControlEntry,
  conversationActionPending,
  isMediaPlaybackTarget,
  conversationStatus,
  operationPlan,
  type ConversationState,
  type AssistantControlEntry,
} from "@contexify/assistant-core";
import {
  createMobileConversationAudio,
  requestConversationMicrophone,
} from "../services/assistant_conversation_audio";
import type { WakeLiveActivation } from "../services/assistant_hands_free_live";
import type { DeviceControls } from "../services/assistant_device_controls";
import type { AppTheme } from "../theme/colors";
import { PrivateVoiceCommand } from "./PrivateVoiceCommand";
import { AssistantControlPanel } from "./AssistantControlPanel";

const dockPadding = 12;
const controlSize = 48;
const controlGap = 6;
const sideWidth = controlSize * 2 + controlGap;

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
  privateCommandsAvailable,
  onWakeControlEntry,
  wakeActivation,
}: {
  wakeActivation?: WakeLiveActivation | null;
  userId: string;
  controls: DeviceControls;
  theme: AppTheme;
  onClose(): void;
  privateCommandsAvailable?: boolean;
  onWakeControlEntry?(entry: AssistantControlEntry): void;
  chatSessionId?: string;
  onHistoryChanged?(): void;
  onStateChange?(state: ConversationState): void;
  initialConsent?: { background: boolean } | null;
  onRemember?(background: boolean): Promise<void>;
  onForget?(): Promise<void>;
  onReturnToChat?(): void;
}) {
  const ref = useRef<ReturnType<typeof createConversationSession> | null>(null);
  const { bottom, left, right } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const callbacks = useRef({
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
    onReturnToChat,
    onWakeControlEntry,
  });
  callbacks.current = {
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
    onReturnToChat,
    onWakeControlEntry,
  };
  const epoch = useRef(0);
  const permissionRequest = useRef<AbortController | null>(null);
  const starting = useRef<ReturnType<typeof createConversationSession> | null>(
    null,
  );
  const finishingWake = useRef(false);
  const privateSwitch = useRef<"switching" | "active" | null>(null);
  const startPrivate = useRef<(entry?: AssistantControlEntry) => void>(
    () => {},
  );
  const backgroundRef = useRef(initialConsent?.background ?? false);
  const [background, setBackground] = useState(backgroundRef.current);
  const [consent, setConsent] = useState(Boolean(initialConsent));
  const [busy, setBusy] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [details, setDetails] = useState(false);
  const [menu, setMenu] = useState(false);
  const [floating, setFloating] = useState(false);
  const [privateMode, setPrivateMode] = useState(false);
  const [controlEntry, setControlEntry] = useState<AssistantControlEntry>();
  const [state, setState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  const active = !["idle", "error"].includes(state.phase);
  const actionPending = conversationActionPending(state.phase);
  async function start(session = ref.current, confirmed = false) {
    if (
      !session ||
      (!consent && !confirmed) ||
      starting.current === session ||
      privateSwitch.current
    )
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
  startPrivate.current = (entry) => {
    const session = ref.current;
    if (
      !privateCommandsAvailable ||
      (wakeActivation && (!entry || !callbacks.current.onWakeControlEntry)) ||
      !session ||
      privateSwitch.current ||
      starting.current ||
      finishingWake.current ||
      AppState.currentState !== "active" ||
      conversationActionPending(session.getSnapshot().phase)
    )
      return;
    const version = ++epoch.current;
    privateSwitch.current = "switching";
    if (wakeActivation) finishingWake.current = true;
    setBusy(true);
    setMenu(false);
    void session
      .finish()
      .then(async (saved) => {
        if (wakeActivation && entry) {
          const open =
            saved &&
            epoch.current === version &&
            AppState.currentState === "active" &&
            !wakeActivation.signal.aborted;
          await wakeActivation.controls.complete(saved);
          if (
            open &&
            AppState.currentState === "active" &&
            !wakeActivation.signal.aborted
          )
            callbacks.current.onWakeControlEntry?.(entry);
          return;
        }
        if (epoch.current !== version) return;
        callbacks.current.onHistoryChanged?.();
        if (saved && AppState.currentState === "active") {
          privateSwitch.current = "active";
          setControlEntry(entry);
          setPrivateMode(true);
        } else privateSwitch.current = null;
      })
      .catch(() => {
        if (wakeActivation)
          void wakeActivation.controls.complete(false).catch(() => {});
        if (epoch.current !== version) return;
        privateSwitch.current = null;
        setState((current) => ({
          ...current,
          message: "Could not switch microphone modes. Try again.",
        }));
      })
      .finally(() => {
        if (wakeActivation) finishingWake.current = false;
        if (epoch.current === version) setBusy(false);
      });
  };
  useEffect(() => {
    const appCatalog = controls.supportsExpandedAppCatalog?.();
    const systemControls = controls.supportsSystemControl?.();
    const mediaPlayback = systemControls && controls.supportsMediaPlayback?.();
    const clockTimers = controls.supportsClockTimer?.();
    const audio = createMobileConversationAudio({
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
    });
    const session = createConversationSession({
      audio,
      connect: (signal) =>
        wakeActivation
          ? wakeActivation.context
              .check(signal)
              .then(() => wakeActivation.context)
          : controls.conversationContext!(userId, signal),
      webSearch: true,
      socket:
        appCatalog || systemControls || clockTimers
          ? (url) => {
              // React Native accepts request headers beyond the DOM signature.
              const AndroidSocket = WebSocket as unknown as new (
                url: string,
                protocols: null,
                options: { headers: Record<string, string> },
              ) => WebSocket;
              return new AndroidSocket(url, null, {
                headers: {
                  ...(appCatalog ? { "X-Contexify-App-Catalog": "2" } : {}),
                  ...(systemControls
                    ? { "X-Contexify-System-Controls": "1" }
                    : {}),
                  ...(mediaPlayback
                    ? { "X-Contexify-Media-Playback": "1" }
                    : {}),
                  ...(clockTimers ? { "X-Contexify-Clock-Timers": "1" } : {}),
                },
              });
            }
          : undefined,
      onEndRequested: wakeActivation
        ? () => {
            void finish();
          }
        : undefined,
      onUserTurn: privateCommandsAvailable
        ? (text) => {
            const entry = assistantControlEntry(text);
            if (
              entry ||
              (!wakeActivation && /^private command[.!?]?$/i.test(text.trim()))
            )
              startPrivate.current(entry);
          }
        : undefined,
      chatSessionId,
      onHistoryChanged: () => callbacks.current.onHistoryChanged?.(),
      actionPhase(action) {
        if (
          controls.requiresActionConfirmation?.(
            action.capability_id,
            action.capability_id === "system.control"
              ? action.target
              : undefined,
          ) !== false
        )
          return "approval";
        if (AppState.currentState === "active") return "acting";
        return wakeActivation ? "return_to_app" : "approval";
      },
      async action(action, id, expiry, signal, phase, beginApplying) {
        const requirePrompt = phase === "approval";
        // Native execution and approval both require an unlocked foreground activity.
        if (AppState.currentState !== "active") {
          if (phase === "acting") return "cancelled";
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
          expiry * 1000 <= Date.now() ||
          AppState.currentState !== "active"
        )
          return "cancelled";
        const cancel = () => controls.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        const foreground = requirePrompt
          ? undefined
          : AppState.addEventListener("change", (next) => {
              if (next !== "active") cancel();
            });
        try {
          if (signal.aborted) return "cancelled";
          if (phase === "return_to_app") beginApplying();
          if (action.capability_id === "clock.timer") {
            if (!clockTimers || !controls.requestClockTimer)
              return "unsupported";
            return await controls.requestClockTimer(userId, action, id, expiry);
          }
          if (action.capability_id === "system.control") {
            const runSystemControl = controls.runSystemControl;
            if (
              !systemControls ||
              !runSystemControl ||
              (isMediaPlaybackTarget(action.target) && !mediaPlayback)
            )
              return "unsupported";
            const dispatch = () =>
              runSystemControl(
                userId,
                action.target,
                id,
                expiry,
                requirePrompt,
              );
            return await (isMediaPlaybackTarget(action.target)
              ? audio.withMediaPlayback(signal, dispatch)
              : dispatch());
          }
          if (!controls.executePlan) return "unsupported";
          const plan = operationPlan(id, 1, expiry * 1000, [{ action }]);
          if (!controls.supportsPlan?.(plan)) return "unsupported";
          const result = await controls.executePlan(
            userId,
            plan,
            requirePrompt,
          );
          const outcome = result.steps[0]?.state;
          return outcome === "pending" || outcome === "skipped"
            ? "failed"
            : (outcome ?? "outcome_unknown");
        } catch (error) {
          if (
            action.capability_id === "application.open" &&
            (error as { code?: string } | null)?.code === "ERR_APP_UNAVAILABLE"
          )
            return "unsupported";
          throw error;
        } finally {
          foreground?.remove();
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
      if (next !== "active" && privateSwitch.current === "switching") {
        epoch.current++;
        privateSwitch.current = null;
        setBusy(false);
        return;
      }
      if (
        next !== "active" &&
        !privateSwitch.current &&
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
      privateSwitch.current = null;
      permissionRequest.current?.abort();
      wakeControl?.();
      wakeActivation?.signal.removeEventListener("abort", stopWake);
      unsubscribe();
      lifecycle.remove();
      session.dispose();
      ref.current = null;
    };
  }, [
    userId,
    controls,
    chatSessionId,
    wakeActivation?.id,
    privateCommandsAvailable,
  ]);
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
        Boolean(state.muted) || actionPending,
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
      primary?: boolean;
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
        minHeight: controlSize,
        minWidth: controlSize,
        paddingHorizontal: appearance.label ? 16 : icon ? 12 : 18,
        flexDirection: "row",
        gap: 10,
        alignItems: "center",
        justifyContent: appearance.label ? "flex-start" : "center",
        borderRadius: 28,
        backgroundColor: appearance.danger
          ? "#9f2538"
          : appearance.primary
            ? theme.primaryLight
            : theme.bgCard,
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
          style={{
            color: appearance.danger ? "#fff" : theme.textMain,
            fontSize: 14,
            fontWeight: "600",
          }}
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
  const status =
    busy && finishingWake.current && active
      ? "Saving conversation…"
      : conversationStatus(state);
  // Equal space on either side keeps the status centered as controls move.
  const dockWidth = width - left - right - 2 * dockPadding;
  const statusSpace = dockWidth - 2 * (sideWidth + controlGap);
  const minStatusWidth = 100 * fontScale + 16;
  const statusInRow = active && statusSpace >= minStatusWidth;
  const optionsInRow = !active || dockWidth >= 2 * sideWidth + controlGap;
  const voiceOptions =
    !minimized && (consent || background || privateCommandsAvailable)
      ? button("Voice options", () => setMenu(!menu), busy, "more-horizontal", {
          expanded: menu,
        })
      : null;
  const statusDisplay = (
    <View
      style={{
        flex: statusInRow ? 1 : undefined,
        minHeight: active ? controlSize : undefined,
        justifyContent: "center",
        paddingHorizontal: 8,
        borderRadius: 24,
        backgroundColor: active ? theme.primaryLight : undefined,
      }}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={{
          color: theme.textMain,
          fontSize: 13,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {status}
      </Text>
    </View>
  );
  const dockStyle = {
    paddingHorizontal: dockPadding,
    paddingTop: 10,
    paddingBottom: Math.max(10, bottom + 8),
    gap: 8,
    borderTopWidth: 1,
    borderColor: theme.borderSubtle,
    backgroundColor: theme.bgApp,
  };
  if (privateMode) {
    if (controlEntry) {
      return (
        <AssistantControlPanel
          key={controlEntry}
          entry={controlEntry}
          theme={theme}
          voiceAllowed
          deviceChecksAllowed
          volumeUserId={userId}
          volumeControls={controls}
          onClose={() => {
            privateSwitch.current = null;
            setControlEntry(undefined);
            setPrivateMode(false);
          }}
        />
      );
    }
    return (
      <View style={dockStyle}>
        <PrivateVoiceCommand
          key={userId}
          theme={theme}
          onExit={(resume, result, entry) => {
            if (privateSwitch.current !== "active") return;
            if (entry) {
              setControlEntry(entry);
              return;
            }
            privateSwitch.current = null;
            setPrivateMode(false);
            if (result)
              setState((current) => ({ ...current, message: result }));
            if (resume && AppState.currentState === "active") void start();
          }}
        />
      </View>
    );
  }
  return (
    <View style={dockStyle}>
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
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Privacy details"
            accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)}
            style={{ minHeight: 48, justifyContent: "center" }}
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
              Transcripts and sources are saved in this chat. Everyday device
              actions can run while Contexify is open and unlocked. Other
              actions require a review. Starting securely registers this phone
              if needed without enabling actions. Background voice uses an
              ongoing notification with Mute and End. Closing this chat's
              controls does not end a background-enabled session.
            </Text>
          )}
        </ScrollView>
      )}
      {menu &&
        !minimized &&
        (consent || background || privateCommandsAvailable) && (
          <View style={{ gap: 4 }}>
            {privateCommandsAvailable &&
              !wakeActivation &&
              button(
                "Private command",
                () => startPrivate.current(),
                busy,
                "phone",
                { label: true },
              )}
            {privateCommandsAvailable &&
              button(
                "Assistant settings",
                () => startPrivate.current("settings"),
                busy,
                "settings",
                { label: true },
              )}
            {background &&
              button(
                floating
                  ? "Floating button settings"
                  : "Enable floating control",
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
      {!optionsInRow && voiceOptions && (
        <View style={{ alignSelf: "flex-end" }}>{voiceOptions}</View>
      )}
      {!statusInRow && statusDisplay}
      <View
        style={{
          flexDirection: "row",
          flexWrap: statusInRow ? "nowrap" : "wrap",
          alignItems: "center",
          justifyContent: "center",
          gap: controlGap,
        }}
      >
        {active ? (
          <>
            <View
              style={{
                flexDirection: "row",
                gap: controlGap,
                width: statusInRow ? sideWidth : undefined,
              }}
            >
              {optionsInRow && voiceOptions}
              {button(
                minimized ? "Expand" : "Minimize",
                () => {
                  setMinimized(!minimized);
                  setMenu(false);
                },
                false,
                minimized ? "maximize-2" : "minimize-2",
                { badge: minimized && state.phase === "approval" },
              )}
            </View>
            {statusInRow && statusDisplay}
            <View
              style={{
                flexDirection: "row",
                gap: controlGap,
                width: statusInRow ? sideWidth : undefined,
              }}
            >
              {button(
                state.muted ? "Unmute microphone" : "Mute microphone",
                () => {
                  void ref.current?.setMuted(!state.muted);
                },
                busy || state.phase === "connecting" || actionPending,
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
            </View>
          </>
        ) : (
          <>
            {voiceOptions}
            {button(
              "Start conversation",
              () => {
                void start(ref.current, true);
              },
              busy,
              undefined,
              { primary: true },
            )}
            {button(
              "Close voice controls",
              () => {
                void finish();
              },
              false,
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
