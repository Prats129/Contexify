import {
  assistantControlEntry as spokenControlEntry,
  conversationConsentKey,
  projectConversationMessages,
  type ConversationState,
  type AssistantControlEntry,
} from "@contexify/assistant-core";
import { useConversationState } from "./src/hooks/useConversationState";
import {
  automaticVoiceKey,
  readAutomaticVoice,
  updateAutomaticVoice,
} from "./src/services/automatic_voice";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import {
  View,
  AppState,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Alert,
  Image,
  Keyboard,
  TouchableWithoutFeedback,
  PanResponder,
  Animated,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import * as Haptics from "expo-haptics";

import {
  colors,
  getAppTheme,
  ACCENT_PALETTES,
  type AccentColor,
  type ThemeMode,
} from "./src/theme/colors";
import { mergeHistoryWindow } from "./src/services/conversation_store";
import { apiService, getApiBaseUrl } from "./src/services/api";
import type {
  User,
  ChatSession,
  ChatMode,
  Message,
  Citation,
  StreamingMessageState,
  DocumentMetadata,
  MediaAttachment,
  MessageReplyReference,
  SessionSortOrder,
} from "./src/types";

import { Header } from "./src/components/Header";
import { MessageItem } from "./src/components/MessageItem";
import { ChatInput } from "./src/components/ChatInput";
import { DrawerMenu } from "./src/components/DrawerMenu";
import { CitationsSheet } from "./src/components/CitationsSheet";
import { AuthModal } from "./src/components/AuthModal";
import { ProfileModal } from "./src/components/ProfileModal";
import { ServerConfigModal } from "./src/components/ServerConfigModal";
import { AttachmentsModal } from "./src/components/AttachmentsModal";
import { AssistantControlPanel } from "./src/components/AssistantControlPanel";
import { AssistantConversation } from "./src/components/AssistantConversation";
import { PrivateVoiceCommand } from "./src/components/PrivateVoiceCommand";
import { OpenSourceNotices } from "./src/components/OpenSourceNotices";
import { HandsFreeMode } from "./src/components/HandsFreeMode";
import {
  createHandsFreeLive,
  handsFreeLiveAvailable,
  type WakeLiveActivation,
} from "./src/services/assistant_hands_free_live";
import { assistantWake, type HandsFreeCommand } from "./modules/assistant-wake";
import {
  handsFreeAvailable,
  stopHandsFree,
  subscribeHandsFreeCommands,
} from "./src/services/assistant_hands_free";
import { subscribeAssistantEntry } from "./src/services/assistant_platform";

function generateGuestSessionId(): string {
  return (
    "guest_" +
    Math.random().toString(36).substring(2, 11) +
    Date.now().toString(36)
  );
}

const sortMobileSessions = (
  list: ChatSession[],
  order: SessionSortOrder,
): ChatSession[] => {
  return [...list].sort((a, b) => {
    const aPinned = Boolean(a.is_pinned);
    const bPinned = Boolean(b.is_pinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    const aTime = new Date(a.created_at).getTime() || 0;
    const bTime = new Date(b.created_at).getTime() || 0;
    return order === "first_created" ? aTime - bTime : bTime - aTime;
  });
};

export default function App() {
  // Theme & Appearance State
  const [themeMode, setThemeMode] = useState<ThemeMode>("dark");
  const [accentColor, setAccentColor] = useState<AccentColor>("blue");
  const isDark = themeMode === "dark";
  const theme = useMemo(
    () => getAppTheme(isDark, accentColor),
    [isDark, accentColor],
  );

  // Global State
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [assistantControlEntry, setAssistantControlEntry] =
    useState<AssistantControlEntry>("settings");
  const [privateWakeMode, setPrivateWakeMode] = useState(false);
  const [liveChatId, setLiveChatId] = useState<string | null>(null);
  const [voicePreparing, setVoicePreparing] = useState(false);
  const [liveState, setLiveState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  const [voiceConsentKey, setVoiceConsentKey] = useState("");
  const [voiceConsent, setVoiceConsent] = useState<{
    background: boolean;
  } | null>(null);

  useEffect(() => {
    setLiveChatId(null);
    setLiveState({ phase: "idle", message: "", turns: [] });
    setVoiceConsent(null);
    setVoiceConsentKey("");
    setPrivateWakeMode(false);
  }, [currentUser?.id]);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [backgroundWakeOpen, setBackgroundWakeOpen] = useState(false);
  const [handsFreeCommand, setHandsFreeCommand] =
    useState<HandsFreeCommand | null>(null);
  const wakeVoiceCommand =
    handsFreeCommand &&
    !isAssistantOpen &&
    handsFreeCommand.ownerUserId === currentUser?.id &&
    process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true"
      ? handsFreeCommand
      : null;
  const handsFreeSubscription = useRef<ReturnType<
    typeof subscribeHandsFreeCommands
  > | null>(null);
  const handsFreeLiveRef = useRef<ReturnType<
    typeof createHandsFreeLive
  > | null>(null);
  const [wakeActivation, setWakeActivation] =
    useState<WakeLiveActivation | null>(null);
  const wakeActivationRef = useRef<WakeLiveActivation | null>(null);
  const automaticVoiceScopeRef = useRef("");
  const autoWakePausedRef = useRef(false);
  const autoWakeSetupRef = useRef<AbortController | null>(null);
  const autoWakeBusyRef = useRef(false);
  const liveChatIdRef = useRef(liveChatId);
  liveChatIdRef.current = liveChatId;
  const wakeLiveAvailable = useMemo(handsFreeLiveAvailable, []);
  const backgroundWakeAvailable = useMemo(handsFreeAvailable, []);
  const openAssistant = useCallback(() => {
    if (liveChatId) return;
    setBackgroundWakeOpen(false);
    setNoticesOpen(false);
    setAssistantControlEntry("settings");
    setIsAssistantOpen(true);
  }, [liveChatId]);
  useEffect(() => subscribeAssistantEntry(openAssistant), [openAssistant]);
  const currentUserRef = useRef<User | null>(null);
  const authVersionRef = useRef(0);
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    if (
      !isAuthReady ||
      !currentUser ||
      !backgroundWakeAvailable ||
      (wakeLiveAvailable && !privateWakeMode)
    )
      return;
    const subscription = subscribeHandsFreeCommands(
      currentUser.id,
      (command) => {
        if (command && liveChatIdRef.current) {
          handsFreeSubscription.current?.closeCommand(command.id);
          return;
        }
        setHandsFreeCommand(command);
        if (!command) return;
        setBackgroundWakeOpen(false);
        setNoticesOpen(false);
        setAssistantControlEntry("commands");
        setIsAssistantOpen(
          process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED !== "true",
        );
      },
    );
    handsFreeSubscription.current = subscription;
    return () => {
      subscription.dispose();
      if (handsFreeSubscription.current === subscription)
        handsFreeSubscription.current = null;
    };
  }, [
    isAuthReady,
    currentUser?.id,
    backgroundWakeAvailable,
    wakeLiveAvailable,
    privateWakeMode,
  ]);

  useEffect(() => {
    if (!isAuthReady || !currentUser || !wakeLiveAvailable) return;
    const manager = createHandsFreeLive(
      currentUser.id,
      apiService.assistantSecurity,
      (activation) => {
        if (activation) {
          if (liveChatIdRef.current && !wakeActivationRef.current) {
            void activation.controls.complete(false);
            return;
          }
          wakeActivationRef.current = activation;
          setWakeActivation(activation);
          setVoiceConsent({ background: true });
          setLiveState({ phase: "idle", message: "", turns: [] });
          setIsAssistantOpen(false);
          setBackgroundWakeOpen(false);
          setLiveChatId(activation.chat);
          if (automaticVoiceScopeRef.current)
            void updateAutomaticVoice(automaticVoiceScopeRef.current, {
              lastChat: activation.chat,
            }).catch(() => {});
        } else if (wakeActivationRef.current) {
          wakeActivationRef.current = null;
          liveChatIdRef.current = null;
          setWakeActivation(null);
          setLiveChatId(null);
        }
      },
      (message, userStopped) => {
        if (userStopped) void disableAutomaticVoice();
        else if (
          !message.includes("no automatic restart") &&
          message !== "Hands-free Live stopped"
        )
          conversationStore.patch(conversationStore.active, {
            operationError: message,
          });
      },
    );
    handsFreeLiveRef.current = manager;
    return () => {
      manager.dispose();
      if (handsFreeLiveRef.current === manager) handsFreeLiveRef.current = null;
    };
  }, [isAuthReady, currentUser?.id, wakeLiveAvailable]);

  const closeAssistant = () => {
    setHandsFreeCommand(null);
    handsFreeSubscription.current?.closeCommand();
    setIsAssistantOpen(false);
  };
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);
  const {
    conversationStore,
    conversation,
    activeSessionId,
    activeSessionIdRef,
    setActiveSessionId,
    isTemporaryChat,
    currentMode,
    documents,
    pendingDocumentIds,
    attachedMedia,
    messages,
    replyingTo,
    isSending,
    streamingMessage,
    isUploading,
    query,
    operationError,
    isLoadingHistory,
    historyLoadingDirection,
    historyError,
    setIsTemporaryChat,
    setCurrentMode,
    setDocuments,
    setPendingDocumentIds,
    setAttachedMedia,
    setMessages,
    setReplyingTo,
    setIsSending,
    setStreamingMessage,
    setIsUploading,
    setOperationError,
    setQuery,
  } = useConversationState();

  const hasNewerHistory = conversation.state.hasNewerHistory;
  const displayedMessages = useMemo(
    () =>
      liveChatId &&
      liveChatId === activeSessionId &&
      !hasNewerHistory &&
      liveState.turns.length > 0
        ? projectConversationMessages(messages, liveState.turns, liveChatId)
        : messages,
    [activeSessionId, hasNewerHistory, liveChatId, liveState.turns, messages],
  );

  const [clearedChats, setClearedChats] = useState<Record<string, string>>({});
  const isClearingChat = conversation.state.isClearingHistory;
  const isTempActive = Boolean(currentUser && isTemporaryChat);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [sessionSortOrder, setSessionSortOrder] =
    useState<SessionSortOrder>("last_created");
  const [totalSessions, setTotalSessions] = useState<number>(0);
  const [hasMoreSessions, setHasMoreSessions] = useState<boolean>(false);
  const [isLoadingMoreSessions, setIsLoadingMoreSessions] =
    useState<boolean>(false);
  const [isRefreshingSessions, setIsRefreshingSessions] =
    useState<boolean>(false);

  const [sessionSearchQuery, setSessionSearchQuery] = useState("");
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const sessionSearchRef = useRef("");
  const sessionSortRef = useRef<SessionSortOrder>("last_created");
  const sessionsRequestRef = useRef(0);
  const sessionsAbortRef = useRef<AbortController | null>(null);
  const sessionsSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  // Offset counts server rows, independently of optimistic/local list changes.
  const sessionsPageRef = useRef({ offset: 0, hasMore: false, ready: false });

  useEffect(
    () => () => {
      sessionsRequestRef.current++;
      sessionsAbortRef.current?.abort();
      if (sessionsSearchTimerRef.current)
        clearTimeout(sessionsSearchTimerRef.current);
    },
    [],
  );

  // Interaction State
  const isSendingRef = useRef(false);
  isSendingRef.current = isSending;

  useEffect(() => () => conversationStore.cancelAll(), [conversationStore]);

  // Modals & Navigation
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [authVisible, setAuthVisible] = useState(false);
  const [profileVisible, setProfileVisible] = useState(false);
  const [citationsVisible, setCitationsVisible] = useState(false);
  const [activeCitations, setActiveCitations] = useState<Citation[]>([]);
  const [serverConfigVisible, setServerConfigVisible] = useState(false);
  const [attachmentsVisible, setAttachmentsVisible] = useState(false);

  const handleOpenDrawer = useCallback(() => {
    Keyboard.dismiss();
    setDrawerVisible(true);
  }, []);

  const drawerVisibleRef = useRef(drawerVisible);
  useEffect(() => {
    drawerVisibleRef.current = drawerVisible;
  }, [drawerVisible]);

  const hasTriggeredEdgeDrawerRef = useRef(false);

  // Industry-standard left-bezel edge gesture responder (Slack/Telegram pattern)
  // Attached exclusively to a narrow 20px bezel edge overlay strip, leaving all message items
  // completely unhindered for horizontal WhatsApp-style swipe-to-reply.
  const edgePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,

        onMoveShouldSetPanResponder: (_, gestureState) => {
          if (drawerVisibleRef.current) return false;
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2;
          return isHorizontal && gestureState.dx > 10;
        },
        onMoveShouldSetPanResponderCapture: (_, gestureState) => {
          if (drawerVisibleRef.current) return false;
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2;
          return isHorizontal && gestureState.dx > 10;
        },

        onPanResponderGrant: () => {
          hasTriggeredEdgeDrawerRef.current = false;
        },

        onPanResponderMove: (_, gestureState) => {
          if (gestureState.dx > 15 && !hasTriggeredEdgeDrawerRef.current) {
            hasTriggeredEdgeDrawerRef.current = true;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            handleOpenDrawer();
          }
        },

        onPanResponderRelease: (_, gestureState) => {
          if (
            !hasTriggeredEdgeDrawerRef.current &&
            (gestureState.dx > 15 || gestureState.vx > 0.25)
          ) {
            hasTriggeredEdgeDrawerRef.current = true;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            handleOpenDrawer();
          }
          hasTriggeredEdgeDrawerRef.current = false;
        },

        onPanResponderTerminate: () => {
          hasTriggeredEdgeDrawerRef.current = false;
        },
      }),
    [handleOpenDrawer],
  );

  // Dedicated swipe responder for empty/welcome screens where there are no messages to swipe
  const welcomePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,

        onMoveShouldSetPanResponder: (_, gestureState) => {
          if (drawerVisibleRef.current) return false;
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2;
          return isHorizontal && gestureState.dx > 12;
        },
        onMoveShouldSetPanResponderCapture: (_, gestureState) => {
          if (drawerVisibleRef.current) return false;
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2;
          return isHorizontal && gestureState.dx > 12;
        },

        onPanResponderGrant: () => {
          hasTriggeredEdgeDrawerRef.current = false;
        },

        onPanResponderMove: (_, gestureState) => {
          if (gestureState.dx > 20 && !hasTriggeredEdgeDrawerRef.current) {
            hasTriggeredEdgeDrawerRef.current = true;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            handleOpenDrawer();
          }
        },

        onPanResponderRelease: (_, gestureState) => {
          if (
            !hasTriggeredEdgeDrawerRef.current &&
            (gestureState.dx > 16 || gestureState.vx > 0.25)
          ) {
            hasTriggeredEdgeDrawerRef.current = true;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            handleOpenDrawer();
          }
          hasTriggeredEdgeDrawerRef.current = false;
        },

        onPanResponderTerminate: () => {
          hasTriggeredEdgeDrawerRef.current = false;
        },
      }),
    [handleOpenDrawer],
  );

  const flatListRef = useRef<FlatList<Message>>(null);
  const isAtBottomRef = useRef(true);
  const historyGestureRef = useRef({
    viewId: -1,
    interacted: false,
    positioned: false,
    latestRevision: 0,
  });
  const historyEdgeLoadingRef = useRef<number | null>(null);
  const pendingJumpRef = useRef<{
    id: string;
    viewId: number;
    attempts: number;
  } | null>(null);
  const jumpRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const showScrollToBottomRef = useRef(false);
  const scrollBtnAnim = useRef(new Animated.Value(0)).current;

  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Smooth entrance/exit spring animation for scroll to bottom floating button
  useEffect(() => {
    Animated.spring(scrollBtnAnim, {
      toValue: showScrollToBottom ? 1 : 0,
      tension: 75,
      friction: 8,
      useNativeDriver: true,
    }).start();
  }, [showScrollToBottom, scrollBtnAnim]);

  // Reset scroll-to-bottom button when switching sessions
  useEffect(() => {
    setShowScrollToBottom(false);
    showScrollToBottomRef.current = false;
    isAtBottomRef.current = true;
  }, [activeSessionId]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } =
        event.nativeEvent;
      const paddingToBottom = 60;
      const isClose =
        layoutMeasurement.height + contentOffset.y >=
        contentSize.height - paddingToBottom;
      isAtBottomRef.current = isClose;

      // Show button if content is tall enough to scroll and user is not near the bottom
      const canScroll = contentSize.height > layoutMeasurement.height + 80;
      const shouldShow = !isClose && canScroll;

      // Senior optimization: Only update state when boolean actually flips to prevent unnecessary re-renders
      if (shouldShow !== showScrollToBottomRef.current) {
        showScrollToBottomRef.current = shouldShow;
        setShowScrollToBottom(shouldShow);
      }
    },
    [],
  );

  const handleScrollToBottom = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    historyGestureRef.current.interacted = false;
    isAtBottomRef.current = true;
    showScrollToBottomRef.current = false;
    setShowScrollToBottom(false);
    flatListRef.current?.scrollToEnd({ animated: true });
  }, []);

  // --- 1. App Initialization ---
  useEffect(() => {
    initApp();
  }, []);

  // --- Keyboard Auto-scroll (Preserves reading position if scrolled up) ---
  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(showEvent, () => {
      // Only auto-scroll to bottom if the user was already at/near the bottom.
      // If the user scrolled up to read earlier messages, do not force them down!
      if (isAtBottomRef.current) {
        setTimeout(() => {
          if (isAtBottomRef.current) {
            flatListRef.current?.scrollToEnd({ animated: true });
          }
        }, 100);
      }
    });
    return () => sub.remove();
  }, []);

  const initApp = async () => {
    try {
      // Load Theme preferences
      const savedMode = await AsyncStorage.getItem("contexify_theme_mode");
      if (savedMode === "light" || savedMode === "dark") {
        setThemeMode(savedMode);
      }

      const savedAccent = await AsyncStorage.getItem("contexify_theme_accent");
      if (savedAccent && savedAccent in ACCENT_PALETTES) {
        setAccentColor(savedAccent as AccentColor);
      }

      const savedUserStr = await AsyncStorage.getItem("contexify_mobile_user");
      const savedSort = await AsyncStorage.getItem(
        "contexify_mobile_sort_order",
      );
      let initialSort: SessionSortOrder = "last_created";
      if (savedSort === "first_created" || savedSort === "last_created") {
        initialSort = savedSort;
        setSessionSortOrder(savedSort);
      }

      sessionSortRef.current = initialSort;
      if (savedUserStr && (await apiService.hasUserSession())) {
        const cached: User = JSON.parse(savedUserStr);
        const user = await apiService.getCurrentUser(cached.id);
        if (!user) throw new Error("Please sign in again.");
        currentUserRef.current = user;
        setCurrentUser(user);
        await AsyncStorage.setItem(
          "contexify_mobile_user",
          JSON.stringify(user),
        );
        await loadUserSessions(user.id, initialSort);
      } else {
        currentUserRef.current = null;
        setCurrentUser(null);
        handleNewChat(null);
      }
    } catch {
      currentUserRef.current = null;
      setCurrentUser(null);
      handleNewChat(null);
    } finally {
      setIsAuthReady(true);
    }
  };

  const handleToggleTheme = () => {
    const next: ThemeMode = themeMode === "dark" ? "light" : "dark";
    setThemeMode(next);
    AsyncStorage.setItem("contexify_theme_mode", next);
  };

  const handleSelectAccent = (nextAccent: AccentColor) => {
    setAccentColor(nextAccent);
    AsyncStorage.setItem("contexify_theme_accent", nextAccent);
  };

  const SESSIONS_PAGE_SIZE = 15;

  const loadUserSessions = async (
    userId: string,
    sortOverride?: SessionSortOrder,
    append = false,
  ) => {
    if (sessionsSearchTimerRef.current)
      clearTimeout(sessionsSearchTimerRef.current);
    const activeSort = sortOverride ?? sessionSortRef.current;
    sessionSortRef.current = activeSort;
    const search = sessionSearchRef.current;
    const authVersion = authVersionRef.current;
    if (
      append &&
      (!sessionsPageRef.current.ready ||
        !sessionsPageRef.current.hasMore ||
        sessionsAbortRef.current)
    )
      return;
    sessionsAbortRef.current?.abort();
    const controller = new AbortController();
    sessionsAbortRef.current = controller;
    const request = ++sessionsRequestRef.current;
    const offset = append ? sessionsPageRef.current.offset : 0;
    if (!append) sessionsPageRef.current.ready = false;
    setSessionsError(null);
    setIsLoadingMoreSessions(append);
    setIsRefreshingSessions(!append);
    const isCurrent = () =>
      request === sessionsRequestRef.current &&
      authVersion === authVersionRef.current;
    try {
      const res = await apiService.getUserSessions(userId, {
        limit: SESSIONS_PAGE_SIZE,
        offset,
        sort_by: activeSort,
        search,
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      const incoming = res.sessions;
      setSessions((previous) => {
        const combined = append ? [...previous, ...incoming] : incoming;
        return sortMobileSessions(
          Array.from(
            new Map(combined.map((session) => [session.id, session])).values(),
          ),
          activeSort,
        );
      });
      setTotalSessions(res.total);
      setHasMoreSessions(res.has_more);
      sessionsPageRef.current = {
        offset: offset + incoming.length,
        hasMore: res.has_more,
        ready: true,
      };
    } catch {
      if (!isCurrent() || controller.signal.aborted) return;
      setSessionsError(
        "Could not load conversations. Your existing chats have been kept. Please retry.",
      );
    } finally {
      if (isCurrent()) {
        sessionsAbortRef.current = null;
        setIsLoadingMoreSessions(false);
        setIsRefreshingSessions(false);
      }
    }
  };

  const handleLoadMoreSessions = async () => {
    if (!currentUser || sessionsError) return;
    await loadUserSessions(currentUser.id, undefined, true);
  };

  const handleRefreshSessions = async () => {
    if (currentUser) await loadUserSessions(currentUser.id);
  };

  const handleSearchSessions = (value: string) => {
    setSessionSearchQuery(value);
    const search = value.trim();
    if (sessionSearchRef.current === search) return;
    sessionSearchRef.current = search;
    sessionsRequestRef.current++;
    sessionsAbortRef.current?.abort();
    sessionsAbortRef.current = null;
    sessionsPageRef.current.ready = false;
    if (sessionsSearchTimerRef.current)
      clearTimeout(sessionsSearchTimerRef.current);
    setSessionsError(null);
    setIsLoadingMoreSessions(false);
    setIsRefreshingSessions(Boolean(currentUserRef.current));
    const authVersion = authVersionRef.current;
    sessionsSearchTimerRef.current = setTimeout(() => {
      if (currentUserRef.current && authVersion === authVersionRef.current)
        void loadUserSessions(currentUserRef.current.id);
    }, 300);
  };

  const handleToggleSortOrder = async () => {
    const nextOrder: SessionSortOrder =
      sessionSortRef.current === "first_created"
        ? "last_created"
        : "first_created";
    sessionSortRef.current = nextOrder;
    setSessionSortOrder(nextOrder);
    // Sorting still works if the device cannot persist this preference.
    void AsyncStorage.setItem("contexify_mobile_sort_order", nextOrder).catch(
      () => undefined,
    );
    if (currentUser) await loadUserSessions(currentUser.id, nextOrder);
    else setSessions((previous) => sortMobileSessions(previous, nextOrder));
  };

  const handleTogglePinSession = async (sessionId: string) => {
    const target = sessions.find((s) => s.id === sessionId);
    if (!target) return;
    const nextPinned = !target.is_pinned;

    // Optimistic update
    setSessions((prev) => {
      const updated = prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              is_pinned: nextPinned,
              pinned_at: nextPinned ? new Date().toISOString() : null,
            }
          : s,
      );
      return sortMobileSessions(updated, sessionSortOrder);
    });

    try {
      await apiService.togglePinSession(sessionId, nextPinned);
    } catch (err) {
      console.warn("Failed to toggle pin session:", err);
      // Rollback on failure
      setSessions((prev) => {
        const rolledBack = prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                is_pinned: target.is_pinned,
                pinned_at: target.pinned_at,
              }
            : s,
        );
        return sortMobileSessions(rolledBack, sessionSortOrder);
      });
    }
  };

  // --- 2. Switch Conversation ---
  const selectSession = async (sessionId: string, sessionMode?: ChatMode) => {
    const authVersion = authVersionRef.current;
    setActiveSessionId(sessionId);
    setCitationsVisible(false);
    setActiveCitations([]);
    setAttachmentsVisible(false);
    setHighlightedMessageId(null);
    setShowScrollToBottom(false);
    isAtBottomRef.current = true;
    const entry = conversationStore.active;
    const request = ++entry.historyRequest;
    const before = entry.state;
    if (sessionMode)
      conversationStore.patch(entry, { currentMode: sessionMode });
    if (entry.state.isSending || entry.preserveHistory) return;
    conversationStore.patch(entry, {
      isLoadingHistory: true,
      historyLoadingDirection: "latest",
      historyError: null,
    });
    try {
      const hist = await apiService.getSessionHistory(sessionId);
      if (
        authVersion !== authVersionRef.current ||
        !conversationStore.live(entry) ||
        request !== entry.historyRequest
      )
        return;
      conversationStore.patch(entry, {
        isTemporaryChat: Boolean(hist?.session?.is_temporary),
        ...(entry.state.currentMode === (sessionMode || before.currentMode) &&
        hist?.session?.mode
          ? { currentMode: hist.session.mode }
          : {}),
        ...(entry.state.documents === before.documents
          ? {
              documents: [
                ...(Array.isArray(hist?.documents) ? hist.documents : []),
                ...entry.state.documents.filter(
                  (doc) =>
                    entry.state.pendingDocumentIds.includes(doc.document_id) &&
                    !(hist?.documents || []).some(
                      (saved) => saved.document_id === doc.document_id,
                    ),
                ),
              ],
            }
          : {}),
        ...(entry.state.messages === before.messages &&
        !entry.state.isSending &&
        !entry.preserveHistory
          ? {
              messages: Array.isArray(hist?.messages) ? hist.messages : [],
              historyLatestRevision:
                (entry.state.historyLatestRevision ?? 0) + 1,
              hasOlderHistory: Boolean(hist.has_older),
              hasNewerHistory: Boolean(hist.has_newer),
            }
          : {}),
      });
    } catch {
      if (
        authVersion === authVersionRef.current &&
        conversationStore.live(entry) &&
        request === entry.historyRequest
      )
        conversationStore.patch(entry, {
          historyError:
            "Could not refresh this chat. Your current messages have been kept.",
        });
      if (
        authVersion === authVersionRef.current &&
        conversationStore.active === entry &&
        request === entry.historyRequest
      ) {
        Alert.alert(
          "History unavailable",
          "Could not refresh this chat. Your current messages have been kept. Please try again.",
        );
      }
    } finally {
      if (conversationStore.live(entry) && request === entry.historyRequest)
        conversationStore.patch(entry, {
          isLoadingHistory: false,
          historyLoadingDirection: null,
        });
    }
  };

  const loadHistoryPage = async (
    direction: "older" | "newer" | "latest" | "target",
    targetId?: string,
    force = false,
    checkpoint = false,
  ): Promise<boolean> => {
    const entry = conversationStore.active;
    if (
      !entry.sessionId ||
      (checkpoint && entry.state.hasNewerHistory) ||
      entry.state.isSending ||
      (entry.state.isLoadingHistory && !force) ||
      entry.preserveHistory
    )
      return false;
    const authVersion = authVersionRef.current;
    const current = entry.state.messages;
    if (direction === "target" && !targetId) return false;
    if ((direction === "older" || direction === "newer") && !current.length)
      return false;
    const request = ++entry.historyRequest;
    const cursor =
      direction === "target"
        ? { around: targetId }
        : direction === "older"
          ? { before: current[0]?.id }
          : direction === "newer"
            ? { after: current[current.length - 1]?.id }
            : {};
    conversationStore.patch(entry, {
      isLoadingHistory: true,
      historyLoadingDirection: checkpoint ? null : direction,
      historyError: null,
    });
    try {
      const history = await apiService.getSessionHistory(
        entry.sessionId,
        cursor,
      );
      if (
        authVersion !== authVersionRef.current ||
        !conversationStore.live(entry) ||
        request !== entry.historyRequest
      )
        return false;
      // A checkpoint updates the current contiguous window without resetting scroll intent.
      // A cleared/replaced history has no overlap and must replace stale cached rows.
      const loadedIds = new Set(current.map((message) => message.id));
      const mergeCheckpoint =
        checkpoint &&
        history.messages.some((message) => loadedIds.has(message.id));
      conversationStore.patch(entry, {
        ...mergeHistoryWindow(
          entry.state,
          history,
          mergeCheckpoint ? "newer" : direction,
        ),
        ...(direction === "latest" && !mergeCheckpoint
          ? {
              historyLatestRevision:
                (entry.state.historyLatestRevision ?? 0) + 1,
            }
          : {}),
      });
      if (force && history.session?.title) {
        setSessions((previous) =>
          previous.map((session) =>
            session.id === entry.sessionId
              ? { ...session, title: history.session.title }
              : session,
          ),
        );
      }
      return conversationStore.active === entry;
    } catch {
      if (
        authVersion === authVersionRef.current &&
        conversationStore.live(entry) &&
        request === entry.historyRequest
      )
        conversationStore.patch(entry, {
          historyError:
            "Could not load more messages. Your current messages have been kept. Scroll again to retry.",
        });
      return false;
    } finally {
      if (conversationStore.live(entry) && request === entry.historyRequest)
        conversationStore.patch(entry, {
          isLoadingHistory: false,
          historyLoadingDirection: null,
        });
    }
  };

  const handleHistoryScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const gesture = historyGestureRef.current;
    if (gesture.viewId !== conversation.viewId) return;
    if (!gesture.interacted && !conversation.state.hasNewerHistory) {
      // A reply jump explicitly releases bottom intent without a drag gesture.
      if (!isAtBottomRef.current) return;
      isAtBottomRef.current = true;
      const { contentSize, layoutMeasurement, contentOffset } =
        event.nativeEvent;
      const endOffset = Math.max(
        0,
        contentSize.height - layoutMeasurement.height,
      );
      if (Math.abs(endOffset - contentOffset.y) > 2)
        flatListRef.current?.scrollToOffset({
          offset: endOffset,
          animated: false,
        });
      return;
    }
    handleScroll(event);
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (conversation.state.hasNewerHistory) {
      isAtBottomRef.current = false;
      showScrollToBottomRef.current = true;
      setShowScrollToBottom(true);
    }
    if (
      !gesture.interacted ||
      historyEdgeLoadingRef.current === conversation.viewId ||
      conversation.state.isLoadingHistory
    )
      return;
    const direction =
      contentOffset.y < 120 && conversation.state.hasOlderHistory
        ? "older"
        : contentSize.height - contentOffset.y - layoutMeasurement.height <
              120 && conversation.state.hasNewerHistory
          ? "newer"
          : null;
    if (!direction) return;
    historyEdgeLoadingRef.current = conversation.viewId;
    isAtBottomRef.current = false;
    void loadHistoryPage(direction).finally(() => {
      if (historyEdgeLoadingRef.current === conversation.viewId)
        historyEdgeLoadingRef.current = null;
    });
  };

  const handleToggleTemporaryChat = () => {
    if (!currentUser) return;
    const next = !isTemporaryChat;
    setActiveSessionId(null);
    conversationStore.patch(conversationStore.active, {
      isTemporaryChat: next,
    });
    setCitationsVisible(false);
    setAttachmentsVisible(false);
    setHighlightedMessageId(null);
  };

  // --- 3. New Chat ---
  const handleNewChat = (userOverride?: User | null) => {
    const effectiveUser =
      userOverride !== undefined
        ? userOverride
        : currentUserRef.current || currentUser;
    setActiveSessionId(effectiveUser ? null : generateGuestSessionId());
    isAtBottomRef.current = true;
    setHighlightedMessageId(null);
    setCitationsVisible(false);
    setActiveCitations([]);
    setAttachmentsVisible(false);
  };

  const handleReplyMessage = useCallback(
    (msg: { id?: string; role: "user" | "assistant"; content: string }) => {
      setReplyingTo({
        id: msg.id || `msg_${Date.now()}`,
        role: msg.role,
        content: msg.content.slice(0, 4_000),
      });
    },
    [setReplyingTo],
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (jumpRetryTimerRef.current) clearTimeout(jumpRetryTimerRef.current);
      pendingJumpRef.current = null;
    };
  }, [setReplyingTo]);

  const scrollToPendingMessage = () => {
    const pending = pendingJumpRef.current;
    if (!pending || pending.viewId !== conversationStore.active.viewId) return;
    const index = conversationStore.active.state.messages.findIndex(
      (message) => message.id === pending.id,
    );
    if (index < 0 || pending.attempts >= 5) {
      pendingJumpRef.current = null;
      setOperationError(
        "Could not scroll to the referenced message. Please tap the reply again.",
      );
      return;
    }
    pending.attempts++;
    flatListRef.current?.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0.5,
    });
  };

  const handleJumpToMessage = useCallback(
    async (targetMessageId: string) => {
      if (!targetMessageId) return;
      const cleanTargetId = targetMessageId.replace(/^msg[-_]/, "");
      isAtBottomRef.current = false;
      historyGestureRef.current.interacted = false;
      let targetMessages = messages;
      const loadedIndex = messages.findIndex(
        (m) => m.id === cleanTargetId || m.id === targetMessageId,
      );
      if (
        loadedIndex < 0 ||
        (conversation.state.hasOlderHistory && loadedIndex < 5) ||
        (conversation.state.hasNewerHistory &&
          messages.length - loadedIndex - 1 < 5)
      ) {
        if (
          !(await loadHistoryPage("target", cleanTargetId)) ||
          conversationStore.active !== conversation
        )
          return;
        targetMessages = conversation.state.messages;
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (conversationStore.active !== conversation) return;
      }
      const index = targetMessages.findIndex(
        (m) =>
          m.id === targetMessageId ||
          m.id === cleanTargetId ||
          m.id.replace(/^msg[-_]/, "") === cleanTargetId,
      );

      if (index >= 0 && flatListRef.current) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        isAtBottomRef.current = false;
        pendingJumpRef.current = {
          id: targetMessages[index].id,
          viewId: conversation.viewId,
          attempts: 0,
        };
        scrollToPendingMessage();

        const foundId = targetMessages[index].id;
        if (highlightTimerRef.current) {
          clearTimeout(highlightTimerRef.current);
        }
        setHighlightedMessageId(foundId);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedMessageId(null);
        }, 1800);
      }
    },
    [messages],
  );

  // --- 4. Delete Session ---
  const handleDeleteSession = async (sessionId: string) => {
    if (handsFreeLiveRef.current?.chat === sessionId)
      handsFreeLiveRef.current.stop();
    try {
      await apiService.deleteSession(sessionId);
      if (liveChatId === sessionId) setLiveChatId(null);
      const currentList = Array.isArray(sessions) ? sessions : [];
      const updated = currentList.filter((s) => s.id !== sessionId);
      setSessions(updated);
      setTotalSessions((prev) => Math.max(0, prev - 1));
      const wasActive = activeSessionIdRef.current === sessionId;
      conversationStore.drop(sessionId);
      if (wasActive) {
        isSendingRef.current = false;
        if (updated.length > 0) {
          selectSession(updated[0].id, updated[0].mode);
        } else {
          handleNewChat();
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      Alert.alert("Error", msg);
    }
  };

  // --- 4.1 Rename Session ---
  const handleRenameSession = async (sessionId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const currentList = Array.isArray(sessions) ? sessions : [];
    const current = currentList.find((s) => s.id === sessionId);
    if (!current || current.title === trimmed) return;

    const prevTitle = current.title;
    // Optimistic update
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s)),
    );

    try {
      await apiService.updateSessionTitle(sessionId, trimmed);
    } catch (err: unknown) {
      // Revert on error
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title: prevTitle } : s)),
      );
      const msg = err instanceof Error ? err.message : String(err);
      Alert.alert("Rename Failed", msg);
    }
  };

  // --- 5. Toggle Mode ---
  const handleToggleMode = () => {
    const modes: ChatMode[] = [
      "AUTO",
      "WEB_SEARCH",
      "DOCUMENT_RAG",
      "MULTIMODAL",
      "IMAGE_GENERATION",
    ];
    const idx = modes.indexOf(currentMode);
    const nextMode = modes[(idx + 1) % modes.length];
    setCurrentMode(nextMode);
    if (activeSessionId && currentUser) {
      apiService.updateSessionMode(activeSessionId, nextMode).catch(() => {});
    }
  };

  // --- 6. Send Message & Streaming ---
  const handleClearMessages = () => {
    if (
      !currentUser ||
      !activeSessionId ||
      messages.length === 0 ||
      isSendingRef.current ||
      conversation.state.isClearingHistory
    )
      return;
    const sessionId = activeSessionId;
    const authVersion = authVersionRef.current;
    Alert.alert(
      "Clear conversation?",
      "Clear all messages in this conversation? Attached documents will remain available.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: async () => {
            if (
              authVersion !== authVersionRef.current ||
              sessionId !== activeSessionIdRef.current ||
              isSendingRef.current ||
              conversation.state.isClearingHistory
            )
              return;
            if (handsFreeLiveRef.current?.chat === sessionId)
              handsFreeLiveRef.current.stop();
            conversationStore.patch(conversation, { isClearingHistory: true });
            try {
              await apiService.clearSessionMessages(sessionId);
              if (liveChatId === sessionId) setLiveChatId(null);
              if (authVersion !== authVersionRef.current) return;
              setClearedChats((previous) => ({
                ...previous,
                [sessionId]: new Date().toISOString(),
              }));
              conversation.historyRequest++;
              conversationStore.patch(conversation, {
                isLoadingHistory: false,
                operationError: null,
                historyError: null,
              });
              conversation.preserveHistory = false;
              setMessages([]);
              conversationStore.patch(conversation, {
                hasOlderHistory: false,
                hasNewerHistory: false,
              });
              setStreamingMessage(null);
              setReplyingTo(null);
              if (sessionId !== activeSessionIdRef.current) return;
              setActiveCitations([]);
              setCitationsVisible(false);
            } catch (error: unknown) {
              if (
                authVersion === authVersionRef.current &&
                sessionId === activeSessionIdRef.current
              ) {
                Alert.alert(
                  "Clear Failed",
                  error instanceof Error ? error.message : String(error),
                );
              }
            } finally {
              conversationStore.patch(conversation, {
                isClearingHistory: false,
              });
            }
          },
        },
      ],
    );
  };

  const openVoiceChat = async (prepareWake = false) => {
    const owner = currentUser;
    const entry = conversationStore.active;
    const authVersion = authVersionRef.current;
    if (
      !isAuthReady ||
      !owner ||
      owner.id.startsWith("guest_") ||
      voicePreparing ||
      liveChatId ||
      entry.preparing ||
      entry.state.isSending ||
      entry.state.isUploading ||
      entry.state.isClearingHistory ||
      entry.state.isLoadingHistory
    )
      return;
    if (!prepareWake) {
      const pendingWake = autoWakeSetupRef.current;
      autoWakeSetupRef.current = null;
      autoWakeBusyRef.current = false;
      pendingWake?.abort();
    }
    if (!prepareWake && handsFreeLiveRef.current?.chat) {
      if (handsFreeLiveRef.current.chat === entry.sessionId) {
        await handsFreeLiveRef.current.activate();
        return;
      }
      handsFreeLiveRef.current.stop();
    }
    entry.preparing = true;
    setVoicePreparing(true);
    try {
      let chatId = entry.sessionId;
      if (!chatId) {
        const created = await apiService.createSession(
          owner.id,
          "New Conversation",
          entry.state.currentMode,
          entry.state.isTemporaryChat,
        );
        if (
          authVersion !== authVersionRef.current ||
          !conversationStore.live(entry)
        )
          return;
        chatId = created.id;
        conversationStore.adopt(entry, chatId);
        if (!entry.state.isTemporaryChat) {
          setSessions((previous) => [created, ...previous]);
          setTotalSessions((previous) => previous + 1);
        }
      }
      if (
        authVersion !== authVersionRef.current ||
        conversationStore.active !== entry
      )
        return;
      setIsAssistantOpen(false);
      const scope = conversationConsentKey(
        owner.id,
        await getApiBaseUrl(),
        chatId,
      );
      let remembered: { background: boolean } | null = null;
      try {
        const accountChoice = await readAutomaticVoice(
          automaticVoiceKey(owner.id, await getApiBaseUrl()),
        );
        remembered = accountChoice?.allowed
          ? { background: accountChoice.background }
          : null;
      } catch {
        /* Storage may be disabled. */
      }
      if (
        authVersion !== authVersionRef.current ||
        conversationStore.active !== entry
      )
        return;
      setVoiceConsentKey(scope);
      if (prepareWake) return { chatId };
      setVoiceConsent(remembered);
      setLiveState({ phase: "idle", message: "", turns: [] });
      setLiveChatId(chatId);
    } catch {
      conversationStore.patch(entry, {
        operationError:
          "Could not open voice in this chat. Check sign-in and connection.",
      });
    } finally {
      entry.preparing = false;
      setVoicePreparing(false);
    }
  };

  async function disableAutomaticVoice(forget = false) {
    autoWakePausedRef.current = true;
    autoWakeSetupRef.current?.abort();
    handsFreeLiveRef.current?.stop();
    const owner = currentUserRef.current;
    if (owner) await assistantWake()?.setAutomaticWakeStopped?.(owner.id, true);
    const key =
      automaticVoiceScopeRef.current ||
      (owner ? automaticVoiceKey(owner.id, await getApiBaseUrl()) : "");
    if (key)
      await updateAutomaticVoice(key, {
        automaticWake: false,
        ...(forget
          ? { allowed: false, background: false, lastChat: null }
          : {}),
      });
    await apiService.assistantSecurity.disableBackgroundConversation?.();
  }

  async function resolveWakeChat(chat: string, signal: AbortSignal) {
    const owner = currentUserRef.current,
      version = authVersionRef.current;
    const valid = () =>
      !signal.aborted &&
      owner &&
      owner.id === currentUserRef.current?.id &&
      version === authVersionRef.current;
    if (!valid()) throw Error("Voice setup cancelled.");
    if (chat !== "new-voice-chat") {
      try {
        await apiService.getSessionHistory(chat, {}, 1);
        if (!valid()) throw Error("Voice setup cancelled.");
        return chat;
      } catch (error) {
        if ((error as { status?: number }).status !== 404) throw error;
      }
    }
    if (!valid()) throw Error("Voice setup cancelled.");
    const created = await apiService.createSession(
      owner!.id,
      "Voice conversation",
      "AUTO",
      false,
    );
    if (!valid()) throw Error("Voice setup cancelled.");
    setSessions((previous) => [created, ...previous]);
    setTotalSessions((previous) => previous + 1);
    return created.id;
  }

  const resumeAutomaticWake = useRef<() => Promise<void>>(async () => {});
  resumeAutomaticWake.current = async () => {
    const owner = currentUserRef.current,
      manager = handsFreeLiveRef.current;
    if (
      !isAuthReady ||
      !owner ||
      owner.id.startsWith("guest_") ||
      !manager ||
      manager.chat ||
      liveChatIdRef.current ||
      autoWakePausedRef.current ||
      autoWakeBusyRef.current ||
      AppState.currentState !== "active"
    )
      return;
    autoWakeBusyRef.current = true;
    const signal = new AbortController();
    autoWakeSetupRef.current = signal;
    const version = authVersionRef.current;
    try {
      const key = automaticVoiceKey(owner.id, await getApiBaseUrl());
      const choice = await readAutomaticVoice(key);
      if (assistantWake()?.automaticWakeStopped?.(owner.id)) {
        await updateAutomaticVoice(key, { automaticWake: false });
        return;
      }
      if (
        !choice?.allowed ||
        !choice.automaticWake ||
        signal.signal.aborted ||
        version !== authVersionRef.current
      )
        return;
      automaticVoiceScopeRef.current = key;
      const context = await apiService.assistantSecurity
        .backgroundConversationContext!(owner.id, signal.signal);
      if (
        signal.signal.aborted ||
        version !== authVersionRef.current ||
        liveChatIdRef.current ||
        AppState.currentState !== "active"
      )
        return;
      await manager.arm(choice.lastChat ?? "new-voice-chat", signal.signal, {
        context,
        resolveChat: resolveWakeChat,
      });
    } catch {
      if (!signal.signal.aborted && version === authVersionRef.current)
        conversationStore.patch(conversationStore.active, {
          operationError:
            "Automatic voice is paused. Check sign-in and permissions in Hands-free mode.",
        });
    } finally {
      if (autoWakeSetupRef.current === signal) {
        autoWakeSetupRef.current = null;
        autoWakeBusyRef.current = false;
      }
    }
  };
  useEffect(() => {
    if (!isAuthReady || !currentUser || !wakeLiveAvailable) return;
    autoWakePausedRef.current = false;
    automaticVoiceScopeRef.current = "";
    void resumeAutomaticWake.current();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void resumeAutomaticWake.current();
      else {
        const pending = autoWakeSetupRef.current;
        autoWakeSetupRef.current = null;
        autoWakeBusyRef.current = false;
        pending?.abort();
      }
    });
    return () => {
      autoWakeSetupRef.current?.abort();
      autoWakeSetupRef.current = null;
      autoWakeBusyRef.current = false;
      listener.remove();
    };
  }, [isAuthReady, currentUser?.id, wakeLiveAvailable]);

  const handleSendMessage = async (customQuery?: string) => {
    if (voicePreparing || liveChatId) return;
    const authVersion = authVersionRef.current;
    if (conversationStore.active !== conversation) return;
    const textToSend = (customQuery || query).trim();
    if (
      (!textToSend &&
        attachedMedia.length === 0 &&
        pendingDocumentIds.length === 0) ||
      conversation.state.isSending ||
      conversation.state.isLoadingHistory ||
      conversation.state.isUploading ||
      isSendingRef.current ||
      conversation.state.isClearingHistory
    )
      return;

    if (conversation.state.hasNewerHistory) {
      if (
        !(await loadHistoryPage("latest")) ||
        conversationStore.active !== conversation ||
        authVersion !== authVersionRef.current
      )
        return;
    }
    isSendingRef.current = true;
    setIsSending(true);
    setQuery("");
    const replyToPayload = replyingTo;
    setReplyingTo(null);
    let stoppedBeforeStreaming = false;
    conversation.cancel = () => {
      stoppedBeforeStreaming = true;
    };

    const mediaToSend: MediaAttachment[] = [
      ...attachedMedia,
      ...documents
        .filter((doc) => pendingDocumentIds.includes(doc.document_id))
        .map(
          (doc): MediaAttachment => ({
            id: doc.document_id,
            url: doc.storage_url || "",
            file_type: "document",
            file_name: doc.filename,
            file_size_bytes: doc.file_size_bytes,
          }),
        ),
    ];
    setPendingDocumentIds([]);
    setAttachedMedia([]);

    const prompt =
      textToSend ||
      (mediaToSend.some((item) => item.file_type === "document")
        ? "Review the attached documents."
        : currentMode === "IMAGE_GENERATION"
          ? "Generate a creative variation of this image"
          : "Analyze this image and describe what you see in detail.");

    const userToUse = currentUserRef.current || currentUser;

    const needsCreation = !conversation.sessionId;
    const sessionId = conversation.sessionId || generateGuestSessionId();
    conversationStore.adopt(conversation, sessionId);
    conversation.preparing = needsCreation;
    if (conversationStore.active === conversation)
      activeSessionIdRef.current = sessionId;

    // Append User Message to UI
    const userMsg: Message = {
      id: "usr_" + Date.now(),
      session_id: sessionId,
      role: "user",
      content: prompt,
      reply_to: replyToPayload,
      attachments: mediaToSend.length > 0 ? mediaToSend : undefined,
      created_at: new Date().toISOString(),
    };

    let userMessageId = userMsg.id;
    let assistantMessageId = `asst-${Date.now()}`;
    let assistantCreatedAt = new Date().toISOString();
    setMessages((prev) => [...prev, userMsg]);
    setStreamingMessage({ content: "", citations: [], attachments: [] });
    if (conversationStore.active === conversation) {
      isAtBottomRef.current = true;
      setTimeout(() => {
        if (conversationStore.active === conversation)
          flatListRef.current?.scrollToEnd({ animated: true });
      }, 60);
    }

    // Stream SSE Response
    let streamedContent = "";
    let streamedCitations: Citation[] = [];
    let streamedMedia: MediaAttachment[] = [];
    let isStreamFinalized = false;

    const finalizeStream = (action: () => void) => {
      if (
        isStreamFinalized ||
        authVersion !== authVersionRef.current ||
        !conversationStore.live(conversation)
      )
        return;
      isStreamFinalized = true;
      if (conversationStore.active === conversation)
        isSendingRef.current = false;
      setIsSending(false);
      setStreamingMessage(null);
      conversation.cancel = null;
      action();
    };

    if (needsCreation && userToUse) {
      try {
        const created = await apiService.createSession(
          userToUse.id,
          prompt.slice(0, 40),
          currentMode,
          isTempActive,
          sessionId,
        );
        if (
          authVersion !== authVersionRef.current ||
          !conversationStore.live(conversation) ||
          stoppedBeforeStreaming
        )
          return;
        if (!isTempActive) {
          setSessions((previous) => [created, ...previous]);
          setTotalSessions((previous) => previous + 1);
        }
      } catch (error) {
        if (
          authVersion !== authVersionRef.current ||
          !conversationStore.live(conversation) ||
          stoppedBeforeStreaming
        )
          return;
        console.warn(
          "Explicit session creation failed; the chat request will ensure the same session.",
          error,
        );
      }
    }
    conversation.preparing = false;
    if (
      authVersion !== authVersionRef.current ||
      !conversationStore.live(conversation) ||
      stoppedBeforeStreaming
    )
      return;

    const cancel = apiService.streamChat(
      sessionId,
      prompt,
      currentMode,
      {
        onMessage: (saved) => {
          if (
            isStreamFinalized ||
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation) ||
            saved.session_id !== sessionId
          )
            return;
          const previousId =
            saved.role === "user" ? userMessageId : assistantMessageId;
          if (saved.id === previousId) return;
          if (saved.role === "user") userMessageId = saved.id;
          else {
            assistantMessageId = saved.id;
            assistantCreatedAt = saved.created_at;
            setStreamingMessage((previous) =>
              previous
                ? { ...previous, id: saved.id, created_at: saved.created_at }
                : previous,
            );
          }
          setMessages((previous) =>
            previous.map((message) => {
              if (message.id === previousId)
                return {
                  ...message,
                  id: saved.id,
                  created_at: saved.created_at,
                };
              if (message.reply_to?.id === previousId)
                return {
                  ...message,
                  reply_to: { ...message.reply_to, id: saved.id },
                };
              return message;
            }),
          );
          setReplyingTo((previous) =>
            previous?.id === previousId
              ? { ...previous, id: saved.id }
              : previous,
          );
        },
        onToken: (token) => {
          if (
            isStreamFinalized ||
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation)
          )
            return;
          streamedContent += token;
          setStreamingMessage((previous) => ({
            ...previous,
            content: streamedContent,
            citations: streamedCitations,
            attachments: streamedMedia,
          }));
        },
        onCitations: (cits) => {
          if (
            isStreamFinalized ||
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation)
          )
            return;
          streamedCitations = cits;
          setStreamingMessage((previous) => ({
            ...previous,
            content: streamedContent,
            citations: streamedCitations,
            attachments: streamedMedia,
          }));
        },
        onMedia: (media: MediaAttachment) => {
          if (
            isStreamFinalized ||
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation)
          )
            return;
          streamedMedia = [...streamedMedia, media];
          setStreamingMessage((previous) => ({
            ...previous,
            content: streamedContent,
            citations: streamedCitations,
            attachments: streamedMedia,
          }));
        },
        onComplete: () => {
          finalizeStream(() => {
            if (conversationStore.active === conversation)
              Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );

            const aiMsg: Message = {
              id: assistantMessageId,
              session_id: sessionId!,
              role: "assistant",
              content:
                streamedContent ||
                (streamedMedia.length > 0
                  ? "Here is your generated image:"
                  : "No response generated."),
              citations: streamedCitations,
              attachments: streamedMedia.length > 0 ? streamedMedia : undefined,
              created_at: assistantCreatedAt,
            };
            setMessages((prev) => {
              const completed = [...prev, aiMsg];
              if (completed.length > 200 && !conversation.preserveHistory) {
                conversationStore.patch(conversation, {
                  hasOlderHistory: true,
                });
                return completed.slice(-200);
              }
              return completed;
            });
          });
        },
        onError: (errMsg) => {
          finalizeStream(() => {
            if (conversationStore.active === conversation)
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);

            conversation.preserveHistory = true;
            const errorMsg: Message = {
              id: assistantMessageId,
              session_id: sessionId!,
              role: "assistant",
              content: [streamedContent, `Response interrupted: ${errMsg}`]
                .filter(Boolean)
                .join("\n\n"),
              citations: streamedCitations,
              attachments: streamedMedia.length > 0 ? streamedMedia : undefined,
              created_at: assistantCreatedAt,
            };
            setMessages((prev) => [...prev, errorMsg]);
          });
        },
      },
      mediaToSend.length > 0 ? mediaToSend : undefined,
      userToUse ? userToUse.id : null,
      replyToPayload,
      isTempActive,
    );

    if (!isStreamFinalized)
      conversation.cancel = () => {
        isStreamFinalized = true;
        cancel();
      };
  };

  const handleStopGeneration = () => {
    conversation.cancel?.();
    conversation.cancel = null;
    isSendingRef.current = false;
    setIsSending(false);
    if (conversation.preparing) {
      conversation.preparing = false;
      const unsent = conversation.state.messages.at(-1);
      if (unsent?.role === "user") {
        setQuery(unsent.content);
        setReplyingTo(unsent.reply_to || null);
        setAttachedMedia(
          (unsent.attachments || []).filter(
            (item) => item.file_type !== "document",
          ),
        );
        setPendingDocumentIds(
          (unsent.attachments || [])
            .filter((item) => item.file_type === "document")
            .map((item) => item.id || "")
            .filter(Boolean),
        );
        setMessages((previous) => previous.filter((item) => item !== unsent));
      }
    }
    const partial = conversation.state.streamingMessage;
    if (partial && (partial.content || partial.attachments?.length)) {
      conversation.preserveHistory = true;
      setMessages((previous) => [
        ...previous,
        {
          id: partial.id || `stopped-${Date.now()}`,
          session_id: conversation.sessionId || "",
          role: "assistant",
          content: [partial.content, "Response stopped."]
            .filter(Boolean)
            .join("\n\n"),
          citations: partial.citations,
          attachments: partial.attachments,
          created_at: partial.created_at || new Date().toISOString(),
        },
      ]);
    }
    setStreamingMessage(null);
  };

  // --- 7. File Attachment & Upload ---
  const handleAttachFile = async (file: {
    uri: string;
    name: string;
    mimeType: string;
  }) => {
    const authVersion = authVersionRef.current;
    if (conversationStore.active !== conversation) return;
    conversation.uploads++;
    setIsUploading(true);
    setOperationError(null);
    const userToUse = currentUserRef.current || currentUser;
    let sessionId = conversation.sessionId;
    if (!sessionId) {
      if (userToUse) {
        const clientSessionId = generateGuestSessionId();
        conversationStore.adopt(conversation, clientSessionId);
        if (conversationStore.active === conversation)
          activeSessionIdRef.current = clientSessionId;
        try {
          const newSession = await apiService.createSession(
            userToUse.id,
            `File: ${file.name}`.slice(0, 40),
            "DOCUMENT_RAG",
            isTempActive,
            clientSessionId,
          );
          if (
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation)
          )
            return;
          sessionId = newSession.id;
          conversationStore.adopt(conversation, sessionId);
          if (conversationStore.active === conversation)
            activeSessionIdRef.current = sessionId;
          if (!isTempActive) {
            setSessions((prev) => [newSession, ...prev]);
            setTotalSessions((prev) => prev + 1);
          }
        } catch (err) {
          if (
            authVersion !== authVersionRef.current ||
            !conversationStore.live(conversation)
          )
            return;
          console.warn(
            "Session creation on file attach failed; using clientSessionId for self-healing:",
            err,
          );
          sessionId = clientSessionId;
          conversationStore.adopt(conversation, sessionId);
          if (conversationStore.active === conversation)
            activeSessionIdRef.current = sessionId;
        }
      } else {
        sessionId = generateGuestSessionId();
        conversationStore.adopt(conversation, sessionId);
        if (conversationStore.active === conversation)
          activeSessionIdRef.current = sessionId;
      }
    }

    const isImage =
      file.mimeType.startsWith("image/") ||
      /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(file.name);

    if (isImage) {
      setIsUploading(true);
      try {
        const media = await apiService.uploadMedia(
          sessionId,
          file.uri,
          file.name,
          file.mimeType,
          currentUser?.id,
          isTempActive,
        );
        if (
          authVersion !== authVersionRef.current ||
          !conversationStore.live(conversation)
        )
          return;
        setAttachedMedia((prev) => [...prev, media]);
        if (conversationStore.active === conversation)
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (currentMode !== "IMAGE_GENERATION" && currentMode !== "AUTO") {
          setCurrentMode("MULTIMODAL");
        }
      } catch (err: unknown) {
        if (
          authVersion !== authVersionRef.current ||
          !conversationStore.live(conversation)
        )
          return;
        const msg = err instanceof Error ? err.message : String(err);
        setOperationError(`Image upload failed: ${msg}`);
        if (conversationStore.active === conversation)
          Alert.alert("Image Upload Failed", msg);
      } finally {
        if (authVersion === authVersionRef.current) {
          conversation.uploads = Math.max(0, conversation.uploads - 1);
          setIsUploading(conversation.uploads > 0);
        }
      }
      return;
    }

    setIsUploading(true);
    try {
      const doc = await apiService.uploadDocument(
        sessionId,
        file.uri,
        file.name,
        file.mimeType,
        currentUser?.id,
        isTempActive,
      );
      if (
        authVersion !== authVersionRef.current ||
        !conversationStore.live(conversation)
      )
        return;
      setDocuments((prev) => [...(Array.isArray(prev) ? prev : []), doc]);
      setPendingDocumentIds((prev) => [...prev, doc.document_id]);
      if (conversationStore.active === conversation)
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // Auto-switch to Document RAG if uploaded and not in AUTO mode
      if (currentMode !== "DOCUMENT_RAG" && currentMode !== "AUTO") {
        setCurrentMode("DOCUMENT_RAG");
      }
    } catch (err: unknown) {
      if (
        authVersion !== authVersionRef.current ||
        !conversationStore.live(conversation)
      )
        return;
      const msg = err instanceof Error ? err.message : String(err);
      setOperationError(`Upload failed: ${msg}`);
      if (conversationStore.active === conversation)
        Alert.alert("Upload Failed", msg);
    } finally {
      if (authVersion === authVersionRef.current) {
        conversation.uploads = Math.max(0, conversation.uploads - 1);
        setIsUploading(conversation.uploads > 0);
      }
    }
  };

  const handleDetachDocument = (documentId: string) => {
    setPendingDocumentIds((prev) => prev.filter((id) => id !== documentId));
  };

  const handleDeleteDocument = async (docId: string) => {
    try {
      await apiService.deleteDocument(docId, activeSessionId || "");
      setPendingDocumentIds((prev) => prev.filter((id) => id !== docId));
      setDocuments((prev) =>
        (Array.isArray(prev) ? prev : []).filter(
          (d) => d.document_id !== docId,
        ),
      );
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      Alert.alert("Delete Failed", msg);
    }
  };

  const handleDeleteMedia = (index: number) => {
    setAttachedMedia((prev) => prev.filter((_, i) => i !== index));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleUseAsReference = useCallback(
    (media: MediaAttachment) => {
      setAttachedMedia([media]);
      setCurrentMode("IMAGE_GENERATION");
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    },
    [setAttachedMedia, setCurrentMode],
  );

  // --- 8. Citations Sheet ---
  const handleOpenCitations = useCallback((citations: Citation[]) => {
    setActiveCitations(citations);
    setCitationsVisible(true);
  }, []);

  // --- 9. Attachments & Media Handlers ---
  const activeSessionTitle = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId)?.title;
  }, [sessions, activeSessionId]);

  const handleAttachMediaFromModal = (media: MediaAttachment) => {
    setAttachedMedia((prev) => {
      const matchId = media.id || media.media_id;
      if (
        prev.some(
          (m) =>
            (matchId && (m.id === matchId || m.media_id === matchId)) ||
            m.url === media.url,
        )
      ) {
        return prev;
      }
      return [...prev, media];
    });
    if (currentMode !== "IMAGE_GENERATION" && currentMode !== "AUTO") {
      setCurrentMode("MULTIMODAL");
    }
  };

  const handleAttachDocumentFromModal = (doc: DocumentMetadata) => {
    setPendingDocumentIds((prev) =>
      prev.includes(doc.document_id) ? prev : [...prev, doc.document_id],
    );
    setDocuments((prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      if (arr.some((d) => d.document_id === doc.document_id)) {
        return arr;
      }
      return [...arr, doc];
    });
    if (currentMode !== "DOCUMENT_RAG" && currentMode !== "AUTO") {
      setCurrentMode("DOCUMENT_RAG");
    }
  };

  const handleAssetDeletedFromModal = (assetId: string) => {
    setPendingDocumentIds((prev) => prev.filter((id) => id !== assetId));
    setDocuments((prev) =>
      (Array.isArray(prev) ? prev : []).filter(
        (d) => d.document_id !== assetId,
      ),
    );
    setAttachedMedia((prev) =>
      prev.filter((m) => m.id !== assetId && m.media_id !== assetId),
    );
  };

  // --- 10. Auth Success / Logout ---
  const cancelStreamForAuthChange = () => {
    stopHandsFree();
    setHandsFreeCommand(null);
    setBackgroundWakeOpen(false);
    authVersionRef.current++;
    sessionsRequestRef.current++;
    sessionsAbortRef.current?.abort();
    sessionsAbortRef.current = null;
    if (sessionsSearchTimerRef.current)
      clearTimeout(sessionsSearchTimerRef.current);
    sessionSearchRef.current = "";
    sessionsPageRef.current = { offset: 0, hasMore: false, ready: false };
    setSessionSearchQuery("");
    setSessionsError(null);
    setIsLoadingMoreSessions(false);
    setIsRefreshingSessions(false);
    setSessions([]);
    setTotalSessions(0);
    setHasMoreSessions(false);
    setClearedChats({});
    isSendingRef.current = false;
    conversationStore.reset();
    setIsSending(false);
    setIsUploading(false);
    setStreamingMessage(null);
  };

  const handleAuthSuccess = async (user: User) => {
    cancelStreamForAuthChange();
    handleNewChat(user);
    currentUserRef.current = user;
    setCurrentUser(user);
    await AsyncStorage.setItem("contexify_mobile_user", JSON.stringify(user));
    await loadUserSessions(user.id);
  };

  const handleLogout = async () => {
    const voiceCleanup = disableAutomaticVoice(true).catch(() => {});
    cancelStreamForAuthChange();
    liveChatIdRef.current = null;
    setLiveChatId(null);
    handleNewChat(null);
    void apiService.logout();
    currentUserRef.current = null;
    setCurrentUser(null);
    setIsTemporaryChat(false);
    await AsyncStorage.removeItem("contexify_mobile_user");
    await voiceCleanup;
  };

  useEffect(
    () =>
      apiService.onSessionExpired(() => {
        void handleLogout();
      }),
    [],
  );

  const keyExtractor = useCallback((item: Message) => item.id, []);

  const renderMessageItem = useCallback(
    ({ item }: { item: Message }) => (
      <MessageItem
        id={item.id}
        role={item.role}
        content={item.content}
        metadata={item.metadata}
        origin={item.origin}
        state={item.state}
        citations={item.citations}
        attachments={item.attachments}
        reply_to={item.reply_to}
        isHighlighted={highlightedMessageId === item.id}
        onOpenCitations={handleOpenCitations}
        onUseAsReference={handleUseAsReference}
        onReply={handleReplyMessage}
        onJumpToMessage={handleJumpToMessage}
        isDark={isDark}
        theme={theme}
      />
    ),
    [
      highlightedMessageId,
      handleOpenCitations,
      handleUseAsReference,
      handleReplyMessage,
      handleJumpToMessage,
      isDark,
      theme,
    ],
  );

  return (
    <SafeAreaProvider>
      {/* Padding covers keyboard overlap left by native resize, including on Android. */}
      <KeyboardAvoidingView behavior="padding" style={styles.safeArea}>
        <SafeAreaView
          style={[styles.safeArea, { backgroundColor: theme.bgApp }]}
          edges={["top", "left", "right"]}
        >
          <StatusBar style={isDark ? "light" : "dark"} />

          {/* Top Native Header */}
          <Header
            onOpenAssistant={Platform.OS === "ios" ? openAssistant : undefined}
            onOpenDrawer={handleOpenDrawer}
            onNewChat={handleNewChat}
            isDark={isDark}
            theme={theme}
            isTemporaryChat={isTempActive}
            onToggleTemporaryChat={
              currentUser ? handleToggleTemporaryChat : undefined
            }
            onClearChat={
              currentUser &&
              messages.length > 0 &&
              !isSending &&
              !isUploading &&
              !isClearingChat
                ? handleClearMessages
                : undefined
            }
          />

          {/* Temporary Chat Notice Banner (shown only for logged-in users with temporary chat active) */}
          {isTempActive && messages.length > 0 && (
            <View
              style={[
                styles.temporaryBanner,
                {
                  backgroundColor: isDark
                    ? "rgba(245, 158, 11, 0.14)"
                    : "rgba(245, 158, 11, 0.10)",
                  borderBottomColor: isDark
                    ? "rgba(245, 158, 11, 0.3)"
                    : "rgba(245, 158, 11, 0.2)",
                },
              ]}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  flex: 1,
                  marginRight: 8,
                }}
              >
                <MaterialCommunityIcons
                  name="ghost"
                  size={16}
                  color="#f59e0b"
                  style={{ marginRight: 6 }}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.temporaryBannerText,
                    { color: isDark ? "#fcd34d" : "#b45309", flex: 1 },
                  ]}
                >
                  Temporary Chat • Not saved to history
                </Text>
              </View>
              <TouchableOpacity
                onPress={handleToggleTemporaryChat}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                activeOpacity={0.7}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "700",
                    textDecorationLine: "underline",
                    color: isDark ? "#fcd34d" : "#b45309",
                  }}
                >
                  Turn off
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Main Chat Workspace */}
          <View style={styles.workspace}>
            {/* Main Messages & Conversation Viewport */}
            <View style={styles.chatViewport}>
              {(operationError || historyError) && (
                <Text
                  accessibilityRole="alert"
                  style={{ color: theme.danger, padding: 12 }}
                >
                  {operationError || historyError}
                </Text>
              )}
              {historyError && activeSessionId && (
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={isLoadingHistory}
                  onPress={() => void selectSession(activeSessionId)}
                  style={{ paddingHorizontal: 12, paddingBottom: 12 }}
                >
                  <Text style={{ color: theme.primary }}>
                    Retry loading chat
                  </Text>
                </TouchableOpacity>
              )}
              {activeSessionId &&
                (isClearingChat || clearedChats[activeSessionId]) && (
                  <View
                    accessibilityLiveRegion="polite"
                    style={{
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ color: theme.textMain, fontWeight: "600" }}>
                      {isClearingChat ? "Clearing chat…" : "Chat cleared"}
                    </Text>
                    {!isClearingChat && (
                      <>
                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                          {new Date(
                            clearedChats[activeSessionId],
                          ).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </Text>
                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                          Your documents are still available.
                        </Text>
                      </>
                    )}
                  </View>
                )}
              {/* Welcome Screen or ChatGPT Temporary Chat Screen */}
              {displayedMessages.length === 0 && !streamingMessage ? (
                isTempActive ? (
                  <View
                    style={[styles.welcomeContainer, styles.welcomeViewport]}
                    onTouchStart={() => Keyboard.dismiss()}
                    {...welcomePanResponder.panHandlers}
                  >
                    <View
                      style={{
                        width: 64,
                        height: 64,
                        borderRadius: 32,
                        backgroundColor: "rgba(245, 158, 11, 0.16)",
                        borderWidth: 1.5,
                        borderColor: "rgba(245, 158, 11, 0.35)",
                        alignItems: "center",
                        justifyContent: "center",
                        marginBottom: 16,
                      }}
                    >
                      <MaterialCommunityIcons
                        name="ghost"
                        size={32}
                        color="#f59e0b"
                      />
                    </View>
                    <Text
                      style={[styles.welcomeTitle, { color: theme.textMain }]}
                    >
                      Temporary Chat
                    </Text>
                    <Text
                      style={[
                        styles.welcomeSubtitle,
                        { color: theme.textMuted, marginTop: 4 },
                      ]}
                    >
                      Chats in this mode won&apos;t be saved in your chat
                      history and will be permanently deleted after 3 days.
                    </Text>

                    <TouchableOpacity
                      style={{
                        marginTop: 10,
                        marginBottom: 16,
                        paddingHorizontal: 18,
                        paddingVertical: 9,
                        borderRadius: 20,
                        backgroundColor: theme.bgCard,
                        borderWidth: 1,
                        borderColor: theme.borderSubtle,
                      }}
                      onPress={handleToggleTemporaryChat}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: theme.textMain,
                        }}
                      >
                        Turn off Temporary Chat
                      </Text>
                    </TouchableOpacity>

                    {/* Temporary Starter Prompt Chips */}
                    <View style={styles.starterChipsRow}>
                      <TouchableOpacity
                        style={[
                          styles.starterChip,
                          {
                            backgroundColor: theme.bgCard,
                            borderColor: "rgba(245, 158, 11, 0.3)",
                          },
                        ]}
                        onPress={() =>
                          handleSendMessage(
                            "Explain how zero-trust security architecture works.",
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name="shield-checkmark-outline"
                          size={14}
                          color="#f59e0b"
                        />
                        <Text
                          style={[
                            styles.starterChipText,
                            { color: theme.textMain },
                          ]}
                        >
                          Quick Research
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.starterChip,
                          {
                            backgroundColor: theme.bgCard,
                            borderColor: "rgba(245, 158, 11, 0.3)",
                          },
                        ]}
                        onPress={() =>
                          handleSendMessage(
                            "Check this confidential snippet for potential bugs or security risks.",
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name="code-slash-outline"
                          size={14}
                          color="#f59e0b"
                        />
                        <Text
                          style={[
                            styles.starterChipText,
                            { color: theme.textMain },
                          ]}
                        >
                          Confidential Review
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <ScrollView
                    style={styles.welcomeViewport}
                    contentContainerStyle={styles.welcomeContainer}
                    keyboardShouldPersistTaps="handled"
                    onTouchStart={() => Keyboard.dismiss()}
                    {...welcomePanResponder.panHandlers}
                  >
                    <View style={styles.welcomeBrandGroup}>
                      <Image
                        source={require("./assets/logo.png")}
                        style={styles.welcomeLogo}
                        resizeMode="contain"
                      />
                      <Text
                        style={[styles.welcomeTitle, { color: theme.textMain }]}
                      >
                        What would you like to explore?
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.welcomeSubtitle,
                        { color: theme.textMuted },
                      ]}
                    >
                      Ask a question or work with a file.
                    </Text>

                    {/* Starter Prompt Chips */}
                    <View style={styles.starterChipsRow}>
                      <TouchableOpacity
                        style={[
                          styles.starterChip,
                          {
                            backgroundColor: theme.bgCard,
                            borderColor: theme.borderSubtle,
                          },
                        ]}
                        onPress={() =>
                          handleSendMessage(
                            "Summarize key points covered in the document.",
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons name="list" size={14} color={theme.primary} />
                        <Text
                          style={[
                            styles.starterChipText,
                            { color: theme.textMain },
                          ]}
                        >
                          Summarize Document
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.starterChip,
                          {
                            backgroundColor: theme.bgCard,
                            borderColor: theme.borderSubtle,
                          },
                        ]}
                        onPress={() =>
                          handleSendMessage(
                            "Explain the main technical concepts.",
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name="hardware-chip-outline"
                          size={14}
                          color={theme.primary}
                        />
                        <Text
                          style={[
                            styles.starterChipText,
                            { color: theme.textMain },
                          ]}
                        >
                          Key Concepts
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.starterChip,
                          {
                            backgroundColor: theme.bgCard,
                            borderColor: theme.borderSubtle,
                          },
                        ]}
                        onPress={() =>
                          handleSendMessage(
                            "Search the web for the latest updates on this topic.",
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name="globe-outline"
                          size={14}
                          color={theme.emerald}
                        />
                        <Text
                          style={[
                            styles.starterChipText,
                            { color: theme.textMain },
                          ]}
                        >
                          Search Live Web
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </ScrollView>
                )
              ) : (
                <FlatList
                  key={conversation.viewId}
                  ref={flatListRef}
                  data={displayedMessages}
                  keyExtractor={keyExtractor}
                  contentContainerStyle={styles.messageListContent}
                  keyboardDismissMode={
                    Platform.OS === "ios" ? "interactive" : "none"
                  }
                  keyboardShouldPersistTaps="handled"
                  onScroll={handleHistoryScroll}
                  scrollEventThrottle={16}
                  onScrollToIndexFailed={(info) => {
                    const pending = pendingJumpRef.current;
                    if (!pending || pending.viewId !== conversation.viewId)
                      return;
                    if (pending.attempts >= 5) {
                      pendingJumpRef.current = null;
                      setOperationError(
                        "Could not scroll to the referenced message. Please tap the reply again.",
                      );
                      return;
                    }
                    flatListRef.current?.scrollToOffset({
                      offset: Math.max(0, info.averageItemLength * info.index),
                      animated: false,
                    });
                    if (jumpRetryTimerRef.current)
                      clearTimeout(jumpRetryTimerRef.current);
                    jumpRetryTimerRef.current = setTimeout(
                      scrollToPendingMessage,
                      100,
                    );
                  }}
                  maintainVisibleContentPosition={
                    conversation.state.hasNewerHistory || !isAtBottomRef.current
                      ? { minIndexForVisible: 0 }
                      : undefined
                  }
                  onLayout={() => {
                    if (
                      isAtBottomRef.current &&
                      !conversation.state.hasNewerHistory
                    )
                      flatListRef.current?.scrollToEnd({ animated: false });
                  }}
                  onScrollBeginDrag={(event) => {
                    historyGestureRef.current = {
                      viewId: conversation.viewId,
                      interacted: true,
                      positioned: true,
                      latestRevision:
                        conversation.state.historyLatestRevision ?? 0,
                    };
                    handleHistoryScroll(event);
                  }}
                  onContentSizeChange={() => {
                    const gesture = historyGestureRef.current;
                    const initial =
                      gesture.viewId !== conversation.viewId ||
                      !gesture.positioned ||
                      gesture.latestRevision !==
                        (conversation.state.historyLatestRevision ?? 0);
                    if (!displayedMessages.length) return;
                    if (initial) {
                      historyGestureRef.current = {
                        viewId: conversation.viewId,
                        interacted: false,
                        positioned: true,
                        latestRevision:
                          conversation.state.historyLatestRevision ?? 0,
                      };
                      isAtBottomRef.current = true;
                    }
                    if (initial || isAtBottomRef.current) {
                      flatListRef.current?.scrollToEnd({
                        animated:
                          !initial && historyGestureRef.current.interacted,
                      });
                    }
                  }}
                  showsVerticalScrollIndicator={false}
                  renderItem={renderMessageItem}
                  ListFooterComponent={
                    streamingMessage ? (
                      <MessageItem
                        role="assistant"
                        content={streamingMessage.content}
                        citations={streamingMessage.citations}
                        attachments={streamingMessage.attachments}
                        isStreaming={true}
                        onOpenCitations={handleOpenCitations}
                        onUseAsReference={handleUseAsReference}
                        isDark={isDark}
                        theme={theme}
                      />
                    ) : undefined
                  }
                />
              )}

              {isLoadingHistory && (
                <View
                  pointerEvents="none"
                  accessibilityRole="progressbar"
                  accessibilityLabel="Loading messages"
                  accessibilityLiveRegion="polite"
                  style={{
                    position: "absolute",
                    alignSelf: "center",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    ...(historyLoadingDirection === "newer" ||
                    historyLoadingDirection === "latest"
                      ? { bottom: 52 }
                      : { top: 8 }),
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 20,
                    backgroundColor: theme.bgCard,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.textMuted,
                  }}
                >
                  <ActivityIndicator size="small" color={theme.textMuted} />
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    Loading messages...
                  </Text>
                </View>
              )}

              {/* Scroll to Bottom / Jump to Latest Message Floating Button */}
              {messages.length > 0 && (
                <Animated.View
                  pointerEvents={showScrollToBottom ? "auto" : "none"}
                  style={[
                    styles.scrollToBottomBtnContainer,
                    {
                      opacity: scrollBtnAnim,
                      transform: [
                        {
                          scale: scrollBtnAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0.65, 1],
                          }),
                        },
                        {
                          translateY: scrollBtnAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [8, 0],
                          }),
                        },
                      ],
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={[
                      styles.scrollToBottomBtn,
                      {
                        backgroundColor: theme.primary,
                        borderColor: isDark
                          ? "rgba(255,255,255,0.18)"
                          : "rgba(0,0,0,0.08)",
                      },
                    ]}
                    onPress={async () => {
                      historyGestureRef.current.interacted = false;
                      isAtBottomRef.current = true;
                      if (
                        conversation.state.hasNewerHistory &&
                        !(await loadHistoryPage("latest"))
                      )
                        return;
                      if (conversationStore.active === conversation)
                        handleScrollToBottom();
                    }}
                    activeOpacity={0.85}
                    accessibilityLabel="Scroll to latest message"
                    accessibilityRole="button"
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Feather name="arrow-down" size={17} color="#ffffff" />
                  </TouchableOpacity>
                </Animated.View>
              )}

              {/* Dedicated Left-Edge Bezel Swipe Detector (Mounted on top of FlatList in z-order) */}
              {!drawerVisible && (
                <View
                  style={styles.edgeDrawerSwipeStrip}
                  {...edgePanResponder.panHandlers}
                />
              )}
            </View>

            {liveChatId && isAuthReady && currentUser && (
              <AssistantConversation
                key={`${currentUser.id}:${liveChatId}`}
                userId={currentUser.id}
                controls={apiService.assistantSecurity}
                theme={theme}
                chatSessionId={liveChatId}
                wakeActivation={wakeActivation}
                onStateChange={setLiveState}
                initialConsent={voiceConsent}
                onRemember={async (background) => {
                  const key = automaticVoiceKey(
                    currentUser.id,
                    await getApiBaseUrl(),
                  );
                  await updateAutomaticVoice(key, {
                    allowed: true,
                    background,
                    lastChat: liveChatId,
                  });
                }}
                onForget={async () => {
                  await disableAutomaticVoice(true);
                  if (voiceConsentKey)
                    await AsyncStorage.removeItem(voiceConsentKey);
                }}
                onReturnToChat={
                  activeSessionId !== liveChatId
                    ? () => {
                        void selectSession(liveChatId);
                      }
                    : undefined
                }
                onHistoryChanged={() => {
                  if (conversationStore.active.sessionId === liveChatId)
                    void loadHistoryPage("latest", undefined, false, true);
                }}
                privateCommandsAvailable={
                  process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true"
                }
                onWakeControlEntry={(entry) => {
                  if (
                    currentUserRef.current?.id !== currentUser.id ||
                    liveChatIdRef.current ||
                    AppState.currentState !== "active"
                  ) return;
                  setAssistantControlEntry(entry);
                  setIsAssistantOpen(true);
                }}
                onClose={() => {
                  liveChatIdRef.current = null;
                  setLiveChatId(null);
                  void resumeAutomaticWake.current();
                  if (conversationStore.active.sessionId === liveChatId)
                    void loadHistoryPage("latest", undefined, true);
                }}
              />
            )}
            {wakeVoiceCommand && !liveChatId && (
              <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
                <PrivateVoiceCommand
                  key={wakeVoiceCommand.id}
                  theme={theme}
                  capturedCommand={wakeVoiceCommand.text}
                  onExit={(_, result, entry, commandText) => {
                    if (entry) {
                      setAssistantControlEntry(entry);
                      setIsAssistantOpen(true);
                      if (entry === "commands" && commandText) {
                        setHandsFreeCommand({
                          ...wakeVoiceCommand,
                          text: commandText,
                        });
                      }
                      return;
                    }
                    handsFreeSubscription.current?.closeCommand(
                      wakeVoiceCommand.id,
                    );
                    setHandsFreeCommand(null);
                    if (result) {
                      conversationStore.patch(conversationStore.active, {
                        operationError: result,
                      });
                    }
                  }}
                />
              </View>
            )}
            {/* Bottom Chat Input Bar */}
            {!liveChatId && !wakeVoiceCommand && (
              <ChatInput
                onTalk={
                  Platform.OS === "android" &&
                  Number(Platform.Version) >= 31 &&
                  isAuthReady &&
                  currentUser &&
                  !currentUser.id.startsWith("guest_") &&
                  process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true"
                    ? () => {
                        void openVoiceChat();
                      }
                    : undefined
                }
                key={conversation.viewId}
                query={query}
                onChangeQuery={setQuery}
                onSend={() => handleSendMessage()}
                onStop={handleStopGeneration}
                isSending={isSending}
                isBusy={
                  isLoadingHistory ||
                  isClearingChat ||
                  voicePreparing ||
                  Boolean(liveChatId)
                }
                onAttachFile={handleAttachFile}
                isUploading={isUploading}
                documents={documents.filter((doc) =>
                  pendingDocumentIds.includes(doc.document_id),
                )}
                onDeleteDocument={handleDetachDocument}
                attachedMedia={attachedMedia}
                onDeleteMedia={handleDeleteMedia}
                currentMode={currentMode}
                onToggleMode={handleToggleMode}
                isDark={isDark}
                theme={theme}
                replyingTo={replyingTo}
                onCancelReply={() => setReplyingTo(null)}
                onJumpToReply={
                  replyingTo?.id
                    ? () => handleJumpToMessage(replyingTo.id)
                    : undefined
                }
              />
            )}
          </View>

          {/* Drawer Menu Modal */}
          <DrawerMenu
            visible={drawerVisible}
            onClose={() => setDrawerVisible(false)}
            currentUser={currentUser}
            sessions={sessions}
            searchQuery={sessionSearchQuery}
            onSearchQueryChange={handleSearchSessions}
            sessionsError={sessionsError}
            totalSessions={totalSessions}
            hasMoreSessions={hasMoreSessions}
            isLoadingMoreSessions={isLoadingMoreSessions}
            onLoadMoreSessions={handleLoadMoreSessions}
            onRefreshSessions={handleRefreshSessions}
            isRefreshingSessions={isRefreshingSessions}
            activeSessionId={activeSessionId}
            onSelectSession={selectSession}
            onDeleteSession={handleDeleteSession}
            onRenameSession={handleRenameSession}
            sortOrder={sessionSortOrder}
            onToggleSortOrder={handleToggleSortOrder}
            onTogglePinSession={handleTogglePinSession}
            onNewChat={handleNewChat}
            documents={documents}
            onDeleteDocument={handleDeleteDocument}
            onOpenAttachments={
              currentUser ? () => setAttachmentsVisible(true) : undefined
            }
            onOpenAuth={() => setAuthVisible(true)}
            onOpenProfile={() => setProfileVisible(true)}
            onOpenNotices={() => {
              setIsAssistantOpen(false);
              setNoticesOpen(true);
            }}
            onOpenBackgroundWake={
              backgroundWakeAvailable &&
              isAuthReady &&
              currentUser &&
              !liveChatId
                ? () => {
                    handsFreeSubscription.current?.closeCommand();
                    setHandsFreeCommand(null);
                    setIsAssistantOpen(false);
                    setNoticesOpen(false);
                    setBackgroundWakeOpen(true);
                  }
                : undefined
            }
            onToggleTheme={handleToggleTheme}
            onOpenServerConfig={() => setServerConfigVisible(true)}
            onLogout={handleLogout}
            isDark={isDark}
            theme={theme}
          />

          {/* Citations Bottom Sheet Modal */}
          <CitationsSheet
            visible={citationsVisible}
            citations={activeCitations}
            onClose={() => setCitationsVisible(false)}
            isDark={isDark}
            theme={theme}
          />

          {isAssistantOpen && (
            <AssistantControlPanel
              key={`${currentUser?.id ?? "guest"}:${assistantControlEntry}`}
              entry={assistantControlEntry}
              voiceAllowed={isAuthReady && currentUser !== null}
              deviceChecksAllowed={isAuthReady && currentUser !== null}
              volumeControls={apiService.assistantSecurity}
              volumeUserId={isAuthReady ? currentUser?.id : undefined}
              handsFreeCommand={
                assistantControlEntry === "commands" &&
                handsFreeCommand &&
                !spokenControlEntry(handsFreeCommand.text)
                  ? handsFreeCommand
                  : null
              }
              onHandsFreeCommandComplete={(id) => {
                handsFreeSubscription.current?.closeCommand(id);
              }}
              theme={theme}
              onClose={closeAssistant}
            />
          )}

          {noticesOpen && (
            <OpenSourceNotices
              theme={theme}
              onClose={() => setNoticesOpen(false)}
            />
          )}
          {backgroundWakeOpen && isAuthReady && currentUser && (
            <HandsFreeMode
              key={currentUser.id}
              ownerUserId={currentUser.id}
              onOpenSettings={
                process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true"
                  ? openAssistant
                  : undefined
              }
              onTogglePrivate={
                wakeLiveAvailable && backgroundWakeAvailable
                  ? () => setPrivateWakeMode((value) => !value)
                  : undefined
              }
              beforeStartPrivate={
                wakeLiveAvailable ? () => disableAutomaticVoice() : undefined
              }
              onStartLive={
                wakeLiveAvailable && !privateWakeMode
                  ? async (signal) => {
                      const manager = handsFreeLiveRef.current;
                      if (!manager || signal.aborted)
                        throw Error("Voice setup cancelled.");
                      const key = automaticVoiceKey(
                        currentUser.id,
                        await getApiBaseUrl(),
                      );
                      automaticVoiceScopeRef.current = key;
                      let sessionId: string | undefined;
                      const cancel = () => {
                        autoWakePausedRef.current = true;
                        if (sessionId) manager.stop(sessionId);
                        void assistantWake()
                          ?.setAutomaticWakeStopped?.(currentUser.id, true)
                          .catch(() => {});
                        void updateAutomaticVoice(key, {
                          automaticWake: false,
                        }).catch(() => {});
                      };
                      signal.addEventListener("abort", cancel, { once: true });
                      try {
                        if (signal.aborted)
                          throw Error("Voice setup cancelled.");
                        const prepared = await openVoiceChat(true);
                        if (!prepared || signal.aborted)
                          throw Error(
                            "Open an available signed-in chat first.",
                          );
                        const context = await apiService.assistantSecurity
                          .prepareBackgroundConversation!(
                          currentUser.id,
                          prepared.chatId,
                          signal,
                        );
                        if (signal.aborted)
                          throw Error("Voice setup cancelled.");
                        await assistantWake()?.setAutomaticWakeStopped?.(
                          currentUser.id,
                          false,
                        );
                        if (signal.aborted)
                          throw Error("Voice setup cancelled.");
                        sessionId = await manager.arm(prepared.chatId, signal, {
                          context,
                          resolveChat: resolveWakeChat,
                        });
                        if (signal.aborted || !sessionId)
                          throw Error("Voice setup cancelled.");
                        await updateAutomaticVoice(key, {
                          allowed: true,
                          automaticWake: true,
                          background: true,
                          lastChat: prepared.chatId,
                        });
                        if (signal.aborted)
                          throw Error("Voice setup cancelled.");
                        autoWakePausedRef.current = false;
                      } catch (error) {
                        cancel();
                        throw error;
                      } finally {
                        signal.removeEventListener("abort", cancel);
                      }
                    }
                  : undefined
              }
              onStopLive={
                wakeLiveAvailable && !privateWakeMode
                  ? () => disableAutomaticVoice()
                  : undefined
              }
              theme={theme}
              onClose={() => setBackgroundWakeOpen(false)}
            />
          )}
          {/* Auth Modal */}
          <AuthModal
            visible={authVisible}
            onClose={() => setAuthVisible(false)}
            onSuccess={handleAuthSuccess}
            isDark={isDark}
            theme={theme}
          />

          {/* Profile & Settings Modal */}
          <ProfileModal
            visible={profileVisible}
            onClose={() => setProfileVisible(false)}
            currentUser={currentUser}
            currentAccent={accentColor}
            onSelectAccent={handleSelectAccent}
            themeMode={themeMode}
            onToggleThemeMode={(mode) => {
              setThemeMode(mode);
              AsyncStorage.setItem("contexify_theme_mode", mode);
            }}
            onProfileUpdated={(updated) => {
              setCurrentUser(updated);
              AsyncStorage.setItem(
                "contexify_mobile_user",
                JSON.stringify(updated),
              );
            }}
            onLogout={handleLogout}
            theme={theme}
          />

          {/* Server Config Modal */}
          <ServerConfigModal
            visible={serverConfigVisible}
            onClose={() => setServerConfigVisible(false)}
            isDark={isDark}
            theme={theme}
          />

          {/* Attachments & Media Library Modal */}
          <AttachmentsModal
            visible={attachmentsVisible}
            onClose={() => setAttachmentsVisible(false)}
            currentUser={currentUser}
            activeSessionId={activeSessionId}
            activeSessionTitle={activeSessionTitle}
            onAttachMedia={handleAttachMediaFromModal}
            onAttachDocument={handleAttachDocumentFromModal}
            onAssetDeleted={handleAssetDeletedFromModal}
            isDark={isDark}
            theme={theme}
          />
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  workspace: {
    flex: 1,
  },
  chatViewport: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
  },
  edgeDrawerSwipeStrip: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 44,
    zIndex: 999,
    elevation: 999,
    backgroundColor: "transparent",
  },
  welcomeViewport: {
    flex: 1,
    minHeight: 0,
  },
  welcomeContainer: {
    flexGrow: 1,
    alignItems: "flex-start",
    justifyContent: "center",
    alignSelf: "center",
    width: "100%",
    maxWidth: 640,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 6,
  },
  welcomeBrandGroup: {
    alignItems: "flex-start",
    gap: 5,
  },
  welcomeLogo: {
    width: 44,
    height: 30,
  },
  welcomeTitle: {
    fontSize: 25,
    fontWeight: "700",
    letterSpacing: -0.6,
  },
  welcomeSubtitle: {
    fontSize: 14.5,
    lineHeight: 22,
    maxWidth: 420,
  },
  starterChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    width: "100%",
    marginTop: 8,
  },
  starterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 48,
    maxWidth: "100%",
    borderRadius: 8,
    borderWidth: 1,
  },
  starterChipText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  messageListContent: {
    paddingVertical: 12,
    flexGrow: 1,
  },
  temporaryBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  temporaryBannerText: {
    fontSize: 12,
    fontWeight: "600",
  },
  scrollToBottomBtnContainer: {
    position: "absolute",
    bottom: 12,
    alignSelf: "center",
    zIndex: 35,
  },
  scrollToBottomBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 5,
    elevation: 6,
  },
});
