import React, { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  LuMessageCircle,
  LuCloudUpload,
  LuGlobe,
  LuFileText,
  LuTrash2,
  LuPencil,
  LuCheck,
  LuX,
  LuSearch,
  LuSearchX,
  LuLoader,
  LuChevronDown,
  LuEllipsis,
  LuPin,
  LuPinOff,
  LuArrowDownWideNarrow,
  LuArrowUpNarrowWide,
} from "react-icons/lu";
import { FaGoogle } from "react-icons/fa";
import type { ChatSession, User, SessionSortOrder } from "../../types";

interface SessionHistoryProps {
  isOpen?: boolean;
  currentUser: User | null;
  sessions: ChatSession[];
  activeSessionId: string | null;
  totalSessions: number;
  hasMore: boolean;
  isLoadingInitial?: boolean;
  isLoadingMore?: boolean;
  isSearching?: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  isSectionCollapsed: boolean;
  onToggleSection: () => void;
  sortOrder?: SessionSortOrder;
  onSortChange?: (order: SessionSortOrder) => void;
  onTogglePinSession?: (sessionId: string) => void;
  onLoadMore: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onRenameSession?: (
    sessionId: string,
    newTitle: string,
  ) => Promise<void> | void;
  onOpenUserModal: () => void;
}

interface ContextMenuPosition {
  x: number;
  y: number;
  session: ChatSession;
}

export const SessionHistory: React.FC<SessionHistoryProps> = ({
  isOpen = true,
  currentUser,
  sessions,
  activeSessionId,
  totalSessions,
  hasMore,
  isLoadingInitial = false,
  isLoadingMore = false,
  isSearching = false,
  searchQuery,
  onSearchChange,
  searchOpen,
  onToggleSearch,
  searchInputRef,
  isSectionCollapsed,
  onToggleSection,
  sortOrder = "last_created",
  onSortChange,
  onTogglePinSession,
  onLoadMore,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  onOpenUserModal,
}) => {
  const isGuest = !currentUser;

  const historyRef = useRef<HTMLDivElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);

  // --- Robust Inline Rename State ---
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [isSavingId, setIsSavingId] = useState<string | null>(null);
  const isCancelingRef = useRef(false);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  // --- Right-Click Context Menu State ---
  const [contextMenu, setContextMenu] = useState<ContextMenuPosition | null>(
    null,
  );
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);

  // Close context menu on click outside or escape
  useEffect(() => {
    if (!contextMenu) return;
    contextMenuRef.current
      ?.querySelector<HTMLElement>("[role=menuitem]")
      ?.focus({ preventScroll: true });

    const handleDismissContextMenu = (e: MouseEvent | TouchEvent) => {
      if (
        contextMenuRef.current &&
        !contextMenuRef.current.contains(e.target as Node)
      ) {
        setContextMenu(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        contextMenuRef.current?.contains(document.activeElement)
      ) {
        e.preventDefault();
        setContextMenu(null);
        menuTrigger.current?.focus();
      }
    };

    const handleScrollOrResize = () => setContextMenu(null);

    document.addEventListener("mousedown", handleDismissContextMenu);
    document.addEventListener("touchstart", handleDismissContextMenu);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handleDismissContextMenu);
      document.removeEventListener("touchstart", handleDismissContextMenu);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [contextMenu]);

  // Sentinel ref for infinite scroll IntersectionObserver
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Auto-focus and select input text when entering rename mode
  useEffect(() => {
    if (editingSessionId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingSessionId]);

  // Infinite scroll observer setup
  useEffect(() => {
    if (!hasMore || isLoadingMore || isLoadingInitial) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first.isIntersecting) {
          onLoadMore();
        }
      },
      {
        root: null,
        rootMargin: "80px",
        threshold: 0.05,
      },
    );

    const currentSentinel = sentinelRef.current;
    if (currentSentinel) {
      observer.observe(currentSentinel);
    }

    return () => {
      if (currentSentinel) {
        observer.unobserve(currentSentinel);
      }
      observer.disconnect();
    };
  }, [hasMore, isLoadingMore, isLoadingInitial, onLoadMore]);

  // Fallback onScroll handler for nested scroll boundaries
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (
      scrollHeight - scrollTop - clientHeight < 60 &&
      hasMore &&
      !isLoadingMore &&
      !isLoadingInitial
    ) {
      onLoadMore();
    }
  };

  const handleStartRename = (s: ChatSession, e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    isCancelingRef.current = false;
    setContextMenu(null);
    setEditingSessionId(s.id);
    setEditTitle(s.title);
  };

  const handleCancelRename = (e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    isCancelingRef.current = true;
    setEditingSessionId(null);
    setEditTitle("");
  };

  const handleSaveRename = async (sessionId: string) => {
    if (isCancelingRef.current) {
      isCancelingRef.current = false;
      return;
    }
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setEditingSessionId(null);
      return;
    }
    const current = sessions.find((s) => s.id === sessionId);
    if (!current) {
      setEditingSessionId(null);
      return;
    }
    if (current.title === trimmed) {
      // Nothing changed, exit edit mode smoothly
      setEditingSessionId(null);
      return;
    }
    if (onRenameSession) {
      try {
        setIsSavingId(sessionId);
        await onRenameSession(sessionId, trimmed);
      } catch (err) {
        console.error("Failed to rename session:", err);
      } finally {
        setIsSavingId(null);
        setEditingSessionId(null);
      }
    } else {
      setEditingSessionId(null);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, session: ChatSession) => {
    e.preventDefault();
    e.stopPropagation();
    menuTrigger.current = e.currentTarget.querySelector<HTMLElement>(
      "button[aria-haspopup]",
    );
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 180));
    const y = Math.min(e.clientY, window.innerHeight - 100);
    setContextMenu({ x, y, session });
  };

  const handleMenuToggle = (s: ChatSession, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (contextMenu && contextMenu.session.id === s.id) {
      setContextMenu(null);
      return;
    }
    menuTrigger.current = e.currentTarget as HTMLElement;
    const rect = menuTrigger.current.getBoundingClientRect();
    const menuWidth = 152;
    const menuHeight = 84;
    const x = Math.min(
      rect.right - menuWidth,
      window.innerWidth - menuWidth - 12,
    );
    const y = Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 12);
    setContextMenu({ x: Math.max(12, x), y, session: s });
  };

  return (
    <div
      className="flex flex-col gap-0.5 w-full flex-1 min-h-0 overflow-hidden"
      ref={historyRef}
    >
      {isOpen && (
        <div className="flex items-center justify-between px-1 select-none shrink-0">
          {/* Collapsible Section Header Trigger */}
          <button
            type="button"
            onClick={onToggleSection}
            aria-expanded={!isSectionCollapsed}
            aria-label={
              isSectionCollapsed
                ? "Expand chat history"
                : "Collapse chat history"
            }
            className="flex items-center gap-1.5 min-h-8 pointer-coarse:min-h-11 text-sm font-semibold text-(--text-main) hover:text-(--text-main) transition-colors cursor-pointer group text-left"
          >
            <LuChevronDown
              size={13}
              className={`transition-transform duration-200 text-(--text-muted) group-hover:text-(--text-main) shrink-0 ${
                isSectionCollapsed ? "-rotate-90" : "rotate-0"
              }`}
            />
            <span>Chat history</span>
          </button>

          {/* Action: Sort order & Search icon toggle */}
          {!isGuest && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                ref={searchToggleRef}
                onClick={onToggleSearch}
                aria-expanded={searchOpen}
                aria-controls={searchOpen ? "sidebar-search" : undefined}
                aria-label={searchOpen ? "Close chat search" : "Search chats"}
                title={searchOpen ? "Close chat search" : "Search chats"}
                className="min-w-8 min-h-8 pointer-coarse:min-w-11 pointer-coarse:min-h-11 grid place-items-center rounded-md text-(--text-muted) hover:text-(--text-main) hover:bg-(--bg-app)"
              >
                {searchOpen ? <LuX size={16} /> : <LuSearch size={16} />}
              </button>
              {onSortChange && (
                <button
                  type="button"
                  onClick={() =>
                    onSortChange(
                      sortOrder === "first_created"
                        ? "last_created"
                        : "first_created",
                    )
                  }
                  aria-label={
                    sortOrder === "first_created"
                      ? "Sorted by First Created (Click for Newest first)"
                      : "Sorted by Last Created (Click for Oldest first)"
                  }
                  title={
                    sortOrder === "first_created"
                      ? "Sorted: First Created (Oldest first)"
                      : "Sorted: Last Created (Newest first)"
                  }
                  className="min-w-8 min-h-8 pointer-coarse:min-w-11 pointer-coarse:min-h-11 grid place-items-center rounded-md text-(--text-muted) hover:text-(--text-main) hover:bg-(--bg-app)"
                >
                  {sortOrder === "first_created" ? (
                    <LuArrowUpNarrowWide
                      size={13}
                      className="text-primary-theme"
                    />
                  ) : (
                    <LuArrowDownWideNarrow size={13} />
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {isOpen && !isGuest && !isSectionCollapsed && searchOpen && (
        <div className="shrink-0">
          <div>
            <div className="relative flex items-center w-full px-0.5">
              <LuSearch
                size={13}
                className="absolute left-3 text-(--text-muted) pointer-events-none"
              />
              <input
                id="sidebar-search"
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (searchQuery) {
                      onSearchChange("");
                    } else {
                      onToggleSearch();
                      searchToggleRef.current?.focus();
                    }
                  }
                }}
                placeholder="Search chats"
                aria-label="Search chats"
                className="w-full bg-(--bg-input) border border-(--outline-control) focus:border-primary-theme rounded-md py-0 pl-7 pr-7 min-h-8 text-sm text-(--text-main) focus:outline-none focus:ring-1 focus:ring-primary-theme transition-all shadow-2xs"
              />
              <div className="absolute right-2.5 flex items-center">
                {isSearching ? (
                  <LuLoader
                    size={13}
                    className="icon-spin text-primary-theme"
                    title="Searching..."
                  />
                ) : searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSearchChange("");
                      searchInputRef.current?.focus();
                    }}
                    className="grid size-6 place-items-center text-(--text-muted) hover:text-(--text-main) rounded cursor-pointer"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <LuX size={12} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible History Body */}
      <div
        className={`flex-1 min-h-0 w-full flex flex-col overflow-hidden transition-opacity duration-200 ${
          isSectionCollapsed
            ? "hidden opacity-0 pointer-events-none"
            : "opacity-100"
        }`}
      >
        <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden">
          <div
            onScroll={handleScroll}
            className="flex flex-col gap-0.5 w-full flex-1 min-h-0 overflow-y-auto pr-0.5"
          >
            {isGuest ? (
              <div className="p-3 border border-(--border-subtle) bg-(--border-subtle)/50 rounded-xl text-center flex flex-col items-center gap-1.5">
                <LuCloudUpload size={20} className="text-primary-theme" />
                <p className="text-xs font-semibold text-(--text-main)">
                  Browsing as Guest
                </p>
                <span className="text-[11px] text-(--text-muted) leading-tight">
                  Sign in to save and sync chat history.
                </span>
                <button
                  type="button"
                  className="mt-1 flex items-center justify-center gap-1.5 w-full py-1.5 px-2 bg-primary-theme hover:opacity-90 text-(--color-on-primary) rounded-lg text-xs font-medium cursor-pointer"
                  onClick={onOpenUserModal}
                >
                  <FaGoogle size={12} /> Sign In
                </button>
              </div>
            ) : isLoadingInitial && sessions.length === 0 ? (
              /* Initial loading skeletons */
              <div className="flex flex-col gap-1.5 w-full py-1">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-8 rounded-lg bg-(--border-subtle)/40 animate-pulse w-full"
                  />
                ))}
              </div>
            ) : sessions.length === 0 && !searchQuery ? (
              <div className="text-center py-4 text-(--text-muted) text-xs">
                <LuMessageCircle
                  size={18}
                  className="mx-auto mb-1 opacity-50"
                />
                <p>No conversations yet.</p>
              </div>
            ) : sessions.length === 0 && searchQuery ? (
              /* Search results empty state */
              <div className="text-center py-4 px-2 text-(--text-muted) text-xs flex flex-col items-center gap-1.5 bg-(--border-subtle)/30 rounded-xl border border-dashed border-(--border-subtle)">
                <LuSearchX
                  size={18}
                  className="opacity-50 text-(--text-muted)"
                />
                <p className="font-semibold text-(--text-main)">
                  No chats found
                </p>
                <span className="text-[11px] text-(--text-muted) leading-tight">
                  No chats match &ldquo;{searchQuery}&rdquo;
                </span>
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  className="mt-1 text-[11px] text-primary-theme hover:underline font-medium cursor-pointer"
                >
                  Clear search
                </button>
              </div>
            ) : (
              <>
                {sessions.map((s, index) => {
                  const isActive = s.id === activeSessionId;
                  const isWeb = s.mode === "WEB_SEARCH";
                  const isEditing = editingSessionId === s.id;

                  if (isEditing) {
                    return (
                      <div
                        key={s.id}
                        className="flex items-center p-1.5 rounded-lg border-2 border-primary-theme bg-(--bg-card) shadow-md w-full animate-[fadeIn_0.15s_ease-out]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleSaveRename(s.id);
                          }}
                          className="flex items-center gap-1.5 w-full min-w-0"
                        >
                          <div className="shrink-0 text-primary-theme pl-1">
                            {isWeb ? (
                              <LuGlobe size={13} />
                            ) : (
                              <LuFileText size={13} />
                            )}
                          </div>
                          <input
                            ref={editInputRef}
                            type="text"
                            value={editTitle}
                            maxLength={100}
                            disabled={isSavingId === s.id}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                handleCancelRename(e);
                              }
                            }}
                            onBlur={() => {
                              if (
                                editingSessionId === s.id &&
                                !isCancelingRef.current
                              ) {
                                handleSaveRename(s.id);
                              }
                            }}
                            className="flex-1 min-w-0 bg-transparent border-0 px-1 py-0.5 text-xs font-semibold text-(--text-main) focus:outline-none focus:ring-0"
                            placeholder="Enter chat title..."
                            aria-label="Rename conversation"
                          />
                          <button
                            type="submit"
                            onMouseDown={(e) => e.preventDefault()}
                            disabled={!editTitle.trim() || isSavingId === s.id}
                            className="p-1 text-emerald-600 hover:text-emerald-500 hover:bg-emerald-500/15 disabled:opacity-30 rounded-md cursor-pointer transition-colors shrink-0"
                            title="Save title (Enter)"
                            aria-label="Save title"
                          >
                            {isSavingId === s.id ? (
                              <LuLoader size={13} className="icon-spin" />
                            ) : (
                              <LuCheck size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleCancelRename(e);
                            }}
                            disabled={isSavingId === s.id}
                            className="p-1 text-(--text-muted) hover:text-(--text-main) hover:bg-(--border-subtle) rounded-md cursor-pointer transition-colors shrink-0"
                            title="Cancel (Esc)"
                            aria-label="Cancel editing"
                          >
                            <LuX size={13} />
                          </button>
                        </form>
                      </div>
                    );
                  }

                  return (
                    <React.Fragment key={s.id}>
                      {(index === 0 ||
                        Boolean(s.is_pinned) !==
                          Boolean(sessions[index - 1]?.is_pinned)) && (
                        <h3 className="px-2 pt-1 text-xs font-semibold text-(--text-muted)">
                          {s.is_pinned
                            ? "Pinned"
                            : sortOrder === "first_created"
                              ? "Earlier chats"
                              : "Recent chats"}
                        </h3>
                      )}
                      <div
                        className={`group relative flex items-center justify-between px-2 rounded-md border border-transparent border-l-[3px] cursor-pointer w-full select-none ${
                          isActive
                            ? "bg-primary-light-theme border-l-(--color-primary) text-(--text-main) font-semibold"
                            : "bg-transparent hover:bg-(--bg-app) text-(--text-main)"
                        }`}
                        onDoubleClick={(e) => handleStartRename(s, e)}
                        onContextMenu={(e) => handleContextMenu(e, s)}
                        onKeyDown={(e) => {
                          if (e.key === "F2") {
                            handleStartRename(s, e);
                          }
                        }}
                        title={s.title}
                      >
                        <button
                          type="button"
                          aria-current={isActive ? "true" : undefined}
                          onClick={() => onSelectSession(s.id)}
                          className="flex min-h-8 pointer-coarse:min-h-11 min-w-0 flex-1 flex-col justify-center overflow-hidden rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--text-main)"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {s.is_pinned && (
                              <LuPin
                                size={11}
                                className="text-primary-theme shrink-0 fill-current rotate-45"
                                title="Pinned chat"
                              />
                            )}
                            <span
                              className={`text-[13px] truncate ${
                                s.is_pinned ? "font-semibold" : "font-medium"
                              }`}
                            >
                              {s.title}
                            </span>
                          </span>
                        </button>

                        {/* Actions: Ellipsis button opening dropdown options */}
                        <div className="flex items-center shrink-0">
                          <button
                            type="button"
                            className={`min-h-8 min-w-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid place-items-center rounded-md cursor-pointer transition-colors ${
                              contextMenu?.session.id === s.id
                                ? "bg-primary-light-theme text-primary-theme"
                                : "text-(--text-muted) hover:text-(--text-main) hover:bg-(--border-subtle)"
                            }`}
                            onClick={(e) => handleMenuToggle(s, e)}
                            title="Options"
                            aria-label={`Options for ${s.title}`}
                            aria-haspopup="menu"
                            aria-expanded={contextMenu?.session.id === s.id}
                          >
                            <LuEllipsis size={15} />
                          </button>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}

                {/* Infinite Scroll Sentinel element */}
                <div
                  ref={sentinelRef}
                  className="h-1 w-full shrink-0 pointer-events-none"
                />

                {/* Bottom Loading Indicator for Infinite Scroll */}
                {isLoadingMore && (
                  <div className="flex items-center justify-center py-2.5 gap-2 text-xs text-(--text-muted)">
                    <LuLoader
                      size={13}
                      className="icon-spin text-primary-theme"
                    />
                    <span className="text-[11px]">Loading more chats...</span>
                  </div>
                )}

                {/* End of list note when user has scrolled through many chats */}
                {!hasMore && sessions.length >= 12 && !searchQuery && (
                  <div className="text-center py-2 text-[10px] text-(--text-muted) opacity-50">
                    All {totalSessions} chats loaded
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Floating Options Dropdown Menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            aria-orientation="vertical"
            aria-label="Chat options"
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return;
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>(
                  "[role=menuitem]",
                ),
              );
              if (!items.length) return;
              event.preventDefault();
              const current = items.indexOf(
                document.activeElement as HTMLElement,
              );
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : (current +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        items.length) %
                      items.length;
              items[next]?.focus();
            }}
            className="fixed z-9999 bg-(--bg-card) border border-(--border-subtle) shadow-xl rounded-xl p-1 w-38 flex flex-col gap-0.5 text-xs animate-[popoverIn_0.12s_ease-out] select-none"
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            {onTogglePinSession && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-(--text-main) hover:bg-primary-light-theme hover:text-primary-theme transition-colors cursor-pointer text-left w-full font-medium"
                  onClick={(e) => {
                    e.stopPropagation();
                    const sessId = contextMenu.session.id;
                    setContextMenu(null);
                    onTogglePinSession(sessId);
                    menuTrigger.current?.focus();
                  }}
                >
                  {contextMenu.session.is_pinned ? (
                    <>
                      <LuPinOff size={13} className="shrink-0 text-amber-500" />
                      <span>Unpin</span>
                    </>
                  ) : (
                    <>
                      <LuPin
                        size={13}
                        className="shrink-0 text-primary-theme"
                      />
                      <span>Pin to top</span>
                    </>
                  )}
                </button>
                <div className="h-px bg-(--border-subtle) my-0.5" />
              </>
            )}
            <button
              type="button"
              role="menuitem"
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-(--text-main) hover:bg-primary-light-theme hover:text-primary-theme transition-colors cursor-pointer text-left w-full font-medium"
              onClick={(e) => handleStartRename(contextMenu.session, e)}
            >
              <LuPencil size={13} className="shrink-0" />
              <span>Rename</span>
            </button>
            <div className="h-px bg-(--border-subtle) my-0.5" />
            <button
              type="button"
              role="menuitem"
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-red-500 hover:bg-red-500/15 transition-colors cursor-pointer text-left w-full font-medium"
              onClick={(e) => {
                e.stopPropagation();
                const sessId = contextMenu.session.id;
                setContextMenu(null);
                onDeleteSession(sessId);
              }}
            >
              <LuTrash2 size={13} className="shrink-0" />
              <span>Delete</span>
            </button>
          </div>,
          historyRef.current?.closest("dialog") ?? document.body,
        )}
    </div>
  );
};
