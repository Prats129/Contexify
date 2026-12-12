# Assistant capabilities and verification

This guide describes the Assistant code and local test scope as reviewed on 2026-12-10. Build flags, backend settings, device state, and installed apps determine which controls are available. The separate Android test app provides the device-control and wake test surface. Normal app rollout remains deferred.

## Voice and history

- **Android and supported Web browsers:** Talk provides opt-in Gemini Live audio with support for interrupting a response. Android Talk requires Android 12 or later and a compatible native build. A signed-in user can continue the same chat by text or voice. The backend can save transcripts, source links, and action metadata. Contexify does not save raw Live recordings. Gemini receives live audio and selected chat context. Use non-sensitive content with this opt-in setup.
- **Web limits:** Live requires a secure browser context, microphone access, and a compatible backend. Android wake and native device execution are outside the browser path.
- **Android wake:** Compatible builds use Sherpa-ONNX for opt-in on-device detection of **Hello world**. Live wake and private wake are separate modes. Background and locked behavior follows the selected mode and device lifecycle. Device actions may require returning to the unlocked app. For private wake, command capture requires an unlocked phone.
- **Apple scope:** The repository includes iOS companion source for selected system handoffs. Mac compilation, signing, and iPhone device acceptance for these Assistant features remain deferred.

See [Live voice](live-conversation.md), [shared history](persistent-conversations.md), and [wake integration](wake-live-integration.md) for implementation records. For hosted configuration, see the [rollout guide](normal-app-rollout.md).

## Android device controls

| Area    | Implemented behavior                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 | Open supported apps, adjust media volume or Contexify window brightness, toggle the torch, open Wi-Fi and Bluetooth settings, and hand a timer to Android Clock. Change Wi-Fi or Bluetooth in Android settings.                                                                                                                                                        |
| Phase 2 | Prepare Calendar drafts, open Google Maps searches or directions, open supported Spotify links, and send play, pause, next, and previous commands to Android's selected player. Updated builds also route Calendar and app-screen commands from Talk's private mode and private wake. Calendar requires Save in the editor. A playback handoff confirms dispatch only. |
| Phase 3 | In Talk, switch to on-device speech for a call, SMS, or WhatsApp request. A matching contact and number skip recipient selection. Multiple matches get a spoken choice. Calls use Android's Phone permission. Messages open in the selected app for the final Send tap.                                                                                                |

In Talk or Hands-free, say **“Show my alarms”**, **“Show my reminders”**, or **“Check previous actions”** to open the relevant controls when the app is in the unlocked foreground. **Assistant settings** is available in Talk's Voice options and the Hands-free screen. It contains device enrollment, compatibility checks, and a typed local command fallback. Alarm and reminder details are reviewed in their existing editors. See [alarms](m5-alarm-handoffs.md) and [reminders](m5-reminders.md).

### Private calls and messaging

In an updated Android test build, start Talk and say **“Private command.”** Wait for the private prompt before saying the name and message. Live closes before on-device listening starts. Say **“Turn off private command”** or tap **Back to Live** to resume Live voice. Android may ask for microphone, Contacts, or Phone permission when first needed. **Hands-free → Private wake commands** uses the same on-device recipient lookup and draft handling once the app can deliver the captured command in the unlocked foreground.

Examples include `Call Rahul`, `Text Mom saying See you soon`, and `Send a WhatsApp message to Rahul saying Test message`. An explicit phone number must include its international country code. The phone resolves names locally and passes the selected number and draft to Android Phone, Messages, or WhatsApp. Those apps may retain drafts or history.

## Test status

On 2026-12-13, the maintainer approved the Studio redesign after manual testing on Web and Android, including the Assistant interfaces and subsequent UI fixes. This records local UI acceptance. The scenario-specific device checks below have their own verification record.

| Scope          | Recorded status                                                                                                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1        | User-reported Android checks passed for the agreed scope, including the timer follow-up.                                                                                                                                                                                            |
| Phase 2        | User-reported Calendar, Maps, Spotify, and Local commands playback checks passed. A fix for playback in Talk and Live wake passed focused automated checks. The device retest is pending.                                                                                           |
| Phase 3        | APK 41 contained the earlier private draft flow. The current build includes the shared Talk and private wake flow and voice access to migrated controls. Detailed results for contact lookup, call requests, and message handoffs are tracked separately from Studio UI acceptance. |
| Web/production | Scoped Web Live and saved-history checks were reported passed. Android package/update, hosted rollout, and public release acceptance are separate from these tests.                                                                                                                 |

The [Android test guide](local-android-testing.md) documents the isolated builder and backend. In Talk and private wake, check a unique recipient, duplicate names, multiple numbers, a missing contact, and the alarm and reminder editors. In Talk, check the voice switch back to Live. Use a consenting test contact for a real call. Check the SMS and WhatsApp draft before tapping Send. Verify that backgrounding or signing out during private listening clears the request. Retest Live wake and media playback separately. The [release gates](m8-operations.md) track broader platform checks.
