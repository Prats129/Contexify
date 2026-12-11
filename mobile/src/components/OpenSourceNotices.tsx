import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { assistantWake } from "../../modules/assistant-wake";
import type { AppTheme } from "../theme/colors";

const notices = [
  ["android", "Android runtime and fonts"],
  ["audio", "Live voice audio library"],
  ["sherpa", "Sherpa dependencies and source links"],
  ["onnx", "ONNX Runtime"],
  ["onnx-third-party", "ONNX third-party notices"],
] as const;

export function OpenSourceNotices({
  theme,
  onClose,
}: {
  theme: AppTheme;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string>("android");
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let active = true;
    setParagraphs([]);
    setError("");
    setLoading(true);
    void (async () => {
      try {
        const native = assistantWake();
        if (typeof native?.readNotice !== "function")
          throw new Error("unavailable");
        const text = await native.readNotice(selected);
        if (typeof text !== "string" || text.length > 2 * 1024 * 1024)
          throw new Error("invalid");
        if (active) setParagraphs(text.split(/\n\s*\n/));
      } catch {
        if (active)
          setError(
            "Bundled notices are unavailable in this app version. Please update the Android app.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [selected]);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: insets.bottom,
            backgroundColor: theme.bgApp,
          },
        ]}
      >
        <View style={styles.header}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: theme.textMain }]}
          >
            Open-source notices
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={styles.close}
          >
            <Text style={{ color: theme.primary }}>Close</Text>
          </Pressable>
        </View>
        <Text style={{ color: theme.textMuted, marginBottom: 8 }}>
          Licenses, attributions and source locations. Text can be selected and
          copied.
        </Text>
        <View style={styles.tabs}>
          {notices.map(([id, title]) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected: selected === id }}
              onPress={() => setSelected(id)}
              style={[
                styles.tab,
                {
                  borderColor:
                    selected === id ? theme.primary : theme.borderSubtle,
                },
              ]}
            >
              <Text style={{ color: theme.textMain }}>{title}</Text>
            </Pressable>
          ))}
        </View>
        {loading && (
          <ActivityIndicator
            color={theme.primary}
            accessibilityLabel="Loading notices"
          />
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: theme.textMain }}>
            {error}
          </Text>
        )}
        <FlatList
          key={selected}
          data={paragraphs}
          initialNumToRender={8}
          windowSize={5}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => (
            <Text
              selectable
              style={[styles.paragraph, { color: theme.textMain }]}
            >
              {item}
            </Text>
          )}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, paddingHorizontal: 16 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { flexShrink: 1, fontSize: 20, fontWeight: "600" },
  close: { minHeight: 44, justifyContent: "center", padding: 12 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  tab: {
    minHeight: 44,
    justifyContent: "center",
    padding: 10,
    borderWidth: 1,
    borderRadius: 8,
  },
  paragraph: { fontSize: 13, marginBottom: 12 },
});
