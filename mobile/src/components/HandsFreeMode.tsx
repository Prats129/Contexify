import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Text,
} from "react-native";
import { assistantWake } from "../../modules/assistant-wake";
import type { AppTheme } from "../theme/colors";

export function HandsFreeMode({
  theme,
  ownerUserId,
  onClose,
  onStartLive,
  onStopLive,
}: {
  theme: AppTheme;
  ownerUserId: string;
  onClose: () => void;
  onStartLive?: (signal: AbortSignal) => Promise<void>;
  onStopLive?: () => Promise<void>;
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
      if (AppState.currentState === "active")
        setStatus(native?.handsFreeStatus?.(ownerUserId));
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
                "Permission setup finished. Check consent and tap Turn on when ready.",
              );
            return;
          }
        }
        if (!mounted.current || AppState.currentState !== "active") return;
        if (onStartLive) await onStartLive(request.signal);
        else await native?.startHandsFree?.(ownerUserId, true);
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
  const button = (label: string, action: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={action}
      style={{
        padding: 16,
        marginVertical: 8,
        borderWidth: 1,
        borderColor: theme.borderSubtle,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: theme.textMain }}>{label}</Text>
    </Pressable>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <ScrollView
        contentContainerStyle={{
          padding: 24,
          paddingTop: 56,
          paddingBottom: 56,
          backgroundColor: theme.bgApp,
          flexGrow: 1,
        }}
      >
        <Text style={{ color: theme.textMain, fontSize: 26 }}>
          Hands-free mode
        </Text>
        {onStartLive ? (
          <>
            <Text style={{ color: theme.textMuted, marginVertical: 16 }}>
              Enable once on this phone. Wake listening starts whenever you open
              Contexify and continues outside the app until stopped. Say Hello
              world, wait for the ready tones, then talk naturally in your last
              voice chat. Google processes live audio and this chat's selected
              history; free-tier content may improve its products. Text and
              sources are saved, not recordings. Non-sensitive conversations
              only.
            </Text>
            {button(details ? "Hide details" : "Details", () =>
              setDetails(!details),
            )}
            {details && (
              <Text style={{ color: theme.textMuted }}>
                Works outside the app and while locked during this authorized
                session. End returns to wake listening; Stop ends the mode.
                Access lasts while your sign-in is valid; sign in again after
                expiry. Individual conversations last up to 10 minutes. Device
                actions still need unlocking and approval. Public searches may
                go to Google News, Bing and DuckDuckGo. Startup can register
                this phone without enabling actions. A short wake chime
                acknowledges detection; speak after the double ready tone.
              </Text>
            )}
          </>
        ) : (
          <>
            <Text style={{ color: theme.textMuted, marginVertical: 16 }}>
              Say Hello world, pause, then speak after the two quick tones and
              short vibration. This is the command-ready cue; a later system
              tone is not a signal to start speaking. Tones follow media volume
              and vibration follows phone settings. Listening continues outside
              Contexify until you stop it. This uses the microphone and battery
              while on. Keep your usual default assistant.
            </Text>
            <Text style={{ color: theme.textMuted }}>
              Speech stays on this phone. When outside the app, tap the
              command-ready notification to review it. Each action still needs
              approval. AI planning remains a separate choice in Assistant, for
              public test commands only. No commands are recorded while locked.
              Sign-out, dismissing the app or Android stopping the service ends
              this session; it never restarts automatically.
            </Text>
          </>
        )}
        {!onStartLive &&
          button(
            `${consent ? "[x]" : "[ ]"} Allow ongoing background microphone use until stopped`,
            () => setConsent(!consent),
            busy || !!status?.running,
          )}
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.textMain }}
        >
          {status?.message}
        </Text>
        <Text style={{ color: theme.textMain }}>{message}</Text>
        {button(
          onStartLive ? "Enable automatic voice" : "Turn on hands-free mode",
          () => void run(true),
          busy ||
            (!onStartLive && !consent) ||
            !!status?.running ||
            !status?.available,
        )}
        {button("Stop hands-free mode", () => void run(false), busy)}
        {button("Close", close)}
      </ScrollView>
    </Modal>
  );
}
