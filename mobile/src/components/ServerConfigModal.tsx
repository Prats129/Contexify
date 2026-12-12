import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ActivityIndicator,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { getAppTheme, type AppTheme } from "../theme/colors";
import {
  getApiBaseUrl,
  setApiBaseUrl,
  resetApiBaseUrl,
  apiService,
} from "../services/api";

interface ServerConfigModalProps {
  visible: boolean;
  onClose: () => void;
  isDark?: boolean;
  theme?: AppTheme;
}

export const ServerConfigModal: React.FC<ServerConfigModalProps> = ({
  visible,
  onClose,
  isDark = true,
  theme: customTheme,
}) => {
  const theme = customTheme || getAppTheme(isDark);
  const [inputUrl, setInputUrl] = useState("");
  const [pingStatus, setPingStatus] = useState<
    "idle" | "testing" | "online" | "offline"
  >("idle");

  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const pingRequestRef = useRef(0);
  const pingAbortRef = useRef<AbortController | null>(null);

  const invalidatePing = () => {
    pingRequestRef.current++;
    pingAbortRef.current?.abort();
    pingAbortRef.current = null;
  };

  const changeInput = (value: string) => {
    invalidatePing();
    setInputUrl(value);
    setPingStatus("idle");
    setError(null);
  };

  useEffect(() => {
    if (!visible) return;
    const request = ++pingRequestRef.current;
    setPingStatus("idle");
    setError(null);
    getApiBaseUrl()
      .then((url) => {
        if (request === pingRequestRef.current) setInputUrl(url);
      })
      .catch(() => {
        if (request === pingRequestRef.current)
          setError("Could not load the saved server address. Enter it below.");
      });
    return invalidatePing;
  }, [visible]);

  const handleTestPing = async () => {
    invalidatePing();
    const request = pingRequestRef.current;
    const controller = new AbortController();
    pingAbortRef.current = controller;
    setPingStatus("testing");
    setError(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const isOnline = await apiService.pingHealth(inputUrl, controller.signal);
      if (request !== pingRequestRef.current) return;
      setPingStatus(isOnline ? "online" : "offline");
      Haptics.notificationAsync(
        isOnline
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error,
      );
    } catch (err) {
      if (request !== pingRequestRef.current) return;
      setPingStatus("offline");
      setError(
        err instanceof Error ? err.message : "Could not test this server.",
      );
    } finally {
      if (request === pingRequestRef.current) pingAbortRef.current = null;
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    invalidatePing();
    setPingStatus("idle");
    setError(null);
    try {
      await setApiBaseUrl(inputUrl);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save the server address.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    invalidatePing();
    setPingStatus("idle");
    setError(null);
    try {
      await resetApiBaseUrl();
      setInputUrl(await getApiBaseUrl());
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      setError("Could not restore the default server address. Please retry.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!savingRef.current) onClose();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.container}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            if (!savingRef.current) onClose();
          }}
        >
          <Pressable
            style={[
              styles.dialog,
              { backgroundColor: theme.bgCard, borderColor: theme.borderHover },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <Feather name="server" size={17} color={theme.primary} />
                <Text style={[styles.title, { color: theme.textMain }]}>
                  Backend Server Config
                </Text>
              </View>
              <TouchableOpacity
                style={[
                  styles.closeBtn,
                  { backgroundColor: theme.borderSubtle },
                ]}
                onPress={onClose}
                disabled={isSaving}
              >
                <Feather name="x" size={16} color={theme.textMain} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.description, { color: theme.textMuted }]}>
              Enter your computer's local Wi-Fi IP and port (default is port
              8001) so your phone can reach FastAPI.
            </Text>

            {/* Quick Server Presets */}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TouchableOpacity
                style={[
                  styles.presetChip,
                  {
                    backgroundColor:
                      inputUrl.includes("10.66.137.54") ||
                      inputUrl.includes("localhost")
                        ? `${theme.primary}25`
                        : theme.borderSubtle,
                    borderColor:
                      inputUrl.includes("10.66.137.54") ||
                      inputUrl.includes("localhost")
                        ? theme.primary
                        : "transparent",
                  },
                ]}
                disabled={isSaving}
                onPress={() => {
                  changeInput("http://10.66.137.54:8001");
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                }}
              >
                <Feather name="cpu" size={12} color={theme.primary} />
                <Text style={[styles.presetText, { color: theme.textMain }]}>
                  Local PC (Dev)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.presetChip,
                  {
                    backgroundColor: inputUrl.includes("onrender.com")
                      ? `${theme.primary}25`
                      : theme.borderSubtle,
                    borderColor: inputUrl.includes("onrender.com")
                      ? theme.primary
                      : "transparent",
                  },
                ]}
                disabled={isSaving}
                onPress={() => {
                  changeInput("https://contexify-backend.onrender.com");
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                }}
              >
                <Feather name="cloud" size={12} color={theme.primary} />
                <Text style={[styles.presetText, { color: theme.textMain }]}>
                  Render Cloud
                </Text>
              </TouchableOpacity>
            </View>

            {/* Input URL */}
            <View
              style={[
                styles.inputBox,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderSubtle,
                },
              ]}
            >
              <TextInput
                style={[styles.input, { color: theme.textMain }]}
                value={inputUrl}
                onChangeText={changeInput}
                editable={!isSaving}
                placeholder="http://10.66.137.54:8001"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {/* Live Ping Status Indicator */}
            <View style={styles.pingRow}>
              <TouchableOpacity
                style={[
                  styles.pingBtn,
                  { backgroundColor: theme.borderSubtle },
                ]}
                onPress={handleTestPing}
                disabled={pingStatus === "testing" || isSaving}
              >
                {pingStatus === "testing" ? (
                  <ActivityIndicator size="small" color={theme.primary} />
                ) : (
                  <>
                    <Feather name="activity" size={13} color={theme.primary} />
                    <Text
                      style={[styles.pingBtnText, { color: theme.primary }]}
                    >
                      Test Connection
                    </Text>
                  </>
                )}
              </TouchableOpacity>

              {pingStatus === "online" && (
                <View style={styles.statusRow}>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: theme.emerald },
                    ]}
                  />
                  <Text style={[styles.statusText, { color: theme.emerald }]}>
                    Connected
                  </Text>
                </View>
              )}

              {pingStatus === "offline" && (
                <View style={styles.statusRow}>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: theme.danger },
                    ]}
                  />
                  <Text style={[styles.statusText, { color: theme.danger }]}>
                    Cannot Reach
                  </Text>
                </View>
              )}
            </View>

            {error && (
              <Text
                accessibilityRole="alert"
                style={{ color: theme.danger, marginBottom: 12 }}
              >
                {error}
              </Text>
            )}

            {/* Actions */}
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[
                  styles.resetBtn,
                  { backgroundColor: theme.borderSubtle },
                ]}
                onPress={handleReset}
                disabled={isSaving}
              >
                <Text style={[styles.resetText, { color: theme.textMuted }]}>
                  Reset Default
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.saveBtn, { backgroundColor: theme.primary }]}
                onPress={handleSave}
                disabled={isSaving}
              >
                <Text style={[styles.saveText, { color: theme.onPrimary }]}>
                  Save URL
                </Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  dialog: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  description: {
    fontSize: 12,
    lineHeight: 17,
  },
  inputBox: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    justifyContent: "center",
  },
  input: {
    fontSize: 14,
  },
  pingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  pingBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  pingBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "700",
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  resetBtn: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  resetText: {
    fontSize: 13,
    fontWeight: "600",
  },
  saveBtn: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: {
    fontSize: 13,
    fontWeight: "700",
  },
  presetChip: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  presetText: {
    fontSize: 11,
    fontWeight: "600",
  },
});
