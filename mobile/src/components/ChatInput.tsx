import { chatModeLabel } from "@contexify/assistant-core";
import React, { useState, useEffect } from "react";
import {
  View,
  TextInput,
  TouchableOpacity,
  Text,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Platform,
  Keyboard,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import * as DocumentPicker from "expo-document-picker";
import { getAppTheme, type AppTheme } from "../theme/colors";
import type {
  DocumentMetadata,
  ChatMode,
  MediaAttachment,
  MessageReplyReference,
} from "../types";
import { Image } from "react-native";

interface ChatInputProps {
  onTalk?: () => void;
  query: string;
  onChangeQuery: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  isSending: boolean;
  isBusy?: boolean;
  onAttachFile: (file: { uri: string; name: string; mimeType: string }) => void;
  isUploading: boolean;
  documents: DocumentMetadata[];
  onDeleteDocument: (docId: string) => void;
  attachedMedia?: MediaAttachment[];
  onDeleteMedia?: (index: number) => void;
  currentMode: ChatMode;
  onToggleMode?: () => void;
  isDark?: boolean;
  theme?: AppTheme;
  replyingTo?: MessageReplyReference | null;
  onCancelReply?: () => void;
  onJumpToReply?: () => void;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onTalk,
  query,
  onChangeQuery,
  onSend,
  onStop,
  isSending,
  isBusy = false,
  onAttachFile,
  isUploading,
  documents,
  onDeleteDocument,
  attachedMedia = [],
  onDeleteMedia,
  currentMode,
  onToggleMode,
  isDark = true,
  theme: customTheme,
  replyingTo,
  onCancelReply,
  onJumpToReply,
}) => {
  const theme = customTheme || getAppTheme(isDark);
  const isAuto = currentMode === "AUTO";
  const isWeb = currentMode === "WEB_SEARCH";
  const isImageGen = currentMode === "IMAGE_GENERATION";
  const isVision = currentMode === "MULTIMODAL";
  const isDoc = currentMode === "DOCUMENT_RAG";
  const canSend =
    (query.trim().length > 0 ||
      attachedMedia.length > 0 ||
      documents.length > 0) &&
    !isSending &&
    !isBusy &&
    !isUploading;
  const insets = useSafeAreaInsets();
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(() =>
    Keyboard.isVisible(),
  );
  const showSend =
    !onTalk ||
    isSending ||
    query.trim().length > 0 ||
    attachedMedia.length > 0 ||
    documents.length > 0;

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () =>
      setIsKeyboardOpen(true),
    );
    const hideSub = Keyboard.addListener(hideEvent, () =>
      setIsKeyboardOpen(false),
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const handlePickDocument = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const res = await DocumentPicker.getDocumentAsync({
        type: [
          "image/png",
          "image/jpeg",
          "image/webp",
          "image/gif",
          "image/bmp",
          "image/x-ms-bmp",
          "application/pdf",
          "text/plain",
          "text/markdown",
          "text/csv",
          "application/json",
        ],
        copyToCacheDirectory: true,
      });

      if (!res.canceled && res.assets && res.assets.length > 0) {
        const file = res.assets[0];
        onAttachFile({
          uri: file.uri,
          name: file.name,
          mimeType: file.mimeType || "application/octet-stream",
        });
      }
    } catch (err) {
      console.warn("Document picker cancelled or failed:", err);
    }
  };

  const handleSendPress = () => {
    if (canSend) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onSend();
    }
  };

  const handleStopPress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    onStop();
  };

  const renderAttachButton = () => (
    <TouchableOpacity
      style={[styles.control, styles.iconControl]}
      accessibilityRole="button"
      accessibilityLabel="Add attachment"
      accessibilityState={{ disabled: isUploading }}
      onPress={handlePickDocument}
      disabled={isUploading}
      activeOpacity={0.7}
    >
      <View
        pointerEvents="none"
        style={[
          styles.controlSurface,
          {
            backgroundColor: theme.bgCard,
            borderColor: theme.borderSubtle,
            borderWidth: 1,
          },
        ]}
      />
      {isUploading ? (
        <ActivityIndicator size={14} color={theme.primary} />
      ) : (
        <Feather name="plus" size={18} color={theme.textMain} />
      )}
    </TouchableOpacity>
  );

  const modeIcon = isAuto
    ? "sparkles"
    : isWeb
      ? "globe-outline"
      : isImageGen
        ? "color-palette-outline"
        : isVision
          ? "eye-outline"
          : "document-text-outline";
  const modeLabel = chatModeLabel(currentMode);
  const renderRightActions = () => (
    <View style={styles.rightActions}>
      {onToggleMode && (
        <TouchableOpacity
          style={[styles.control, styles.modeChip]}
          accessibilityRole="button"
          accessibilityLabel={`Mode: ${modeLabel}`}
          onPress={() => {
            Haptics.selectionAsync();
            onToggleMode();
          }}
          activeOpacity={0.7}
        >
          <View
            pointerEvents="none"
            style={[
              styles.controlSurface,
              {
                backgroundColor: theme.primaryLight,
                borderColor: theme.primaryBorder,
                borderWidth: 1,
              },
            ]}
          />
          <Ionicons name={modeIcon} size={14} color={theme.textMain} />
          <Text
            style={[
              styles.modeChipText,
              { color: theme.textMain, flexShrink: 1 },
            ]}
          >
            {modeLabel}
          </Text>
        </TouchableOpacity>
      )}

      {onTalk && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Start live voice conversation"
          accessibilityState={{ disabled: isSending || isBusy || isUploading }}
          onPress={onTalk}
          disabled={isSending || isBusy || isUploading}
          style={[
            styles.control,
            showSend && styles.iconControl,
            { opacity: isSending || isBusy || isUploading ? 0.4 : 1 },
          ]}
        >
          <View
            pointerEvents="none"
            style={[
              styles.controlSurface,
              showSend
                ? {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.borderSubtle,
                    borderWidth: 1,
                  }
                : { backgroundColor: theme.primary },
            ]}
          />
          <Ionicons
            name="pulse"
            size={18}
            color={showSend ? theme.textMain : theme.onPrimary}
          />
          {!showSend && (
            <Text style={[styles.modeChipText, { color: theme.onPrimary }]}>
              Talk
            </Text>
          )}
        </TouchableOpacity>
      )}
      {/* Action: Send or Stop Button */}
      {showSend &&
        (isSending ? (
          <TouchableOpacity
            style={[styles.control, styles.iconControl]}
            accessibilityRole="button"
            accessibilityLabel="Stop generating"
            onPress={handleStopPress}
            activeOpacity={0.8}
          >
            <View
              pointerEvents="none"
              style={[styles.controlSurface, { backgroundColor: theme.danger }]}
            />
            <View style={styles.stopSquare} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.control,
              styles.iconControl,
              !canSend && { opacity: 0.5 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            accessibilityState={{ disabled: !canSend }}
            onPress={handleSendPress}
            disabled={!canSend}
            activeOpacity={0.8}
          >
            <View
              pointerEvents="none"
              style={[
                styles.controlSurface,
                {
                  backgroundColor: canSend ? theme.primary : theme.borderSubtle,
                },
              ]}
            />
            <Feather
              name="arrow-up"
              size={18}
              color={canSend ? theme.onPrimary : theme.textMuted}
            />
          </TouchableOpacity>
        ))}
    </View>
  );

  return (
    <View
      style={[
        styles.outerContainer,
        {
          backgroundColor: theme.bgApp,
          paddingBottom: isKeyboardOpen ? 8 : Math.max(insets.bottom + 8, 10),
        },
      ]}
    >
      {/* Attached Documents & Media Row */}
      {(documents.length > 0 || attachedMedia.length > 0 || isUploading) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.attachmentScroll}
        >
          {isUploading && (
            <View
              style={[
                styles.uploadingChip,
                {
                  backgroundColor: theme.primaryLight,
                  borderColor: theme.primaryBorder,
                },
              ]}
            >
              <ActivityIndicator size="small" color={theme.primary} />
              <Text style={[styles.chipText, { color: theme.primary }]}>
                Uploading & processing...
              </Text>
            </View>
          )}

          {/* Image / Media Attachments */}
          {attachedMedia.map((media, idx) => (
            <View
              key={media.url || `media_${idx}`}
              style={[
                styles.mediaChip,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderSubtle,
                },
              ]}
            >
              {media.url ? (
                <Image
                  source={{ uri: media.url }}
                  style={styles.mediaThumb}
                  resizeMode="cover"
                />
              ) : (
                <Ionicons
                  name="image-outline"
                  size={14}
                  color={theme.primary}
                />
              )}
              <Text
                style={[styles.chipText, { color: theme.textMain }]}
                numberOfLines={1}
              >
                {media.file_name || `Image ${idx + 1}`}
              </Text>
              {onDeleteMedia && (
                <TouchableOpacity
                  onPress={() => onDeleteMedia(idx)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Feather name="x" size={12} color={theme.textMuted} />
                </TouchableOpacity>
              )}
            </View>
          ))}

          {/* Documents */}
          {documents.map((doc) => (
            <View
              key={doc.document_id}
              style={[
                styles.docChip,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderSubtle,
                },
              ]}
            >
              <Feather name="file-text" size={12} color={theme.primary} />
              <Text
                style={[styles.chipText, { color: theme.textMain }]}
                numberOfLines={1}
              >
                {doc.filename}
              </Text>
              <TouchableOpacity
                onPress={() => onDeleteDocument(doc.document_id)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Feather name="x" size={12} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      )}

      {/* Docked Reply Context Preview (WhatsApp style) */}
      {replyingTo && (
        <View
          style={[
            styles.replyPreviewBar,
            {
              backgroundColor: theme.bgCard,
              borderColor: theme.borderSubtle,
            },
          ]}
        >
          {/* Vertical Accent Pill Indicator */}
          <View
            style={[styles.replyAccentLine, { backgroundColor: theme.primary }]}
          />

          <TouchableOpacity
            style={styles.replyPreviewContent}
            onPress={onJumpToReply}
            activeOpacity={0.75}
          >
            <View style={styles.replyHeaderRow}>
              <Feather
                name="corner-up-left"
                size={11.5}
                color={theme.primary}
                style={{ marginRight: 5 }}
              />
              <Text
                style={[styles.replyHeaderTitle, { color: theme.primary }]}
                numberOfLines={1}
              >
                Replying to{" "}
                {replyingTo.role === "user" ? "yourself" : "Contexify AI"}
              </Text>
            </View>
            <Text
              style={[styles.replyPreviewSnippet, { color: theme.textMuted }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {replyingTo.content.replace(/\s+/g, " ").trim()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.replyCloseBtn,
              { backgroundColor: theme.borderSubtle },
            ]}
            onPress={onCancelReply}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Cancel reply"
          >
            <Feather name="x" size={13} color={theme.textMuted} />
          </TouchableOpacity>
        </View>
      )}

      {/* Composer */}
      <View
        style={[
          styles.cardContainer,
          {
            backgroundColor: theme.bgInput,
            borderColor: theme.borderSubtle,
          },
        ]}
      >
        {/* Text Input */}
        <TextInput
          accessibilityLabel="Message"
          style={[
            styles.textInputExpanded,
            {
              color: theme.textMain,
            },
          ]}
          placeholder={
            isImageGen
              ? "Describe image..."
              : isVision
                ? "Ask about image..."
                : isDoc
                  ? "Ask about docs..."
                  : isWeb
                    ? "Search web..."
                    : "Ask Contexify…"
          }
          placeholderTextColor={theme.textMuted}
          multiline
          value={query}
          onChangeText={onChangeQuery}
          maxLength={4000}
        />

        <View style={styles.bottomBar}>
          {renderAttachButton()}
          {renderRightActions()}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  outerContainer: {
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  attachmentScroll: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingBottom: 8,
  },
  uploadingChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  mediaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
    maxWidth: 180,
  },
  mediaThumb: {
    width: 22,
    height: 22,
    borderRadius: 6,
  },
  docChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    maxWidth: 160,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
  },
  cardContainer: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: 2,
  },
  textInputExpanded: {
    width: "100%",
    fontSize: 16,
    lineHeight: 22,
    minHeight: 30,
    maxHeight: 120,
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 4,
    textAlignVertical: "top",
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rightActions: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  control: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  controlSurface: {
    position: "absolute",
    top: 6,
    bottom: 6,
    left: 5,
    right: 5,
    borderRadius: 8,
  },
  iconControl: {
    width: 48,
    paddingHorizontal: 0,
  },
  modeChip: {
    flexShrink: 1,
  },
  modeChipText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "600",
  },
  stopSquare: {
    width: 12,
    height: 12,
    backgroundColor: "#ffffff",
    borderRadius: 2,
  },
  replyPreviewBar: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
    marginHorizontal: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
    overflow: "hidden",
  },
  replyAccentLine: {
    width: 3.5,
    height: "100%",
    borderRadius: 2,
    marginRight: 9,
  },
  replyPreviewContent: {
    flex: 1,
    marginRight: 8,
    justifyContent: "center",
  },
  replyHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 2,
  },
  replyHeaderTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  replyPreviewSnippet: {
    fontSize: 12.5,
    lineHeight: 16,
  },
  replyCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
});
