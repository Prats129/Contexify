import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  createConversationSession,
  operationPlan,
  type ConversationState,
} from "@contexify/assistant-core";
import {
  createMobileConversationAudio,
  requestConversationMicrophone,
} from "../services/assistant_conversation_audio";
import type { DeviceControls } from "../services/assistant_device_controls";
import type { AppTheme } from "../theme/colors";

export function AssistantConversation({
  userId,
  controls,
  theme,
  onClose,
  chatSessionId,
  onHistoryChanged,
}: {
  userId: string;
  controls: DeviceControls;
  theme: AppTheme;
  onClose(): void;
  chatSessionId?: string;
  onHistoryChanged?(): void;
}) {
  const ref = useRef<ReturnType<typeof createConversationSession> | null>(null);
  const permissionEpoch = useRef(0);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const historyCallback = useRef(onHistoryChanged);
  historyCallback.current = onHistoryChanged;
  const [state, setState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  useEffect(() => {
    if (state.phase === "idle" || state.phase === "error") setConsent(false);
  }, [state.phase]);
  useEffect(() => {
    const session = createConversationSession({
      audio: createMobileConversationAudio(),
      connect: (signal) => controls.conversationContext!(userId, signal),
      webSearch: true,
      chatSessionId,
      onHistoryChanged: () => historyCallback.current?.(),
      async action(action, id, expiry, signal) {
        if (
          signal.aborted ||
          AppState.currentState !== "active" ||
          !controls.executePlan
        )
          return "unsupported";
        const plan = operationPlan(id, 1, expiry * 1000, [{ action }]);
        if (!controls.supportsPlan?.(plan)) return "unsupported";
        const cancel = () => controls.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        try {
          if (signal.aborted) return "cancelled";
          // The existing native coordinator owns enrollment, exact approval, one-use
          // permits, journal and receipts. No transcript is treated as authorization.
          const result = await controls.executePlan(userId, plan);
          return result.steps[0]?.state === "pending" ||
            result.steps[0]?.state === "skipped"
            ? "failed"
            : (result.steps[0]?.state ?? "outcome_unknown");
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      },
    });
    ref.current = session;
    setState(session.getSnapshot());
    const unsubscribe = session.subscribe(() =>
      setState(session.getSnapshot()),
    );
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        permissionEpoch.current++;
        session.stop();
        setConsent(false);
        setPermissionBusy(false);
      } else historyCallback.current?.();
    });
    return () => {
      permissionEpoch.current++;
      unsubscribe();
      lifecycle.remove();
      session.dispose();
      ref.current = null;
    };
  }, [userId, controls, chatSessionId]);
  const active = !["idle", "error"].includes(state.phase);
  function close() {
    void (async () => {
      const saved = await ref.current?.finish();
      if (saved === false) return;
      setConsent(false);
      onClose();
    })();
  }
  function button(text: string, press: () => void, disabled = false) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        disabled={disabled}
        onPress={press}
        style={{
          padding: 14,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: theme.borderSubtle,
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Text style={{ color: theme.textMain }}>{text}</Text>
      </TouchableOpacity>
    );
  }
  async function start() {
    const epoch = ++permissionEpoch.current;
    setPermissionBusy(true);
    try {
      const allowed = await requestConversationMicrophone();
      if (epoch !== permissionEpoch.current) return;
      if (allowed && consent) await ref.current?.start(true);
      else
        setState((current) => ({
          ...current,
          message:
            "Allow microphone access in Android app settings before starting live voice.",
        }));
    } finally {
      if (epoch === permissionEpoch.current) setPermissionBusy(false);
    }
  }
  return (
    <Modal visible transparent onRequestClose={close}>
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          padding: 20,
          backgroundColor: "#0008",
        }}
      >
        <ScrollView
          style={{
            maxHeight: "90%",
            backgroundColor: theme.bgApp,
            borderRadius: 16,
          }}
          contentContainerStyle={{ padding: 20, gap: 14 }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: theme.textMain, fontSize: 22, fontWeight: "700" }}
          >
            Live conversation
          </Text>
          <Text style={{ color: theme.textMuted }}>
            Talk naturally, ask follow-up questions, or interrupt. Google
            receives live audio while this screen is open. Free-tier data may be
            used to improve its products: use non-sensitive test conversation
            only.{" "}
            {chatSessionId
              ? "Transcripts and search sources are saved in this chat; recordings are not. Selected chat history is sent to Gemini when you start. Confirm this chat contains only non-sensitive test information. Ending voice keeps saved messages."
              : "No chat history is saved by Contexify. Stop clears session context."}{" "}
            Each supported device action still requires Android approval. When
            current information is needed, a short public query may go to Google
            News, Bing and DuckDuckGo. Results are search excerpts, not full
            pages; source links appear below. Starting also securely registers
            this phone with your account
            if needed. Registration does not enable device actions.
          </Text>
          <TouchableOpacity
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent, disabled: active }}
            disabled={active || permissionBusy}
            onPress={() => setConsent(!consent)}
          >
            <Text style={{ color: theme.textMain }}>
              {consent ? "☑" : "☐"} Allow live microphone audio to Gemini for
              this session, including public web searches.
              {chatSessionId
                ? " Also allow this non-sensitive chat history and saved transcripts."
                : ""}
            </Text>
          </TouchableOpacity>
          {button(
            "Start conversation",
            () => {
              void start();
            },
            !consent || active || permissionBusy,
          )}
          {button(
            "Stop conversation",
            () => {
              permissionEpoch.current++;
              void ref.current?.finish().then(() => setConsent(false));
            },
            !active,
          )}
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: theme.textMain }}
          >
            {state.message}
          </Text>
          {state.turns.map((turn, index) => (
            <Text key={index} style={{ color: theme.textMain }}>
              {turn.role === "user" ? "You" : "Assistant"}: {turn.text}
            </Text>
          ))}
          {state.searches?.map((search) => (
            <View key={search.id} style={{ gap: 8 }}>
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: theme.textMuted }}
              >
                {search.status === "searching"
                  ? "Searching the web"
                  : search.status === "complete"
                    ? "Search excerpts"
                    : search.status === "cancelled"
                      ? "Search cancelled"
                      : "Web information could not be verified"}
                : {search.query}
              </Text>
              {search.sources.map((source) => (
                <TouchableOpacity
                  key={source.url}
                  accessibilityRole="link"
                  style={{ minHeight: 44, justifyContent: "center" }}
                  onPress={() => {
                    const epoch = ++permissionEpoch.current;
                    ref.current?.stop();
                    setConsent(false);
                    void Linking.openURL(source.url).catch(() => {
                      if (epoch === permissionEpoch.current)
                        setState((current) => ({
                          ...current,
                          message:
                            "The source could not be opened. Conversation stopped.",
                        }));
                    });
                  }}
                >
                  <Text
                    style={{
                      color: theme.textMain,
                      textDecorationLine: "underline",
                    }}
                  >
                    {source.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
          {button(
            chatSessionId ? "Keyboard / End voice" : "Back to assistant",
            close,
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
