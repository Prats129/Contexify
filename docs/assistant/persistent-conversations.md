# Shared text and Live conversation history

Implementation scope: signed-in Android and Web chats. Device and browser
acceptance of this change remains pending; automated fixtures are not phone tests.

## User flow and privacy

Type in the existing chat, choose **Talk**, explicitly consent, and start voice.
**Keyboard / End voice** closes the microphone and waits for the server's save
acknowledgement before returning to that same chat. A failed acknowledgement shows
an error rather than claiming the final turn was saved. The text draft is retained.
The existing sidebar, New Chat, history pagination, rename, clear and delete remain
the conversation controls. Reopening a saved chat uses the same ID for either mode.

Transcripts, public search source references/status/timestamps and small approved
action outcome records use the existing account database. No raw recording,
microphone buffer, action parameters, confirmation permit or device secret is saved
in chat history. This is account storage under the existing database protections;
it is not a new end-to-end encrypted chat service. Temporary chats keep their
existing expiry semantics. Signing out prevents access but does not delete owned
ordinary chats; use their existing clear/delete controls.

The initial Live rollout remains non-sensitive/public test conversation only.
Consent now expressly covers sending the selected chat's bounded history to
Gemini and saving new transcripts. Do not use a chat containing private documents,
contacts or confidential messages. The existing unbound Live protocol stays
ephemeral for compatible older clients. Its old no-history statement does not
describe the new, explicitly consented saved-chat path.

## Architecture and recovery

- Additive migration extends `messages` with origin, state, turn ID and typed
  metadata. Existing chat IDs and `(created_at,id)` pagination remain unchanged.
  Voice role timestamps are reserved together so late input transcription precedes
  its response. Provider turn/VAD/finished events delimit turns; transcripts are
  eventual provider output, not a word-accurate recording of played audio.
- SQL `conversation_runs` admits one active text or voice writer per chat across
  workers. Renewable leases expire after a crashed process. All writes check the
  active chat and history version. Clearing a chat deletes messages, summaries
  and run/request records and invalidates late checkpoints. Session deletion and
  account ownership use the existing lifecycle and authorization boundaries.
- Text request IDs identify a generation. An exact retry of a completed request
  replays saved events without a second model request. Conflicting IDs, competing
  writers and uncertain interrupted requests are rejected through the existing
  SSE error contract. Clients do not automatically regenerate uncertain turns.
- Voice checkpoints use stable message IDs, bounded text and throttled writes.
  Finish/disconnect records incomplete/interrupted content; a crashed worker can
  leave streaming rows until the next lease recovery. Audio is never checkpointed.
  SQL failure or abrupt process loss can lose fragments since the last successful
  checkpoint; the UI must not claim otherwise.
- Both modes project historical state, sources and outcomes from SQL. Old action
  records carry no authority and are never replayed. Live action results prefer
  the existing signed device receipt/task state; a client success report without
  a receipt is stored as unknown. Late receipts update their original turn.
- Live seeds a new provider connection with bounded recent history (32,000
  characters including an optional summary). Older history gets at most one
  bounded summary attempt per explicitly consented Live start, with a five-minute
  cooldown, existing SQL rate budgets, a short timeout and no model fallback.
  Each attempt processes at most 20 older messages; it is incremental, not
  unlimited recall. Failure retains recent context. Text also reads the cached
  summary, with no extra per-turn summarizer. Summaries use existing Gemini quota.
- User text and historical web content remain untrusted model context. Stored
  URLs are checked before clickable rendering; stored sources are historical,
  not proof that a claim is still current. Native transaction approvals, device
  binding and replay prevention remain on the existing executor path.
- Stop/background/lock/sign-out still end foreground Live capture immediately.
  No silent reconnection or microphone restart is introduced. A later explicit
  Talk start restores only saved text context, not the old provider connection.

## Test setup and limits

The existing isolated PC launcher exposes `/api/v1/chat/stream` only with its
explicit free-tier Live evaluation mode. This route reuses canonical auth, SSE,
chat persistence and the existing text model client. It permits signed-in,
short public text in Auto mode, disables model fallback, uses the already reviewed
Flash-Lite text model and caps text admission to a shared 30-token/day-refill budget.
It does not expose uploads, document/image processing or general text web search;
Live web search retains its existing reviewed tools. Production routing is unchanged.

An updated Android JS bundle/APK is needed for the Talk button and save protocol;
no native dependency or native module was added. Web uses the normal updated build.
No new certificate trust, production startup, paid request, cloud build or live
provider probe is part of the automated verification. A manual Web HTTPS test must
follow the existing temporary trust approval and removal process if required.

Use [the consolidated acceptance checklist](persistent-conversation-tests.txt).
Known platform limits remain: Web cannot change system volume, private tool
details remain in their existing screens, and iOS device acceptance stays deferred.

## Automated verification (2026-12-05)

Passed: 19 saved-history tests (including legacy migration and the disposable
Turso HTTP adapter), 21 Live protocol/socket tests, 36 affected chat security and
streaming regression tests, six isolated-launcher tests, and 206 client/UI
regression tests. Both client TypeScript checks, changed Python Ruff/ty checks,
Python syntax parsing and generated API contract verification passed.
These checks used fixtures and made no live Gemini requests. Android/Web manual
acceptance of the new saved-chat flow is pending.

## Android test build (2026-12-06)

APK **27**, `Contexify-Shared-Chat-Test-1.4.3-27.apk`, was built locally and
inspected against the current source after the interrupted build was resumed.
The local build and native test tasks passed; unchanged native test results were
reused from Gradle's cache. Package identity, update signing identity, permissions,
embedded shared-chat code, source fingerprint and test TLS configuration passed
inspection. Backend Gemini/private-storage keys and the TLS private key were not
bundled. No Expo cloud credits, phone access or Windows certificate trust changes
were used.

The APK is in `backend/.pytest_cache/assistant-local-android/`. Install it over
the existing **Contexify Volume Test**, preserving its local data. The existing
isolated backend was updated and its saved-chat route, history-consent schema and
saved-message metadata were verified over pinned HTTPS. Keep the S25 connected
to the PC hotspot for manual testing. Build/inspection success does not mark the
manual acceptance checklist passed.
