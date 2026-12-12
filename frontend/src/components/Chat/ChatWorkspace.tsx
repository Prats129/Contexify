import React, { useState, useRef, useEffect, useCallback } from "react";
import { LuCloudUpload, LuGhost } from "react-icons/lu";
import { ChatHeader } from "./ChatHeader";
import { MessageList } from "./MessageList";
import { ChatInput } from "./ChatInput";
import { SourcesPopover } from "./SourcesPopover";
import type { ChatSource } from "./chatSources";
import type {
  ChatMode,
  Message,
  StreamingMessageState,
  DocumentMetadata,
  User,
  MediaAttachment,
  MessageReplyReference,
} from "../../types";

interface ChatWorkspaceProps {
  voiceControlsHeight?: number;
  onTalk?: () => void;
  historyLatestRevision?: number;
  hasOlderHistory?: boolean;
  hasNewerHistory?: boolean;
  historyNavigationDisabled?: boolean;
  historyLoadingDirection?: "older" | "newer" | "latest" | "target" | null;
  onHistoryPage?: (
    direction: "older" | "newer" | "latest" | "target",
    targetId?: string,
  ) => Promise<boolean>;
  currentMode: ChatMode;
  conversationTitle?: string;
  onModeChange: (mode: ChatMode) => void;
  messages: Message[];
  streamingMessage: StreamingMessageState | null;
  onSelectPrompt: (prompt: string) => void;
  inputQuery: string;
  setInputQuery: (query: string) => void;
  onSendMessage: (e?: React.FormEvent) => void;
  onStopGeneration?: () => void;
  isSending: boolean;
  isBusy?: boolean;
  onFileUpload: (file: File) => void;
  isUploading: boolean;
  uploadStatusText?: string;
  documents: DocumentMetadata[];
  onDeleteDocument: (documentId: string) => void;
  attachedMedia?: MediaAttachment[];
  onDeleteMedia?: (index: number) => void;
  onUseAsReference?: (media: MediaAttachment) => void;
  currentUser: User | null;
  onOpenUserModal: (tab?: "login" | "register") => void;
  onClearChat?: () => void;
  chatClearedAt?: string;
  conversationError?: string | null;
  onToggleSidebar?: () => void;
  isTemporaryChat?: boolean;
  onToggleTemporaryChat?: () => void;
  onOpenAttachmentsModal?: () => void;
  onOpenCommandPreview?: () => void;
  hasSavedConversation?: boolean;
  replyingTo?: MessageReplyReference | null;
  onCancelReply?: () => void;
  onReply?: (msg: {
    id?: string;
    role: "user" | "assistant";
    content: string;
  }) => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  voiceControlsHeight = 0,
  onTalk,
  historyLatestRevision,
  hasOlderHistory,
  hasNewerHistory,
  historyNavigationDisabled,
  historyLoadingDirection,
  onHistoryPage,
  currentMode,
  conversationTitle,
  onModeChange,
  messages,
  streamingMessage,
  onSelectPrompt,
  inputQuery,
  setInputQuery,
  onSendMessage,
  onStopGeneration,
  isSending,
  isBusy = false,
  onFileUpload,
  isUploading,
  uploadStatusText,
  documents,
  onDeleteDocument,
  attachedMedia = [],
  onDeleteMedia,
  onUseAsReference,
  currentUser,
  onOpenUserModal,
  onClearChat,
  chatClearedAt,
  conversationError,
  onToggleSidebar,
  isTemporaryChat = false,
  onToggleTemporaryChat,
  onOpenAttachmentsModal,
  onOpenCommandPreview,
  hasSavedConversation = false,
  replyingTo,
  onCancelReply,
  onReply,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [activeSources, setActiveSources] = useState<{
    messageId: string;
    sources: ChatSource[];
    queryTitle?: string;
  } | null>(null);
  const [isSourcesCollapsed, setIsSourcesCollapsed] = useState(false);
  const dragCounterRef = useRef(0);

  const handleToggleSources = useCallback(
    (msgId: string, sources: ChatSource[], queryTitle?: string) => {
      setActiveSources((prev) => {
        if (prev?.messageId === msgId) {
          if (isSourcesCollapsed) {
            setIsSourcesCollapsed(false);
            return prev;
          }
          return null;
        }
        setIsSourcesCollapsed(false);
        return { messageId: msgId, sources, queryTitle };
      });
    },
    [isSourcesCollapsed],
  );

  const sourceMessageId = activeSources?.messageId;
  const sourceIsPresent =
    sourceMessageId === "streaming"
      ? Boolean(streamingMessage)
      : Boolean(
          sourceMessageId &&
          messages.some((message) => message.id === sourceMessageId),
        );
  useEffect(() => {
    if (sourceMessageId && !sourceIsPresent) setActiveSources(null);
  }, [sourceMessageId, sourceIsPresent]);

  const handleHideSources = useCallback(() => {
    setActiveSources(null);
  }, []);

  const handleToggleCollapse = useCallback(() => {
    setIsSourcesCollapsed((prev) => !prev);
  }, []);

  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleJumpToMessage = useCallback(
    async (targetId: string) => {
      if (!targetId) return;
      const cleanId = targetId.startsWith("msg-")
        ? targetId.slice(4)
        : targetId;
      let el =
        document.getElementById(`msg-${cleanId}`) ||
        document.getElementById(cleanId);
      const index = messages.findIndex((message) => message.id === cleanId);
      const needsContext =
        index < 0 ||
        (hasOlderHistory && index < 5) ||
        (hasNewerHistory && messages.length - index - 1 < 5);
      if ((!el || needsContext) && onHistoryPage) {
        if (!(await onHistoryPage("target", cleanId))) return;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        el = document.getElementById(`msg-${cleanId}`);
      }
      const viewport = el?.closest<HTMLElement>(".chat-scroll");
      if (el && viewport) {
        const messageBounds = el.getBoundingClientRect();
        const viewportBounds = viewport.getBoundingClientRect();
        viewport.scrollTo({
          top:
            viewport.scrollTop +
            messageBounds.top -
            viewportBounds.top -
            (viewport.clientHeight - messageBounds.height) / 2,
          behavior: "smooth",
        });
        if (highlightTimerRef.current) {
          clearTimeout(highlightTimerRef.current);
        }
        setHighlightedMessageId(cleanId);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedMessageId(null);
        }, 1800);
      }
    },
    [onHistoryPage, messages, hasOlderHistory, hasNewerHistory],
  );

  const handleJumpToReply = useCallback(() => {
    if (replyingTo?.id) {
      handleJumpToMessage(replyingTo.id);
    }
  }, [replyingTo, handleJumpToMessage]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current += 1;
      if (
        e.dataTransfer?.types &&
        Array.from(e.dataTransfer.types).some(
          (t) => t === "Files" || t === "application/x-moz-file",
        )
      ) {
        setIsDragging(true);
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current -= 1;
      if (dragCounterRef.current <= 0) {
        dragCounterRef.current = 0;
        setIsDragging(false);
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      dragCounterRef.current = 0;

      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files);
        for (const file of files) {
          onFileUpload(file);
        }
      }
    };

    window.addEventListener("dragenter", handleDragEnter);
    window.addEventListener("dragleave", handleDragLeave);
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("drop", handleDrop);

    return () => {
      window.removeEventListener("dragenter", handleDragEnter);
      window.removeEventListener("dragleave", handleDragLeave);
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, [onFileUpload]);

  const welcome =
    messages.length === 0 &&
    !streamingMessage &&
    !isBusy &&
    !voiceControlsHeight;
  const studioWelcome = welcome && !isTemporaryChat && !hasSavedConversation;

  return (
    <main
      className={`flex-1 flex flex-col bg-(--bg-app) text-(--text-main) relative overflow-hidden h-full max-h-dvh ${
        isDragging ? "ring-2 border-primary-theme ring-inset" : ""
      }`}
    >
      {/* Drag & Drop Visual Overlay */}
      {isDragging && (
        <div className="absolute inset-0 bg-(--bg-app)/90 backdrop-blur-md z-50 flex items-center justify-center pointer-events-none animate-[dropFadeIn_0.15s_ease-out]">
          <div className="border-2 border-dashed border-primary-theme rounded-3xl bg-primary-light-theme shadow-2xl p-12 text-center flex flex-col items-center gap-3">
            <div className="w-16 h-16 rounded-full bg-primary-light-theme flex items-center justify-center text-primary-theme text-3xl animate-bounce">
              <LuCloudUpload size={32} />
            </div>
            <h3 className="text-xl font-bold text-(--text-main)">
              Drop your files here
            </h3>
            <p className="text-xs text-(--text-muted)">
              PDF, TXT, MD, CSV, JSON or images to attach to this chat
            </p>
          </div>
        </div>
      )}

      <ChatHeader
        currentUser={currentUser}
        onOpenUserModal={onOpenUserModal}
        onClearChat={onClearChat}
        hasMessages={messages.length > 0 || !!streamingMessage}
        onToggleSidebar={onToggleSidebar}
        isTemporaryChat={isTemporaryChat}
        onToggleTemporaryChat={onToggleTemporaryChat}
        onOpenAttachmentsModal={onOpenAttachmentsModal}
        conversationTitle={
          conversationTitle ?? (hasSavedConversation ? "Chat" : undefined)
        }
        onOpenCommandPreview={onOpenCommandPreview}
      />

      {/* Temporary Chat Notice Banner (ChatGPT style, shown when messages exist) */}
      {isTemporaryChat && messages.length > 0 && (
        <div className="w-full bg-amber-500/10 border-b border-amber-500/30 px-3 sm:px-4 py-2 text-xs text-amber-950 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <LuGhost
              size={15}
              className="shrink-0 text-amber-600 animate-pulse"
            />
            <span className="truncate">
              <strong>Temporary Chat is on.</strong> Not saved to history.
              Deleted after 3 days.
            </span>
          </div>
          {onToggleTemporaryChat && (
            <button
              type="button"
              onClick={onToggleTemporaryChat}
              className="shrink-0 font-semibold underline hover:no-underline text-amber-900 hover:text-amber-950 dark:hover:text-amber-100 cursor-pointer text-xs"
            >
              Turn off
            </button>
          )}
        </div>
      )}

      {/* Main Workspace: Chat Column + Sources Card anchored to right */}
      <div
        className={`flex-1 min-h-0 flex overflow-hidden w-full ${
          activeSources ? "lg:justify-between justify-center" : "justify-center"
        }`}
      >
        {/* Main Conversation Column: MessageList + ChatInput */}
        <div
          className={
            "flex-1 flex flex-col h-full min-w-0 w-full " +
            (studioWelcome ? "studio-new-chat" : "")
          }
          style={{ paddingBottom: voiceControlsHeight }}
        >
          {conversationError && (
            <p
              role="alert"
              className="shrink-0 px-4 py-3 text-center text-sm text-red-600"
            >
              {conversationError}
            </p>
          )}
          {chatClearedAt && (
            <div
              role="status"
              className="shrink-0 px-4 py-3 text-center text-xs text-(--text-muted)"
            >
              <p className="font-medium text-(--text-main)">Chat cleared</p>
              <time dateTime={chatClearedAt}>
                {new Date(chatClearedAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              <p>Your documents are still available.</p>
            </div>
          )}
          <MessageList
            showWelcome={!hasSavedConversation || isTemporaryChat}
            showEmptyConversation={hasSavedConversation && !conversationError}
            showVoicePrompt={Boolean(onTalk)}
            historyLatestRevision={historyLatestRevision}
            hasOlderHistory={hasOlderHistory}
            hasNewerHistory={hasNewerHistory}
            historyNavigationDisabled={historyNavigationDisabled}
            historyLoadingDirection={historyLoadingDirection}
            onHistoryPage={onHistoryPage}
            messages={messages}
            streamingMessage={streamingMessage}
            onSelectPrompt={onSelectPrompt}
            currentUser={currentUser}
            activeSourcesMessageId={activeSources?.messageId}
            onToggleSources={handleToggleSources}
            isTemporaryChat={isTemporaryChat}
            onToggleTemporaryChat={onToggleTemporaryChat}
            onUseAsReference={onUseAsReference}
            onReply={onReply}
            highlightedMessageId={highlightedMessageId}
            onJumpToMessage={handleJumpToMessage}
          />

          {!voiceControlsHeight && (
            <div className="w-full shrink-0 pb-safe studio-dock">
              <div className="studio-width">
                <ChatInput
                  onTalk={onTalk}
                  inputQuery={inputQuery}
                  setInputQuery={setInputQuery}
                  onSubmit={onSendMessage}
                  onStopGeneration={onStopGeneration}
                  isSending={isSending}
                  isBusy={isBusy}
                  currentMode={currentMode}
                  onModeChange={onModeChange}
                  onFileUpload={onFileUpload}
                  isUploading={isUploading}
                  uploadStatusText={uploadStatusText}
                  documents={documents}
                  onDeleteDocument={onDeleteDocument}
                  attachedMedia={attachedMedia}
                  onDeleteMedia={onDeleteMedia}
                  replyingTo={replyingTo}
                  onCancelReply={onCancelReply}
                  onJumpToReply={replyingTo?.id ? handleJumpToReply : undefined}
                />
                {studioWelcome && (
                  <div className="flex flex-wrap gap-x-3 pt-1 text-sm text-(--text-muted)">
                    <button
                      type="button"
                      className="min-h-11 px-1.5"
                      onClick={() =>
                        onSelectPrompt(
                          "Summarize the core topics covered in the uploaded document.",
                        )
                      }
                    >
                      Summarize a document
                    </button>
                    <button
                      type="button"
                      className="min-h-11 px-1.5"
                      onClick={() => onSelectPrompt("Search the web for ")}
                    >
                      Look something up
                    </button>
                    <details>
                      <summary className="min-h-11 flex items-center cursor-pointer px-1.5">
                        More prompts
                      </summary>
                      <button
                        type="button"
                        className="min-h-11 px-1.5"
                        onClick={() =>
                          onSelectPrompt(
                            "What are the key technical concepts mentioned here?",
                          )
                        }
                      >
                        Key concepts
                      </button>
                      <button
                        type="button"
                        className="min-h-11 px-1.5"
                        onClick={() =>
                          onSelectPrompt(
                            "List any critical guidelines or rules stated in the text.",
                          )
                        }
                      >
                        Rules &amp; guidelines
                      </button>
                    </details>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Perplexity Sources Panel (Desktop side panel + Mobile bottom sheet handled internally) */}
        {activeSources && sourceIsPresent && (
          <div
            className={`shrink-0 lg:sticky lg:top-2 lg:h-fit lg:pt-4 lg:pl-4 ${isSourcesCollapsed ? "lg:mr-2" : "lg:mr-8"} animate-[fadeIn_0.15s_ease-out]`}
          >
            <SourcesPopover
              onHide={handleHideSources}
              sources={activeSources.sources}
              queryTitle={activeSources.queryTitle}
              isCollapsed={isSourcesCollapsed}
              onToggleCollapse={handleToggleCollapse}
            />
          </div>
        )}
      </div>
    </main>
  );
};
