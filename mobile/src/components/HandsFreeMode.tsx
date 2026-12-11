import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { assistantWake } from "../../modules/assistant-wake";
import type { AppTheme } from "../theme/colors";

export function HandsFreeMode({
  theme,
  ownerUserId,
  onClose,
  onStartLive,
  onStopLive,
  onTogglePrivate,
  beforeStartPrivate,
  onOpenSettings,
}: {
  theme: AppTheme;
  ownerUserId: string;
  onClose: () => void;
  onStartLive?: (signal: AbortSignal) => Promise<void>;
  onStopLive?: () => Promise<void>;
  onTogglePrivate?: () => void;
  beforeStartPrivate?: () => Promise<void>;
  onOpenSettings?: () => void;
}) {
  const native = assistantWake();
  const [status, setStatus] = useState(native?.handsFreeStatus?.(ownerUserId));
  // This reflects the live, explicitly opted-in native session, not a saved preference.
  const [consent, setConsent] = useState(status?.running === true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [details, setDetails] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  const startRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (status?.running === false) setConsent(false);
  }, [status?.running]);
  const close = () => {
    mounted.current = false;
    startRequest.current?.abort();
    if (pending.current && !onStartLive)
      void native?.stopHandsFree?.().catch(() => {});
    onClose();
  };
  useEffect(() => {
    mounted.current = true;
    const refresh = () => {
      if (AppState.currentState !== "active") return;
      const next = native?.handsFreeStatus?.(ownerUserId);
      setStatus((current) =>
        current?.available === next?.available &&
        current?.running === next?.running &&
        current?.message === next?.message
          ? current
          : next,
      );
    };
    const listener = AppState.addEventListener("change", refresh);
    const timer = setInterval(refresh, 1000);
    return () => {
      mounted.current = false;
      startRequest.current?.abort();
      listener.remove();
      clearInterval(timer);
      // Closing settings keeps the explicitly started hands-free session running.
      // An unfinished start, however, must never resurrect capture after Close.
      if (pending.current && !onStartLive)
        void native?.stopHandsFree?.().catch(() => {});
    };
  }, [native, ownerUserId]);
  const run = async (start: boolean) => {
    if (
      pending.current ||
      (start && (!ownerUserId || (!onStartLive && !consent)))
    )
      return;
    pending.current = true;
    setBusy(true);
    const request = new AbortController();
    startRequest.current = request;
    try {
      if (start) {
        const permissions = [
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ...(Number(Platform.Version) >= 33
            ? [PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS]
            : []),
        ];
        for (const permission of permissions) {
          const granted = await PermissionsAndroid.check(permission);
          if (!mounted.current || AppState.currentState !== "active") return;
          if (!granted) {
            setConsent(false);
            const result = await PermissionsAndroid.request(permission);
            if (
              onStartLive &&
              result === PermissionsAndroid.RESULTS.GRANTED &&
              mounted.current
            )
              continue;
            if (mounted.current)
              setMessage(
                onStartLive
                  ? "Allow microphone and notification access, then tap Enable automatic voice."
                  : "Check consent and tap Turn on when permissions are ready.",
              );
            return;
          }
        }
        if (!mounted.current || AppState.currentState !== "active") return;
        if (onStartLive) await onStartLive(request.signal);
        else {
          await beforeStartPrivate?.();
          if (
            request.signal.aborted ||
            !mounted.current ||
            AppState.currentState !== "active"
          )
            return;
          await native?.startHandsFree?.(ownerUserId, true);
        }
        if (!mounted.current) {
          if (!onStartLive) await native?.stopHandsFree?.();
          return;
        }
        setMessage(
          "Hands-free mode stays on when you close this screen. Use Stop here or in its notification to end it.",
        );
      } else {
        if (onStopLive) await onStopLive();
        else await native?.stopHandsFree?.();
        if (mounted.current) {
          setConsent(false);
          setMessage("Hands-free mode stopped.");
        }
      }
      if (mounted.current) setStatus(native?.handsFreeStatus?.(ownerUserId));
    } catch {
      if (mounted.current)
        setMessage(
          "Hands-free mode could not start. Check microphone permission and app notifications, then try again.",
        );
    } finally {
      if (startRequest.current === request) startRequest.current = null;
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const button = (
    label: string,
    action: () => void,
    disabled = false,
    kind: "primary" | "quiet" | "stop" = "quiet",
    expanded?: boolean,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={action}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 20,
        justifyContent: "center",
        backgroundColor:
          kind === "primary"
            ? theme.primaryLight
            : kind === "stop"
              ? theme.dangerLight
              : theme.bgCard,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <Text
        style={{
          color: theme.textMain,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingVertical: 32,
          backgroundColor: theme.bgApp,
          flexGrow: 1,
          alignItems: "center",
        }}
      >
        <View style={{ width: "100%", maxWidth: 520, gap: 12 }}>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{
                color: theme.textMain,
                fontSize: 24,
                fontWeight: "700",
                flexGrow: 1,
                flexShrink: 1,
              }}
            >
              Hands-free mode
            </Text>
            {button("Close", close)}
          </View>
          <View
            style={{
              padding: 16,
              gap: 6,
              borderRadius: 20,
              backgroundColor: status?.running
                ? theme.primaryLight
                : theme.bgCard,
            }}
          >
            <Text
              style={{ color: theme.textMain, fontWeight: "700", fontSize: 17 }}
            >
              ?Hello world?
            </Text>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: theme.textMain, lineHeight: 21 }}
            >
              {busy
                ? "Updating hands-free mode?"
                : status?.available === false
                  ? "Hands-free is unavailable on this device."
                  : status?.message || "Wake listening is off."}
            </Text>
          </View>
          {onStartLive ? (
            <>
              <Text style={{ color: theme.textMuted, lineHeight: 21 }}>
                Say the wake phrase, then speak after the double ready tone.
                Your last voice chat opens. Once enabled, wake starts when you
                open Contexify and continues in the background, using the
                microphone and battery.
              </Text>
              {!status?.running && (
                <Text style={{ color: theme.textMuted, lineHeight: 21 }}>
                  Google processes live audio and selected chat history.
                  Free-tier data may improve its products. Contexify saves
                  transcripts and sources. Use non-sensitive conversations only.
                  Includes public web search.
                </Text>
              )}
              {button(
                details ? "Hide privacy and controls" : "Privacy and controls",
                () => setDetails(!details),
                false,
                "quiet",
                details,
              )}
              {details && (
                <Text style={{ color: theme.textMuted }}>
                  Works outside the app and while locked during this authorized
                  session. End returns to wake listening; Stop ends the mode.
                  Access lasts while your sign-in is valid; sign in again after
                  expiry. Individual conversations last up to 10 minutes. Device
                  actions run with Contexify open and the phone unlocked.
                  Everyday actions can run when you return. Sensitive actions
                  still require approval. Contexify does not save audio
                  recordings. Public searches may go to Google News, Bing and
                  DuckDuckGo. Startup can register this phone without enabling
                  actions. A short wake chime acknowledges detection; speak
                  after the double ready tone.
                </Text>
              )}
            </>
          ) : (
            <>
              <Text style={{ color: theme.textMuted, marginVertical: 16 }}>
                Say Hello world, pause, then speak after the two quick tones and
                short vibration. This is the command-ready cue; a later system
                tone is not a signal to start speaking. Tones follow media
                volume and vibration follows phone settings. Listening continues
                outside Contexify until you stop it. This uses the microphone
                and battery while on. Keep your usual default assistant.
              </Text>
              <Text style={{ color: theme.textMuted }}>
                Speech stays on this phone. When outside the app, tap the
                command-ready notification to review it. AI planning remains a
                separate choice in Assistant, for public test commands only. No
                commands are recorded while locked. Sign-out, dismissing the app
                or Android stopping the service ends this session; it never
                restarts automatically.
              </Text>
            </>
          )}
          {!onStartLive &&
            button(
              `${consent ? "[x]" : "[ ]"} Allow ongoing background microphone use until stopped`,
              () => setConsent(!consent),
              busy || !!status?.running,
            )}
          {message !== "" && (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: theme.textMain }}
            >
              {message}
            </Text>
          )}
          {onTogglePrivate &&
            button(
              onStartLive
                ? "Switch to private wake commands"
                : "Switch to Live voice",
              onTogglePrivate,
              busy || !!status?.running,
              "quiet",
            )}
          {(!onStartLive || !status?.running) &&
            button(
              onStartLive
                ? "Enable automatic voice"
                : "Turn on hands-free mode",
              () => void run(true),
              busy ||
                (!onStartLive && !consent) ||
                !!status?.running ||
                !status?.available,
              "primary",
            )}
          {button(
            "Stop hands-free mode",
            () => void run(false),
            busy,
            status?.running ? "stop" : "quiet",
          )}
          {onOpenSettings &&
            button("Assistant settings", onOpenSettings, busy, "quiet")}
        </View>
      </ScrollView>
    </Modal>
  );
}
