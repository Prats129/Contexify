import { useEffect, useRef, useState } from "react";
import {
  LuMic,
  LuMicOff,
  LuX,
  LuMinimize2,
  LuMaximize2,
  LuEllipsis,
} from "react-icons/lu";
import {
  createConversationSession,
  conversationStatus,
  type ConversationAccess,
  type ConversationAudio,
  type ConversationState,
} from "@contexify/assistant-core";
import { createBrowserConversationAudio } from "../../services/assistant_conversation_audio";

/** App-level connection owner; minimizing changes presentation, never the connection. */
export function AssistantConversation({
  access,
  userId,
  onClose,
  chatSessionId,
  onHistoryChanged,
  onStateChange,
  initialConsent,
  onRemember,
  onForget,
  onHeight,
  onReturnToChat,
  preparedAudio,
}: {
  access: ConversationAccess;
  userId: string;
  onClose(): void;
  chatSessionId?: string;
  onHistoryChanged?(): void;
  onStateChange?(state: ConversationState): void;
  initialConsent?: { background: boolean } | null;
  onRemember?(background: boolean): Promise<void>;
  onForget?(): Promise<void>;
  onHeight?(height: number): void;
  onReturnToChat?(): void;
  preparedAudio?: ConversationAudio;
}) {
  const panel = useRef<HTMLElement>(null);
  const epoch = useRef(0);
  const ref = useRef<ReturnType<typeof createConversationSession> | null>(null);
  const callbacks = useRef({
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
  });
  callbacks.current = {
    onHistoryChanged,
    onStateChange,
    onClose,
    onRemember,
    onForget,
  };
  const [consent, setConsent] = useState(Boolean(initialConsent));
  const [remember, setRemember] = useState(true);
  const [minimized, setMinimized] = useState(false);
  const [details, setDetails] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  const active = !["idle", "error"].includes(state.phase);
  useEffect(() => {
    if (document.body && document.body === document.activeElement) {
      panel.current?.focus({ preventScroll: true });
    }
    const session = createConversationSession({
      audio: preparedAudio ?? createBrowserConversationAudio(),
      connect: (signal) => access.conversationContext(userId, signal),
      webSearch: true,
      chatSessionId,
      onHistoryChanged: () => callbacks.current.onHistoryChanged?.(),
    });
    ref.current = session;
    const publish = () => {
      const next = session.getSnapshot();
      setState(next);
      callbacks.current.onStateChange?.(next);
    };
    publish();
    const unsubscribe = session.subscribe(publish);
    const stop = () => {
      session.stop();
      callbacks.current.onHistoryChanged?.();
    };
    const visible = () => {
      panel.current?.toggleAttribute(
        "data-hidden",
        document.visibilityState !== "visible",
      );
      if (document.visibilityState === "visible")
        callbacks.current.onHistoryChanged?.();
    };
    // Blur/hidden alone are not evidence that the user ended this conversation.
    document.addEventListener("visibilitychange", visible);
    panel.current?.toggleAttribute(
      "data-hidden",
      document.visibilityState !== "visible",
    );
    document.addEventListener("freeze", stop);
    window.addEventListener("pagehide", stop);
    if (initialConsent) void session.start(true);
    return () => {
      epoch.current++;
      unsubscribe();
      session.dispose();
      ref.current = null;
      document.removeEventListener("visibilitychange", visible);
      document.removeEventListener("freeze", stop);
      window.removeEventListener("pagehide", stop);
    };
  }, [access, userId, chatSessionId]);
  useEffect(() => {
    const element = panel.current;
    if (!element || !onHeight) return;
    const measure = () => onHeight(element.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onHeight]);
  async function start() {
    if (!consent || !ref.current) return;
    // Start before awaiting preference storage: preserve the browser's user gesture.
    const starting = ref.current.start(true);
    if (remember) {
      try {
        await callbacks.current.onRemember?.(true);
      } catch {
        /* Explicit start remains session-only. */
      }
    }
    await starting;
  }
  async function finish(reset = false) {
    const version = epoch.current;
    setBusy(true);
    try {
      const saved = await ref.current?.finish();
      if (version !== epoch.current) return;
      callbacks.current.onHistoryChanged?.();
      if (reset) {
        await callbacks.current.onForget?.();
        if (version !== epoch.current) return;
        setConsent(false);
        setMinimized(false);
        setMenu(false);
      } else if (saved !== false) callbacks.current.onClose();
    } catch {
      setState((current) => ({
        ...current,
        message:
          "Could not update saved voice choices. Try Reset consent again.",
      }));
    } finally {
      setBusy(false);
    }
  }
  const buttonClass = "studio-assistant-button";
  const iconButton = `${buttonClass} studio-assistant-icon`;
  const status =
    busy && active ? "Saving conversation…" : conversationStatus(state);
  return (
    <section
      ref={panel}
      aria-label="Live conversation controls"
      tabIndex={-1}
      data-phase={state.phase}
      data-minimized={minimized ? "" : undefined}
      className="studio-voice-dock fixed bottom-3 z-40 max-h-[calc(100dvh-2rem)] overflow-y-auto -translate-x-1/2 rounded-xl border border-(--border-subtle) bg-(--bg-card) text-(--text-main)"
    >
      {!active && !minimized && (
        <div className="studio-voice-details mb-2 overflow-y-auto px-1">
          <h2 className="text-lg font-semibold">Talk with Contexify</h2>
          {!consent && (
            <>
              <p className="my-2 text-sm text-(--text-muted)">
                Google processes live audio and selected chat history; free-tier
                data may improve its products. Text is saved, recordings are
                not. Includes public web search. Non-sensitive use only.
              </p>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                Allow voice, saved chat and public search
              </label>
            </>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember for this chat
          </label>
          <button
            type="button"
            aria-expanded={details}
            className={`${buttonClass} text-(--text-muted)`}
            onClick={() => setDetails(!details)}
          >
            Privacy details
          </button>
          {details && (
            <p className="text-sm text-(--text-muted)">
              Public searches may go to Google News, Bing and DuckDuckGo.
              Transcripts and sources are saved here. Device actions are
              unavailable in this browser. Voice may continue in another tab;
              browser suspension, closing this page or the session limit ends
              it. Use non-sensitive conversations only.
            </p>
          )}
        </div>
      )}
      {menu && consent && !minimized && (
        <div className="mb-1 flex border-t border-(--border-subtle) px-1">
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => {
              void finish(true);
            }}
          >
            Reset consent
          </button>
        </div>
      )}
      <div className="studio-voice-row">
        <div className="studio-voice-state">
          <span className="studio-voice-signal" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <div className="min-w-0">
            <p role="status" className="wrap-anywhere text-sm font-semibold">
              {status}
            </p>
            <p className="text-xs text-(--text-muted)">Gemini Live</p>
          </div>
        </div>
        <div className="studio-voice-actions">
          {!minimized && consent && (
            <button
              type="button"
              aria-label="Voice options"
              title="Voice options"
              aria-expanded={menu}
              className={iconButton}
              disabled={busy}
              onClick={() => setMenu(!menu)}
            >
              <LuEllipsis size={18} aria-hidden="true" />
            </button>
          )}
          {active ? (
            <>
              <button
                type="button"
                className={iconButton}
                aria-label={minimized ? "Expand" : "Minimize"}
                title={
                  minimized
                    ? "Expand voice controls"
                    : "Minimize voice controls"
                }
                onClick={() => {
                  setMinimized(!minimized);
                  setMenu(false);
                }}
              >
                {minimized ? (
                  <LuMaximize2 size={18} aria-hidden="true" />
                ) : (
                  <LuMinimize2 size={18} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={state.muted ? "Unmute" : "Mute"}
                title={state.muted ? "Unmute microphone" : "Mute microphone"}
                disabled={busy || state.phase === "connecting"}
                onClick={() => {
                  void ref.current?.setMuted(!state.muted);
                }}
              >
                {state.muted ? (
                  <LuMicOff size={18} aria-hidden="true" />
                ) : (
                  <LuMic size={18} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className={`${iconButton} studio-assistant-danger`}
                aria-label="End"
                title="End voice and return to typing"
                disabled={busy}
                onClick={() => {
                  void finish();
                }}
              >
                <LuX size={18} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`${buttonClass} studio-assistant-primary`}
                disabled={!consent || busy}
                onClick={() => {
                  void start();
                }}
              >
                Start conversation
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label="Close voice controls"
                disabled={busy}
                onClick={() => {
                  void finish();
                }}
              >
                <LuX size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
      {onReturnToChat && (
        <button
          type="button"
          className={`${buttonClass} mx-auto mt-1 flex`}
          onClick={onReturnToChat}
        >
          Return to voice chat
        </button>
      )}
    </section>
  );
}
