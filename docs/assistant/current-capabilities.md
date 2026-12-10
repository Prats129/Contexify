# Assistant capabilities and verification

This guide describes the Assistant code and local test scope as reviewed on 2026-12-10. Build flags, backend settings, device state, and installed apps determine which controls are available. The separate Android test app provides the device-control and wake test surface. Normal app rollout remains deferred.

## Voice and history

- **Android and supported Web browsers:** Talk provides opt-in Gemini Live audio with support for interrupting a response. Android Talk requires Android 12 or later and a compatible native build. A signed-in user can continue the same chat by text or voice. The backend can save transcripts, source links, and action metadata. Contexify does not save raw Live recordings. Gemini receives live audio and selected chat context. Use non-sensitive content with this opt-in setup.
- **Web limits:** Live requires a secure browser context, microphone access, and a compatible backend. Android wake and native device execution are outside the browser path.
- **Android wake:** Compatible builds use Sherpa-ONNX for opt-in on-device detection of **Hello world**. Live wake and private wake are separate modes. Background and locked behavior follows the selected mode and device lifecycle. Device actions may require returning to the unlocked app. For private wake, command capture requires an unlocked phone.
- **Apple scope:** The repository includes iOS companion source for selected system handoffs. Mac compilation, signing, and iPhone device acceptance for these Assistant features remain deferred.

See [Live voice](live-conversation.md), [shared history](persistent-conversations.md), and [wake integration](wake-live-integration.md) for implementation records. For hosted configuration, see the [rollout guide](normal-app-rollout.md).

## Android device controls

| Area    | Implemented behavior                                                                                                                                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 | Open supported apps, adjust media volume or Contexify window brightness, toggle the torch, open Wi-Fi and Bluetooth settings, and hand a timer to Android Clock. Change Wi-Fi or Bluetooth in Android settings.                                                                                                                       |
| Phase 2 | Prepare Calendar drafts, open Google Maps searches or directions, open supported Spotify links, and send play, pause, next, and previous commands to Android's selected player. Calendar and app-screen shortcuts are available from Local commands. Calendar requires Save in the editor. A playback handoff confirms dispatch only. |
| Phase 3 | Prepare private call, SMS, and WhatsApp drafts from Local commands, the on-device microphone opened via Talk, or private wake mode. Choose the recipient locally, review the exact request, and use Call or Send in the destination app. WhatsApp support is an Android message draft handoff to the installed WhatsApp app.          |

Separate Android tools also support reviewing alarms in Clock and managing reminders within the configured reminder scope. See [alarms](m5-alarm-handoffs.md) and [reminders](m5-reminders.md) for supported actions and constraints.

### Private calls and messaging

Open **Local commands** in **Device tools** for text. In Talk, choose **Private calls and SMS** from **Voice options**, then use the local microphone. Under **Hands-free mode**, switch to **private wake commands** before speaking a private request. Local speech requires a supported on-device English recognizer. Wait for the ready tones after the wake phrase.

Examples for the private command path include `Call Rahul`, `Text Mom saying See you soon`, and `Send a WhatsApp message to Rahul saying Test message`. A name is a hint for the user when choosing a contact. It never resolves a number automatically. An explicit phone number must include its international country code. Private details are handled on the phone until approval opens the receiving app, which can retain drafts or history.

## Test status

| Scope          | Recorded status                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1        | User-reported Android checks passed for the agreed scope, including the timer follow-up.                                                                                                                        |
| Phase 2        | User-reported Calendar, Maps, Spotify, and Local commands playback checks passed. A fix for playback in Talk and Live wake passed focused automated checks. The device retest is pending.                       |
| Phase 3        | Android source, focused automated checks, and local APK 41 build and inspection completed. The calls, SMS, WhatsApp, and private voice flows await S25 acceptance, including cancel and account-change cleanup. |
| Web/production | Scoped Web Live and saved-history checks were reported passed. Android package/update, hosted rollout, and public release acceptance are separate from these tests.                                             |

The [Android test guide](local-android-testing.md) documents the isolated builder and backend. To verify Phase 3, use one test recipient and check the exact number and draft for calls, SMS, and WhatsApp. Cancel once and verify that no handoff occurs. Repeat with Talk's private microphone and with private wake. Then switch hands-free back to Live voice and retest play and pause there and in Talk. The broader [release gates](m8-operations.md) track operational and platform checks outside these feature phases.
