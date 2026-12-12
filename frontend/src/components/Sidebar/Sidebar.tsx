import React, { useLayoutEffect, useRef, useState } from "react";
import {
  LuSquarePen,
  LuX,
  LuPaperclip,
  LuSearch,
  LuLogIn,
} from "react-icons/lu";
import { FiSidebar } from "react-icons/fi";
import { ModalSurface } from "../Modals/ModalSurface";
import { UserProfileCard } from "./UserProfileCard";
import { SessionHistory } from "./SessionHistory";
import type { User, ChatSession, SessionSortOrder } from "../../types";

interface SidebarProps {
  isOpen: boolean;
  drawer: boolean;
  onToggleSidebar: () => void;
  onCloseMobile?: () => void;
  currentUser: User | null;
  onOpenUserModal: () => void;
  onLogout: () => void;
  sessions: ChatSession[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onDeleteSession: (sessionId: string) => void;
  onRenameSession?: (
    sessionId: string,
    newTitle: string,
  ) => Promise<void> | void;
  sortOrder?: SessionSortOrder;
  onSortChange?: (order: SessionSortOrder) => void;
  onTogglePinSession?: (sessionId: string) => void;
  totalSessions: number;
  hasMore: boolean;
  isLoadingInitial?: boolean;
  isLoadingMore?: boolean;
  isSearching?: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onLoadMore: () => void;
  onOpenAttachmentsModal?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  drawer,
  onToggleSidebar,
  onCloseMobile,
  currentUser,
  onOpenUserModal,
  onLogout,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onRenameSession,
  sortOrder,
  onSortChange,
  onTogglePinSession,
  totalSessions,
  hasMore,
  isLoadingInitial,
  isLoadingMore,
  isSearching,
  searchQuery,
  onSearchChange,
  onLoadMore,
  onOpenAttachmentsModal,
}) => {
  const [historyCollapsed, setHistoryCollapsed] = useState(() => {
    try {
      return (
        localStorage.getItem("contexify_chat_history_collapsed") === "true"
      );
    } catch {
      return false;
    }
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  function updateHistoryCollapsed(collapsed: boolean) {
    setHistoryCollapsed(collapsed);
    try {
      localStorage.setItem(
        "contexify_chat_history_collapsed",
        String(collapsed),
      );
    } catch {
      // History still works when storage is unavailable.
    }
  }

  useLayoutEffect(() => {
    if (isOpen && searchOpen && !historyCollapsed) {
      searchInputRef.current?.focus();
    }
  }, [isOpen, historyCollapsed, searchOpen]);

  function toggleSearch() {
    if (searchOpen) {
      setSearchOpen(false);
      onSearchChange("");
    } else {
      updateHistoryCollapsed(false);
      setSearchOpen(true);
    }
  }

  if (drawer && !isOpen) return null;
  const control =
    "min-h-9 pointer-coarse:min-h-11 rounded-lg flex items-center gap-2 hover:bg-(--bg-app) px-2.5 text-sm cursor-pointer";
  const compact = isOpen ? "w-full" : "w-11 justify-center";
  const contents = (
    <>
      <div className="flex w-full items-center justify-between gap-2 shrink-0">
        {isOpen && (
          <button
            type="button"
            onClick={onNewSession}
            aria-label="Contexify, new chat"
            className="flex min-w-0 items-center gap-2 px-1.5 font-bold"
          >
            <img src="/logo.png" alt="" className="w-9 h-8 object-contain" />
            <span>Contexify</span>
          </button>
        )}
        <button
          type="button"
          id={drawer ? undefined : "desktop-sidebar-toggle"}
          data-dialog-focus={drawer ? "" : undefined}
          onClick={drawer ? onCloseMobile : onToggleSidebar}
          aria-label={
            drawer
              ? "Close navigation"
              : isOpen
                ? "Collapse sidebar"
                : "Expand sidebar"
          }
          title={
            drawer
              ? "Close navigation"
              : isOpen
                ? "Collapse sidebar"
                : "Expand sidebar"
          }
          className={control + " w-11 justify-center shrink-0"}
        >
          {drawer ? <LuX size={18} /> : <FiSidebar size={18} />}
        </button>
      </div>
      {isOpen && (
        <div
          aria-hidden="true"
          className="mt-1 w-full shrink-0 border-t border-(--border-subtle)"
        />
      )}
      <button
        type="button"
        onClick={onNewSession}
        title="New chat"
        aria-label="New chat"
        className={
          control +
          " " +
          compact +
          " bg-primary-theme text-(--color-on-primary) font-semibold hover:opacity-90" +
          (isOpen ? " mt-1" : "")
        }
      >
        <LuSquarePen size={17} />
        {isOpen && "New chat"}
      </button>
      {!isOpen && currentUser && (
        <button
          type="button"
          className={control + " " + compact}
          title="Search chats"
          aria-label="Search chats"
          onClick={() => {
            setSearchOpen(true);
            if (historyCollapsed) updateHistoryCollapsed(false);
            onToggleSidebar();
          }}
        >
          <LuSearch size={18} />
        </button>
      )}
      {currentUser && onOpenAttachmentsModal && (
        <button
          type="button"
          className={control + " " + compact + (isOpen ? " mt-1.5" : "")}
          onClick={onOpenAttachmentsModal}
          aria-label="Media and files"
          title="Media and files"
        >
          <LuPaperclip size={17} />
          {isOpen && "Media & files"}
        </button>
      )}
      {isOpen && (
        <div className="mt-1 border-t border-(--border-subtle) studio-drawer-history flex-1 min-h-0 w-full flex flex-col">
          <SessionHistory
            currentUser={currentUser}
            sessions={sessions}
            activeSessionId={activeSessionId}
            totalSessions={totalSessions}
            hasMore={hasMore}
            isLoadingInitial={isLoadingInitial}
            isLoadingMore={isLoadingMore}
            isSearching={isSearching}
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            searchOpen={searchOpen}
            onToggleSearch={toggleSearch}
            searchInputRef={searchInputRef}
            isSectionCollapsed={historyCollapsed}
            onToggleSection={() => {
              if (!historyCollapsed && searchOpen) toggleSearch();
              updateHistoryCollapsed(!historyCollapsed);
            }}
            sortOrder={sortOrder}
            onSortChange={onSortChange}
            onTogglePinSession={onTogglePinSession}
            onLoadMore={onLoadMore}
            onSelectSession={onSelectSession}
            onDeleteSession={onDeleteSession}
            onRenameSession={onRenameSession}
            onOpenUserModal={onOpenUserModal}
          />
        </div>
      )}
      {currentUser ? (
        <div className="mt-auto pt-1 border-t border-(--border-subtle) w-full shrink-0">
          <UserProfileCard
            isOpen={isOpen}
            currentUser={currentUser}
            onOpenModal={onOpenUserModal}
            onLogout={onLogout}
          />
        </div>
      ) : (
        !isOpen && (
          <button
            type="button"
            className={control + " mt-auto w-11 justify-center"}
            onClick={onOpenUserModal}
            aria-label="Sign in"
            title="Sign in"
          >
            <LuLogIn size={17} />
          </button>
        )
      )}
    </>
  );
  const surface =
    "bg-(--bg-sidebar) text-(--text-main) border-r border-(--border-subtle)";
  if (drawer) {
    return (
      <ModalSurface
        label="Chat navigation"
        onClose={onCloseMobile || onToggleSidebar}
        className={
          surface +
          " sidebar-drawer fixed left-0 top-0 m-0 h-dvh max-h-none w-[min(21rem,calc(100vw-1.5rem))] max-w-none overflow-y-auto"
        }
      >
        <div className="flex min-h-full h-full flex-col gap-0.5 px-3 py-3 pt-safe pb-safe">
          {contents}
        </div>
      </ModalSurface>
    );
  }
  return (
    <aside
      aria-label="Contexify navigation"
      className={
        surface +
        " flex h-dvh shrink-0 flex-col items-center gap-0.5 p-2.5 " +
        (isOpen ? "w-68" : "w-16")
      }
    >
      {contents}
    </aside>
  );
};
