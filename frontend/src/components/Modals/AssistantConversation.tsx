import { useEffect, useRef, useState } from "react";
import {
  createConversationSession,
  type ConversationAccess,
  type ConversationState,
} from "@contexify/assistant-core";
import { createBrowserConversationAudio } from "../../services/assistant_conversation_audio";

export function AssistantConversation({
  access,
  userId,
  onClose,
  chatSessionId,
  onHistoryChanged,
}: {
  access: ConversationAccess;
  userId: string;
  onClose(): void;
  chatSessionId?: string;
  onHistoryChanged?(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ref = useRef<ReturnType<typeof createConversationSession> | null>(null);
  const [consent, setConsent] = useState(false);
  const historyCallback = useRef(onHistoryChanged);
  historyCallback.current = onHistoryChanged;
  const [state, setState] = useState<ConversationState>({
    phase: "idle",
    message: "",
    turns: [],
  });
  useEffect(() => {
    if (state.phase === "idle" || state.phase === "error") setConsent(false);
  }, [state.phase]);
  useEffect(() => {
    const session = createConversationSession({
      audio: createBrowserConversationAudio(),
      connect: (signal) => access.conversationContext(userId, signal),
      webSearch: true,
      chatSessionId,
      onHistoryChanged: () => historyCallback.current?.(),
    });
    ref.current = session;
    setState(session.getSnapshot());
    const unsubscribe = session.subscribe(() =>
      setState(session.getSnapshot()),
    );
    const clear = () => {
      session.stop();
      setConsent(false);
    };
    const blur = () => {
      if (session.getSnapshot().phase !== "connecting") clear();
    };
    const hidden = () => {
      if (document.visibilityState !== "visible") clear();
      else historyCallback.current?.();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", clear);
    window.addEventListener("blur", blur);
    const element = dialog.current!;
    element.showModal();
    return () => {
      unsubscribe();
      session.dispose();
      ref.current = null;
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("blur", blur);
      element.close();
    };
  }, [access, userId, chatSessionId]);
  const active = !["idle", "error"].includes(state.phase);
  function close() {
    void (async () => {
      const saved = await ref.current?.finish();
      if (saved === false) return;
      onClose();
    })();
  }
  const buttonClass =
    "rounded-lg border border-(--border-subtle) px-3 py-2 disabled:opacity-50";
  return (
    <dialog
      ref={dialog}
      aria-labelledby="live-conversation-title"
      className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[85dvh] overflow-y-auto rounded-2xl bg-(--bg-app) text-(--text-main) p-5 backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2 id="live-conversation-title" className="text-lg font-semibold mb-3">
        Live conversation
      </h2>
      <p className="mb-4 text-sm text-(--text-muted)">
        Talk naturally, ask follow-ups or interrupt. Google receives live
        microphone audio. Free-tier data may be used to improve its products:
        use non-sensitive test conversation only. Contexify saves no
        {chatSessionId
          ? "recordings. Transcripts, search sources and permitted action summaries are saved in this chat. Selected chat history is sent to Gemini when you start. Confirm that this chat contains only non-sensitive test information."
          : "chat history here. Stop or leaving this page clears session context."}{" "}
        Device actions remain unavailable in this browser. When current
        information is needed, a short public query may go to our search
        providers (Google News, Bing and DuckDuckGo). Results are excerpts, not
        full pages; source links appear below.
      </p>
      <label className="block mb-4">
        <input
          type="checkbox"
          checked={consent}
          disabled={active}
          onChange={(event) => setConsent(event.target.checked)}
        />{" "}
        {chatSessionId
          ? "Allow Gemini to use this non-sensitive chat history and live audio, save transcripts, and search the public web."
          : "Allow live audio to Gemini and public web searches for this session."}
      </label>
      <div className="flex flex-wrap gap-3 mb-4">
        <button
          className={buttonClass}
          disabled={!consent || active}
          onClick={() => {
            void ref.current?.start(consent);
          }}
        >
          Start conversation
        </button>
        <button
          className={buttonClass}
          disabled={!active}
          onClick={() => {
            void ref.current?.finish().then(() => setConsent(false));
          }}
        >
          Stop conversation
        </button>
        <button className={buttonClass} onClick={close}>
          {chatSessionId ? "Keyboard / End voice" : "Back to assistant"}
        </button>
      </div>
      <p role="status" className="mb-3">
        {state.message}
      </p>
      {state.turns.map((turn, index) => (
        <p key={index} className="mb-2 whitespace-pre-wrap">
          {turn.role === "user" ? "You" : "Assistant"}: {turn.text}
        </p>
      ))}
      {state.searches?.map((search) => (
        <section
          key={search.id}
          className="mt-3 border-t border-(--border-subtle) pt-3"
          aria-label="Web search sources"
        >
          <p className="text-sm" role="status">
            {search.status === "searching"
              ? "Searching the web"
              : search.status === "complete"
                ? "Search excerpts"
                : search.status === "cancelled"
                  ? "Search cancelled"
                  : "Web information could not be verified"}
            : {search.query}
          </p>
          {search.sources.map((source) => (
            <a
              key={source.url}
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="block underline text-sm mt-2"
            >
              {source.title}
            </a>
          ))}
        </section>
      ))}
    </dialog>
  );
}
