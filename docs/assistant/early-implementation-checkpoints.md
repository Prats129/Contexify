# Early Assistant implementation checkpoints

These records describe the November 2026 security, simulation, foreground-voice, and Android-readiness milestones. They retain their original test scope and remaining gates. See the [Assistant guide](current-capabilities.md) for the current feature batches and device test status.

## M0 baseline and initial decisions

On 2026-11-16, at source baseline `4f2ac1f`, the user authorized local implementation of the [merged roadmap](merged-implementation-plan.md) one stage at a time. Engineering owned implementation and automated verification. The user retained provider-account, budget and phone acceptance decisions. Independent release reviews remained open.

- **First action (D1/D5).** Start with a single validated Android media-volume change. Preserve the native confirmation and one-use execution flow. Clarify ambiguity and reject unsupported, negated or partial compound commands. Relative effects and resumable multi-step operations belonged to later milestones. The [24 synthetic cases](../../tests/fixtures/assistant-planner-evaluation.json) defined expected decisions.
- **Provider and data (D4/D8/D9/D14).** Initial development selected Gemini free tier, a paid budget of INR 0 per month and fabricated public test commands only. Live activation required separate approval and verification of account eligibility. There was no paid fallback, billing upgrade or private cloud processing approval. The adapter was expected to disable SDK tool execution and automatic retries, allow at most one eligible schema repair within its original deadline, and stop on quota or provider unavailability.
- **Compatibility (D2/D11).** Keep the v1 simulation contract separate from real execution. Preserve device/account/install/origin binding, separate volume and brightness scopes, native confirmation, one-use claims, verified readback and unknown outcomes without automatic replay. The baseline ledger used assistant database migrations through v4. Model output carried proposal data only.

The baseline passed 116 isolated backend cases, 111 JavaScript cases, both TypeScript checks, generated API-contract verification and validation of all 24 synthetic fixtures. It included no native build, device acceptance or live model requests. Earlier [Android phone checks](android-acceptance.md) remained deferred at this checkpoint.

On 2026-11-17, after initial Gemini 3.6 Flash failures, the user authorized the opt-in public evaluation to use Gemini 3.5 Flash-Lite with medium reasoning and a shared cap of 30 requests per day. The INR 0 paid budget, public-only data scope and native authorization gates still applied. The [evaluation record](live-public-evaluation.md) contains the cases and transient failure.

## Phase 1A security foundation

Authorized by the user on 2026-11-12: "so let's start phase 1A". Starting HEAD: `413ed7477584af8a8798957003f59e338c20831f`; clean worktree. This authorizes local Phase 1A implementation and tests, not deployment or later execution capabilities.

### Scope and batches

1. Secure native credential storage with controlled legacy migration; enforce release HTTPS/server origin before network or credential access.
2. Additive versioned security schema, fresh-auth enrollment, device proof-of-possession, bounded scoped sessions and revocation. Isolate browser assistant authority behind HttpOnly cookies plus exact Origin and CSRF checks. Keep existing chat bearer compatibility.
3. Native nonexportable signing key module and client enrollment/session helpers. No action executor, voice capture or private task persistence in this phase.
4. Redacted security diagnostics, strict assistant validation, response headers, encryption/key-management decisions and privacy inventory.
5. Isolated authorization/replay/concurrency/restore/migration tests, both client type checks and existing regression checks. Native compile/device/store verification must be reported separately.

### Status

- Backend security enrollment, exact-origin HTTPS/CSRF/cookie boundary, strict schemas, one-use device proofs, scoped management sessions, revocation and versioned additive migration implemented. Security flag defaults to disabled. See [implementation details](phase-1a-security.md).
- Native credentials moved to SecureStore with serialized migration/failure handling. Release API selection ignores development overrides and requires the configured HTTPS origin. Native Kotlin/Swift P-256 key module and explicit client bootstrap hooks added. App runtime version is now 1.2.0; no binary or update was built/published.
- Both TypeScript checks, generated contract checks, 16 new backend security tests, 10 configuration tests, 147 existing client tests, 10 new security/storage client tests, 29 scroll tests and 4 keyboard tests pass in isolated/static environments. Android and Apple autolinking resolve the new module and SecureStore; no native compile/device result is claimed.
- Initial full backend run: 435 tests, one history-ordering failure and two legacy-upgrade errors. The migration errors were fixed by including the new timestamp in fresh auth-table creation. The existing history-window fixture assumed insertion order despite tied wall-clock timestamps; made that fixture's timestamps deterministic without changing production history behavior. All four affected SQLite/Turso cases pass on targeted rerun. **Full rerun: 435 tests passed in 336.980 seconds (exit 0)**. The new assistant suite separately passes after final Origin/ownership hardening.
- Source implementation and isolated/static verification are complete. **Phase 1A production-readiness remains open** for actual native builds, physical-device key/storage/reinstall checks, deployed cookie/TLS/redirect topology and operational restore/revocation procedures. No deployment or later execution phase is enabled. Resume from these release gates and git diff; do not contact configured services, read user data or run application startup/migrations against configured data by default.
- Region/provider/retention decisions remain release gates; no external processor or infrastructure is being provisioned.

### Follow-up scope, security and efficiency review

The user requested a review for unnecessary changes, security and efficiency after the implementation. The Phase 1A scope and staged diff were rechecked. No unrelated product-feature changes were identified; the only new runtime package is Expo SecureStore, and the backend crypto library was already hash-locked.

Two concrete improvements were made: browser/native bootstrap and private responses now reject a changed parent login, including account changes while response bodies arrive; expired-row cleanup is bounded to 100 rows per table per bootstrap, with expired rows excluded from quotas and account indexes supporting those lookups. The indexes extend the unreleased migration version 1; no deployed database migration was edited or run. Browser account identity uses an in-memory SHA-256 fingerprint, not another persisted credential.

Follow-up verification: **17 assistant backend tests and 14 security/storage client tests passed**, along with both TypeScript checks, generated contracts and diff whitespace checks. The earlier full 435-case backend run remains earlier evidence; it was not rerun for these isolated assistant-only refinements. Native compilation/device checks and deployment/restore gates remain open; this is not a zero-vulnerability or benchmark certification. Additional review changes remain unstaged beside the user's existing staged Phase 1A changes.

## Phase 2 shared core and simulation

The user deferred physical-device testing, then authorized moving to the next step. Phase 2 starts from clean HEAD `6ea0a6ce4bc9a3aa0ce9ddcb22c8c40a5022524c`. This authorizes local shared-core, registry, policy and simulated-execution development; it does not close Phase 1A's native/operational gates or authorize deployment/real device effects.

### Work batches

1. Strict capability/proposal contracts and a pure shared TypeScript package; deterministic local planning plus a bounded injected planner interface. No cloud provider is enabled.
2. Additive versioned task/action/permit/event ledger and separate simulation-scoped sessions; ownership, policy versioning, signatures, exact argument binding, expiry, idempotency, atomic one-use claims, cancellation and unknown outcomes.
3. Native validation/confirmation skeleton and client orchestration with simulated adapters only. No voice, contacts, messages, calls, alarms or OS settings effects.
4. Isolated Python/TypeScript protocol, adversarial, replay/concurrency and SQLite/Turso tests; contract/type/package checks and durable documentation.

### Current status (2026-11-13)

- Shared core, compiled catalog, strict generated contracts, versioned ledger migration, narrow simulation sessions, signed authorization/one-use claims/receipts and native simulation confirmation source are implemented. See [scope, protocol and release gates](phase-2-implementation.md).
- Existing Phase 1A source and approved architecture were rechecked. Device management remains `security:manage`; new simulation tokens have only `assistant:simulate`. Neither scope authenticates ordinary chat. Existing chat contracts retain their original declarations and formatting.
- Both flags default to false. No real device executor, provider integration, voice/UI activation, private-text persistence or new OS permission is added. The only dependency additions are the same local, dependency-free package in both clients.
- Native API additions require the coordinated app/package runtime bump to 1.3.0. No native/app binary build, EAS operation, upload, OTA, deployment or configured-data migration was performed. A Vite library smoke check bundled only the shared core in memory with `write:false`.
- Source and offline verification are complete for this batch. Phase 2's native exit gate and Phase 1A's physical/operational gates remain open; do not enable the feature or proceed to real effects on the strength of these tests.

### Original implementation verification evidence

| Check                                                          | Result          | What it establishes                                                                                                                                                                              |
| -------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `backend/tests/test_assistant_core.py`                         | 29 passed       | Fourteen protocol cases each on disposable SQLite and loopback Turso HTTP, plus v1-to-v2 upgrade/rollback/repeat/restore preservation                                                            |
| `backend/tests/test_assistant_security.py`                     | 17 passed       | Enrollment, ownership, management scopes, CSRF/origins, revocation, quota and additive migration regressions                                                                                     |
| `backend/tests/test_auth_security.py`                          | 435 passed      | Existing backend auth/chat/ownership/storage and SQL-adapter regression harness; synthetic providers and disposable data                                                                         |
| `backend/tests/test_configuration.py`                          | 10 passed       | Opt-in flags, origin/config validation; simulation cannot run without security                                                                                                                   |
| `backend/tests/test_api_contracts.py`                          | 11 passed       | Client compatibility, discriminated-union generation, shared contract check/generation, read-only checking and parser failure handling                                                           |
| `node tests/assistant_core.test.cjs`                           | 28 passed       | Whole-command parser, untrusted inputs, runtime schema, local policy, fake provider budgets, exact confirmation, lost acknowledgements, no retries, timeouts, truthful outcomes and fixed routes |
| `node tests/assistant_security_clients.test.cjs`               | 14 passed       | Existing mocked secure-storage and account/origin-change regressions                                                                                                                             |
| Generator `--check`                                            | Passed          | Both clients and shared contracts match current schemas                                                                                                                                          |
| Frontend and mobile TypeScript, `--noEmit --incremental false` | Both passed     | Both clients import/type-check the local core                                                                                                                                                    |
| Metro configuration + local package resolution                 | Passed          | Shared folder watched; both package links resolve to the intended source                                                                                                                         |
| Vite `build` library smoke, `write:false`, `configFile:false`  | Passed          | Shared TypeScript core bundles to ESM in memory; no application output or deployment                                                                                                             |
| Python AST parse                                               | 63 files passed | Backend Python plus generator/new protocol test syntax                                                                                                                                           |
| `git diff --check`                                             | Passed          | No whitespace errors in tracked changes                                                                                                                                                          |

Total: **544 automated tests passed**, plus the separate contract/type/syntax/package checks above. This is not proof of secure hardware, native compilation, production SQL/network behavior, physical UI or OS execution.

Review corrections: preserved existing chat declarations instead of generator formatting churn; removed the duplicate multiline `ChatMode` declaration found by contract regression tests; updated generator fixtures for the third contract target and `oneOf` support; rejected boolean versions consistently; bound receipt outcomes/claims; added transactional authority rechecks, bounded fake-executor timeouts, indexed allocation/cleanup and v1 upgrade preservation tests. No unrelated feature edits were included.

### Focused review (2026-11-13)

The user requested a check for unnecessary changes, optimization and engineering standards. Reviewed all 40 changed paths against HEAD and preserved the existing staging; review fixes are left unstaged. The shared core, generated contracts, separate scope/ledger, local package links and coordinated native runtime bump are necessary for the authorized phase. No unrelated feature, new external dependency or deployment was added.

- Removed repeated task/action SQL reads while preserving transactional revision checks. A disposable SQLite trace compared the staged service with the reviewed service: the same task-status response used **5 SELECT statements instead of 7**, including authorization reads. SQLite and Turso protocol regressions pass.
- Rechecked the entire device authority snapshot inside write transactions, including installation, public key and platform. SQL inserts explicitly name columns to avoid column-order coupling.
- Aligned runtime validation with the strict server contract: null dependencies, missing array entries, invalid runtime platforms and non-string planner inputs are rejected. Synthetic regression cases exercise these boundaries without enabling any provider.
- Removed a duplicate native confirmation guard and added bounded pending-dialog cancellation plus approval cleanup on background/teardown/key deletion. Settlement guards prevent repeated promise resolution. These are source-level native fixes; no native compiler/device result is claimed.
- Simulation tests now restore the flag after each case rather than leak it into subsequent tests. Both release flags remain off by default.

Review verification: **112 tests passed** across protocol/migration (31), shared core (29), security bootstrap (17), security clients (14), API contracts (11) and configuration (10). Both client TypeScript projects, generated contract verification, Python syntax checks and staged/unstaged whitespace checks passed. The earlier 435-test full auth/security result above is historical evidence from the implementation batch and was not rerun for these isolated assistant-only fixes.

### Remaining gates

1. Compile/autolink the changed Android/iOS modules in compatible 1.3.0 binaries; confirm the shared package is included in each build context. No native compiler was available in the current shell.
2. Use synthetic device accounts to test exact native-policy conformance, native dialog approval/cancel/dismiss, lock/background/account changes, process death and key/backup restoration. The user postponed physical-device testing; it has not been performed here.
3. Resolve Phase 1A operational/privacy/key and restore gates before enablement. Cloud processing, private arguments, voice, real executors and public rollout require their documented later approvals/evidence.

## Phase 3 foreground voice and command preview

The next-step instruction authorizes foreground voice and editable command-preview source work from clean commit `4d4b86d`. Phase 1A/2 native compilation, physical-device and operational gates remain open. No deployment, provider processing, real action executor or wake/background listening is authorized.

### Scope

- Add a separate, visible Assistant preview in web and mobile, with editable text/transcript, explicit review and supported-command examples. Nothing is submitted to chat, the assistant ledger or a provider.
- Add shared bounded voice-session state with explicit microphone consent, transcript correction, cancellation, stale-callback protection and memory-only state cleared on background/close/account change.
- Android-first native on-device recognition and local-voice playback; restricted browser adapter accepting only explicit local processing. Unsupported devices/browsers/iOS retain text input. iOS native extensions remain Phase 5.
- Native/browser voice controls remain disabled by default until build/device privacy gates pass. No silent network fallback, audio file recording, transcript logging, cloud integration or automatic command execution.
- Verify with synthetic adapters, unit/regression/type/contract checks. Physical microphone, interruption, privacy and latency tests remain separate release gates.

### Implemented source

- Web: **Assistant preview** in the sidebar (including its collapsed icon). Mobile: header **Conversation options** (three dots) → **Assistant preview**. The preview is separate from chat, uses existing themes and clears its session when the account changes. Native modals keep existing chat-header and keyboard geometry intact.
- Text commands become bounded, typed, ordered review steps. Editing invalidates the previous preview. There is no Execute button, provider call, ledger submission or OS action. Platform-only prototypes are labeled as unavailable for execution in a browser/unsupported platform. Own-app opening is still only a proposed catalog entry.
- Shared session controller: explicit microphone consent, visible starting/listening/processing states, editable final transcript, optional reading of reviewed public labels, 30-second capture/playback cap, five-second Stop deadline, three-second availability deadline and stale-callback rejection. Clearing purges text, preview, interim words and consent. Recognition never starts automatically from a transcript, TTS, restore or background event.
- Browser: `SpeechRecognition.available({langs:["en-US"],processLocally:true})` must report `available`; the instance must expose and accept `processLocally=true`. No legacy `webkitSpeechRecognition`, server-backed mode or language-pack installation is used. Speech synthesis chooses an installed English `localService` voice explicitly. Unsupported/insecure/nonforeground contexts preserve typing. [MDN local recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/available_static), [local speech voices](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService).
- Android: separate `AssistantVoice` Expo module; recognition uses `createOnDeviceSpeechRecognizer` on API 31+ only. It requires a resumed unlocked activity and just-in-time microphone permission, with audio-focus, pause/destroy, request-ID and timeout guards. Engine buffers are discarded; no recorder/file/network API is used. TTS rejects network-required or not-installed voices before selecting one. [Android recognition API](https://developer.android.com/reference/android/speech/SpeechRecognizer), [voice installation/network metadata](https://developer.android.com/reference/android/speech/tts/TextToSpeech.Engine#KEY_FEATURE_NOT_INSTALLED).
- Speech and Stop/cancel events carry request IDs, so stale native callbacks cannot overwrite text or cancel a newer operation. Android activity-resume checks support React Native modal windows; focus loss/audio interruption behavior still needs hardware verification. Permission dialogs may interrupt and cancel a request; returning to the app never automatically resumes capture.
- iOS and mobile web retain text preview. iOS native speech remains the later extension phase; no new iOS speech permissions or framework is introduced in this batch.
- `VITE_ASSISTANT_VOICE_ENABLED` and `EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED` are opt-in and default to false when absent. Neither was enabled here. The preview also requires signed-in UI state before exposing voice; OS permission and native lifetime checks remain independent, and only Phase 2 server/native authorization could grant a future action. All server assistant flags remain unchanged/off.
- Native changes bump app/package/lockfile root versions to **1.4.0**, matching the existing app-version runtime policy. No new third-party dependency, app binary, OTA, deployment or configured backend/data access was introduced.

### Verification

| Check                                            | Result / boundary                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node tests/assistant_voice.test.cjs`            | 27 passed: controller consent/cancellation/deadlines, browser local-only/fallback rules, mixed-final handling, native bridge request ownership/registration cleanup, missing-bridge fallback and stale Stop rejection                                                                                                                                                                                                           |
| Synthetic English corpus                         | 24 text cases inside the voice suite: supported phrases, sentence punctuation, multiple steps, negations, quoted/retrieved instructions, unsafe ranges and ambiguous commands. This is not an acoustic accuracy benchmark. Word-number commands such as “fifty percent” require editing to digits.                                                                                                                              |
| `node tests/assistant_core.test.cjs`             | 29 passed after extracting the common offline TypeScript test loader                                                                                                                                                                                                                                                                                                                                                            |
| `node tests/assistant_security_clients.test.cjs` | 14 passed                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `node tests/auth_clients.test.cjs`               | 147 passed; the existing extracted-handler fixture still logs caught title-sync `sessions is not defined` and deliberate obsolete-history errors. These are not new Assistant preview failures or proof of full app/browser correctness.                                                                                                                                                                                        |
| Keyboard/history regression files                | 4 keyboard + 29 history-scroll tests passed                                                                                                                                                                                                                                                                                                                                                                                     |
| Frontend/mobile TypeScript                       | Both passed with no emit/incremental cache                                                                                                                                                                                                                                                                                                                                                                                      |
| Vite application bundle                          | Passed with the real project config/plugins, in memory with `write:false`/`emptyOutDir:false`. Default config bundling hit native-plugin/Windows spawn limits; loading the unchanged config through Node type stripping allowed the same application build to complete. No app output was overwritten.                                                                                                                          |
| Isolated real-browser UI                         | Edge headless, fresh temporary profile, data-only page, all network URLs blocked: real component typing/review, negation rejection, voice off, focus-loss purge, close/reopen purge, React development StrictMode, desktop 1280×900 and narrow 360×740 passed. This does not test authenticated app navigation, microphone capture or native UI. Screenshots were inspected locally; no real profile/account/provider was used. |
| Expo Android autolinking                         | Search discovers `assistant-voice` and `assistant-device-security`; metadata discovery is not native compilation                                                                                                                                                                                                                                                                                                                |
| Metro + API contract verification                | Shared core watch path and generated wire contracts verified                                                                                                                                                                                                                                                                                                                                                                    |

**250 Node tests passed** across the six files above, plus 24 English transcript cases within one test, type/package/build checks and the isolated browser checks. No backend implementation/API/schema changed, so the earlier full Python suite was not rerun for this client/native-source batch.

### Check it manually now

Run the website/mobile development workflow already used by the project. Open **Assistant preview** at the entry points above; type `set volume to 50% then open Spotify` and choose **Review command**. Expect two readable steps and the explicit preview-only message. Edit the draft to invalidate the preview, try `don't open Spotify` for clarification, then close/reopen and confirm the draft is empty. Text preview works without enabling server assistant flags or voice flags, enrolling a device, or calling a model.

Voice controls are intentionally absent by default. Do not enable them for public release or claim on-device speech works merely from these tests. A 1.4.0-compatible Android development/release binary is required for the new module; an older binary/Expo Go keeps text functionality. No build/install was attempted here; Java/Gradle/Kotlin tools and a generated Android project were not available in the current shell.

### Remaining release gates

1. Compile the 1.4.0 Android binary and verify merged permission/query declarations, Expo module registration and supported OEM/OS/English recognition/voice availability. iOS still needs no native voice adapter in this phase.
2. With synthetic spoken examples and networking observed/disabled, verify microphone grant/deny/revoke, permission-dialog interruptions, local engine/model behavior, actual transcript quality and latency, audio focus/call/headphone interruptions, screen lock, background, process death and TTS feedback suppression. Confirm no Contexify/provider audio/transcript persistence or unexpected fallback/network processing before internal voice enablement.
3. Visually check the mobile modal with the software keyboard, screen readers, safe areas, orientation and both themes on devices. The isolated browser test does not verify native layout.
4. Close outstanding Phase 1A/2 native/operational/privacy gates before enabling server execution support. Real actions, reminders, voice-triggered authorization, cloud STT/planning, public rollout and wake listening remain later/gated work.

Source implementation and offline/browser-preview verification for this batch are complete. Native compilation/device/voice exit evidence remains pending; Phase 3 is not production-certified.

## Phase 4A Android control readiness

2026-11-13. The user's next-step instruction authorizes further local source development while retaining Phase 3 for a combined push. This first Phase 4 batch implements read-only capability prerequisites. It does not complete the Phase 4 Android MVP or enable real device actions. Deferred native-security/device tests remain open.

### Implemented boundary

- Signed-in Android users can choose **Check Android support** inside Assistant preview. The explanatory text says what is inspected and that the check cannot enable actions. Opening the preview alone does not inspect installed packages.
- The existing Android device-security module exposes only `deviceControlReadiness` for this batch. It reports a fixed versioned shape with `execution_enabled: false`; it does not create/sign keys, enroll a device, authorize a task, consume a permit or dispatch an OS action.
- Foreground/unlocked checks run before inspecting media-volume support or launch candidates. React Native modal windows are handled through the host activity's resumed lifecycle. Locked/background reports contain no package-support details. These lifecycle properties still require hardware verification.
- Media support checks the fixed-volume policy and a usable media-stream maximum. App brightness reports only whether an app window exists. Neither hint proves that an adjustment will succeed or changes the current setting.
- Launch checks use four fixed packages: Spotify, Google Clock, AOSP Clock and Samsung Clock. Only their launch intents are inspected. A different Clock app is reported as **no reviewed launcher found**, rather than incorrectly claiming there is no Clock installed. No arbitrary package, URL, intent extra or application enumeration is accepted.
- The TypeScript service rejects unknown/missing fields, accessors, unsupported versions/platforms, inconsistent locked reports and any report claiming execution is enabled. It returns a copy, bounds waiting to three seconds, removes listeners/timers and hides platform exception details. Abort on background, account change or unmount prevents stale display. Reports remain in modal memory, with no network/storage port.
- Older binaries without the method and non-Android clients retain text previews. Both preview UIs now say device control is unavailable on that surface instead of implying the mobile app already executes commands. No third-party dependency or backend/API/schema change is required.
- This source is part of the still-unbuilt **1.4.0** native batch. No second version bump is needed before that combined binary exists. Native changes require a compatible binary; an OTA cannot add this method or its manifest declarations.

Platform references: [fixed-volume policy](<https://developer.android.com/reference/android/media/AudioManager#isVolumeFixed()>), [window brightness scope](https://developer.android.com/reference/android/view/WindowManager.LayoutParams#screenBrightness), [narrow package visibility](https://developer.android.com/training/package-visibility/declaring), [package launch lookup](<https://developer.android.com/reference/android/content/pm/PackageManager#getLaunchIntentForPackage(java.lang.String)>). A readiness hint is advisory and must be rechecked by any future executor.

### Verification

- `node tests/assistant_device_readiness.test.cjs`: 9 passing offline service/bridge cases, including malformed reports, no getters, fixed volume, unavailable catalog handlers, old/missing bridges, non-Android/pre-aborted lookup prevention, cancellation and timeout. Native ports are synthetic; this does not exercise Android APIs.
- Shared-core, voice and security-client regressions: 30 + 28 + 14 passing tests.
- Frontend and mobile TypeScript checks pass with no emit or incremental cache.
- Manifest XML parsing confirms exactly four package entries matching the native catalog, with no permission or application/service declarations added. Both staged and unstaged diffs pass whitespace checks.
- Native compilation and physical-device acceptance have not been performed. The shell has no available Java/Gradle/Kotlin/ADB toolchain. No build, install, push, configured backend, database, provider or environment change was performed.

Subsequent verification update: the user authorized an internal Android build. Native compilation and static APK inspection now pass; [the build artifact, S25 checklist and remaining device/security gates](android-native-verification.md) supersede the earlier no-build state above. Phone acceptance is still pending.

### Device acceptance and next implementation boundary

After building a compatible Android binary with synthetic accounts, open Assistant preview, choose **Check Android support**, and verify expected support/missing-handler messages. Check older-binary fallback, guest visibility, lock/background, close/reopen, account switching and a slow/erroring platform call. Confirm with settings and task switching that volume, brightness and foreground app never change. Inspect the merged manifest for only the four package queries and verify no report is persisted/uploaded. Autolinking metadata or mocked tests alone do not close these gates.

Next is the separately gated trusted execution path: exact native transaction confirmation, a real execution scope distinct from simulation, atomic one-use authorization, durable native replay protection, immutable argument binding and observed result states. Implement and validate the bounded media-volume capability first, then app-window brightness and reviewed app launch. A discovered launcher supports only a future handoff claim, not proof of successful opening. Reminders additionally need encrypted private metadata, owned-object lifecycle and scheduling/notification permission handling; they are not implemented by this batch. Physical/security gates must close before real controls are enabled. Web remains a restricted preview/settings surface.
