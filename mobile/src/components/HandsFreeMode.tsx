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
}: {
  theme: AppTheme;
  ownerUserId: string;
  onClose: () => void;
}) {
  const native = assistantWake();
  const [status, setStatus] = useState(native?.handsFreeStatus?.(ownerUserId));
  // This reflects the live, explicitly opted-in native session, not a saved preference.
  const [consent, setConsent] = useState(status?.running === true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    if (status?.running === false) setConsent(false);
  }, [status?.running]);
  const close = () => {
    mounted.current = false;
    if (pending.current) void native?.stopHandsFree?.().catch(() => {});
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
      listener.remove();
      clearInterval(timer);
      // Closing settings keeps the explicitly started hands-free session running.
      // An unfinished start, however, must never resurrect capture after Close.
      if (pending.current) void native?.stopHandsFree?.().catch(() => {});
    };
  }, [native, ownerUserId]);
  const run = async (start: boolean) => {
    if (pending.current || (start && (!consent || !ownerUserId))) return;
    pending.current = true;
    setBusy(true);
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
            await PermissionsAndroid.request(permission);
            if (mounted.current)
              setMessage(
                "Permission setup finished. Check consent and tap Turn on when ready.",
              );
            return;
          }
        }
        if (!mounted.current || AppState.currentState !== "active") return;
        await native?.startHandsFree?.(ownerUserId, true);
        if (!mounted.current) {
          await native?.stopHandsFree?.();
          return;
        }
        setMessage(
          "Hands-free mode stays on when you close this screen. Use Stop here or in its notification to end it.",
        );
      } else {
        await native?.stopHandsFree?.();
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
        <Text style={{ color: theme.textMuted, marginVertical: 16 }}>
          Say Hello world, pause, then speak after the two quick tones and short
          vibration. This is the command-ready cue; a later system tone is not a
          signal to start speaking. Tones follow media volume and vibration
          follows phone settings. Listening continues outside Contexify until
          you stop it. This uses the microphone and battery while on. Keep your
          usual default assistant.
        </Text>
        <Text style={{ color: theme.textMuted }}>
          Speech stays on this phone. When outside the app, tap the
          command-ready notification to review it. Each action still needs
          approval. AI planning remains a separate choice in Assistant, for
          public test commands only. No commands are recorded while locked.
          Sign-out, dismissing the app or Android stopping the service ends this
          session; it never restarts automatically.
        </Text>
        {button(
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
          "Turn on hands-free mode",
          () => void run(true),
          busy || !consent || !!status?.running || !status?.available,
        )}
        {button("Stop hands-free mode", () => void run(false), busy)}
        {button("Close", close)}
      </ScrollView>
    </Modal>
  );
}
