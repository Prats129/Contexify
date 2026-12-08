import React, { useState, useRef, useMemo } from "react";
import {
  isPublicConversationUrl,
  summarizeConversationActions,
  conversationActionLabel,
} from "@contexify/assistant-core";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Platform,
  Image,
  Linking,
  Alert,
  Modal,
  Dimensions,
  Animated,
  PanResponder,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import * as Clipboard from "expo-clipboard";
import { getAppTheme, type AppTheme } from "../theme/colors";
import type {
  Citation,
  MediaAttachment,
  MessageReplyReference,
  Message,
} from "../types";

interface MessageItemProps {
  metadata?: Message["metadata"];
  origin?: string;
  state?: string;
  id?: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[] | null;
  attachments?: MediaAttachment[] | null;
  reply_to?: MessageReplyReference | null;
  isStreaming?: boolean;
  isHighlighted?: boolean;
  onOpenCitations?: (citations: Citation[]) => void;
  onUseAsReference?: (media: MediaAttachment) => void;
  onReply?: (message: {
    id?: string;
    role: "user" | "assistant";
    content: string;
  }) => void;
  onJumpToMessage?: (messageId: string) => void;
  isDark?: boolean;
  theme?: AppTheme;
}

export const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({
    metadata,
    origin,
    state,
    id,
    role,
    content,
    citations,
    attachments,
    reply_to,
    isStreaming = false,
    isHighlighted = false,
    onOpenCitations,
    onUseAsReference,
    onReply,
    onJumpToMessage,
    isDark = true,
    theme: customTheme,
  }) => {
    const isUser = role === "user";
    const usesSolidBubble = isUser && origin !== "voice";
    const activityOnly =
      origin === "voice" &&
      !isUser &&
      !content.trim() &&
      !reply_to &&
      Boolean(metadata?.actions?.length || metadata?.searches?.length);
    const actionSummaries = summarizeConversationActions(metadata?.actions);
    const theme = customTheme || getAppTheme(isDark);
    const [expandedSearches, setExpandedSearches] = useState<
      Record<string, boolean>
    >({});
    const [copied, setCopied] = useState(false);
    const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

    // --- WhatsApp-style Swipe to Reply ---
    const translateX = useRef(new Animated.Value(0)).current;
    const hasTriggeredHapticRef = useRef(false);

    // Stable refs to prevent PanResponder re-instantiation across re-renders
    const onReplyRef = useRef(onReply);
    onReplyRef.current = onReply;

    const messageDataRef = useRef({ id, role, content });
    messageDataRef.current = { id, role, content };

    const panResponder = useMemo(() => {
      if (!onReply) return null;

      return PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_, gestureState) => {
          // Dominant horizontal rightward swipe (> 1.35x vertical motion, min 10px)
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.35;
          return isHorizontal && gestureState.dx > 10;
        },
        onMoveShouldSetPanResponderCapture: (_, gestureState) => {
          // Capture phase ensures immediate responsiveness over nested elements on horizontal drag
          const isHorizontal =
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.35;
          return isHorizontal && gestureState.dx > 10;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, gestureState) => {
          if (gestureState.dx > 0) {
            // Elastic damping: smooth swipe with max translation ~68px
            const dampedX = Math.min(gestureState.dx * 0.55, 68);
            translateX.setValue(dampedX);

            // Trigger crisp haptic feedback as soon as threshold is crossed
            if (dampedX >= 40 && !hasTriggeredHapticRef.current) {
              hasTriggeredHapticRef.current = true;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            } else if (dampedX < 32 && hasTriggeredHapticRef.current) {
              hasTriggeredHapticRef.current = false;
            }
          }
        },
        onPanResponderRelease: (_, gestureState) => {
          const didTrigger =
            hasTriggeredHapticRef.current || gestureState.dx >= 65;
          hasTriggeredHapticRef.current = false;

          translateX.stopAnimation();
          Animated.spring(translateX, {
            toValue: 0,
            tension: 65,
            friction: 8,
            useNativeDriver: true,
          }).start();

          if (didTrigger && onReplyRef.current) {
            onReplyRef.current(messageDataRef.current);
          }
        },
        onPanResponderTerminate: () => {
          hasTriggeredHapticRef.current = false;
          translateX.stopAnimation();
          Animated.spring(translateX, {
            toValue: 0,
            tension: 65,
            friction: 8,
            useNativeDriver: true,
          }).start();
        },
      });
    }, [Boolean(onReply), translateX]);

    const handleCopy = async () => {
      if (!content) return;
      try {
        await Clipboard.setStringAsync(content);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Fallback
      }
    };

    const handleCitationsPress = () => {
      if (citations && citations.length > 0 && onOpenCitations) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onOpenCitations(citations);
      }
    };

    // Helper to parse inline markdown (**bold**, *italic*, `code`) into styled Text nodes
    const renderInlineSpans = (text: string, baseColor: string) => {
      if (!text) return null;
      const parts = text.split(/(\*\*.*?\*\*|\*.*?\*|`.*?`)/g);
      if (parts.length === 1) {
        return text;
      }

      return parts.map((part, pIdx) => {
        // Bold: **text**
        if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
          return (
            <Text
              key={pIdx}
              style={{
                fontWeight: "700",
                color: baseColor,
              }}
            >
              {part.slice(2, -2)}
            </Text>
          );
        }
        // Italic: *text*
        if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
          return (
            <Text
              key={pIdx}
              style={{
                fontStyle: "italic",
                color: baseColor,
              }}
            >
              {part.slice(1, -1)}
            </Text>
          );
        }
        // Inline code: `code`
        if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
          return (
            <Text
              key={pIdx}
              style={[
                styles.inlineCode,
                {
                  backgroundColor: isUser
                    ? "rgba(255, 255, 255, 0.2)"
                    : theme.borderSubtle,
                  color: usesSolidBubble ? "#ffffff" : theme.primary,
                },
              ]}
            >
              {part.slice(1, -1)}
            </Text>
          );
        }
        return part;
      });
    };

    // Helper to format basic markdown blocks cleanly for native display
    const renderFormattedContent = (text: string) => {
      if (!text || !text.trim()) return null;
      const lines = text.split("\n");

      return lines.map((line, idx) => {
        const trimmed = line.trim();
        const textColor = usesSolidBubble ? "#ffffff" : theme.textMain;

        // Heading 3 / 2 / 1
        if (line.startsWith("### ")) {
          return (
            <Text
              key={idx}
              selectable
              style={[styles.heading3, { color: textColor }]}
            >
              {renderInlineSpans(line.substring(4), textColor)}
            </Text>
          );
        }
        if (line.startsWith("## ") || line.startsWith("# ")) {
          return (
            <Text
              key={idx}
              selectable
              style={[styles.heading2, { color: textColor }]}
            >
              {renderInlineSpans(line.replace(/^#+\s*/, ""), textColor)}
            </Text>
          );
        }

        // Bullet points
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <View key={idx} style={styles.bulletRow}>
              <View
                style={[
                  styles.bulletDot,
                  {
                    backgroundColor: usesSolidBubble
                      ? "#ffffff"
                      : theme.primary,
                  },
                ]}
              />
              <Text
                selectable
                style={[styles.bulletText, { color: textColor }]}
              >
                {renderInlineSpans(trimmed.substring(2), textColor)}
              </Text>
            </View>
          );
        }

        // Numbered list
        const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
        if (numMatch) {
          return (
            <View key={idx} style={styles.bulletRow}>
              <Text
                selectable
                style={[
                  styles.numberPrefix,
                  { color: usesSolidBubble ? "#ffffff" : theme.primary },
                ]}
              >
                {numMatch[1]}.
              </Text>
              <Text
                selectable
                style={[styles.bulletText, { color: textColor }]}
              >
                {renderInlineSpans(numMatch[2], textColor)}
              </Text>
            </View>
          );
        }

        // Empty line / spacer
        if (!trimmed) {
          return <View key={idx} style={{ height: 6 }} />;
        }

        // Standard text line with bold parsing
        return (
          <Text
            key={idx}
            selectable
            style={[styles.messageText, { color: textColor }]}
          >
            {renderInlineSpans(line, textColor)}
          </Text>
        );
      });
    };

    return (
      <View
        style={styles.swipeContainer}
        {...(panResponder?.panHandlers || {})}
      >
        {/* Background Animated Reply Badge (Revealed on Swipe Right) */}
        {onReply && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.swipeReplyIconContainer,
              {
                opacity: translateX.interpolate({
                  inputRange: [0, 16, 42],
                  outputRange: [0, 0.45, 1],
                  extrapolate: "clamp",
                }),
                transform: [
                  {
                    scale: translateX.interpolate({
                      inputRange: [0, 20, 42, 68],
                      outputRange: [0.4, 0.75, 1.15, 1],
                      extrapolate: "clamp",
                    }),
                  },
                ],
              },
            ]}
          >
            <View
              style={[
                styles.swipeReplyCircle,
                {
                  backgroundColor: theme.primaryLight,
                  borderColor: theme.primary,
                },
              ]}
            >
              <Feather name="corner-up-left" size={15} color={theme.primary} />
            </View>
          </Animated.View>
        )}

        {/* Swipeable Message Row */}
        <Animated.View
          style={[
            styles.container,
            isUser ? styles.userContainer : styles.assistantContainer,
            { transform: [{ translateX }] },
          ]}
        >
          {/* Attached Media Previews */}
          {attachments && attachments.length > 0 && (
            <View
              style={[
                styles.mediaContainer,
                isUser
                  ? styles.userMediaContainer
                  : styles.assistantMediaContainer,
              ]}
            >
              {attachments.map((att, attIdx) =>
                att.file_type === "document" ? (
                  <TouchableOpacity
                    key={att.id || attIdx}
                    onPress={() => {
                      void Linking.openURL(att.url).catch(() =>
                        Alert.alert(
                          "Unable to open document",
                          "Please reload the conversation and try again.",
                        ),
                      );
                    }}
                    accessibilityRole="link"
                    accessibilityLabel={`Download ${att.file_name || "document"}`}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      padding: 12,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: theme.borderSubtle,
                      backgroundColor: theme.bgCard,
                      maxWidth: 280,
                    }}
                  >
                    <Feather
                      name="file-text"
                      size={18}
                      color={theme.textMain}
                    />
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.textMain, flexShrink: 1 }}
                    >
                      {att.file_name || "Attached document"}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    key={att.id || attIdx}
                    onPress={() => setPreviewImageUrl(att.url)}
                    activeOpacity={0.85}
                    style={[
                      styles.mediaCard,
                      {
                        borderColor: theme.borderSubtle,
                        backgroundColor: theme.bgCard,
                      },
                    ]}
                  >
                    <Image
                      source={{ uri: att.url }}
                      style={styles.mediaImage}
                      resizeMode="cover"
                    />
                    {!isUser && onUseAsReference && (
                      <TouchableOpacity
                        style={[
                          styles.refBtn,
                          { backgroundColor: theme.primary },
                        ]}
                        onPress={() => onUseAsReference(att)}
                      >
                        <Ionicons name="sparkles" size={11} color="#FFF" />
                        <Text style={styles.refBtnText}>Remix</Text>
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                ),
              )}
            </View>
          )}

          {!activityOnly && (
            <View
              style={[
                styles.bubble,
                isUser
                  ? [
                      styles.userBubble,
                      {
                        backgroundColor: usesSolidBubble
                          ? theme.userBubble
                          : theme.primaryLight,
                      },
                      isHighlighted && styles.userBubbleHighlighted,
                    ]
                  : [
                      styles.assistantBubble,
                      origin === "voice" && styles.voiceReply,
                      {
                        backgroundColor:
                          origin === "voice" ? "transparent" : theme.aiBubble,
                        borderColor: theme.borderSubtle,
                      },
                      isHighlighted && [
                        styles.assistantBubbleHighlighted,
                        {
                          borderColor: theme.primary,
                          shadowColor: theme.primary,
                        },
                      ],
                    ],
              ]}
            >
              {reply_to && (
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => {
                    if (reply_to.id && onJumpToMessage) {
                      onJumpToMessage(reply_to.id);
                    }
                  }}
                  style={[
                    styles.quoteContainer,
                    usesSolidBubble
                      ? styles.userQuoteContainer
                      : [
                          styles.assistantQuoteContainer,
                          {
                            backgroundColor: isDark
                              ? "rgba(255, 255, 255, 0.05)"
                              : "rgba(0, 0, 0, 0.045)",
                            borderLeftColor: theme.primary,
                          },
                        ],
                  ]}
                >
                  <View style={styles.quoteHeaderRow}>
                    <View style={styles.quoteHeaderLeft}>
                      <Feather
                        name="corner-up-left"
                        size={11.5}
                        color={
                          usesSolidBubble
                            ? "rgba(255, 255, 255, 0.9)"
                            : theme.primary
                        }
                        style={{ marginRight: 4 }}
                      />
                      <Text
                        style={[
                          styles.quoteSender,
                          {
                            color: usesSolidBubble ? "#ffffff" : theme.primary,
                          },
                        ]}
                      >
                        {reply_to.role === "user" ? "You" : "Contexify AI"}
                      </Text>
                    </View>
                    <Feather
                      name="chevron-right"
                      size={12}
                      color={
                        usesSolidBubble
                          ? "rgba(255, 255, 255, 0.6)"
                          : theme.textMuted
                      }
                    />
                  </View>
                  <Text
                    style={[
                      styles.quoteText,
                      {
                        color: usesSolidBubble
                          ? "rgba(255, 255, 255, 0.82)"
                          : theme.textMuted,
                      },
                    ]}
                    numberOfLines={2}
                  >
                    {reply_to.content.replace(/\s+/g, " ").trim()}
                  </Text>
                </TouchableOpacity>
              )}

              {isStreaming && !content?.trim() ? (
                <View style={styles.thinkingRow}>
                  <View
                    style={[
                      styles.pulseDot,
                      { backgroundColor: theme.primary },
                    ]}
                  />
                  <Text
                    style={[styles.thinkingText, { color: theme.textMuted }]}
                  >
                    Thinking...
                  </Text>
                </View>
              ) : (
                renderFormattedContent(content)
              )}
            </View>
          )}

          {origin === "voice" && (
            <Text
              accessibilityLabel={
                activityOnly
                  ? undefined
                  : state && state !== "complete"
                    ? `Voice transcript, ${state}`
                    : "Voice transcript"
              }
              style={{ color: theme.textMuted, fontSize: 12 }}
            >
              {activityOnly ? "Assistant activity" : "Voice"}
              {state && state !== "complete" ? ` · ${state}` : ""}
            </Text>
          )}
          {metadata?.searches?.map((search) => {
            const sources = (search.sources ?? []).filter((source) =>
              isPublicConversationUrl(source.url),
            );
            return (
              <View key={search.id} style={{ gap: 6, marginTop: 8 }}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{
                    expanded: !!expandedSearches[search.id],
                  }}
                  onPress={() =>
                    setExpandedSearches((current) => ({
                      ...current,
                      [search.id]: !current[search.id],
                    }))
                  }
                  style={{
                    minHeight: 48,
                    justifyContent: "center",
                    paddingHorizontal: 12,
                    borderWidth: 1,
                    borderColor: theme.borderSubtle,
                    borderRadius: 24,
                    alignSelf: "flex-start",
                  }}
                >
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {search.status === "complete"
                      ? `Sources (${sources.length})`
                      : "Web search " + search.status}
                  </Text>
                </TouchableOpacity>
                {expandedSearches[search.id] && (
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {search.query}
                  </Text>
                )}
                {expandedSearches[search.id] &&
                  sources.map((source) => (
                    <TouchableOpacity
                      key={source.url}
                      accessibilityRole="link"
                      onPress={() => {
                        void Linking.openURL(source.url).catch(() =>
                          Alert.alert(
                            "Source unavailable",
                            "This source could not be opened.",
                          ),
                        );
                      }}
                      style={{
                        minHeight: 48,
                        justifyContent: "center",
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 12,
                        backgroundColor: theme.bgCard,
                      }}
                    >
                      <Text
                        style={{ color: theme.textMain, fontWeight: "600" }}
                      >
                        {source.title || new URL(source.url).hostname}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        {new URL(source.url).hostname}
                      </Text>
                    </TouchableOpacity>
                  ))}
              </View>
            );
          })}
          {actionSummaries.map((action) => (
            <Text
              key={action.id}
              style={{ color: theme.textMuted, fontSize: 12 }}
            >
              {conversationActionLabel(action)}
            </Text>
          ))}
          {/* Action Toolbar for User message */}
          {isUser && content.length > 0 && (
            <View style={[styles.toolbarRow, styles.userToolbarRow]}>
              {onReply && (
                <TouchableOpacity
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.bgCard,
                      borderColor: theme.borderSubtle,
                    },
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    onReply({ id, role, content });
                  }}
                  activeOpacity={0.7}
                  accessibilityLabel="Reply to this message"
                >
                  <Feather
                    name="corner-up-left"
                    size={13}
                    color={theme.textMuted}
                  />
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: copied ? theme.emeraldLight : theme.bgCard,
                    borderColor: copied
                      ? theme.emeraldBorder
                      : theme.borderSubtle,
                  },
                ]}
                onPress={handleCopy}
                activeOpacity={0.7}
              >
                <Feather
                  name={copied ? "check" : "copy"}
                  size={13}
                  color={copied ? theme.emerald : theme.textMuted}
                />
              </TouchableOpacity>
            </View>
          )}

          {/* Action Toolbar for AI message */}
          {!isUser && content.length > 0 && !isStreaming && (
            <View style={styles.toolbarRow}>
              {onReply && (
                <TouchableOpacity
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.bgCard,
                      borderColor: theme.borderSubtle,
                    },
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    onReply({ id, role, content });
                  }}
                  activeOpacity={0.7}
                  accessibilityLabel="Reply to this message"
                >
                  <Feather
                    name="corner-up-left"
                    size={13}
                    color={theme.textMuted}
                  />
                </TouchableOpacity>
              )}

              {/* Copy Button */}
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: copied ? theme.emeraldLight : theme.bgCard,
                    borderColor: copied
                      ? theme.emeraldBorder
                      : theme.borderSubtle,
                  },
                ]}
                onPress={handleCopy}
                activeOpacity={0.7}
              >
                <Feather
                  name={copied ? "check" : "copy"}
                  size={13}
                  color={copied ? theme.emerald : theme.textMuted}
                />
              </TouchableOpacity>

              {/* Perplexity Citations Pill Button */}
              {citations && citations.length > 0 && (
                <TouchableOpacity
                  style={[
                    styles.citationPill,
                    {
                      backgroundColor: theme.primaryLight,
                      borderColor: theme.primaryBorder,
                    },
                  ]}
                  onPress={handleCitationsPress}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="layers-outline"
                    size={12}
                    color={theme.primary}
                  />
                  <Text
                    style={[styles.citationPillText, { color: theme.primary }]}
                  >
                    {citations.length}{" "}
                    {citations.length === 1 ? "source" : "sources"}
                  </Text>
                  <Feather
                    name="chevron-right"
                    size={11}
                    color={theme.primary}
                  />
                </TouchableOpacity>
              )}
            </View>
          )}
        </Animated.View>

        {/* Fullscreen Image Preview Modal */}
        {previewImageUrl && (
          <Modal
            visible={!!previewImageUrl}
            transparent={true}
            animationType="fade"
            onRequestClose={() => setPreviewImageUrl(null)}
          >
            <View style={styles.modalBackdrop}>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setPreviewImageUrl(null)}
              >
                <Feather name="x" size={24} color="#FFF" />
              </TouchableOpacity>
              <Image
                source={{ uri: previewImageUrl }}
                style={styles.modalImage}
                resizeMode="contain"
              />
            </View>
          </Modal>
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    marginVertical: 5,
    paddingHorizontal: 12,
    width: "100%",
  },
  userContainer: {
    alignItems: "flex-end",
  },
  assistantContainer: {
    alignItems: "flex-start",
  },
  mediaContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 6,
    maxWidth: "88%",
  },
  userMediaContainer: {
    justifyContent: "flex-end",
  },
  assistantMediaContainer: {
    justifyContent: "flex-start",
  },
  mediaCard: {
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
    position: "relative",
  },
  mediaImage: {
    width: 200,
    height: 180,
    borderRadius: 13,
  },
  refBtn: {
    position: "absolute",
    bottom: 8,
    right: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  refBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.9)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalCloseBtn: {
    position: "absolute",
    top: 50,
    right: 20,
    zIndex: 10,
    padding: 10,
  },
  modalImage: {
    width: "92%",
    height: "80%",
  },
  bubble: {
    maxWidth: "88%",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 18,
  },
  userBubble: {
    borderBottomRightRadius: 4,
  },
  userBubbleHighlighted: {
    borderWidth: 2,
    borderColor: "#ffffff",
    shadowColor: "#ffffff",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 10,
    elevation: 8,
  },
  assistantBubble: {
    borderBottomLeftRadius: 4,
    borderWidth: 1,
  },
  voiceReply: {
    maxWidth: "100%",
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingBottom: 4,
  },
  assistantBubbleHighlighted: {
    borderWidth: 2,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 10,
    elevation: 8,
  },
  messageText: {
    fontSize: 16.5,
    lineHeight: 25,
    letterSpacing: 0.1,
  },
  heading2: {
    fontSize: 19,
    lineHeight: 25,
    fontWeight: "700",
    marginTop: 10,
    marginBottom: 4,
  },
  heading3: {
    fontSize: 17.5,
    lineHeight: 23,
    fontWeight: "700",
    marginTop: 8,
    marginBottom: 3,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginVertical: 2,
    paddingLeft: 4,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 9.5,
  },
  numberPrefix: {
    fontSize: 16,
    fontWeight: "700",
    marginRight: 6,
    minWidth: 18,
    lineHeight: 25,
  },
  bulletText: {
    flex: 1,
    fontSize: 16,
    lineHeight: 24,
    marginLeft: 10,
  },
  boldText: {
    fontWeight: "700",
  },
  thinkingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  thinkingText: {
    fontSize: 14,
    fontWeight: "500",
  },
  toolbarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
    paddingHorizontal: 2,
  },
  userToolbarRow: {
    justifyContent: "flex-end",
    alignSelf: "flex-end",
    paddingRight: 4,
  },
  actionBtn: {
    alignItems: "center",
    justifyContent: "center",
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
  },
  citationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 5.5,
    borderRadius: 8,
    borderWidth: 1,
  },
  citationPillText: {
    fontSize: 13,
    fontWeight: "700",
  },
  inlineCode: {
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
    fontSize: 14,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  swipeContainer: {
    width: "100%",
    position: "relative",
    justifyContent: "center",
  },
  swipeReplyIconContainer: {
    position: "absolute",
    left: 14,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 1,
  },
  swipeReplyCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 2.5,
    elevation: 2,
  },
  quoteContainer: {
    borderLeftWidth: 3.5,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  userQuoteContainer: {
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    borderLeftColor: "rgba(255, 255, 255, 0.85)",
  },
  assistantQuoteContainer: {
    // Background and border set inline dynamically via theme
  },
  quoteHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 3,
  },
  quoteHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
  },
  quoteSender: {
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  quoteText: {
    fontSize: 13,
    lineHeight: 17,
  },
});
