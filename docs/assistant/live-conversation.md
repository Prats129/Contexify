# Live conversation: Android first, then Web

> This file retains dated implementation and test records. See [current capabilities and verification](current-capabilities.md) for the platform matrix and current status.

Approved scope: natural, interruptible voice conversation with active-session context,
plus the existing secure device-action path. This is additive: local commands,
public-corpus planning, reminders, communications and hands-free wake keep their
existing permissions and execution boundaries. No agent framework or second
classifier/planning model is added to the conversation path.

## Data flow and boundaries

1. A signed-in user chooses **Talk** in the existing chat and separately consents
   to sending non-sensitive live microphone audio, selected history and public
   searches to Gemini. Explicitly remembered choices are scoped to that account,
   backend and chat; the first Talk tap still requests any missing consent.
2. The existing assistant device/cookie session creates a one-use, 30-second
   connection ticket over HTTPS. The ticket is sent in the first WSS message,
   never a URL, log, persistent client store or model prompt. Browser origins are
   checked separately from HTTP CORS and CSRF. Device binding/parent sign-in are
   inherited from the existing security session.
3. Android uses `react-native-audio-api` **1.0.2** for simultaneous capture/playback;
   Web uses `getUserMedia`, an AudioWorklet and Web Audio. Input is mono PCM16 LE
   at 16 kHz; output is mono PCM16 LE at 24 kHz. The FastAPI relay uses the existing
   Python `google-genai` SDK and the pinned `gemini-4-live` model. Server VAD handles
   turns and interruptions; the client flushes queued playback on interruption.
4. Gemini keeps context for the current connection. The signed-in chat's **Talk**
   entry now optionally binds Live to that owned chat with separate history
   consent. Transcripts, public search references and permitted action outcome
   summaries then use the existing account SQL history; recordings are never
   stored. The legacy unbound entry remains ephemeral, with no transcript history.
   See [persistent conversations](persistent-conversations.md) for the new path.
   Provider data handling is separate:
   free-tier content may be used for product improvement, so this evaluation is
   explicitly for **non-sensitive conversation**, not private or confidential data.
5. A schema-validated device-action proposal reaches the existing native v2 plan
   coordinator. It still requires exact Android approval, permits, replay checks,
   the existing journal and result validation. Conversation does not grant execution
   authority. Microphone transmission pauses during approval. Only the actual
   native outcome is returned; model narration is never proof of success.

Live tools expose the existing typed volume, app-brightness and reviewed app-launch
capabilities. Relative or ambiguous values require clarification; no inferred local
reading is fabricated. Reminder/alarm/contact/message details continue through the
existing private tool screens. Web conversation has no device-execution tool.
Do not replace those screens with model-generated private content.

## Lifetime, capacity and failures

- Live is owned by the signed-in app, independently of the chat controls. Minimize,
  reading another chat and ordinary browser blur/visibility changes keep the same
  connection. Android background/locked-screen conversation requires a separate
  explicit opt-in, runtime microphone/notification permission and the existing
  audio library's microphone foreground service. It must begin with a visible app.
  Without that opt-in, backgrounding stops voice. A start still connecting is
  cancelled if Android leaves the foreground.
- Stop, sign-out/account/host change, Android task dismissal/service termination,
  browser pagehide/freeze, audio interruption, quota/expiry or transport failure end
  the connection. There is no automatic reconnect or microphone restart. Mobile
  browsers and OEM power managers can suspend capture despite application policy.
  Saved messages remain; an explicit later start loads bounded saved context.
- Ordinary Android Talk stops local hands-free/wake capture before claiming duplex
  audio and does not automatically restart wake. The explicitly enabled Android
  wake-to-Live mode instead uses the existing shared microphone service; see
  [wake-live-integration.md](wake-live-integration.md). An action proposed in the background pauses capture
  and waits for foreground review within its original expiry; the native executor
  still requires an unlocked foreground activity. Notification Unmute cannot
  override approval's capture pause. End closes capture/playback and the service.
- Android automatic voice uses one-time local consent and separate conversation-only
  access, bounded by the account login rather than the old 15-minute management
  session. Local wake restores on app opening and resumes the last voice chat.
  Stop persists Off; End returns to wake. Device-action permissions are unchanged.
  See [wake-live-integration.md](wake-live-integration.md) for APK 34 verification.
- A session lasts at most 10 minutes or the remaining parent-session lifetime.
  A fresh connection restores only the selected chat's bounded saved context;
  unbound sessions remain ephemeral. This bounded connection is
  not a daily free-use allowance. Available free service is determined by the
  project's actual Gemini quota/capacity, including usage by other project features.
- SQL admission permits one conversation per account and two globally across
  workers; a crashed worker's lease expires within 30 seconds. Start requests are rate limited. Input packets,
  input rate, total input duration, socket deadlines, display context and audio
  queues are bounded. Playback queue overflow stops rather than accumulating
  increasing latency. Authority is checked every two seconds and again at actions.
- Interruption/cancellation is not rollback of an OS action. Late replies are
  discarded, action IDs are one-use, and uncertain outcomes never retry.
- ₹0 operation depends on the operator keeping **paid billing disabled** in the
  selected Gemini project. The confirmation flag is an acknowledgement, not an
  independent billing verification API. On quota or provider failure the session
  stops. Adding a card, paid upgrades and paid fallbacks are not authorized.

## Configuration and local setup

Server defaults are off. The existing client voice-build flags must also be on
(`EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED` / `VITE_ASSISTANT_VOICE_ENABLED`). Ordinary
chat and command-planning settings are unchanged.
For a separately configured backend, enable security plus:

```dotenv
ASSISTANT_CONVERSATION_ENABLED=true
ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED=true
```

The master `GEMINI_API_KEY` stays on the backend. Never put it in Expo/Vite variables.
Verify the project's free-tier/disabled-paid-billing status before enabling the
acknowledgement. Existing assistant HTTPS/browser-origin settings remain required.
The deployment proxy must support WSS upgrades and a streaming lifetime of up to
10 minutes. Set the ASGI server's WebSocket maximum frame size to 16384 bytes and
queue to 4; the PC launcher sets these Uvicorn options explicitly.

For the existing isolated PC backend, stop its old terminal with Ctrl+C, then run:

```powershell
backend/venv/Scripts/python.exe -B scripts/assistant_local_backend.py --lan-host 192.168.137.1 --live-conversation --confirm-free-tier
```

Add the existing `--live-planner --flash-lite-evaluation` and/or `--account-storage`
only when those separate test features are needed. This does not reset accounts,
change firewall rules or use production data. `--pilot` reuses a running backend
without changing its feature options; it cannot turn an older process into a live
conversation backend. The phone still needs the PC hotspot for this local address.

Android needs a **new native binary**, not Expo Go or an OTA update to APK 23.
The inspected test artifact is code **24**, named
`Contexify-Live-Voice-Test-1.4.3-24.apk`, in the ignored
`backend/.pytest_cache/assistant-local-android/` directory. Install it over the
existing Contexify Volume Test app; do not uninstall or replace the production app.
Regenerate the isolated Android native project once after adding the dependency
(`expo prebuild --platform android --no-install`, with the existing test build
environment), then use the existing bounded local build/inspection scripts.
No EAS cloud build is needed. Production native/OTA runtime compatibility must be
reviewed before production distribution; this work does not publish an update.

For Web, serve the Vite build over a trusted HTTPS origin that is explicitly in
the assistant's origin allowlist. Browser microphone permission and a Start gesture
are required. The worklet is bundled by Vite; no RN audio/WASM package is loaded
in the browser. HTTP/WS proxies must preserve the reviewed origin boundary.

### Existing PC test site

The isolated launcher can serve a dedicated Web build from
`backend/.pytest_cache/assistant-local-android/web-client` with `--web-client`.
Build it with `VITE_API_BASE_URL=https://localhost`,
`VITE_ASSISTANT_VOICE_ENABLED=true` and an empty `VITE_GOOGLE_CLIENT_ID`, using
Vite's `--outDir` for that directory; do not replace the production `frontend/dist`.
The output is ignored build data, not a new production deployment. Start with:

```powershell
backend/venv/Scripts/python.exe -B scripts/assistant_local_backend.py --lan-host 192.168.137.1 --web-loopback --live-conversation --confirm-free-tier --web-client
```

Open `https://localhost/` in the PC browser; no phone or hotspot is needed.
`--web-loopback` binds only `127.0.0.1:443` and reuses the existing prepared
`--lan-host` certificate/accounts without requiring that LAN address to be active.
It requires `--web-client` and cannot be combined with LAN pilot checks.
Use only the synthetic test account. Optional planner/account-storage switches
retain their existing meaning. API routes precede the static mount, unknown APIs
stay 404 and files outside the dedicated Web directory are not served.

The browser must trust the existing test certificate before using microphone/WSS.
The prepared public `backend-192-168-137-1/ca.cer` is the DER encoding of the same
existing test `ca.pem`. **Installing it in the Windows current-user Root store
requires explicit user approval.** Do not bypass certificate verification or
silently modify machine/user trust. Only import that reviewed public certificate;
no private key is needed. Remove its exact certificate-store thumbprint after
testing if trust is no longer wanted. The original setup retains no CA signing
key; serving the Web build does not generate or replace certificates.

Temporary trust receipt (2026-12-04, cleanup completed): the user explicitly
approved adding the existing test CA to **CurrentUser Root only**, and required
its removal when testing ends. Import identity was checked against SHA-256
`279A576117B5FF128686D7CF6B868F69854DD2CD5D7A7EDE243852F02F09E81C`.
Cleanup verified: `Cert:\CurrentUser\Root\BB2FEE9466CC03B25DECD3D639EFDE5971C2E309`
is absent after exact-fingerprint-checked removal with Windows `certutil -user
-delstore`. The temporary HTTPS server was stopped, both disposable Web build
directories and the extra public DER certificate copy were removed. Other
certificates, the phone's test-account data and original TLS files were retained.
No machine-wide certificate store was changed. Repeating Web testing requires
rebuilding the files and fresh approval to trust the test certificate. The user
should close the test tab and reset any remembered microphone permission in browser
site settings; that browser setting has not been independently verified.

## Assistant entry UI follow-up

For current navigation, see the [Assistant guide](current-capabilities.md).
In the 2026-12-07 cleanup, **Talk** in chat became the Live conversation
entry. Android's former Assistant menu was **Device tools**,
with private reminders, alarms, communications, one-time setup, support checks
and action recovery. **Local commands** retained the offline preview,
optional public planning and foreground wake controls. Returning to Device tools
cleared local command text and session consent. Background hands-free command
imports opened Local commands directly and used the existing executor and
exact action approvals. The Android wake-to-Live integration reuses the same
saved-chat Live pipeline; see [wake-live-integration.md](wake-live-integration.md)
for separate consent, bounded authorization and device acceptance status.

Web retains **Command preview** as a local, read-only fallback; its duplicate
conversation launcher and nested Live session were removed. The chat Talk flow,
saved history, search, consent and action approval policies are unchanged.
**Local wake performance** and its isolated measurement service/native API were
removed. Hands-free wake, its models and open-source notices remain.

Cleanup verification on 2026-12-07: 257 focused client/UI/security tests passed,
as did both client TypeScript checks, the isolated Web production build and
all 12 wake-module native unit tests (including native compilation). No provider
requests, new dependencies, certificate trust changes or APK assembly were used.
The disposable Web output was removed. Phone/browser acceptance of this changed
navigation remains separate; APK 31 predates the cleanup. Focused manual checks
are in `unified-voice-ui-tests.txt`.

Cleanup delivery: internal **APK 32**, `Contexify-Unified-Voice-Test-1.4.8-32.apk`,
`1.4.8-assistant-test32`, **102,812,087 bytes**, was built and inspected on
2026-12-07. All four native unit-test tasks and Android assembly passed. Inspection
verified the version/package, exact source snapshot, embedded cleanup navigation,
retained wake/notices, permissions, signature, test TLS and absence of the configured
Gemini key. Its signer also matches APK 31, allowing an update without uninstalling.
The existing pinned HTTPS test backend was checked online without a model request.
SHA-256: `237267a7a68906bf33c5da44cb1aa32333e3f1ed1bca31caca8ff739698449f3`.
Source proof: `8e82b673e149dbabffa68d8353890d5d5fc775b90ee116016fc3f1efe8c09446` across
845 inputs. No cloud build, phone access, Windows certificate trust change or
production deployment occurred. Manual acceptance remains pending.

Historical code-25 entry UI verification follows; its two-choice screen has
since been replaced by the navigation above.

The compatible Android artifact is code 25,
`Contexify-Assistant-UI-Test-1.4.3-25.apk`; APK 24 remains the earlier voice acceptance
artifact. On 2026-12-04 APK 25 assembly, native test tasks and package/source/TLS
inspection passed. SHA-256:
`82bdeb2f42c011e36ccf981f952d13d608da19ad6ef2fc7d97c1794615ad952a`.
Both client type checks passed, as did 61 targeted client tests and a further
compatibility batch (34 tests, including the six entry-UI cases already counted
in the targeted batch). The Web bundle compiled with both choices and a separate
capture worklet; its temporary output was removed after verification. No new
dependencies, cloud build or provider request was used. Temporary Windows
certificate trust remains removed. The user subsequently confirmed the three
requested entry-screen checks on the installed test app. Separate Web visual
acceptance is not inferred from that report.

## Live web search (existing search service)

Approved 2026-12-04 after native Google Search setup was rejected by the current
test project with a quota/billing error while ordinary Live setup worked. This
uses a custom `search_web` function, not Google's paid/native grounding tool.
No provider, model, paid fallback, crawler or dependency was added.

- Updated Android/Web screens explicitly disclose public-query sharing with
  Google News, Bing and DuckDuckGo. Consent covers live audio and public searches.
  The first authenticated socket message adds `web_search: true`; only a literal
  true enables the function and new source events. Old ticket-only clients retain
  their previous tool set and receive no search events. A new client rejects an
  older backend before opening its microphone. The REST ticket protocol is unchanged.
- The same Live model chooses stable-knowledge answers or a read-only search using
  active-session context. The search function blocks its answer until evidence
  returns, while the relay continues receiving audio and interruptions. Existing
  Android device tools, exact approvals and receipt handling remain separate.
- `ConversationSearch` reuses `WebSearchService` directly, not the persistent text
  chat orchestrator or a second answer-generating model. A query is bounded to 256
  characters; responses contain up to four excerpts of 1,200 characters. These are
  **search excerpts, not full-page retrieval or proof of freshness**. Instructions
  prefer primary sources, disclose missing/conflicting evidence and treat all
  source content as untrusted, never action authority.
- Duplicate successful queries reuse session-local evidence for 60 seconds.
  At most eight fresh searches per session, six per minute per account and twelve
  per minute globally are admitted. Failures/limits return a tool result instead
  of a fabricated answer or an automatic retry. No shared/persistent search cache,
  source index, query/transcript telemetry or new storage table is added.
- Only one search worker per relay runs at a time. The existing bounded blocking
  helper drains started HTTP work on cancellation; the search service retains its
  15-second deadline, fixed endpoints, response-size limits and disabled redirects.
  Interrupted/closed sessions cannot publish a late result or execute an action.
  The PC test egress guard adds only the three fixed search hosts on public TLS
  addresses when Live startup is explicitly enabled; offline/planner-only rules
  remain unchanged. Result URLs are not fetched by the server.
- Both clients keep the last three search summaries in memory, label links by
  their actual search query, validate destinations and render titles as text.
  Opening a source is an explicit user action; Android stops Live before leaving,
  and Web retains its existing blur/tab cleanup. Stop clears sources with turns.

Local verification: 95 relevant client tests, 72 isolated backend/contract/launcher
tests (20 provider-evaluation cases run separately to preserve their no-settings
import assertion), and both client TypeScript checks passed. The first bounded
public Live check accepted the real custom-search/device schemas, answered a
knowledge question without search, fetched four excerpts for a freshness question,
and produced only a cancelled device proposal. A follow-up check after selecting
blocking search accepted setup and ordinary audio, then suffered provider transport
closure 1006 during the freshness turn. This does **not** establish completed spoken
search answers or phone/browser acceptance by itself. No personal audio/text or
device executor was used in those probes. Subsequently, on 2026-12-04, the user
reported all six supplied Android search checks passed, including spoken search
answers/sources, follow-up context, cancelled volume approval, Stop cleanup and
source opening. This closes the user-reported Android batch, not independent
measurement or Web acceptance. Details remain in `live-conversation-tests.txt`.

The compatible test artifact is code 26,
`Contexify-Live-Search-Test-1.4.3-26.apk`. Local assembly and native test tasks passed;
inspection verified identity, signer, permissions, embedded source/bundle and pinned
test TLS. SHA-256:
`afa34b84873352d840b635925f368d57a694da9703cdac1e66e7723482099d97`.
The isolated PC backend was restarted with its existing approved Live/planner and
account-storage options; pinned HTTPS health passed without a model request.
The isolated Web build passed; inspection found the search UI/consent strings and
separate audio worklet. Its generated output was removed. No Web site was served,
and the prior Windows test-CA trust entry remains absent from both certificate roots.
Android manual search acceptance is user-reported passed; Web search acceptance
remains pending. APK 25 cannot display search sources.
Paid billing remains disabled; the existing free-tier acknowledgement is not an
independent billing check, and search-provider availability is not guaranteed.

## Web browser verification checkpoint

On 2026-12-04, seven isolated **Chrome 158.0.8127.89** integration checks passed
against the real Web conversation component, shared controller and separately
bundled AudioWorklet. The browser used its synthetic media device, a separate
temporary profile, loopback-only serving and synthetic socket responses. It
accessed no real microphone, test account, device executor or model provider.

The checks verified consent-before-capture, actual media-track/PCM worklet flow,
ordinary transcript/playback without search, escaped source titles and protected
links, same-session follow-up display, recoverable search failure, Stop with late
result rejection, and actual tab-change media/consent cleanup. These are seven
grouped automated assertions, not seven additional manual test requests. They do
not establish real Gemini speech quality or independent latency measurements.
The one-off harness/profile/generated harness bundle were removed; only summary
evidence remains in the ignored local state as `live-web-browser-result.json`.
No application fix or dependency was needed.

A separate actual Web build was prepared in the launcher's fixed `web-client`
directory with the reviewed test API origin, voice enabled and Google sign-in
disabled. The isolated API was restarted with its existing approved options plus
`--web-client`; page/API checks passed using pinned TLS without changing Windows
trust. The user then explicitly deferred live Web testing and certificate approval
until they are ready. No CurrentUser or machine trust entry was added. The
temporary Web server, generated site and isolated browser profile/harness were
removed, retaining only verification summaries and the existing phone accounts,
APKs, protected keys and original TLS files. The hotspot address was inactive at
cleanup, so no replacement test API was started. Resume by rebuilding the isolated
Web site and starting the reviewed test backend; request fresh explicit temporary
certificate approval before live browser testing, then remove that exact trust
entry after testing. Manual Web search acceptance remains deferred, independently
of the passed Android batch. Do not repeat the unchanged automated checks or ask
the user to test until they resume this work.

**2026-12-05 resumed setup:** the user explicitly approved resuming Web testing
and the previously described temporary certificate trust. The isolated Web build
was recreated and the reviewed CA identity was verified before import. The exact
`BB2FEE9466CC03B25DECD3D639EFDE5971C2E309` certificate was installed in
**CurrentUser Root only**; it was never installed in LocalMachine Root. Temporary
trust was scoped to this resumed test and required verified removal afterwards.
The ignored `web-trust-receipt-2026-12-05.json` records only public identity/scope.
The Web setup now uses `--web-loopback` and `https://localhost/`, with no hotspot
or phone required. The existing certificate covers localhost; no new CA was
installed. The page returned HTTP 200 and the isolated API reported online using
normal Windows TLS verification. Six launcher tests, Ruff and ty passed.

**2026-12-05 acceptance and cleanup:** the user reports all supplied Web checks
completed successfully: ordinary knowledge, current-information search with
sources, contextual follow-up, voice interruption, Stop cleanup and tab-change
cleanup without automatic restart. This is user-reported acceptance, not an
independent measurement of latency or extended reliability. After the PC reboot,
the launcher was restarted and its page/API verified; a fresh sign-in was needed
before the next Live session, as required by the existing authentication policy.
At the user's request, the exact temporary CA was removed and verified absent
from both CurrentUser Root and LocalMachine Root. The reviewed localhost test
server was stopped and its generated `web-client` output removed. The ignored
receipt records cleanup; existing test accounts, APKs, protected keys and original
TLS files remain intact. Close the test tab and clear remembered microphone
permission in browser site settings if desired; that browser setting was not
verified remotely. Future trusted Web testing requires fresh explicit approval.

## Dependency evidence

- [RN compatibility](https://docs.swmansion.com/react-native-audio-api/docs/other/compatibility/):
  the 1.0 line lists React Native 0.88 support; this is upstream evidence, not proof
  of an exact-project native build or S25 audio behavior.
- [Full duplex guide](https://docs.swmansion.com/react-native-audio-api/docs/guides/building-a-full-duplex-voice-ai-assistant/):
  recording/playback, voice communication routing and interruption handling.
- [Optional native libraries](https://docs.swmansion.com/react-native-audio-api/docs/other/prebuilt-libraries-support/):
  FFmpeg and optional Opus/Ogg/Vorbis static libraries are disabled for this PCM path.
  The package/plugin pins both options; no codec binaries are needed or downloaded.
- npm 1.0.2 integrity is pinned in `mobile/package-lock.json`; install scripts were
  disabled. Upstream tag `1.0.2` resolves to
  `6e38d7e2be6e2680c12adfa8208c38f42a34ff43`. Bundled audio-library notices preserve
  versioned upstream MIT/third-party text and copyright/license blocks from the
  installed native sources. Existing Sherpa notices are retained.
- Exact-project integration aligns only RNAA's legacy AGP dependency to Expo's
  existing host plugin. Windows builds use a short CMake staging path. Explicit
  CMake job pools enforce the local compiler limit because Gradle starts Ninja
  directly; the environment variable alone did not limit its jobs. Optional
  codec libraries stay disabled. Oboe 1.9.3 supplies Android device I/O; its
  versioned Apache license is also bundled. Android live voice requires API 31+;
  RNAA's iOS autolinking stays off for this Android-first phase.
- The pinned Python SDK 2.22 filters event-loop connection options from
  `async_client_args`. A scoped per-client transport adjustment enables 250 ms
  Happy Eyeballs address racing; it does not alter global DNS, Windows settings,
  certificate checks, the reviewed Google host or the selected model. An offline
  test exercises the installed SDK setup path and verifies TLS remains required.
  Recheck this compatibility adjustment when upgrading `google-genai`.
- [Live API](https://aistudio.google.com/docs/live-api),
  [tools](https://aistudio.google.com/docs/live-api/tools),
  [pricing](https://aistudio.google.com/docs/pricing),
  [unpaid-service terms](https://aistudio.google.com/docs/terms#data-use-unpaid).

## Verification and completion boundary

Verified on 2026-12-03: the protected free-tier test project accepted Live setup.
A bounded public synthetic command also produced a proposal that passed the final
strict catalog-generated tool binding. No microphone recording or personal content
was sent, and no native executor was connected or device action performed. Tool
functions use flat per-capability schemas generated from the existing contracts;
the provider cannot choose native capability/version tags in its arguments. This
proves model/tool access, **not** conversational quality or phone audio behavior.

Verified locally on 2026-12-03:

- 149 client tests passed, including the real Android Live screen's action handoff,
  expiry-unit conversion and native cancellation wiring.
- 47 isolated backend tests and 11 API-contract tests passed. Ruff, ty and both
  client TypeScript checks passed. Generated contracts retain existing formatting.
- Android APK assembly and all four native module test tasks passed: 68 native
  tests, no failures or skips. The inspector verified test identity, signature,
  permissions, execution gate, embedded bundle, source snapshot and pinned test TLS.
  The APK contains the arm64 duplex audio library and its bundled notices.
- APK SHA-256:
  `cfeee5fe105186825782288a34ba17a800b339406861602aa593625cf6ad8b17`.
- The isolated Vite build passed and emitted the capture worklet as a separate
  script. Its bundle-size advisory remains; this is not a browser audio test.
- The isolated PC backend was restarted with Live enabled, retaining its existing
  planner/account-storage test options. Pinned HTTPS health and the WSS route
  passed; an invalid synthetic ticket was rejected without contacting Gemini.
- Follow-up review bounded final WebSocket error/close writes to three seconds.
  A reproduced stalled-peer regression now passes; all 13 Live backend tests,
  Ruff and Python type checks passed after this backend-only fix. APK 24 remains compatible.

Verified on 2026-12-04: authenticated setup through the running PC backend initially
timed out before audio capture. A transport-only check found a stalled Google IPv6
route while IPv4 TLS succeeded. After the scoped address-racing fix, the same
authenticated local HTTPS/WSS path received Live `ready` in 4.1 seconds. No audio,
conversation text or device executor was used. All 14 Live backend tests, Ruff
and Python type checks passed. Sanitized failure diagnostics retain only stage,
exception class and status, never exception messages, tickets or provider URLs.
That probe confirms backend startup only. Subsequent S25 results reported by the
user on 2026-12-04 confirmed spoken conversation, context-aware follow-ups,
interruption, volume cancellation, app opening, Stop cleanup, lock/unlock cleanup,
clarification and disconnection without automatic restart. The exact observations
are recorded in `live-conversation-tests.txt`; unreported checklist details are
not automatically marked passed.

Offline tests cover ticket consent/ownership/replay, expiry, bounded streaming,
proposals without execution, invalid effects, cleanup, duplex frame flow,
interruption, late replies, queue limits and cancellation. See
`live-conversation-tests.txt` for the new device and browser acceptance batch.
On 2026-12-04 the user also reported the shared voice conditions passing in the PC
browser and explicitly confirmed tab-switch microphone cleanup. A Web volume
request correctly received a response explaining that system control was unavailable.
**These reported checks do not establish measured echo/latency targets or a pass
for unreported individual checks such as denied microphone permission.** The earlier
three deferred hands-free checks and iOS work
remain separate; this feature does not mark them passed or reopen completed M8 work.

## Voice UI follow-up (2026-12-06)

Android and Web use a compact icon control row with a central voice indicator.
Mute, End, Keyboard and Minimize remain separately accessible; consent reset is
in Voice options. The first-use summary keeps Google's free-tier data use,
saved transcripts, public search and non-sensitive scope visible. Provider and
background details are expandable. These changes do not broaden provider scope.

On Android, a permission popup while idle no longer cancels the pending start.
Startup waits for the permission activity to return to the foreground, and the
audio adapter waits for PCM callbacks before publishing Listening. End/unmount
cancels that wait; no automatic retry or second recorder is introduced.

The newly approved optional floating return button uses the existing AssistantVoice
module and Android's SYSTEM_ALERT_WINDOW permission. This is a specific exception
to the earlier no-overlay manifest policy, only in Live-enabled builds. Broad
storage remains blocked, as does overlay access in the offline verification build. The local APK preparation helper applies the same Live flag to both Android
source manifests, preventing an older cached removal directive from undoing it.
The user enables it through Android's display-over-other-apps settings; denial
leaves background voice and notification controls usable. It needs neither the
default-assistant role nor accessibility access, and adds no service/dependency.
The bubble has no transcript or approval controls, appears only for a live,
background-enabled session outside the app, hides while locked, and is removed
on End, consent reset, sign-out, task/activity destruction or module cleanup.
A direct tap returns to the same conversation; it never executes an action. The native return uses a direct activity launch from the visible overlay, following
[Android background-launch rules](https://developer.android.com/guide/components/activities/secure-bal),
rather than granting additional PendingIntent background-launch privileges.

APK 28 does not contain these native changes. Use the subsequent inspected APK
and the four follow-up cases in [the focused checklist](unified-voice-ui-tests.txt).
Device acceptance of these fixes remains pending.

Follow-up verification: the focused client checks, both client TypeScript checks,
16 offline artifact checks, four Android native test tasks and a fixture-only Web
production bundle passed. The final local APK 29 compiled successfully and passed
identity, signing, permission, execution-gate, embedded-bundle, source-snapshot and
pinned-TLS inspection. The permission regression test covers repeated preparation
with Live enabled and disabled; broad storage remains blocked. No new dependencies,
provider requests, cloud builds, deployment, certificate trust changes or phone
access were used. APK SHA-256:
`d8ed4ff13fd26595fe01677cfda86038287ccaea3e311e3cbf9431f50811093b`.
The four S25 follow-up acceptance cases remain pending.

## Cold playback and menu follow-up (2026-12-06)

APK 29 phone feedback separated a remaining playback problem from microphone
startup: the user confirmed that assistant text replies appear during the first
silent conversation, while restarting voice restores audible playback.

The Android adapter now warms capture, verifies the selected built-in speaker
(with a bounded, cancellable startup wait), explicitly awaits AudioContext.resume,
and starts the playback queue before forwarding microphone PCM. It does not
change system volume, create a warm-up conversation or retry a failed session.
Previously, queue.start relied on an implicit driver start whose asynchronous
failure was not awaited. The library recommends explicit playback resumption and
verification of the selected route: [full-duplex audio guidance](https://docs.swmansion.com/react-native-audio-api/docs/next/guides/building-a-full-duplex-voice-ai-assistant/).
This corrects verified startup weaknesses; actual S25 cold-start audibility still
requires the focused phone check below.

Voice options is hidden when it has no actions. Available menu actions now show
visible text beside the shield/external-link icons. The compact bottom control
row is preserved. Reset closes the menu so an empty options panel cannot remain.
No new dependency, native module or permission is added in this follow-up.

56 focused audio/session/UI tests and both client TypeScript checks passed.
Phone acceptance remains pending; use the APK 30 section of the focused checklist.

APK 30 build handoff: the interrupted incremental build was resumed using cached
native outputs. The final build and APK inspection passed, including version,
signature, permissions, execution gate, embedded bundle, pinned TLS and current
source snapshot. APK SHA-256:
`23d8070e03b50380172a52fc017582709781c47a49d2e4bec9a7f4b6b1870418`.
No implementation was duplicated, no dependency was added, and no cloud build,
phone access, deployment or Windows certificate trust change was used.
The user subsequently confirmed that all three APK 30 playback/menu cases work.

## Search timeout follow-up (2026-12-07)

The reported unavailable search was reproduced with a public NASA query: the
first Requests adapter exhausted the shared 15-second budget (about 17 seconds
observed), leaving no time for Bing or DuckDuckGo. Bing returned usable results
when tested separately. No missing client search flag was found.

The shared search service now uses the existing HTTPX async transport inside its
bounded worker, with a four-second complete-attempt timeout so fallback retains
time. HTTPX/AnyIO races IPv4/IPv6 connection attempts instead of waiting on each
address sequentially ([AnyIO connection behavior](https://anyio.readthedocs.io/en/latest/api.html#anyio.connect_tcp),
[HTTPX async streaming](https://www.python-httpx.org/async/)). Clients, streams and
timers close on success, timeout and failure. TLS verification, blocked redirects,
body limits, fixed endpoints, source filtering and search rate limits are retained.
No dependency or client/API change is needed. The Live instructions distinguish a
temporary search failure from having no real-time search capability.

Verification: 9 search tests, 23 isolated conversation tests and 20 evaluation
boundary tests passed. Public search returned four usable sources in about four
seconds, including through the bounded worker under the test network guard.
The isolated Android test API was restarted and its pinned HTTPS check passed.
The user subsequently confirmed that the search issue is fixed on Android.

## Consolidated review (2026-12-07)

Reviewed the combined staged changes across the shared session, both clients,
Android overlay/service configuration, search transport and artifact safeguards.
No unrelated production changes or new dependencies were identified. Existing
action approval and account/chat boundaries are retained. Test build scripts
remain necessary to package and inspect this separate test application.

275 client/configuration checks and 68 backend/artifact checks passed (343 total),
along with both client TypeScript checks, parsing 98 backend Python files and a
fixture-configured Web production build. Real Chromium with synthetic microphone input and synthetic server
responses exercised the actual Web controls and browser audio adapter: cold
capture/playback, projected transcripts, source expansion, minimize/expand,
mute/unmute, labelled options, save/End cleanup, remembered startup, consent reset
and narrow-screen overflow. No browser exceptions were observed. These checks
used a temporary browser profile and localhost; Windows certificate trust was
not changed and no account or model request was used.

These are synthetic browser checks, not manual Live-provider, audible-speaker or
browser/OS background acceptance. That final Web check remains pending in the
[focused checklist](unified-voice-ui-tests.txt); Android user-confirmed results
are recorded separately.

## Activity updates and pending confirmation (2026-12-07)

Saved voice rows can intentionally contain action/search metadata without spoken
text. Android and Web now present these as Assistant activity without an empty
speech bubble or a misleading Voice transcript label. Adjacent identical action
outcomes are grouped with an explicit action count; the latest update per action
ID wins. Different outcomes/evidence remain separate, and stored history is not
rewritten or removed.

The Android minimized in-app control and floating return button display a generic
confirmation-required badge while the existing session is awaiting action review.
The badge follows the approval phase and clears when that request ends or voice
is stopped. A tap only expands/returns to the conversation; it never approves an
action. Lock-screen hiding, consent, permission checks and expiry remain intact.
The native overlay adds an optional trailing approval flag (the installed Expo
bridge accepts trailing nullable arguments), so older two-argument JS callers
remain valid on the updated binary. The floating badge requires a new native
APK; the installed APK 30 cannot gain it through a JS-only change.

Verification: 64 focused message/session/audio/UI checks, both client TypeScript
checks and the isolated Web production build passed. The final UI checks also
exercise End while a badge is pending. Android compilation and all four native
unit-test tasks passed, reusing cached outputs where unchanged. No APK was
assembled in this check. Manual phone acceptance remains separate
in the [focused checklist](unified-voice-ui-tests.txt). No dependency, permission,
service, backend contract or supported device action was added.

APK 31 handoff: after the user reported unchanged phone behavior, the latest
previously supplied APK (30) was inspected directly. Its bundle contained neither
Assistant activity nor the confirmation indicator, and its DEX lacked the native
badge label. The earlier compile/test-only run had not assembled an APK.

The local APK 31 build and full inspection passed with explicit bundle/native
badge markers, source snapshot, signing, permission, execution and pinned-TLS
checks. Its signer was separately verified equal to APK 30, allowing an update
without uninstalling the test app. The existing Android test API is online.
APK: `Contexify-Unified-Voice-Test-1.4.7-31.apk`; SHA-256:
`dea11c94ad7f9e346d13fe59be6d8747b05fb7f9699a2d9871fc0cb467a9d8db`.
Manual phone acceptance remains pending after installing this artifact. A badge
tap returns to the owning chat for normal approval; approval intentionally waits
for foreground review rather than appearing unsolicited over another app.

Final review removed an unreachable Web approval badge and its forced-state test:
the browser has no device-action approval flow. Shared message rendering remains
covered on both clients. Mobile/native inputs are unchanged by this cleanup, so
APK 31 remains the matching Android artifact.
