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

export function BackgroundWakeCheck({
  theme,
  onClose,
}: {
  theme: AppTheme;
  onClose: () => void;
}) {
  const native = assistantWake();
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState(
    "Keep your usual default assistant. Start this check, wait for readiness, then say Hello world. After the beep, speak one harmless command.",
  );
  const [status, setStatus] = useState(native?.backgroundProbeStatus?.());
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  const current = () => mounted.current && AppState.currentState === "active";

  useEffect(() => {
    mounted.current = true;
    const refresh = () => {
      if (AppState.currentState === "active")
        setStatus(native?.backgroundProbeStatus?.());
    };
    const subscription = AppState.addEventListener("change", refresh);
    const timer = setInterval(refresh, 1000);
    return () => {
      mounted.current = false;
      subscription.remove();
      clearInterval(timer);
      void native?.stopBackgroundProbe?.().catch(() => {});
    };
  }, [native]);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
      if (mounted.current) setStatus(native?.backgroundProbeStatus?.());
    } catch {
      if (mounted.current)
        setMessage(
          "Android could not start this check. Confirm microphone permission and enabled app notifications before trying again.",
        );
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const start = async () => {
    if (!consent || !native?.startBackgroundProbe || !current()) return;
    const permissions = [
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      ...(Number(Platform.Version) >= 33
        ? [PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS]
        : []),
    ];
    for (const permission of permissions) {
      const granted = await PermissionsAndroid.check(permission);
      if (!current()) return;
      if (!granted) {
        setConsent(false);
        await PermissionsAndroid.request(permission);
        if (mounted.current)
          setMessage(
            "Permission setup finished. Check consent again and tap Start when ready.",
          );
        return;
      }
    }
    if (!current()) return;
    await native.startBackgroundProbe(true);
    if (!mounted.current) {
      await native.stopBackgroundProbe?.();
      return;
    }
    setMessage(
      "Wait for Waiting for Hello world, then open another app and say the phrase. After the beep or ready notification, speak a harmless command. Return here to see its local text. No popup or device action is expected.",
    );
  };

  const close = () => {
    mounted.current = false;
    void native?.stopBackgroundProbe?.().catch(() => {});
    onClose();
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
          Background wake compatibility
        </Text>
        <Text style={{ color: theme.textMuted, marginVertical: 16 }}>
          One 60-second wake window, then up to 15 seconds for a local test
          command. Listening continues outside this app with a Stop
          notification. Nothing is saved, uploaded or executed. Command text
          clears on Close, Stop or after 90 seconds. No automatic restart.
        </Text>
        <Text style={{ color: theme.textMain }}>{message}</Text>
        {button(
          `${consent ? "[x]" : "[ ]"} Allow background microphone and one local command capture for this check`,
          () => setConsent(!consent),
          busy || !!status?.running,
        )}
        <Text style={{ color: theme.textMain }}>{status?.message}</Text>
        <Text selectable style={{ color: theme.textMuted }}>
          {status?.summary}
        </Text>
        {!!status?.transcript && (
          <Text selectable style={{ color: theme.textMain }}>
            Captured locally: {status.transcript}
          </Text>
        )}
        {button(
          "Start 60-second wake check",
          () => void run(start),
          busy || !consent || !!status?.running || !status?.available,
        )}
        {button(
          "Stop microphone",
          () =>
            void run(async () => {
              await native?.stopBackgroundProbe?.();
              setConsent(false);
            }),
          busy,
        )}
        {button("Close", close)}
      </ScrollView>
    </Modal>
  );
}
