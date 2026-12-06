import { useEffect, useRef, useState } from "react";
import {
  LuMic,
  LuMicOff,
  LuX,
  LuKeyboard,
  LuMinimize2,
  LuMaximize2,
  LuEllipsis,
  LuAudioLines,
} from "react-icons/lu";
import {
  createConversationSession,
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
      if (document.visibilityState === "visible")
        callbacks.current.onHistoryChanged?.();
    };
    // Blur/hidden alone are not evidence that the user ended this conversation.
    document.addEventListener("visibilitychange", visible);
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
  const buttonClass =
    "inline-flex h-12 min-w-12 items-center justify-center rounded-full bg-(--bg-card) px-3 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2";
  const status = state.muted
    ? "Microphone muted"
    : state.phase === "connecting"
      ? "Connecting..."
      : state.phase === "responding"
        ? "Speaking - You can interrupt"
        : state.phase === "processing"
          ? "Thinking..."
          : state.phase === "listening"
            ? "Listening"
            : state.message || "Ready to talk";
  return (
    <section
      ref={panel}
      aria-label="Live conversation controls"
      className={`fixed bottom-3 left-1/2 z-40 w-[calc(100%-2rem)] ${minimized ? "max-w-sm" : "max-w-xl"} -translate-x-1/2 rounded-3xl border border-(--border-subtle) bg-(--bg-app) p-4 text-(--text-main) shadow-xl`}
    >
      {!active && !minimized && (
        <div className="mb-3 max-h-72 overflow-y-auto">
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
            className="min-h-9 text-sm text-(--text-muted)"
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
      <div className="mb-2 flex items-center gap-2">
        <p role="status" className="flex-1 text-sm text-(--text-muted)">
          {status}
        </p>
        {!minimized && consent && (
          <button
            type="button"
            aria-label="Voice options"
            aria-expanded={menu}
            className={buttonClass}
            disabled={busy}
            onClick={() => setMenu(!menu)}
          >
            <LuEllipsis size={22} />
          </button>
        )}
      </div>
      {menu && consent && !minimized && (
        <div className="mb-2">
          <button
            type="button"
            className="min-h-11 text-sm"
            disabled={busy}
            onClick={() => {
              void finish(true);
            }}
          >
            Reset consent
          </button>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        {active ? (
          <>
            <button
              type="button"
              className={buttonClass}
              aria-label={minimized ? "Expand" : "Minimize"}
              onClick={() => setMinimized(!minimized)}
            >
              {minimized ? (
                <LuMaximize2 size={21} />
              ) : (
                <LuMinimize2 size={21} />
              )}
            </button>
            {!minimized && (
              <>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label="Keyboard / End voice"
                  disabled={busy}
                  onClick={() => {
                    void finish();
                  }}
                >
                  <LuKeyboard size={22} />
                </button>
                <div
                  aria-hidden="true"
                  className={`flex h-14 max-w-36 flex-1 items-center justify-center rounded-full ${state.muted ? "bg-(--bg-card)" : "bg-blue-600 text-white"}`}
                >
                  <LuAudioLines size={30} />
                </div>
              </>
            )}
            <button
              type="button"
              className={buttonClass}
              aria-label={state.muted ? "Unmute" : "Mute"}
              disabled={busy || state.phase === "connecting"}
              onClick={() => {
                void ref.current?.setMuted(!state.muted);
              }}
            >
              {state.muted ? <LuMicOff size={22} /> : <LuMic size={22} />}
            </button>
            <button
              type="button"
              className={`${buttonClass} bg-rose-800 text-white`}
              aria-label="End"
              disabled={busy}
              onClick={() => {
                void finish();
              }}
            >
              <LuX size={22} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`${buttonClass} px-5 text-sm`}
              disabled={!consent || busy}
              onClick={() => {
                void start();
              }}
            >
              Start conversation
            </button>
            <button
              type="button"
              className={buttonClass}
              aria-label="Keyboard / End voice"
              disabled={busy}
              onClick={() => {
                void finish();
              }}
            >
              <LuX size={22} />
            </button>
          </>
        )}
      </div>
      {onReturnToChat && (
        <button
          type="button"
          className="mt-2 min-h-11 text-sm"
          onClick={onReturnToChat}
        >
          Return to voice chat
        </button>
      )}
    </section>
  );
}
