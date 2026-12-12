import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  ActivityIndicator,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Pressable,
  Alert,
  Image,
  Animated,
  PanResponder,
  Platform,
  RefreshControl,
  Dimensions,
  useWindowDimensions,
  AccessibilityInfo,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
  type TextInputInstance,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { colors, getAppTheme, type AppTheme } from "../theme/colors";
import { apiService } from "../services/api";
import { SHOW_DEV_SERVER_CONFIG } from "../config/env";
import type {
  ChatSession,
  DocumentMetadata,
  User,
  SessionSortOrder,
} from "../types";

interface DrawerMenuProps {
  visible: boolean;
  onClose: () => void;
  currentUser: User | null;
  sessions?: ChatSession[];
  totalSessions?: number;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  sessionsError?: string | null;
  hasMoreSessions?: boolean;
  isLoadingMoreSessions?: boolean;
  onLoadMoreSessions?: () => void;
  onRefreshSessions?: () => void;
  isRefreshingSessions?: boolean;
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession?: (id: string, newTitle: string) => Promise<void> | void;
  sortOrder?: SessionSortOrder;
  onToggleSortOrder?: () => void;
  onTogglePinSession?: (id: string) => void;
  onNewChat: () => void;
  documents?: DocumentMetadata[];
  onDeleteDocument?: (id: string) => void;
  onOpenAttachments?: () => void;
  onOpenAuth: () => void;
  onOpenProfile: () => void;
  onOpenNotices?: () => void;
  onOpenBackgroundWake?: () => void;
  onToggleTheme: () => void;
  onOpenServerConfig: () => void;
  onLogout: () => void;
  isDark?: boolean;
  theme?: AppTheme;
}

export const DrawerMenu: React.FC<DrawerMenuProps> = ({
  visible,
  onClose,
  currentUser,
  sessions = [],
  totalSessions,
  searchQuery = "",
  onSearchQueryChange,
  sessionsError,
  hasMoreSessions = false,
  isLoadingMoreSessions = false,
  onLoadMoreSessions,
  onRefreshSessions,
  isRefreshingSessions = false,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  sortOrder = "last_created",
  onToggleSortOrder,
  onTogglePinSession,
  onNewChat,
  documents = [],
  onDeleteDocument,
  onOpenAttachments,
  onOpenAuth,
  onOpenProfile,
  onOpenNotices,
  onOpenBackgroundWake,
  onToggleTheme,
  onOpenServerConfig,
  onLogout,
  isDark = true,
  theme: customTheme,
}) => {
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const drawerWidth = Math.min(336, width - 24);
  const reducedMotion = useRef(false);
  useEffect(() => {
    let current = true;
    const update = (enabled: boolean) => {
      if (current) reducedMotion.current = enabled;
    };
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      update,
    );
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(update)
      .catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  const theme = customTheme || getAppTheme(isDark);
  const handleThemePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleTheme();
  };
  const sessionList = Array.isArray(sessions) ? sessions : [];

  const [isChatsExpanded, setIsChatsExpanded] = useState(true);
  const [resolvedAvatar, setResolvedAvatar] = useState<string | null>(null);
  const [avatarLoadError, setAvatarLoadError] = useState(false);

  // --- Collapsible Search State ---
  const [searchOpen, setSearchOpen] = useState(false);
  const setSearchQuery = (value: string) => onSearchQueryChange?.(value);
  const searchTextInputRef = useRef<TextInputInstance | null>(null);

  // --- Rename State ---
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [isSavingSessionId, setIsSavingSessionId] = useState<string | null>(
    null,
  );
  const editInputRef = useRef<TextInputInstance | null>(null);

  // --- Ellipsis Options Dropdown Menu State ---
  const [activeMenuSession, setActiveMenuSession] = useState<{
    session: ChatSession;
    pageY: number;
  } | null>(null);

  const translateX = useRef(new Animated.Value(-340)).current;

  useEffect(() => {
    setActiveMenuSession(null);
    if (visible) {
      translateX.setValue(reducedMotion.current ? 0 : -340);
      if (reducedMotion.current) return;
      Animated.spring(translateX, {
        toValue: 0,
        tension: 65,
        friction: 11,
        useNativeDriver: true,
      }).start();
    }
  }, [visible]);

  const handleClose = (callback?: () => void) => {
    setActiveMenuSession(null);
    Animated.timing(translateX, {
      toValue: -340,
      duration: reducedMotion.current ? 0 : 160,
      useNativeDriver: true,
    }).start(() => {
      onClose();
      if (callback) callback();
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return (
          gestureState.dx < -10 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy)
        );
      },
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dx < 0) {
          translateX.setValue(gestureState.dx);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dx < -45 || gestureState.vx < -0.35) {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          Animated.timing(translateX, {
            toValue: -340,
            duration: reducedMotion.current ? 0 : 160,
            useNativeDriver: true,
          }).start(() => {
            onClose();
          });
        } else {
          Animated.spring(translateX, {
            toValue: 0,
            velocity: gestureState.vx,
            tension: 65,
            friction: 10,
            useNativeDriver: true,
          }).start();
        }
      },
    }),
  ).current;

  useEffect(() => {
    setAvatarLoadError(false);
    if (currentUser?.avatar_url) {
      apiService
        .resolveAvatarUrl(currentUser.avatar_url)
        .then(setResolvedAvatar);
    } else {
      setResolvedAvatar(null);
    }
  }, [currentUser?.avatar_url, visible]);

  // The backend searches all chats; also filter optimistic local title changes.
  const filteredSessions = sessionList.filter((session) =>
    session.title.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  // --- Session Rename Handlers ---
  const handleStartRename = (session: ChatSession) => {
    setActiveMenuSession(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingSessionId(session.id);
    setEditTitle(session.title);
    setTimeout(() => {
      editInputRef.current?.focus();
    }, 100);
  };

  const handleCancelRename = () => {
    setActiveMenuSession(null);
    setEditingSessionId(null);
    setEditTitle("");
  };

  const handleSaveRename = async (sessionId: string) => {
    const trimmed = editTitle.trim();
    const currentSession = sessionList.find((s) => s.id === sessionId);

    if (!trimmed || trimmed === currentSession?.title) {
      handleCancelRename();
      return;
    }

    if (trimmed.length > 100) {
      Alert.alert(
        "Title Too Long",
        "Session title must be 100 characters or fewer.",
      );
      return;
    }

    if (!onRenameSession) {
      handleCancelRename();
      return;
    }

    try {
      setIsSavingSessionId(sessionId);
      await onRenameSession(sessionId, trimmed);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditingSessionId(null);
      setEditTitle("");
    } catch (err: any) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(
        "Rename Failed",
        err?.message || "Could not update conversation name.",
      );
    } finally {
      setIsSavingSessionId(null);
    }
  };

  const handleSessionLongPress = (session: ChatSession, event?: any) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const pageY = event?.nativeEvent?.pageY || 200;
    setActiveMenuSession({ session, pageY });
  };

  const handleSelect = (id: string) => {
    setActiveMenuSession(null);
    Haptics.selectionAsync();
    onSelectSession(id);
    handleClose();
  };

  const handleDeletePress = (id: string, title: string) => {
    setActiveMenuSession(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      "Delete Conversation",
      `Delete "${title}"? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => onDeleteSession(id),
        },
      ],
    );
  };

  const handleProfilePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    handleClose(() => {
      if (currentUser) {
        onOpenProfile();
      } else {
        onOpenAuth();
      }
    });
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const paddingToBottom = 30;
    if (
      contentOffset.y > 0 &&
      layoutMeasurement.height + contentOffset.y >=
        contentSize.height - paddingToBottom
    ) {
      if (
        hasMoreSessions &&
        !isLoadingMoreSessions &&
        !isRefreshingSessions &&
        !sessionsError &&
        onLoadMoreSessions
      ) {
        onLoadMoreSessions();
      }
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="none"
      transparent
      onRequestClose={() => handleClose()}
    >
      <View style={styles.overlay}>
        {/* Backdrop overlay */}
        <Pressable style={styles.backdrop} onPress={() => handleClose()} />

        {/* Slide-over Drawer Panel */}
        <Animated.View
          style={[
            styles.drawer,
            {
              backgroundColor: theme.bgSidebar,
              width: drawerWidth,
              borderColor: theme.borderSubtle,
              paddingTop:
                Math.max(insets.top, Platform.OS === "ios" ? 20 : 16) + 4,
              paddingBottom: Math.max(insets.bottom, 6),
              transform: [{ translateX }],
            },
          ]}
          accessibilityViewIsModal
          {...panResponder.panHandlers}
        >
          {/* Brand Header with Official Logo */}
          <View
            style={[styles.brandRow, { borderBottomColor: theme.borderSubtle }]}
          >
            <View style={styles.brandLeft}>
              <Image
                source={require("../../assets/logo.png")}
                style={styles.brandLogo}
                resizeMode="contain"
              />
              <View>
                <Text style={[styles.brandTitle, { color: theme.textMain }]}>
                  Contexify
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => handleClose()}
              accessibilityRole="button"
              accessibilityLabel="Close navigation"
            >
              <Feather name="x" size={20} color={theme.textMain} />
            </TouchableOpacity>
          </View>

          {/* New Chat Button (Consistent Contexify Brand Blue) */}
          <TouchableOpacity
            style={styles.newChatBtn}
            accessibilityRole="button"
            onPress={() => {
              handleClose(() => onNewChat());
            }}
            activeOpacity={0.8}
          >
            <View
              pointerEvents="none"
              style={[
                styles.newChatSurface,
                { backgroundColor: theme.primary },
              ]}
            />
            <Feather name="edit" size={18} color={theme.onPrimary} />
            <Text style={[styles.newChatText, { color: theme.onPrimary }]}>
              New chat
            </Text>
          </TouchableOpacity>

          {/* Media & Files Library Button (Logged-in users only) */}
          {currentUser && onOpenAttachments && (
            <TouchableOpacity
              style={[
                styles.mediaFilesBtn,
                {
                  backgroundColor: theme.bgSidebar,
                  borderColor: theme.bgSidebar,
                },
              ]}
              onPress={() => {
                Haptics.selectionAsync();
                handleClose(() => onOpenAttachments());
              }}
              activeOpacity={0.7}
              accessibilityLabel="Media and Files Library"
            >
              <Feather name="paperclip" size={15} color={colors.primary} />
              <Text
                style={[styles.mediaFilesBtnText, { color: theme.textMain }]}
              >
                Media & Files
              </Text>
              <Feather
                name="chevron-right"
                size={14}
                color={theme.textMuted}
                style={{ marginLeft: "auto" }}
              />
            </TouchableOpacity>
          )}

          {/* Fixed Pinned Conversation History Section Header & Search */}
          <View style={styles.sectionHeaderPinned}>
            <View style={styles.sectionHeader}>
              <TouchableOpacity
                style={styles.sectionHeaderLeft}
                onPress={() => {
                  Haptics.selectionAsync();
                  if (isChatsExpanded && searchOpen) {
                    setSearchOpen(false);
                    setSearchQuery("");
                  }
                  setIsChatsExpanded(!isChatsExpanded);
                }}
                activeOpacity={0.7}
              >
                <Feather
                  name={isChatsExpanded ? "chevron-down" : "chevron-right"}
                  size={14}
                  color={theme.textMuted}
                />
                <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>
                  CHATS
                </Text>
              </TouchableOpacity>

              {currentUser ? (
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                >
                  <TouchableOpacity
                    style={styles.searchToggleBtn}
                    accessibilityRole="button"
                    accessibilityLabel={
                      searchOpen ? "Close chat search" : "Search chats"
                    }
                    accessibilityState={{ expanded: searchOpen }}
                    onPress={() => {
                      if (searchOpen) {
                        searchTextInputRef.current?.blur();
                        setSearchQuery("");
                      } else {
                        setIsChatsExpanded(true);
                      }
                      setSearchOpen(!searchOpen);
                    }}
                  >
                    <Feather
                      name={searchOpen ? "x" : "search"}
                      size={16}
                      color={theme.textMuted}
                    />
                  </TouchableOpacity>
                  {onToggleSortOrder && (
                    <TouchableOpacity
                      style={styles.searchToggleBtn}
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        onToggleSortOrder();
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={
                        sortOrder === "first_created"
                          ? "Sorted by First Created (Click for Newest first)"
                          : "Sorted by Last Created (Click for Oldest first)"
                      }
                    >
                      <Ionicons
                        name="swap-vertical-outline"
                        size={15}
                        color={
                          sortOrder === "first_created"
                            ? colors.primary
                            : theme.textMuted
                        }
                      />
                    </TouchableOpacity>
                  )}
                </View>
              ) : (
                <Text style={[styles.sectionCount, { color: theme.textMuted }]}>
                  Guest
                </Text>
              )}
            </View>

            {/* Collapsible Real-Time Search Bar */}
            {isChatsExpanded && searchOpen && currentUser && (
              <View
                style={[
                  styles.searchContainer,
                  {
                    backgroundColor: theme.bgInput,
                    borderColor: theme.borderSubtle,
                  },
                ]}
              >
                <Feather
                  name="search"
                  size={13}
                  color={theme.textMuted}
                  style={styles.searchIcon}
                />
                <TextInput
                  ref={searchTextInputRef}
                  autoFocus
                  accessibilityLabel="Search chats"
                  style={[styles.searchInput, { color: theme.textMain }]}
                  placeholder="Search chats..."
                  placeholderTextColor={theme.textMuted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  returnKeyType="search"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      setSearchQuery("");
                      searchTextInputRef.current?.focus();
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Feather name="x" size={13} color={theme.textMuted} />
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          {/* Scrollable Conversation History (Only the chats scroll) */}
          {isChatsExpanded ? (
            <ScrollView
              style={styles.scrollArea}
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              onScroll={handleScroll}
              onScrollBeginDrag={() => setActiveMenuSession(null)}
              onMomentumScrollEnd={handleScroll}
              alwaysBounceVertical={hasMoreSessions}
              refreshControl={
                onRefreshSessions ? (
                  <RefreshControl
                    refreshing={Boolean(isRefreshingSessions)}
                    onRefresh={onRefreshSessions}
                    tintColor={colors.primary}
                    colors={[colors.primary]}
                  />
                ) : undefined
              }
            >
              {sessionsError && (
                <View style={{ padding: 16, gap: 8 }}>
                  <Text
                    accessibilityRole="alert"
                    style={{ color: theme.danger }}
                  >
                    {sessionsError}
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={onRefreshSessions}
                  >
                    <Text style={{ color: theme.primary }}>Retry</Text>
                  </TouchableOpacity>
                </View>
              )}
              {isRefreshingSessions && (
                <View style={styles.scrollLoadingContainer}>
                  <ActivityIndicator size="small" color={theme.primary} />
                  <Text style={{ color: theme.textMuted }}>
                    Loading conversations...
                  </Text>
                </View>
              )}
              {filteredSessions.length === 0 &&
              (sessionsError ||
                isRefreshingSessions) ? null : filteredSessions.length === 0 &&
                !searchQuery.trim() ? (
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  {currentUser
                    ? "No conversations yet."
                    : "Sign in to save chat history."}
                </Text>
              ) : filteredSessions.length === 0 ? (
                <View style={styles.searchEmptyContainer}>
                  <Text
                    style={[
                      styles.emptyText,
                      { color: theme.textMuted, textAlign: "center" },
                    ]}
                  >
                    No conversations matching "{searchQuery}"
                  </Text>
                  <TouchableOpacity
                    onPress={() => setSearchQuery("")}
                    style={styles.clearSearchBtn}
                  >
                    <Text
                      style={[
                        styles.clearSearchText,
                        { color: colors.primary },
                      ]}
                    >
                      Clear Search
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                filteredSessions.map((s, index) => {
                  const isActive = s.id === activeSessionId;
                  const isWeb = s.mode === "WEB_SEARCH";
                  const isEditing = editingSessionId === s.id;
                  const isSaving = isSavingSessionId === s.id;

                  if (isEditing) {
                    return (
                      <View
                        key={s.id}
                        style={[
                          styles.sessionItem,
                          styles.sessionItemEditing,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: colors.primary,
                          },
                        ]}
                      >
                        <Ionicons
                          name={
                            isWeb ? "globe-outline" : "document-text-outline"
                          }
                          size={14}
                          color={colors.primary}
                        />
                        <TextInput
                          ref={editInputRef}
                          style={[
                            styles.editSessionInput,
                            { color: theme.textMain },
                          ]}
                          value={editTitle}
                          onChangeText={setEditTitle}
                          maxLength={100}
                          autoFocus
                          selectTextOnFocus
                          returnKeyType="done"
                          onSubmitEditing={() => handleSaveRename(s.id)}
                          editable={!isSaving}
                        />
                        <View style={styles.editActionButtons}>
                          {isSaving ? (
                            <ActivityIndicator
                              size="small"
                              color={colors.primary}
                            />
                          ) : (
                            <>
                              <TouchableOpacity
                                onPress={() => handleSaveRename(s.id)}
                                hitSlop={{
                                  top: 8,
                                  bottom: 8,
                                  left: 6,
                                  right: 6,
                                }}
                                style={styles.inlineActionBtn}
                              >
                                <Feather
                                  name="check"
                                  size={14}
                                  color={colors.primary}
                                />
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={handleCancelRename}
                                hitSlop={{
                                  top: 8,
                                  bottom: 8,
                                  left: 6,
                                  right: 6,
                                }}
                                style={styles.inlineActionBtn}
                              >
                                <Feather
                                  name="x"
                                  size={14}
                                  color={theme.textMuted}
                                />
                              </TouchableOpacity>
                            </>
                          )}
                        </View>
                      </View>
                    );
                  }

                  return (
                    <View key={s.id}>
                      {(index === 0 ||
                        Boolean(s.is_pinned) !==
                          Boolean(filteredSessions[index - 1]?.is_pinned)) && (
                        <Text
                          style={[
                            styles.historyGroup,
                            { color: theme.textMuted },
                          ]}
                        >
                          {s.is_pinned
                            ? "Pinned"
                            : sortOrder === "first_created"
                              ? "Earlier chats"
                              : "Recent chats"}
                        </Text>
                      )}
                      <View style={styles.historyRow}>
                        <TouchableOpacity
                          style={[
                            styles.sessionItem,
                            {
                              backgroundColor: isActive
                                ? theme.primaryLight
                                : "transparent",
                              borderColor: isActive
                                ? theme.primaryBorder
                                : "transparent",
                            },
                            activeMenuSession?.session.id === s.id && {
                              backgroundColor: theme.primaryLight,
                              borderColor: theme.primaryBorder,
                            },
                          ]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                          accessibilityHint="Long press for chat options"
                          onPress={() => handleSelect(s.id)}
                          onLongPress={(e) => handleSessionLongPress(s, e)}
                          delayLongPress={350}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name={
                              isWeb ? "globe-outline" : "document-text-outline"
                            }
                            size={14}
                            color={isActive ? colors.primary : theme.textMuted}
                          />
                          {s.is_pinned && (
                            <Ionicons
                              name="pin"
                              size={11}
                              color={colors.primary}
                              style={{ marginRight: 1 }}
                            />
                          )}
                          <View style={styles.historyText}>
                            <Text
                              style={[
                                styles.sessionTitle,
                                {
                                  color: theme.textMain,
                                  fontWeight:
                                    isActive || s.is_pinned ? "700" : "500",
                                },
                              ]}
                              numberOfLines={fontScale > 1.2 ? 2 : 1}
                            >
                              {s.title}
                            </Text>
                          </View>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.rowOptions}
                          accessibilityRole="button"
                          accessibilityLabel={"Options for " + s.title}
                          onPress={(event) => handleSessionLongPress(s, event)}
                        >
                          <Feather
                            name="more-horizontal"
                            size={18}
                            color={theme.textMuted}
                          />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}

              {/* Seamless Scroll Loading Indicator (Matching Website) */}
              {isChatsExpanded && isLoadingMoreSessions && (
                <View style={styles.scrollLoadingContainer}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text
                    style={[
                      styles.scrollLoadingText,
                      { color: theme.textMuted },
                    ]}
                  >
                    Loading more chats...
                  </Text>
                </View>
              )}

              {hasMoreSessions &&
                !isLoadingMoreSessions &&
                !isRefreshingSessions &&
                !sessionsError && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={onLoadMoreSessions}
                    style={styles.scrollLoadingContainer}
                  >
                    <Text style={{ color: theme.primary }}>
                      Load more conversations
                    </Text>
                  </TouchableOpacity>
                )}

              {/* End of conversations marker */}
              {isChatsExpanded &&
                !hasMoreSessions &&
                !isRefreshingSessions &&
                !sessionsError &&
                sessionList.length >= 6 &&
                !searchQuery.trim() && (
                  <View style={styles.endOfListContainer}>
                    <Text
                      style={[styles.endOfListText, { color: theme.textMuted }]}
                    >
                      All {totalSessions || sessionList.length} conversations
                      loaded
                    </Text>
                  </View>
                )}
            </ScrollView>
          ) : (
            <View style={styles.collapsedSpacer} />
          )}

          {/* Bottom Pinned Area: User Profile & Server Config */}
          <View
            style={[
              styles.bottomContainer,
              { borderTopColor: theme.borderSubtle },
            ]}
          >
            {/* User Profile Pill or Sign In Trigger */}
            {Platform.OS === "android" && onOpenBackgroundWake && (
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenBackgroundWake();
                }}
                style={styles.footerLink}
              >
                <Feather name="mic" size={16} color={theme.textMuted} />
                <Text style={[styles.footerLabel, { color: theme.textMain }]}>
                  Hands-free mode
                </Text>
              </TouchableOpacity>
            )}
            {Platform.OS === "android" && onOpenNotices && (
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenNotices();
                }}
                style={styles.footerLink}
              >
                <Feather name="file-text" size={16} color={theme.textMuted} />
                <Text style={[styles.footerLabel, { color: theme.textMain }]}>
                  Open-source notices
                </Text>
              </TouchableOpacity>
            )}
            {currentUser ? (
              <View
                style={[
                  styles.userPill,
                  {
                    backgroundColor: theme.bgInput,
                    borderColor: theme.borderSubtle,
                  },
                ]}
              >
                <TouchableOpacity
                  style={styles.profileButton}
                  onPress={handleProfilePress}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Open profile and settings"
                >
                  <View
                    style={[
                      styles.userAvatar,
                      {
                        backgroundColor:
                          currentUser.avatar_color || theme.primary,
                      },
                    ]}
                  >
                    {resolvedAvatar && !avatarLoadError ? (
                      <Image
                        key={resolvedAvatar}
                        source={{ uri: resolvedAvatar }}
                        style={styles.userAvatarImage}
                        resizeMode="cover"
                        onError={() => {
                          console.warn(
                            "Drawer avatar image failed to load:",
                            resolvedAvatar,
                          );
                          setAvatarLoadError(true);
                        }}
                      />
                    ) : (
                      <Text style={styles.userAvatarText}>
                        {(
                          currentUser.display_name ||
                          currentUser.username ||
                          "U"
                        )
                          .charAt(0)
                          .toUpperCase()}
                      </Text>
                    )}
                  </View>

                  <View style={styles.userInfo}>
                    <Text
                      style={[styles.userName, { color: theme.textMain }]}
                      numberOfLines={1}
                    >
                      {currentUser.display_name}
                    </Text>
                    <Text
                      style={[styles.userEmail, { color: theme.textMuted }]}
                      numberOfLines={1}
                    >
                      @{currentUser.username}
                    </Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.themeButton,
                    { borderColor: theme.borderSubtle },
                  ]}
                  onPress={handleThemePress}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isDark ? "Switch to Light Mode" : "Switch to Dark Mode"
                  }
                >
                  <Feather
                    name={isDark ? "sun" : "moon"}
                    size={18}
                    color={isDark ? "#fbbf24" : theme.textMain}
                  />
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.guestProfileRow}>
                <TouchableOpacity
                  style={[
                    styles.guestPill,
                    { flex: 1 },
                    {
                      backgroundColor: theme.primaryLight,
                      borderColor: theme.primaryBorder,
                    },
                  ]}
                  onPress={handleProfilePress}
                  activeOpacity={0.8}
                >
                  <View style={styles.guestLeft}>
                    <Ionicons
                      name="person-circle-outline"
                      size={22}
                      color={theme.primary}
                    />
                    <View>
                      <Text
                        style={[styles.guestTitle, { color: theme.primary }]}
                      >
                        Sign In / Register
                      </Text>
                      <Text
                        style={[
                          styles.guestSubtitle,
                          { color: theme.textMuted },
                        ]}
                      >
                        Sync history & documents
                      </Text>
                    </View>
                  </View>
                  <Feather name="arrow-right" size={14} color={theme.primary} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.themeButton,
                    {
                      backgroundColor: theme.borderSubtle,
                      borderColor: theme.borderSubtle,
                    },
                  ]}
                  onPress={handleThemePress}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isDark ? "Switch to Light Mode" : "Switch to Dark Mode"
                  }
                >
                  <Feather
                    name={isDark ? "sun" : "moon"}
                    size={18}
                    color={isDark ? "#fbbf24" : theme.textMain}
                  />
                </TouchableOpacity>
              </View>
            )}

            {/* Server IP / Wi-Fi Config Button (Enterprise-standard environment governance via src/config/env) */}
            {SHOW_DEV_SERVER_CONFIG && (
              <TouchableOpacity
                style={[
                  styles.serverConfigBtn,
                  { backgroundColor: theme.borderSubtle },
                ]}
                onPress={() => {
                  handleClose(() => onOpenServerConfig());
                }}
                activeOpacity={0.7}
              >
                <Feather name="server" size={13} color={theme.textMuted} />
                <Text
                  style={[styles.serverConfigText, { color: theme.textMuted }]}
                >
                  Backend Server IP / Wi-Fi
                </Text>
                <Feather
                  name="sliders"
                  size={12}
                  color={theme.textMuted}
                  style={{ marginLeft: "auto" }}
                />
              </TouchableOpacity>
            )}
          </View>

          {/* Floating Context Popup Menu for Chat Item Options on Long Press */}
          {activeMenuSession && (
            <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
              <Pressable
                style={styles.dropdownBackdrop}
                onPress={() => setActiveMenuSession(null)}
              />
              <View
                style={[
                  styles.dropdownMenu,
                  {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.borderSubtle,
                    top: Math.max(
                      85,
                      Math.min(
                        activeMenuSession.pageY - 25,
                        Dimensions.get("window").height - 180,
                      ),
                    ),
                  },
                ]}
              >
                {/* Context Header: Active Session Title */}
                <View style={styles.dropdownHeader}>
                  <Ionicons
                    name={
                      activeMenuSession.session.mode === "WEB_SEARCH"
                        ? "globe-outline"
                        : "document-text-outline"
                    }
                    size={12}
                    color={colors.primary}
                    style={{ marginRight: 6 }}
                  />
                  <Text
                    style={[
                      styles.dropdownHeaderTitle,
                      { color: theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {activeMenuSession.session.title}
                  </Text>
                </View>

                <View
                  style={[
                    styles.dropdownDivider,
                    { backgroundColor: theme.borderSubtle },
                  ]}
                />

                {onTogglePinSession && (
                  <>
                    <TouchableOpacity
                      style={styles.dropdownMenuItem}
                      onPress={() => {
                        const s = activeMenuSession.session;
                        setActiveMenuSession(null);
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        onTogglePinSession(s.id);
                      }}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name={
                          activeMenuSession.session.is_pinned
                            ? "pin"
                            : "pin-outline"
                        }
                        size={14}
                        color={
                          activeMenuSession.session.is_pinned
                            ? colors.primary
                            : theme.textMain
                        }
                        style={{ marginRight: 10 }}
                      />
                      <Text
                        style={[
                          styles.dropdownItemText,
                          {
                            color: activeMenuSession.session.is_pinned
                              ? colors.primary
                              : theme.textMain,
                          },
                        ]}
                      >
                        {activeMenuSession.session.is_pinned
                          ? "Unpin chat"
                          : "Pin to top"}
                      </Text>
                    </TouchableOpacity>

                    <View
                      style={[
                        styles.dropdownDivider,
                        { backgroundColor: theme.borderSubtle },
                      ]}
                    />
                  </>
                )}

                <TouchableOpacity
                  style={styles.dropdownMenuItem}
                  onPress={() => {
                    const s = activeMenuSession.session;
                    setActiveMenuSession(null);
                    handleStartRename(s);
                  }}
                  activeOpacity={0.7}
                >
                  <Feather
                    name="edit-2"
                    size={13}
                    color={theme.textMain}
                    style={{ marginRight: 10 }}
                  />
                  <Text
                    style={[styles.dropdownItemText, { color: theme.textMain }]}
                  >
                    Rename
                  </Text>
                </TouchableOpacity>

                <View
                  style={[
                    styles.dropdownDivider,
                    { backgroundColor: theme.borderSubtle },
                  ]}
                />

                <TouchableOpacity
                  style={styles.dropdownMenuItem}
                  onPress={() => {
                    const s = activeMenuSession.session;
                    setActiveMenuSession(null);
                    handleDeletePress(s.id, s.title);
                  }}
                  activeOpacity={0.7}
                >
                  <Feather
                    name="trash-2"
                    size={13}
                    color={colors.danger}
                    style={{ marginRight: 10 }}
                  />
                  <Text
                    style={[styles.dropdownItemText, { color: colors.danger }]}
                  >
                    Delete
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    flexDirection: "row",
  },
  backdrop: {
    position: "absolute",
    inset: 0,
    backgroundColor: "rgba(17,29,42,0.45)",
  },
  drawer: {
    height: "100%",
    borderRightWidth: 1,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 3,
    borderBottomWidth: 0,
  },
  brandLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  brandLogo: {
    width: 32,
    height: 32,
  },
  brandTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  closeBtn: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  newChatBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 8,
    marginHorizontal: 12,
    minHeight: 48,
  },
  newChatSurface: {
    position: "absolute",
    top: 4,
    bottom: 4,
    left: 0,
    right: 0,
    borderRadius: 8,
  },
  newChatText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  mediaFilesBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 12,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  mediaFilesBtnText: {
    fontSize: 14,
    fontWeight: "500",
  },
  sectionHeaderPinned: {
    paddingHorizontal: 12,
    marginTop: 2,
  },
  scrollArea: {
    flex: 1,
    marginTop: 4,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingBottom: 16,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  sectionHeaderLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 48,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  sectionCount: {
    fontSize: 12,
    fontWeight: "600",
  },
  searchToggleBtn: {
    minWidth: 48,
    minHeight: 48,
    padding: 4,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  searchContainer: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: Platform.OS === "ios" ? 6 : 2,
    marginBottom: 8,
    marginTop: 2,
    gap: 6,
  },
  searchIcon: {
    marginRight: 2,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  searchEmptyContainer: {
    paddingVertical: 12,
    alignItems: "center",
    gap: 6,
  },
  clearSearchBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  clearSearchText: {
    fontSize: 12,
    fontWeight: "600",
  },
  emptyText: {
    fontSize: 13,
    fontStyle: "italic",
    paddingHorizontal: 6,
    paddingVertical: 8,
  },
  historyGroup: {
    fontSize: 12,
    fontWeight: "600",
    marginHorizontal: 7,
    marginVertical: 5,
  },
  historyRow: { flexDirection: "row", alignItems: "center" },
  historyText: { flex: 1, minWidth: 0 },
  rowOptions: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
  },
  sessionItem: {
    flex: 1,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6.5,
    borderRadius: 8,
    borderWidth: 1,
  },
  sessionItemEditing: {
    paddingVertical: 3,
  },
  sessionTitle: {
    fontSize: 14.5,
  },
  editSessionInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 2,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  editActionButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  sessionItemActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  inlineActionBtn: {
    padding: 4,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  docItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 3,
  },
  docName: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  docMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  collapsedSpacer: {
    flex: 1,
  },
  bottomContainer: {
    marginTop: "auto",
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 4,
    borderTopWidth: 1,
  },
  footerLink: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    gap: 8,
  },
  footerLabel: {
    flexShrink: 1,
    fontSize: 13,
  },
  userPill: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  profileButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
    minHeight: 48,
  },
  themeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  guestProfileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  userAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  userAvatarImage: {
    width: "100%",
    height: "100%",
  },
  userAvatarText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  userInfo: {
    flex: 1,
  },
  userName: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  userEmail: {
    fontSize: 12,
  },
  guestPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  guestLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  guestTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  guestSubtitle: {
    fontSize: 11,
  },
  serverConfigBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  serverConfigText: {
    fontSize: 11,
    fontWeight: "500",
  },
  scrollLoadingContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
  },
  scrollLoadingText: {
    fontSize: 12,
    fontWeight: "500",
  },
  endOfListContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    opacity: 0.6,
  },
  endOfListText: {
    fontSize: 11,
    fontWeight: "400",
  },
  dropdownBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "transparent",
    zIndex: 99,
  },
  dropdownMenu: {
    position: "absolute",
    right: 14,
    width: 165,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    zIndex: 100,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 12,
  },
  dropdownHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  dropdownHeaderTitle: {
    fontSize: 11,
    fontWeight: "600",
    flex: 1,
  },
  dropdownMenuItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  dropdownItemText: {
    fontSize: 13,
    fontWeight: "500",
  },
  dropdownDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 3,
    marginHorizontal: 6,
  },
});
