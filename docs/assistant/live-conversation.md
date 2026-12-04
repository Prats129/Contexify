# Live conversation: Android first, then Web

Approved scope: natural, interruptible voice conversation with active-session context,
plus the existing secure device-action path. This is additive: local commands,
public-corpus planning, reminders, communications and hands-free wake keep their
existing permissions and execution boundaries. No agent framework or second
classifier/planning model is added to the conversation path.

## Data flow and boundaries

1. A signed-in user opens **Assistant → Live conversation** and separately consents
   to sending non-sensitive live microphone audio to Gemini.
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
4. Gemini keeps the conversation context for the current connection. Contexify
   keeps at most 12 bounded display turns in memory, and stores **no audio,
   transcripts or conversation messages** in chat, RAG, SQL, files or telemetry.
   SQL stores only access/ticket/lease metadata. Provider data handling is separate:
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

- Foreground conversation only. Stop, close, sign-out/account/host change, hiding
  the browser tab, phone lock/backgrounding, audio interruption or disconnection
  end the session and clear its context. There is no automatic reconnect, context
  resumption, restart, fallback provider or fallback model. Start again explicitly.
- Android stops the local hands-free recorder before claiming the duplex
  microphone; it does not automatically re-enable local wake afterward. Existing
  command sessions are cleared before entering live voice. Leaving for another app
  (including an approved app-launch action) ends this foreground conversation.
- A session lasts at most 10 minutes or the remaining parent-session lifetime.
  Starting a fresh session does not preserve context. This bounded connection is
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
Build it with `VITE_API_BASE_URL=https://192.168.137.1`,
`VITE_ASSISTANT_VOICE_ENABLED=true` and an empty `VITE_GOOGLE_CLIENT_ID`, using
Vite's `--outDir` for that directory; do not replace the production `frontend/dist`.
The output is ignored build data, not a new production deployment. Start with:

```powershell
backend/venv/Scripts/python.exe -B scripts/assistant_local_backend.py --lan-host 192.168.137.1 --live-conversation --confirm-free-tier --web-client
```

Keep the PC hotspot active, then open `https://192.168.137.1/` in the PC browser.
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

Supported signed-in Android/Web builds open Assistant with two choices: **Talk
naturally** and **Commands and tools**. Setup, local dictation and wake controls
stay in the command view. Android's one-time device setup remains available on
the choice screen because the current Live device session requires enrollment.
Opening either screen never grants microphone or cloud consent. Returning home
clears the command session; leaving Live stops it through the existing controller.
Hands-free command imports still route to the existing executor without an extra
selection. Builds without Live retain direct typed preview. There are no new
dependencies, provider paths or approval policies in this UI slice.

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
certificate trust remains removed. The focused phone/Web visual UI checks are
still pending; these automated results do not mark them passed.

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
