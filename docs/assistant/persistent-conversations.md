# Shared text and Live conversation history

Implementation scope: signed-in Android and Web chats. Device and browser
acceptance is tracked below; automated fixtures are not phone/browser tests.

## User flow and privacy

Type in the existing chat or choose its Live voice control. First use requires
explicit non-sensitive history/audio/search consent; optional remembered consent
is versioned and scoped to the account, backend origin and exact chat. It is a
revocable local preference, never a credential or action approval. Android
background capture is a separate choice. Reset consent ends voice and withdraws
the remembered choice even when final persistence acknowledgement fails.

Voice controls are inline; transcripts are progressively projected into the main
message list by stable server message IDs, without a second history store or
per-fragment database writes. SQL checkpoints reconcile those rows and retain
final state/source/action metadata. A late partial cannot overwrite a completed
SQL row. Source lists are collapsed per response and retain validated links.

Minimize keeps the same connection. **Keyboard / End voice** releases audio and
waits for the server save acknowledgement before returning to the same chat's
composer; a failed acknowledgement remains visible. The typed draft is retained.
The sidebar, New Chat, pagination, rename, clear and delete remain the conversation
controls. Reading another chat does not move the active voice writer into it; a
Return to voice chat control restores the owning chat. Clear/delete of that chat
also removes its live UI projection and disposes its connection.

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
- Stop/sign-out still release Live capture. Background/lock continuation requires
  Android's separate opt-in and foreground microphone service. Browser blur alone
  does not stop voice, but pagehide/freeze or actual track/context failure does.
  No silent reconnection or microphone restart is introduced. A later explicit
  Talk start restores saved context rather than the old provider connection.

## Test setup and limits

The existing isolated PC launcher exposes `/api/v1/chat/stream` only with its
explicit free-tier Live evaluation mode. This route reuses canonical auth, SSE,
chat persistence and the existing text model client. It permits signed-in,
short public text in Auto mode. The Web test profile also accepts explicit Web
Search and lets Auto route to Web Search using the standard chat policy.
The launcher disables model fallback, uses the reviewed Flash-Lite text model,
and caps text admission to a shared 30-token/day-refill budget. It does not expose
uploads or document/image processing. Live web search and production routing are unchanged.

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
These checks used fixtures and made no live Gemini requests. Manual acceptance
was pending then; the final Android/Web results are recorded below.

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

## Android acceptance and Web preparation (2026-12-06)

The user reported the core Android flows passed: text/voice context switching,
draft retention, ordered transcripts, new-chat isolation, interrupted-response
history, retained web sources, a receipt-backed 70% volume result, no action replay
on reopening, sign-out/in access and persistence, and clearing both messages and
their subsequent model context. At that point the manual Web, transport-loss
and active cross-client clear/delete checks remained pending; final results follow below.

Web reuses the same committed conversation implementation. Its isolated Vite
build was produced with dotenv loading disabled, the localhost API and voice
enabled, and no Google OAuth client configured. The saved-chat protocol/UI and
separate capture worklet were checked in the emitted build; the production API
address was absent. No package/native dependency or second chat pipeline was added.

A new Web disconnect fixture exposed an existing cancellation-cleanup gap: a
cancelled ASGI request could leave its conversation admission slot reserved.
Provider shutdown is now bounded and shielded from request cancellation; SQL
admission release is shielded and drained using the existing concurrency helper.
This backend-only fix needs no new APK. Twenty-three socket tests and twenty-three
client tests passed, including explicit reconnect without duplicated transcripts,
active Web clear/revocation, Keyboard waiting for a save acknowledgement, and
refreshing saved history after returning to the page. The frontend TypeScript
check and the changed Python Ruff/ty checks also passed. No fixture contacted Gemini.

The prepared site is served only on `https://localhost/`; the Android test server
remains on its existing LAN address. The original test CA identity, localhost SAN
and validity were verified. On 2026-12-06 the user explicitly approved temporary
trust for this Web test run. The exact CA was imported into CurrentUser Root only,
and the site/API passed normal Windows TLS validation. LocalMachine Root remains
unchanged. The ignored `web-trust-receipt-2026-12-06.json` records the public CA
identity, user-only scope and completed removal after testing. Certificate
verification was not disabled.
The user runs the focused Web checks in `persistent-conversation-tests.txt`;
ordinary PC tests need no phone/hotspot. Final manual acceptance is recorded below.

### Web startup sign-in guidance

A reported immediate Start failure was traced to the existing Web security
bootstrap rejecting an older login with HTTP 401: the current test configuration
requires a sign-in within the last five minutes before enabling assistant access.
The microphone, localhost TLS and ordinary chat API were available. Live startup
now maps that typed authentication failure to fixed sign-in guidance while closing
audio and preserving saved chat, instead of displaying only the generic unavailable
message. Fresh-authentication, cookie/CSRF and expiry checks remain enforced.
Two regression cases cover both bootstrap and ticket rejection, including audio
cleanup, no automatic retry and no raw error-body disclosure. The combined Live
and security-client suite passed 39 tests. The Web build was refreshed without
interrupting the test API or restoring microphone capture automatically.

## Final acceptance and cleanup (2026-12-06)

The user reports all supplied Web tests passed, completing the saved-conversation
acceptance batch together with the earlier Android results. This includes the
listed recovery and active cross-client clear/delete checks. These are
user-reported manual results, not independently observed performance or resource
measurements. No unrelated iOS or broader roadmap acceptance is implied.

The exact temporary test CA was removed and verified absent from CurrentUser
and LocalMachine Root. Only the verified temporary localhost Web server was
stopped; the Android LAN API remained listening. Generated `web-client` and
`web-client-next` builds and the temporary public `ca.cer` copy were removed.
The test accounts/database, APKs, protected keys and original TLS PEM/key files
were retained. The ignored trust receipt records the completed cleanup.

Close the completed browser test tab. The temporary localhost site is now
intentionally offline. A future Web run requires rebuilding its generated site
and fresh explicit approval for any temporary certificate trust; trust must not
be restored automatically.

The next activity is [normal-app rollout preparation](normal-app-rollout.md),
covering Android and Web against the existing hosted backend. Local acceptance
does not itself enable that deployment or promote the test APK into the normal app.

## Integrated voice UI verification (2026-12-06)

Automated verification passed: 272 focused conversation, audio adapter, UI,
Android build-configuration, authentication, history and security-client tests.
The Web production bundle built with fixture-only public settings and a separate
capture worklet. No provider requests, deployment, certificate trust changes or
signing-key access were involved. Android/Web manual acceptance for the integrated
controls and opt-in background mode was pending at this checkpoint; use
[the focused UI checklist](unified-voice-ui-tests.txt) for current status. APK 28
subsequently included that foreground-service configuration. The reported UI,
floating-control and first-start follow-up requires APK 29; see the later
[voice UI follow-up](live-conversation.md#voice-ui-follow-up-2026-12-06).
