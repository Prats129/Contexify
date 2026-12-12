import React, { useState, useRef, useEffect, useId } from "react";
import { LuChevronUp, LuChevronDown } from "react-icons/lu";

export interface PromptItem {
  id: string;
  content: string;
  index: number;
}

interface ChatPromptTimelineProps {
  prompts: PromptItem[];
  activePromptId: string | null;
  onNavigateToPrompt: (promptId: string) => void;
  onNavigatePrev: () => void;
  onNavigateNext: () => void;
  hasPrev: boolean;
  hasNext: boolean;
}

export const ChatPromptTimeline: React.FC<ChatPromptTimelineProps> = ({
  prompts,
  activePromptId,
  onNavigateToPrompt,
  onNavigatePrev,
  onNavigateNext,
  hasPrev,
  hasNext,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useId();
  const timelineRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);

  const closePanel = (restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) toggleRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!isOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!timelineRef.current?.contains(event.target as Node))
        setIsOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [isOpen]);

  useEffect(() => {
    const list = listRef.current;
    const item = activeItemRef.current;
    if (!isOpen || !list || !item) return;
    const bounds = list.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom)
      list.scrollTop += row.bottom - bounds.bottom;
  }, [isOpen, activePromptId]);

  if (prompts.length < 2) return null;

  const tickCount = Math.min(prompts.length, 10);
  const activeIndex = prompts.findIndex(
    (prompt) => prompt.id === activePromptId,
  );
  const activeTick =
    activeIndex < 0
      ? -1
      : Math.round((activeIndex * (tickCount - 1)) / (prompts.length - 1));
  const navigationButton =
    "grid size-8 pointer-coarse:size-11 place-items-center rounded-lg hover:bg-(--border-subtle) disabled:opacity-35";

  return (
    <div className="pointer-events-none absolute inset-y-2 right-2 z-30 flex items-center md:right-3.5">
      <div
        ref={timelineRef}
        className="contents"
        onKeyDown={(event) => {
          if (event.key === "Escape" && isOpen) {
            event.stopPropagation();
            closePanel(true);
          }
        }}
      >
        <button
          ref={toggleRef}
          type="button"
          aria-label={isOpen ? "Close prompts" : "Open prompts"}
          aria-expanded={isOpen}
          aria-controls={isOpen ? panelId : undefined}
          title="Prompts"
          className="pointer-events-auto flex min-h-11 w-9 flex-col items-end justify-center gap-1.5 rounded-full border border-(--border-subtle) bg-(--bg-card) px-1.5 py-3 shadow-sm hover:bg-(--bg-input) pointer-coarse:w-11"
          onClick={() => setIsOpen((open) => !open)}
        >
          {prompts.slice(0, tickCount).map((prompt, index) => {
            const isActive = index === activeTick;
            return (
              <span
                key={prompt.id}
                aria-hidden="true"
                className={`rounded-full ${isActive ? "h-1 w-6 bg-(--text-main)" : "h-0.5 w-3 bg-(--text-muted)"}`}
              />
            );
          })}
        </button>

        {isOpen && (
          <nav
            id={panelId}
            aria-label="Chat prompts"
            className="pointer-events-auto absolute right-full mr-1 flex max-h-full w-72 max-w-[min(21rem,calc(100vw-3.5rem))] flex-col gap-1 rounded-2xl border border-(--border-hover) bg-(--bg-card) p-2 shadow-lg sm:w-84"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-(--border-subtle) px-2 py-0.5 text-[11px] font-medium text-(--text-muted)">
              <span>Prompts ({prompts.length})</span>
              <div className="flex">
                <button
                  type="button"
                  disabled={!hasPrev}
                  className={navigationButton}
                  aria-label="Previous prompt"
                  onClick={onNavigatePrev}
                >
                  <LuChevronUp size={14} />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  className={navigationButton}
                  aria-label="Next prompt"
                  onClick={onNavigateNext}
                >
                  <LuChevronDown size={14} />
                </button>
              </div>
            </div>

            <div
              ref={listRef}
              className="flex min-h-0 max-h-72 flex-col gap-1 overflow-y-auto overscroll-contain py-1 pr-0.5"
            >
              {prompts.map((prompt) => {
                const isActive = prompt.id === activePromptId;
                const label =
                  prompt.content.trim() || `Prompt #${prompt.index + 1}`;
                return (
                  <button
                    key={prompt.id}
                    ref={isActive ? activeItemRef : undefined}
                    type="button"
                    onClick={() => {
                      onNavigateToPrompt(prompt.id);
                      closePanel(true);
                    }}
                    className={`flex min-h-8 shrink-0 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs leading-snug sm:text-[13px] focus-visible:-outline-offset-2 ${
                      isActive
                        ? "bg-primary-light-theme text-(--text-main) font-medium shadow-xs"
                        : "text-(--text-muted) hover:bg-(--bg-app) hover:text-(--text-main)"
                    }`}
                    title={label}
                    aria-current={isActive ? "location" : undefined}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 shrink-0 rounded-full ${isActive ? "scale-125 bg-primary-theme" : "bg-(--text-muted)"}`}
                    />
                    <span className="min-w-0 truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </div>
    </div>
  );
};
