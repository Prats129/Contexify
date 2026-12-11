# M6 - web and iOS companion extensions

Source checkpoint: 2026-11-19, extended after the user authorized implementing the remaining iOS scheduling source together. The user requested one source bundle and a consolidated later device batch, using Windows/Android now and a borrowed iPhone later. No Mac, Xcode, Apple signing, iPhone or browser device acceptance is available in this checkpoint. Source checks cannot close those gates. Production enablement, paid builds and provider processing remain separately gated.

**User deferral, 2026-11-19:** the user currently has no Mac and requested continuing to the next milestone while arranging a Mac and iPhone. Apple compilation, Swift policy tests, signing/installable binary delivery and physical iPhone acceptance are **Deferred at user request**, not passed or waived. Resume the existing consolidated checklist using [the local Mac setup guide](#local-mac-build-and-iphone-installation) when both are available, fixing any discovered issues before closing the affected gates. Browser acceptance remains pending independently. M7 work may proceed where it does not depend on unverified Apple behavior; this does not enable production or direct sensitive actions. No paid membership, cloud build or EAS credit use is authorized by this deferral.

## Implemented companion paths

- The web Assistant now has an accessible, expandable feature guide based on the current local voice check. It distinguishes typed preview, microphone permission, installed speech playback and unsupported phone effects. Opening the guide requests no permission and executes no command. Existing authenticated, consented public-test AI planning stays unchanged.
- iPhone has a matching feature guide and optional foreground English speech bridge. Both microphone and Speech authorization follow an explicit microphone gesture and session consent. Native recognition requires `supportsOnDeviceRecognition` and sets `requiresOnDeviceRecognition`; no cloud recognizer or automatic model download is provided. Missing native code, denied permissions and unavailable local English keep typed commands usable. Thirty-second native bounds, request IDs, cleanup on background/protected-data loss/audio interruption and suppression of late callbacks protect the session. Playback uses an installed English system voice and starts only on request.
- An iOS 17+ **Create event in Apple Calendar** entry opens Apple's native event editor. The user enters the private title/time and chooses Save or Cancel there. Contexify neither reads existing events/calendars nor directly saves or caches these details, sends them to Gemini, or adds them to its account storage. Save is described as an editor report, not a verified future alert. Apple's calendar selection may sync the event through the user's Apple account; it is managed there and is not deleted by Contexify sign-out.
- An iOS 17+ Siri/App Shortcuts entry opens Assistant after local device authentication. It carries no text, starts no microphone and approves no effect. An in-memory, one-use entry expires after thirty seconds; cold/warm launch and app activation use the same consumption path. App-target metadata includes the native module's App Intents package. This is a Siri invocation, not a Contexify background wake-word listener.
- Existing Android effects remain unchanged. The reminder claim contract now distinguishes `ios_owned_schedule` from `android_owned_reminder`; only the owned-reminder scope accepts an enrolled iOS device. Volume, brightness, app-opening and Android Clock scopes still reject iOS. New Apple APIs are optional bridge discovery; old binaries continue to use text/preview and manual Calendar access. Existing reminder routes, tables and encrypted account-copy logic are reused; no new route/table, provider request, third-party dependency or Android native change is introduced.

The Calendar entry is a user-composed OS editor, not an AI-issued execution adapter. There is no model action or server permit to turn into a write: all new event details and the Save decision stay in Apple's editor. Do not wire it into the command planner or describe it as one-use server-authorized execution without a separately reviewed adapter. Existing Android planner/policy/proof/claim/receipt controls remain in force.

## Permissions, build and supported scope

For the chosen borrowed-Mac route, use [the local Mac setup and installation guide](#local-mac-build-and-iphone-installation). It keeps the current source transfer, test identity, trusted separate HTTPS backend, local signing and later acceptance gates together without EAS builds.

An iOS config plugin declares microphone/Speech purpose strings only for an explicitly enabled isolated voice build. Calendar/Shortcuts use a native build flag enabled only in the separate execution test variant. Normal production identity, backend and existing plugins are preserved; this plugin is also registered with both features disabled for production, so reusing a test Xcode project cannot retain its enabled flags or generated shortcut registration. Neither a JS flag nor an OTA supplies missing native code. The plugin writes an owned app-target Swift registration idempotently and refuses to overwrite a manually maintained file; a disabled rebuild neutralizes an earlier generated registration.

Calendar/Reminders read or full-access permission, background audio and a Siri listening service are not requested. Explicit user gestures request notification or AlarmKit authorization. Isolated scheduling builds include `NSAlarmKitUsageDescription`, Live Activity support and the owned countdown widget. Local test builds disclose local-network access for the separate test backend. A production rebuild disables the feature flags and refuses a reused native project containing the test widget; use a separate clean native project. The permission-free editor requires iOS 17+. Earlier iOS versions receive a manual Calendar alternative. Calendar results after interruption are unknown and are never retried automatically.

**Owned iOS notification reminders, AlarmKit ringing alarms and real countdown timers now have implementation source**, including the required WidgetKit target. Reminders work on the supported base iOS version; AlarmKit requires iOS 26+ and a compatible SDK/build. Unsupported versions show a manual alternative, with no substitute notification claiming to be a ringing alarm. Arbitrary third-party app/Clock control, iPhone system volume/brightness, Apple Reminders-store reads and private AI scheduling remain outside these supported M6 paths. Apple Calendar composition remains the separate user-reviewed OS editor. These platform limits do not imply unfinished implementations of the supported scheduling adapters; compilation and acceptance remain open.

Apple compilation, pod integration, extracted App Intents metadata, signing and actual OS behavior are **pending**. An iPhone alone cannot compile/sign an iOS app: arrange a Mac with Xcode and the iOS 26+ SDK for the app and widget and a reviewed Apple signing/distribution method. This checkpoint neither accepts Apple agreements nor spends EAS credits. Before distribution choose a compatible native runtime/version; OTA is not installation for these modules.

Use a separate HTTPS test backend/test account with a certificate the iPhone trusts. The Android APK's hostname-scoped test-CA setup does not automatically configure iOS trust. Do not disable TLS, use production as the test backend, or embed server/provider keys to work around setup. Test installation identity must remain `ai.contexify.app.assistantvolumetest`; production retains `ai.contexify.app`. Voice, Calendar composition and owned reminder/alarm/timer scheduling require no Gemini request. New owned scheduling and private read/cancel/account-copy operations require the updated isolated backend and signed-in device enrollment. Local network and certificate trust must be checked on iOS; Android CA wiring is not iOS trust. AI planning remains restricted to the previously approved public test corpus on supported existing flows.

## Local Mac build and iPhone installation

### What you need

- A Mac able to run Xcode with the iOS 26 SDK or newer, and an iPhone on iOS 26+ to test ringing alarms and countdown timers. Earlier supported iOS versions can test the other available features, but cannot close the full checklist.
- Xcode, its iOS platform components, compatible Node.js (22.13+ in the 22.x line is supported by this package), and CocoaPods. Open Xcode once and handle its setup and any Apple agreements yourself. Do not run commands that silently accept agreements or enroll in a paid program.
- Your own Apple signing account in Xcode. A Personal Team can support local device testing, but its provisioning restrictions and app/widget signing must be checked on the Mac. Stop at a signing/capability error rather than buying membership or changing production identifiers as a workaround.
- A data cable for the initial Mac/iPhone pairing if required by Xcode. You control pairing and installation; this gives no phone access to this assistant. Enable Developer Mode when Xcode requests it.
- The current M6 sources, including both `mobile/` and `packages/assistant-core/`. An older repository clone or the old Android APK does not contain this iPhone build. Do not copy Windows dependencies, backend state, credentials or actual `.env` files to the borrowed Mac.

Use a fresh source checkout or transfer the current tracked source to a dedicated folder on the Mac. Keep mobile/ beside packages/ so the local assistant dependency resolves. Exclude dependencies, generated native projects, backend state, secrets and real environment files.

### 1. Prepare the separate test backend on Windows

Keep the Windows PC online, turn on Windows Mobile hotspot, and connect the iPhone to that hotspot. The existing test origin is `https://192.168.137.1`; confirm that address is active before starting. Do not switch to the production API to resolve a connection failure.

From the repository root, use the existing isolated launcher when the test server needs to start. If that same test server is already running, use its known terminal to stop it before replacing it; do not terminate unrelated Python processes.

```powershell
backend\venv\Scripts\python.exe -B scripts/assistant_local_backend.py --lan-host 192.168.137.1 --account-storage
```

This uses the existing isolated practice database and separately prepared Windows-protected account-storage key. It omits live Gemini processing. If it reports missing storage-key preparation, stop and resolve that setup on Windows; do not copy production secrets or Windows-protected keys to the Mac. Retain the existing narrow hotspot firewall configuration; do not disable Windows Firewall.

The iPhone must trust the test server's TLS certificate. Android's test-CA configuration does not transfer to iOS. For this existing local origin, have the phone owner inspect and install **only the public test CA**:

```text
backend\.pytest_cache\assistant-local-android\backend-192-168-137-1\ca.pem
```

Use an owner-controlled transfer, such as AirDrop from the Mac. Never transfer `server.key.pem`, test-account files or storage keys. If a certificate format conversion is necessary, convert only this public PEM certificate to a DER `.cer`; never generate a replacement CA to get past a trust error. Check its certificate identity/fingerprint against the Windows original before trusting it. Installing a manually transferred certificate and enabling SSL trust are separate steps: Settings → General → VPN & Device Management, then Settings → General → About → Certificate Trust Settings. Full trust must be an informed choice by the borrowed phone's owner; remove this test certificate/trust after testing. Do not disable TLS checks or install unrelated profiles.

In iPhone Safari open `https://192.168.137.1/api/v1/health`. It must load without a certificate warning. This checks the test service only; do not share its diagnostic response or account credentials. Keep the PC/server/hotspot running during online app tests. The Mac needs internet to download build dependencies; it need not run the backend. If using another reviewed separate HTTPS test origin, use that same canonical origin throughout the following steps.

### 2. Prepare the build in Mac Terminal

Open a **new Terminal session** in the freshly extracted source root. Run each step in order and stop if one fails. The first two commands report the selected Xcode and available SDKs; they do not accept licenses.

```sh
xcodebuild -version
xcodebuild -showsdks
node --version
pod --version
swift test --package-path mobile/modules/assistant-device-security
cd mobile
npm ci
```

Run the five Swift policy tests before device acceptance. If the selected developer directory points at Command Line Tools rather than Xcode, choose the installed Xcode in its Settings → Locations → Command Line Tools, then retry. A Swift policy pass is separate from compiling the complete app and widget. `npm ci` uses the existing lockfile; do not update dependencies to work around a build error without reviewing the cause.

Set the following **nonsecret test-build values in that same Terminal**:

```sh
export EXPO_NO_DOTENV=1
export APP_VARIANT=assistant-volume-test
export EXPO_PUBLIC_ASSISTANT_NATIVE_TEST=false
export EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED=true
export EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED=true
export EXPO_PUBLIC_APP_ENV=production
export ASSISTANT_VOLUME_TEST_API_ORIGIN=https://192.168.137.1
export EXPO_PUBLIC_API_URL="$ASSISTANT_VOLUME_TEST_API_ORIGIN"
```

`EXPO_PUBLIC_APP_ENV=production` selects the existing fixed HTTPS transport behavior; the explicit test origin and distinct bundle identifier still select the test system. It does not authorize production testing. No Gemini key, backend key, password or certificate private key belongs in these public build variables.

Confirm the evaluated identity, origin, native flags and disabled OTA before generation. This command outputs only the reviewed fields; it fails if the configuration does not match the isolated variant:

```sh
node -e 'const c=require("./app.config.js")(); if(c.ios.bundleIdentifier!=="ai.contexify.app.assistantvolumetest" || c.updates.enabled!==false || process.env.EXPO_PUBLIC_API_URL!==process.env.ASSISTANT_VOLUME_TEST_API_ORIGIN) throw Error("Test isolation check failed"); console.log({name:c.name,bundleIdentifier:c.ios.bundleIdentifier,apiOrigin:process.env.EXPO_PUBLIC_API_URL,updatesEnabled:c.updates.enabled,platform:c.plugins.find(p=>Array.isArray(p)&&p[0]==="./plugins/with-assistant-platform")});'
```

The platform options must show `enabled: true` and `voiceEnabled: true`. Generate a fresh iOS project, preserving package versions and avoiding deletion of an existing project:

```sh
node -e 'if(require("node:fs").existsSync("ios")) throw Error("Use a fresh extracted source folder; do not overwrite an existing iOS project");'
node node_modules/expo/bin/cli prebuild --platform ios --no-clean --no-install --skip-dependency-update react,react-native
cd ios
pod install
cd ..
open ios/*.xcworkspace
```

Use `--no-clean` explicitly: this installed Expo CLI otherwise defaults to recreating native folders. Do not copy a generated test native project back into the production project. The first pod resolution creates a `Podfile.lock`; retain it with the build evidence for reproducing that native build.

### 3. Sign and install from the Mac

In the opened Xcode **workspace**, sign into your Apple account if needed, pair your unlocked iPhone and select the app scheme and that physical device. Under Signing & Capabilities select your own team with automatic signing for **both** targets:

| Target                                                       | Required test bundle identifier                  |
| ------------------------------------------------------------ | ------------------------------------------------ |
| App (`Contexify Volume Test`, name may be sanitized by Expo) | `ai.contexify.app.assistantvolumetest`           |
| `ContexifyScheduleWidget`                                    | `ai.contexify.app.assistantvolumetest.schedules` |

Do not select `ai.contexify.app`. If Xcode cannot provision these identities for your team, stop and record the signing error for review; do not edit only one identifier or install over production. Confirm that the widget is embedded in the app and has the same signing team. No App Group, shared account store or background microphone capability is required by this implementation.

After setting signing, save the project. In the **same Mac Terminal with the exports above**, still in `mobile/`, build and install:

```sh
node node_modules/expo/bin/cli run:ios --device --configuration Release --no-bundler
```

Select the paired iPhone when prompted. This uses local Xcode compilation and device installation, not EAS. The Release configuration bundles JavaScript for standalone/offline-alert testing without Metro. There is no need to export an `.ipa` for this direct Xcode installation. `npm run build:ios` is an existing **EAS production-build command**; do not use it for this workflow.

If compilation, pod integration, App Intents extraction, widget embedding, device trust or signing fails, record the first relevant error and stop. Share the concise error with credentials, account identifiers and private paths removed. Do not substitute Expo Go, an old Android APK or an OTA update for the required native binary.

### 4. Start the consolidated phone checks

1. Open **Contexify Volume Test**, verify it is separate from the production app, and sign into the isolated test account while on the PC hotspot. Allow its local-network access when requested. A successful Safari check alone does not establish app sign-in.
2. Open Assistant. Use the iPhone feature controls/forms for Calendar, reminders, ringing alarms and timers. **Leave AI planning off**; these M6 paths do not need Gemini and private details must not be submitted to it.
3. Run the consolidated M6 checklist in [this guide](#one-consolidated-acceptance-checklist), including build gates B1-B3. Record iPhone/iOS, Xcode/SDK, source snapshot, signing type, app/widget identifiers and each result. Keep earlier Android/deferred tests in their own documents.
4. After testing, cancel the test app's owned pending alerts, sign out, remove its test installation and remove the test CA/trust from the borrowed phone. Saved Calendar events are managed separately in Calendar. Remove your Apple account/signing credentials from a borrowed Mac when finished; do not delete another person's credentials.

### Official setup references

- [Expo: local app compilation](https://docs.expo.dev/guides/local-app-development/) and [local builds from generated native projects](https://docs.expo.dev/build-reference/local-builds/).
- [Apple: run an app on a device](https://help.apple.com/xcode/mac/current/en.lproj/dev5a825a1ca.html), [developer account and Personal Team limits](https://developer.apple.com/help/account/basics/about-your-developer-account/), and [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device).
- [Apple: trust a manually installed certificate](https://support.apple.com/102390).
- [Apple: AlarmKit scheduling requirements](https://developer.apple.com/documentation/alarmkit/scheduling-an-alarm-with-alarmkit).

## One consolidated acceptance checklist

Keep these results **Pending** until observed. Use synthetic events; record OS/device/build, each result and a concise error, not credentials or private recordings. Start with the compilation/setup gates before borrowing a phone for runtime checks. Fix failures in a follow-up and rerun affected cases. Do not restart closed M5 phone batches.

| ID  | Check                                                                                                                                                         | Expected evidence / status                                                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | On a Mac, install existing locked dependencies/pods and build the isolated iOS test target with a current supported Xcode SDK.                                | Swift/pod/link build succeeds; no duplicate module/intent symbols. **Pending - Mac required**                                                                                                                                                                                                                        |
| B2  | Inspect app-target metadata, Info.plist, entitlements and the signed identity before installation.                                                            | App Shortcut discovered; correct separate package/signing; voice purpose strings only when enabled; no Calendar/Reminders reads, background audio, secrets or unapproved entitlements; AlarmKit purpose disclosure and the embedded countdown widget are present only for the isolated scheduling build. **Pending** |
| B3  | Install alongside production and confirm the chosen separate HTTPS backend/account.                                                                           | Production identity/data unaffected; trusted TLS works without bypass; installed runtime matches the test bundle. **Pending**                                                                                                                                                                                        |
| W1  | Open the web Assistant guide on current Chrome/Edge, Firefox and Safari when available; try keyboard-only navigation, Escape/Close, zoom and a screen reader. | Reachable controls, announced results and readable content; no new microphone prompt just from opening the guide. **Pending**                                                                                                                                                                                        |
| W2  | Type a supported command without AI consent, then clear/close and reopen.                                                                                     | Preview only; no phone effect or chat persistence; empty fresh session. **Pending**                                                                                                                                                                                                                                  |
| W3  | Check unavailable/local-model-missing/denied/insecure-context speech and an available local English configuration.                                            | Honest text fallback; no server recognizer, remote voice or automatic language download. Available local speech still needs consent and a gesture. **Pending**                                                                                                                                                       |
| W4  | With local voice available, start capture then switch tabs/blur/close; try late results and playback cancellation.                                            | Capture/playback stops; old transcript/consent cannot return. Closed tab/PWA never promises reliable alerts. **Pending**                                                                                                                                                                                             |
| I1  | On the iPhone, inspect feature rows with a compatible test build and with missing/disabled native features.                                                   | Correct eligibility/preview/fallback; Android actions are not offered as executable. **Pending**                                                                                                                                                                                                                     |
| I2  | First microphone use: allow, deny and later revoke microphone/Speech permissions in Settings.                                                                 | Permission requests require an explicit gesture; no recording before authorization; denied path stays usable with text. System prompts may clear session consent on inactivity: reselect consent and tap again after granting, with no automatic capture. **Pending**                                                |
| I3  | With installed on-device English support, dictate a short command; Stop; use Clear/Close during start and capture; reopen.                                    | Editable bounded final text; capture stops, old results ignored, empty text/unchecked consent after reopening. Missing local support uses text without remote fallback. **Pending**                                                                                                                                  |
| I4  | During capture/playback press Home, lock/unlock, interrupt audio and unplug headphones.                                                                       | Resources released, no private playback after output removal, no restarted capture or stale result. Read-aloud occurs only after its own request. **Pending**                                                                                                                                                        |
| I5  | Open Calendar editor, enter a synthetic future event, Save, then view it in Calendar.                                                                         | Apple's Save result reported honestly; exactly the user-approved event appears. Its title/time never enter chat, Contexify SQL, model traffic or logs. **Pending**                                                                                                                                                   |
| I6  | Cancel Calendar editing; repeat with Home/lock/Close or sign-out before Save; rapidly tap Open twice.                                                         | No automatic save/replay or overlapping editors; interrupted outcomes do not claim success. Check Calendar before making a new event after uncertainty. Existing saved Calendar events remain after Contexify sign-out. **Pending**                                                                                  |
| I7  | Invoke the generated Open Assistant Shortcut/Siri entry while warm, cold, backgrounded and locked.                                                            | Local authentication enforced, Assistant opens once, no microphone/command/effect auto-start; no private text in Siri output. **Pending**                                                                                                                                                                            |
| I8  | Try an expired/repeated entry and sign-in/guest changes.                                                                                                      | No stale auto-opening/action; guest retains text preview without automatic auth or effect. **Pending**                                                                                                                                                                                                               |
| I9  | VoiceOver, large Dynamic Type, keyboard and iPad layout; inspect native Calendar Save/Cancel.                                                                 | Controls reachable and named, meaningful statuses, no clipped confirmations. **Pending**                                                                                                                                                                                                                             |
| I10 | On iOS below 17 where supported by the app, or without native flag/module.                                                                                    | Calendar/Shortcuts clearly unavailable and direct manual alternative; no crash or broad data permission request. On supported iOS below 26, owned notification reminders remain available while ringing AlarmKit alarms/timers show unsupported; a missing/disabled module never claims an effect. **Pending**       |
| A1  | At the next planned Android delivery, smoke-test opening Assistant and one existing authorized local control.                                                 | Existing Android behavior unchanged. No new APK/phone batch solely for the web guide. **Pending; source regression checks separate**                                                                                                                                                                                 |

These tests are not substitutes for B1-B3 or physical/browser evidence. Full M6/release completion remains open until applicable acceptance and platform-specific acceptance close. Earlier M2-M5 deferred tests stay in their original documents. Calendar cancellation is bound to a request ID: closing an old component must not dismiss a newer component's editor.

## Initial companion-only host verification - 2026-11-19

- **360 client regression tests passed** in the offline Node process, including 13 new platform cases, 9 build-isolation cases, existing Android settings/planning/reminder/alarm flows, voice and authentication/client regressions. Platform cases cover preview/permission distinctions, missing bridges, editor duplicate/cancel/unknown/late results, request-scoped cleanup, cold/background/stale Siri responses, component privacy cleanup and owned Swift registration/disable behavior. Build checks verify production features remain disabled and existing app identity/backend/plugins are preserved.
- Both web and mobile TypeScript checks passed with `--noEmit --incremental false`; the normal repository `git diff --check` passed.
- Real Expo autolinking resolution finds `AssistantPlatformModule`, `AssistantVoiceModule` and the existing security pod for Apple. Android resolution retains its existing voice/security modules and excludes the Apple-only companion. Discovery is not CocoaPods installation, Swift compilation, app-target metadata extraction or signing evidence.
- Evidence is ignored under `backend/.pytest_cache/m6-client-regressions.log`, `m6-platform-tests.log`, `m6-build-isolation-tests.log`, `m6-autolinking.json` and `m6-android-autolinking.json`. No live Gemini request, server/database mutation, device action, cloud build, OTA or production deployment was used. No APK/IPA was produced by this source checkpoint.

## Platform sources

- [Apple: Calendar access levels and the permission-free editor](https://developer.apple.com/documentation/technotes/tn3152-migrating-to-the-latest-calendar-access-levels).
- [Apple: on-device recognition support](https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition), [required local processing](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition).
- [Apple: App Intents packages](https://developer.apple.com/documentation/appintents/appintentspackage), [intent authentication](https://developer.apple.com/documentation/appintents/appintent/authenticationpolicy).
- [Apple: AlarmKit scheduling requirements](https://developer.apple.com/documentation/alarmkit/scheduling-an-alarm-with-alarmkit).
- [MDN: local browser speech availability](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/available_static).

## Owned iOS scheduling architecture

`AppleScheduleController` shares the existing security module's nonexportable device key and installation/account/origin binding. It obtains an owned-reminder scoped session and checks `/operations/identity` online before decrypting private state. Fresh authority is required for create/cancel/read/account-copy operations. The existing opaque commitment, immutable operation identity, exact native approval, signed authorization, atomically consumed one-use claim and signed receipt remain separate stages. iOS cannot claim an Android control or handoff. No general-purpose signer or model executor is exposed.

Native drafts validate title/control characters, real calendar dates, selected IANA zone, explicit DST gap/fold handling, a one-minute minimum, ninety-day horizon and bounded daily/weekly repetition. A timer accepts 60-86400 whole seconds and begins after approval/claim. At most 32 pending owned occurrences are supported; recurring alerts use a finite approved list of UTC instants, so phone display-zone changes do not rewrite authority. This limit and OS registration capacity may reject a longer schedule. Do not silently shorten it. Server quotas can also reject rapid tests; stop on a quota response rather than repeatedly retrying.

Notification reminders use one-shot `UNUserNotificationCenter` registrations with generic locked-screen text. AlarmKit uses fixed-date ringing alarms or its actual countdown-timer configuration. Ringing may override Focus/silent mode; permission and native approval disclose this. Timer presentation has a WidgetKit/ActivityKit extension with generic content and opaque metadata, no account, tokens, private title, app group or network port. Standard system Stop controls can end an already-approved alarm offline; stopping is not new scheduling authority. Application-generated cancel requests use the signed online flow.

The app reads back its own OS registration IDs, without treating registration as proof of delivery, ringing or hearing. Missing registrations and interrupted requests remain unknown. Before a potentially ambiguous claim, encrypted state is written as `schedule_unknown`; there is no automatic effect replay after restart, response loss, key loss, permission denial or a background interruption. Partial registrations are removed using only that request's IDs. A failed cleanup leaves uncertainty rather than declaring success. User cancellation can remove an unknown registration. Timer requested deadlines in the list are descriptive; system pause/stop changes are not inferred as verified delivery.

Private bodies and metadata use AES-GCM with a Keychain `WhenUnlockedThisDeviceOnly`, non-synchronizing key. The protected file/directory are excluded from backup. Authenticated account/origin changes, sign-out and device forgetting cancel only Contexify-owned pending/delivered notifications and AlarmKit client registrations, then erase local details. Apple's Clock/Calendar and other apps remain separate. A durable generic cleanup tombstone survives interruption, including an in-flight scheduling race. New scheduling remains blocked until cleanup is checked; missing/invalid encrypted state cannot silently adopt old registrations. Remote revocation can be observed only when the phone reconnects and checks authority; already-approved alerts can work offline.

Notification reminders reuse the existing explicit encrypted account-storage toggle, revision checks, save/list/delete APIs and draft-only recovery. Details reach the configured Contexify backend only after that opt-in, not Gemini. Restored copies never automatically schedule. AlarmKit alarms/timers are device-only in this flow; their private typed payloads are never sent as account copies. Local history is cleaned on foreground access after seven days beyond the last requested occurrence. There is no background private-data reader or rescheduling worker.

The native source policy suite is available on a Mac with `swift test --package-path mobile/modules/assistant-device-security`. It tests real Swift date/zone/DST/capacity/title/strict-protocol behavior using fixed synthetic dates. It has **not run on this Windows host** and is part of B1. `#if canImport(AlarmKit)` / runtime iOS checks and weak framework linkage protect older supported iOS versions. The app/widget require the current SDK for compilation. The plugin creates and embeds the widget idempotently and inherits the app's signing team/version; it never selects a real team, accepts an agreement or spends cloud-build credits.

## Additional cases in the same later phone batch

All of these are **Pending**, along with B1-B3 and the existing web/voice/Calendar/Siri cases above. Run Swift policy/build/signature checks before the borrowed-phone window; then test the supported features together. The native source and automated client/API tests do not mark these cases passed.

| ID  | Check                                                                                                                                             | Expected evidence                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| N1  | Deny, allow and later revoke notification permission.                                                                                             | Typed/private UI remains usable; no silent prompt during feature discovery; denied creation has no registration.                                                         |
| N2  | Create one notification reminder, inspect native time/zone/label, approve, refresh and wait; repeat offline/locked.                               | One generic OS alert; private details only after foreground/authenticated read; registration is not presented as heard/delivered proof.                                  |
| N3  | Cancel native approval, press Home/lock before approving, close/reopen, rapidly tap Create.                                                       | No unapproved effect, stale private draft or duplicate; native and JS serialize operations.                                                                              |
| N4  | Daily/weekly end dates, invalid date, DST gap/repeated hour, ninety-day/minute bounds and 32-occurrence capacity.                                 | Exact bounded list, explicit fold choice, honest rejection; no hidden range adjustment or infinite repetition. Swift cases run first.                                    |
| N5  | Reboot after an approved occurrence, unlock and read back; change the display zone without changing actual time.                                  | Remaining approved UTC instants retained without replaying earlier occurrences. Record actual OS alert behavior.                                                         |
| N6  | Sign out, change account/origin, forget this device, or reconnect after server revocation.                                                        | Owned alerts/details cleared, including lock/in-flight races; unrelated Clock/Calendar preserved; no automatic restore on re-enrollment. Inspect actual OS cancellation. |
| N7  | Enable encrypted notification-reminder copies, save/list, load as a draft, delete a copy, turn storage Off; test stale revision/denied storage.   | Consent and exact native approval respected; no automatic schedule/upload; local vs account deletion clearly distinguished.                                              |
| N8  | Interrupt before/after claim, lose a server receipt or OS acknowledgement, simulate partial registration, corrupt/lose the local key.             | Unknown state and request-ID cleanup, no duplicate/retry; cleanup tombstone blocks new schedules until checked. No private logs/plaintext backup.                        |
| K1  | On iOS 26+, deny/allow/revoke AlarmKit; on earlier iOS check fallback.                                                                            | Permission-free discovery; unsupported/denied ringing stays unavailable. Notification reminders remain a distinct supported feature.                                     |
| K2  | Create a near-future ringing alarm and bounded repeated alarm, inspect native approval, approve and check actual ringing.                         | Generic lock-screen label, correct requested times, no extra/unapproved alarm; bounded recurrence ends.                                                                  |
| K3  | Start a short timer, inspect countdown on Lock Screen/Dynamic Island/StandBy, stop from system controls while offline.                            | Correct AlarmKit countdown/alert, widget metadata has no private label or credentials; Stop does not create/repeat an alarm.                                             |
| K4  | Cancel an alarm/timer, Cancel/Home/lock before approval, tap twice, interrupt claim/registration/receipt.                                         | Correct selected-target cancellation or truthful unknown; no automatic repeat, duplicate or background approval.                                                         |
| K5  | Sign out/revoke/reconnect/forget while a timer is counting or registration is in flight; restart/reinstall/restore.                               | Owned cancellation and persistent cleanup guard, no silent schedule restoration; other apps' alarms remain intact.                                                       |
| K6  | Clock/zone changes, Focus/silent mode, system pause/stop, denied Live Activities, device restart before first unlock, capacity and accessibility. | Record real OS behavior and truthful status; no claim of guaranteed alert/delivery from host tests.                                                                      |

The remaining work for these supported M6 paths is Apple compilation, signing, integration/device/browser acceptance and fixes found there. Production enablement and prior M2-M5 deferred verification remain separate gates. No extra implementation deferral is being substituted for the requested iOS scheduling source.

## Extended scheduling source verification - 2026-11-19

This supersedes the initial companion-only counts above. **368 client tests passed**, including the eight new iOS scheduling contract/client/UI/widget-project cases and all existing assistant/authentication client regressions. The widget test uses the real Xcode project library in memory: app-extension embedding, target/source membership, signing/version inheritance, repeated-prebuild idempotence and refusal of production reuse are exercised without generating a binary. The UI harness now evaluates components and strict validators in the same JavaScript realm, matching React rather than introducing artificial cross-realm object failures.

**153 affected backend tests passed** in isolated processes: 43 notification-reminder/account-copy cases across Android/iOS and SQLite/loopback Turso, 26 volume, 30 brightness, 16 app-opening, 16 Android alarm-handoff and 22 operation/recovery cases. iOS tests additionally reject all Android effect scopes. Both client TypeScript checks, changed Python Ruff/ty checks, API contract generation verification and the normal diff check passed. Apple autolinking still resolves all three expected CocoaPods modules after adding the offline Swift policy test package. No new dependency, database migration or production deployment was needed.

Swift/UIKit/AlarmKit compilation, the five Swift policy tests, CocoaPods/signing, app-target intent metadata extraction, widget installation and all real-device/browser cases remain **Pending**, with no fabricated pass. Runtime support checks require both a nonempty AlarmKit disclosure and, for timers, the actual embedded widget executable with its matching test bundle identity; an OTA/metadata hint alone cannot enable a countdown. Account-copy upload rechecks the current storage mode/revision after approval, while the backend independently rejects stale or revoked consent. Existing OS registrations, including paused timers, are retained in the journal until cancellation or the stated retention cleanup, rather than being dropped because their original requested deadline passed.

Current evidence is ignored under `backend/.pytest_cache/m6-client-regressions.log`, `m6-ios-client-tests.log`, `m6-ios-reminder-backend-tests.log`, `m6-regression-test_assistant_*.py.log` and `m6-autolinking.json`. These are source/host checks, not an APK/IPA delivery or phone result. No live Gemini request, cloud build/credit, OTA, backend restart, private user-data inspection or phone access was used.

The cleanup tombstone is an atomic, backup-excluded control file, separate from the Complete-protected encrypted private body; it is retained when an old scheduling operation is still in flight. Required-reason privacy manifests for app-container file metadata, app-scoped defaults and monotonic in-app deadlines are bundled with the two relevant native pods. Both plist files parse and their pod resource wiring was checked. These declarations follow [Apple required-reason API guidance](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api); final merged app privacy/signing inspection remains B2. They do not replace the separate production privacy/data-disclosure review.
