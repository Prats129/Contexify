import { useRef } from "react";
import {
  LuEllipsis,
  LuLogIn,
  LuUserPlus,
  LuSun,
  LuMoon,
  LuEraser,
  LuMenu,
  LuGhost,
  LuPaperclip,
  LuListChecks,
} from "react-icons/lu";
import { useTheme } from "../../context/ThemeContext";
import type { User } from "../../types";

interface ChatHeaderProps {
  currentUser: User | null;
  onOpenUserModal: (tab?: "login" | "register") => void;
  onClearChat?: () => void;
  hasMessages?: boolean;
  conversationTitle?: string;
  onOpenCommandPreview?: () => void;
  onToggleSidebar?: () => void;
  isTemporaryChat?: boolean;
  onToggleTemporaryChat?: () => void;
  onOpenAttachmentsModal?: () => void;
}

export function ChatHeader({
  currentUser,
  onOpenUserModal,
  onClearChat,
  hasMessages = false,
  conversationTitle,
  onOpenCommandPreview,
  onToggleSidebar,
  isTemporaryChat = false,
  onToggleTemporaryChat,
  onOpenAttachmentsModal,
}: ChatHeaderProps) {
  const { mode, toggleMode } = useTheme();
  const options = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElementTagNameMap["summary"]>(null);
  const closeOptions = () => {
    if (options.current) options.current.open = false;
  };
  const runOption = (action: () => void) => {
    summary.current?.focus();
    closeOptions();
    action();
  };
  const temporaryLabel = isTemporaryChat
    ? "Turn off temporary chat"
    : "Temporary chat";
  const themeLabel =
    mode === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const controlSurface =
    "rounded-lg border border-(--border-subtle) bg-(--border-subtle)/45 text-(--text-muted) hover:bg-(--border-subtle) hover:text-(--text-main) focus-visible:-outline-offset-2";
  const iconControl = `grid size-9 pointer-coarse:size-11 place-items-center ${controlSurface}`;
  const option =
    "min-h-11 w-full rounded-lg flex items-center gap-2 px-3 text-left hover:bg-(--bg-app)";

  return (
    <header className="min-h-14 flex shrink-0 items-center gap-1 border-b border-(--border-subtle) bg-(--bg-card) px-2 min-[900px]:px-4">
      {onToggleSidebar && (
        <button
          type="button"
          id="open-chat-navigation"
          className={iconControl + " min-[900px]:hidden"}
          onClick={onToggleSidebar}
          aria-label="Open sidebar"
        >
          <LuMenu size={18} />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1
          className="truncate text-sm font-semibold"
          title={conversationTitle}
        >
          {isTemporaryChat
            ? "Temporary chat"
            : conversationTitle || (hasMessages ? "Chat" : "New chat")}
        </h1>
      </div>
      {onToggleTemporaryChat && (
        <button
          type="button"
          className={`hidden min-h-9 items-center gap-1.5 px-2.5 text-sm font-medium pointer-coarse:min-h-11 sm:flex ${controlSurface} aria-pressed:border-primary-theme aria-pressed:bg-primary-light-theme aria-pressed:text-(--text-main)`}
          onClick={onToggleTemporaryChat}
          aria-pressed={isTemporaryChat}
        >
          <LuGhost size={15} />
          {temporaryLabel}
        </button>
      )}
      <button
        type="button"
        className={iconControl}
        onClick={toggleMode}
        aria-label={themeLabel}
        title={themeLabel}
      >
        {mode === "dark" ? <LuSun size={17} /> : <LuMoon size={17} />}
      </button>
      {!currentUser && (
        <button
          type="button"
          className={`flex min-h-9 items-center gap-1.5 px-2.5 text-sm pointer-coarse:min-h-11 ${controlSurface}`}
          onClick={() => onOpenUserModal("login")}
        >
          <LuLogIn size={16} />
          Sign in
        </button>
      )}
      {!currentUser && (
        <button
          type="button"
          className="hidden sm:inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary-theme text-(--color-on-primary) px-3 text-sm font-semibold"
          onClick={() => onOpenUserModal("register")}
        >
          <LuUserPlus size={16} />
          Sign up
        </button>
      )}
      <details
        ref={options}
        className={
          "relative shrink-0 " +
          (currentUser || onOpenCommandPreview ? "" : "sm:hidden")
        }
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            closeOptions();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && options.current?.open) {
            event.stopPropagation();
            closeOptions();
            summary.current?.focus();
          }
        }}
      >
        <summary
          ref={summary}
          className={
            iconControl +
            " cursor-pointer list-none [&::-webkit-details-marker]:hidden"
          }
          aria-label="Conversation options"
        >
          <LuEllipsis size={17} />
        </summary>
        <div className="absolute right-0 top-full z-30 mt-1 w-52 rounded-lg border border-(--border-subtle) bg-(--bg-card) p-1 text-sm shadow-md">
          {!currentUser && (
            <button
              type="button"
              className={option + " sm:hidden"}
              onClick={() => runOption(() => onOpenUserModal("register"))}
            >
              <LuUserPlus size={16} />
              Sign up
            </button>
          )}
          {onToggleTemporaryChat && (
            <button
              type="button"
              className={option + " sm:hidden"}
              onClick={() => runOption(onToggleTemporaryChat)}
            >
              <LuGhost size={16} />
              {temporaryLabel}
            </button>
          )}
          {currentUser && onOpenAttachmentsModal && (
            <button
              type="button"
              className={option}
              onClick={() => runOption(onOpenAttachmentsModal)}
            >
              <LuPaperclip size={16} />
              Media & files
            </button>
          )}
          {onOpenCommandPreview && (
            <button
              type="button"
              className={option}
              onClick={() => runOption(onOpenCommandPreview)}
            >
              <LuListChecks size={16} />
              Command preview
            </button>
          )}
          {currentUser && hasMessages && onClearChat && (
            <button
              type="button"
              className={option}
              onClick={() => runOption(onClearChat)}
            >
              <LuEraser size={16} />
              Clear chat
            </button>
          )}
        </div>
      </details>
    </header>
  );
}
