import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DEFAULT_WAKE_PHRASE } from "@contexify/assistant-core";
import {
  measureWakePerformance,
  type WakePerformanceResult,
} from "../services/assistant_wake_performance";
import type { AppTheme } from "../theme/colors";

export function WakePerformanceCheck({
  theme,
  onClose,
}: {
  theme: AppTheme;
  onClose: () => void;
}) {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    "Start with a quiet baseline, then take a wake sample in the same conditions.",
  );
  const [results, setResults] = useState<WakePerformanceResult[]>([]);
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const insets = useSafeAreaInsets();
  const stop = useCallback((clear = false) => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setMessage("Local check stopped. No audio or report was saved.");
    if (clear) {
      setConsent(false);
      setResults([]);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") stop(true);
    });
    return () => {
      mounted.current = false;
      subscription.remove();
      active.current?.abort();
      active.current = null;
    };
  }, [stop]);

  const run = async (kind: "baseline" | "wake") => {
    if (active.current || busy || AppState.currentState !== "active") return;
    if (kind === "wake" && (!consent || Platform.OS !== "android")) return;
    const controller = new AbortController();
    active.current = controller;
    const current = () =>
      mounted.current &&
      active.current === controller &&
      !controller.signal.aborted &&
      AppState.currentState === "active";
    setBusy(true);
    try {
      if (kind === "wake") {
        const permitted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        if (!current()) return;
        if (!permitted) {
          setConsent(false);
          const permission = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          );
          if (current())
            setMessage(
              permission === PermissionsAndroid.RESULTS.GRANTED
                ? "Microphone setup finished. Select microphone consent and start a fresh wake sample."
                : "Microphone permission was not granted. Baseline measurements remain available.",
            );
          return;
        }
      }
      if (!current()) return;
      setMessage(
        kind === "baseline"
          ? "Quiet baseline: keep this screen open for 30 seconds. The microphone stays off."
          : "Preparing the local wake sample. No command will be captured or executed.",
      );
      const result = await measureWakePerformance(
        kind,
        true,
        controller.signal,
        () => {
          if (active.current === controller)
            setMessage(
              `Listening for ${DEFAULT_WAKE_PHRASE}. Stay quiet for a full sample, or say the phrase once. Capture stops within 30 seconds.`,
            );
        },
      );
      if (!current()) return;
      setResults((previous) => [...previous.slice(-5), result]);
      setMessage(
        "Sample finished and microphone released. Numbers remain only on this screen.",
      );
    } catch {
      if (active.current === controller && mounted.current)
        setMessage(
          "Local measurement stopped or was unavailable. No command or device action was performed.",
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  };

  const button = (label: string, action: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={action}
      style={[
        styles.button,
        { borderColor: theme.borderSubtle, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Text style={{ color: theme.textMain }}>{label}</Text>
    </Pressable>
  );
  const mib = (kib: number) => (kib / 1024).toFixed(1) + " MiB";
  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        stop(true);
        onClose();
      }}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
        style={{ backgroundColor: theme.bgApp }}
      >
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: theme.textMain }]}
        >
          Local wake performance
        </Text>
        <Text style={{ color: theme.textMuted }}>
          Opt-in measurements of this app only. Audio stays in memory; no
          transcript, report or measurement is saved or uploaded. Closing or
          leaving clears all six retained samples. Unplug the charger and keep
          screen brightness, network and room conditions steady.
        </Text>
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.textMain }}
        >
          {message}
        </Text>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          onPress={() => {
            if (consent) stop();
            setConsent(!consent);
          }}
          style={styles.button}
        >
          <Text style={{ color: theme.textMain }}>
            {consent ? "[x]" : "[ ]"} Allow the microphone for this local wake
            check.
          </Text>
        </Pressable>
        {button(
          "Start quiet baseline (30 seconds)",
          () => {
            void run("baseline");
          },
          busy,
        )}
        {button(
          "Start wake sample",
          () => {
            void run("wake");
          },
          busy || !consent,
        )}
        {button("Stop check", () => stop(), !busy)}
        {results.map((result, index) => (
          <View
            key={index}
            style={[styles.sample, { borderColor: theme.borderSubtle }]}
          >
            <Text style={{ color: theme.textMain, fontWeight: "600" }}>
              Sample {index + 1}: {result.kind}
            </Text>
            <Text selectable style={{ color: theme.textMain }}>
              Elapsed: {(result.duration_ms / 1000).toFixed(1)} s; app CPU:{" "}
              {result.cpu_ms.toFixed(0)} ms{"\n"}App PSS before:{" "}
              {mib(result.before_pss_kib)}; listening:{" "}
              {result.listening_pss_kib === null
                ? "not sampled"
                : mib(result.listening_pss_kib)}
              ; after cleanup: {mib(result.after_pss_kib)}
              {"\n"}Native heap change:{" "}
              {(result.native_heap_delta_bytes / 1024 / 1024).toFixed(1)} MiB
              {"\n"}Sampling overhead: {result.sample_cost_ms.toFixed(0)} ms
              {"\n"}Whole-phone charge-counter change:{" "}
              {result.charge_used_uah === null
                ? "unavailable or charging"
                : result.charge_used_uah + " microamp-hours"}
              {result.detected === null
                ? ""
                : `\nWake detected: ${result.detected ? "yes" : "no"}; listening: ${((result.listening_ms ?? 0) / 1000).toFixed(1)} s`}
            </Text>
          </View>
        ))}
        <Text style={{ color: theme.textMuted }}>
          PSS is sampled memory, not a peak measurement. Charge counters
          describe the whole phone and may be coarse or unavailable. A short
          sample, including a zero counter change, cannot establish battery-life
          or wake-accuracy targets. Compare matched cold/warm runs; no pass/fail
          claim is inferred here.
        </Text>
        {button("Close", () => {
          stop(true);
          onClose();
        })}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12 },
  title: { fontSize: 22, fontWeight: "600" },
  button: {
    minHeight: 44,
    padding: 12,
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
  },
  sample: { padding: 12, gap: 6, borderWidth: 1, borderRadius: 8 },
});
