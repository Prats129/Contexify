import { useEffect, useState } from "react";
import {
  LuChevronDown,
  LuChevronRight,
  LuChevronsRight,
  LuX,
} from "react-icons/lu";
import { ModalSurface } from "../Modals/ModalSurface";
import { SourceIcon } from "./SourceIcon";
import type { ChatSource } from "./chatSources";

interface SourcesPopoverProps {
  onHide: () => void;
  sources: ChatSource[];
  queryTitle?: string;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

const control =
  "grid size-8 shrink-0 place-items-center rounded-md text-(--text-muted) hover:bg-(--bg-input) hover:text-(--text-main)";

export function SourcesPopover({
  onHide,
  sources,
  queryTitle,
  isCollapsed,
  onToggleCollapse,
}: SourcesPopoverProps) {
  const [desktop, setDesktop] = useState(
    () => window.matchMedia("(min-width: 1024px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!desktop) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      )
        onHide();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [desktop, onHide]);

  const heading = (
    <div className="min-w-0">
      <h2 className="text-sm font-semibold">
        Sources <span className="text-(--text-muted)">({sources.length})</span>
      </h2>
      {queryTitle && (
        <p className="truncate text-xs text-(--text-muted)" title={queryTitle}>
          Results for &ldquo;{queryTitle}&rdquo;
        </p>
      )}
    </div>
  );
  const cards = (
    <ul className="grid max-h-[min(58dvh,32rem)] gap-2 overflow-y-auto overscroll-contain p-3">
      {sources.map((source) => (
        <li
          key={source.key}
          className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-app) p-3"
        >
          <div className="flex items-center gap-1.5 text-xs text-(--text-muted)">
            <SourceIcon domain={source.domain} />
            <span className="min-w-0 truncate">
              {source.domain || "Document"}
            </span>
            {source.page != null && (
              <span className="ml-auto shrink-0">p. {source.page}</span>
            )}
          </div>
          {source.url ? (
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="wrap-anywhere rounded text-sm font-semibold leading-snug hover:text-(--accent-text) hover:underline"
            >
              {source.title}
            </a>
          ) : (
            <p className="wrap-anywhere text-sm font-semibold leading-snug">
              {source.title}
            </p>
          )}
          {source.description && (
            <p className="wrap-anywhere text-xs leading-relaxed text-(--text-muted)">
              {source.description}
            </p>
          )}
        </li>
      ))}
    </ul>
  );

  if (!desktop) {
    return (
      <ModalSurface
        label="Sources and citations"
        onClose={onHide}
        className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[82dvh] overflow-y-auto rounded-t-xl border-t border-(--border-subtle) bg-(--bg-card) text-(--text-main) pb-safe"
      >
        <div className="flex items-start justify-between gap-2 border-b border-(--border-subtle) px-4 py-3">
          {heading}
          <button
            type="button"
            className={control}
            aria-label="Close sources"
            onClick={onHide}
            data-dialog-focus
          >
            <LuX size={16} />
          </button>
        </div>
        {cards}
      </ModalSurface>
    );
  }

  return (
    <aside
      aria-label="Sources and citations"
      className="flex items-start gap-1.5"
    >
      <button
        type="button"
        className={control}
        aria-label="Hide sources panel"
        onClick={onHide}
      >
        <LuChevronsRight size={17} />
      </button>
      <div className="w-72 rounded-2xl border border-(--border-subtle) bg-(--bg-card) shadow-md xl:w-88">
        {isCollapsed ? (
          <button
            type="button"
            aria-expanded={false}
            onClick={onToggleCollapse}
            className="flex w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-semibold"
          >
            Sources ({sources.length})
            <LuChevronRight size={16} />
          </button>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2 border-b border-(--border-subtle) px-4 py-3">
              {heading}
              <button
                type="button"
                aria-expanded={true}
                className={control}
                aria-label="Collapse sources card"
                onClick={onToggleCollapse}
              >
                <LuChevronDown size={16} />
              </button>
            </div>
            {cards}
          </>
        )}
      </div>
    </aside>
  );
}
