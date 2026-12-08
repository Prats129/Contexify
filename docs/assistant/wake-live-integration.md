# Wake to Live integration

Approved on 2026-12-07: extend the existing Android foreground microphone service
to coordinate Sherpa and Live, then add remembered automatic startup. Implementation
is in place; device acceptance is pending.
This is separate from completed M8 work and from production deployment.

## Verified starting point

These describe the code before this integration; the handoff below is the new path.

- `WakeProbeService` owns local Sherpa capture and then an on-device single-command
  recognizer. Its mailbox is consumed only while foreground and unlocked.
- `AssistantConversation` owns the existing shared Live controller, chat/history,
  search and exact-action approval flow. Its duplex audio adapter currently stops
  hands-free and requires a foreground start.
- Device management authority expires within 900 seconds. New device-session proof
  requires a foreground unlocked activity. Live itself is bounded to 600 seconds.
- The installed audio library is pinned; its native `NativeRecorderControl` already
  provides the notification's independent stop/pause path. No new audio library,
  provider, model or paid fallback is needed.

## Initial APK 33 approach (superseded by automatic startup below)

Enable Hands-free Live while the app is visible and unlocked. Obtain explicit
ongoing microphone/cloud-audio/history consent, bind the current signed-in chat
and backend, and prepare existing short-lived conversation authority in memory.
Start the existing microphone foreground service once. Never store that authority
or reconnect a provider automatically.

The native lifecycle is `waiting -> activating -> live -> waiting`, with bounded
activation, a fresh identifier per activation, exclusive microphone ownership,
and stop/expiry paths from every state. Wake capture is fully released before
duplex capture starts. Native events replace foreground-only command polling for
this new path; the existing local-only command path remains a compatibility path.
The existing Live component/controller is reused rather than creating a second
conversation/history/search pipeline.

Use the existing service notification throughout the handoff; starting another
microphone foreground service from the background is not a safe assumption. Reuse
the existing optional floating return control without unsolicited activity launch.
Keep overlays hidden when locked. A ready cue follows actual Live readiness,
not just a keyword match. Device approvals still wait for foreground/unlock.

End closes and saves the current Live connection before rearming. Stop hands-free,
reset consent, logout, changed backend/chat authority, permission loss, calls,
unusable routes, errors and process/task termination stop safely. Expired authority
requires opening/unlocking the app to enable again. Existing 15-minute authority
and 10-minute conversation ceilings are preserved; indefinite background renewal
is not introduced. Repeated detection during connecting/speaking/approval cannot
create another connection. Wake remains off during Live output to avoid self-wake.

## Automatic startup - APK 34

One explicit **Enable automatic voice** action replaces repeated setup checkboxes.
The short disclosure covers live audio, saved text/history, public search and ongoing
background microphone use. Android runtime permissions still apply. Ordinary Talk
also accepts its disclosure through Start and remembers its separate background
setting. Old chat-specific consent is not silently promoted to this broader choice.

The new preference is scoped to the signed-in account, backend and local app storage.
It contains consent version, background/automatic settings and last voice chat ID;
it contains no token or transcript. Opening/returning to a visible app restores local
wake when opted in. No cloud/provider connection is opened just by restoring wake.
Concurrent startup events and canceled setup cannot produce duplicate capture.

Conversation-only access is issued while the device's existing foreground/unlocked
management proof is valid. The existing SQL session table stores only its token hash
under a distinct `conversation` kind. Its expiry cannot exceed the parent account
login. The credential is stored in SecureStore; only conversation ticket creation
and its own revocation accept it. Security-management, planning and execution
endpoints continue rejecting it. Tickets remain one-use and each Live connection
remains at most 10 minutes. No management token lifetime is extended and no new
database table, library, provider or paid fallback is introduced.

The native local listener now follows this bounded account authorization instead of
the old 15-minute management ceiling. Foreground startup can restore it without a
new device proof. Each actual wake still validates the current account/backend and
server checks login, device revocation, chat ownership and generation/admission
limits before connecting a provider. Expired login requires signing in again.

Wake resumes the last voice chat, even if a different text chat is selected. A bounded
history read validates the stored ID only on detection. A missing/deleted chat creates
a fresh chat; network, authorization and other errors do not silently create one.
No saved text is copied into preferences or local wake state.

End saves/closes Live before rearming. Stop disables automatic startup; a native
persistent Stop marker preserves notification Stop even when JavaScript misses its
event. Explicit Enable clears that marker. Reset clears remembered voice consent;
logout immediately closes voice and discards/revokes conversation access. Preference
and secure-store writes are serialized to avoid late cleanup overwriting newer state.

Android may still stop the app/service. This work does not add a default-assistant
role, boot receiver, forced UI launch, silent permission bypass or guaranteed OS
restart. Ordinary Web Talk is preserved; automatic microphone startup is Android-only.

Automated verification: the initial 294 targeted client checks passed. After fixing
the Talk-versus-restore startup race, all 177 affected client checks passed, including
its new regression case; the final mobile type check also passed. Web TypeScript
passed and its manual Talk behavior is preserved. All 31 isolated conversation
backend tests and 52 planning tests passed, including the local Turso HTTP adapter
issue/ticket/revoke flow and rejection of conversation credentials by management
validation. One pre-existing planning migration test expected schema 8 despite the
unchanged HEAD migration producing schema 9; that single expectation was corrected.
The final APK 34 build passed all four native test tasks (72 tests, zero failures),
signature/identity, embedded-source, permissions, test TLS and configured-key absence
inspection. Its signer matches APK 33. The separate test backend was refreshed and
its pinned HTTPS status passed without a model request. Windows certificate trust
was not changed. Physical S25 acceptance remains pending.

Final artifact: `backend/.pytest_cache/assistant-local-android/Contexify-Automatic-Voice-Test-1.5.0-34.apk`
(version code 34, `1.5.0-assistant-test34`, 105482462 bytes).
SHA-256: `c87082127154f90937d5e37efa863abde11c944515720030a6f8a268b7411c70`.
Source proof: 849 inputs, SHA-256
`c4d8ffbf75c41b434225dd0e90cd8ba4048b39beb49916df17114f66d271addb`.
This is the final rebuild containing the Talk-versus-restore race fix.

## Historical APK 33 verification on 2026-12-07

- Mobile and Web TypeScript checks passed. The targeted client regression batch
  passed 269 tests; the expanded hands-free UI suite then passed all 17 tests,
  including two additional Live-consent/setup-cancellation cases.
- All 26 isolated conversation backend tests passed without a real provider call.
  They include optional voice-End negotiation and saved-chat checkpointing.
- The local Android build passed all 72 native unit tests across the four modules,
  including 16 wake-module tests. Compilation includes the shared-service handoff.
- APK 33 passed identity, signature, source/bundle, permissions, test TLS and
  configured-key absence inspection. No new dependency was installed, no cloud
  build was used and Windows certificate trust was not changed.
- The separate PC test backend was refreshed and its pinned HTTPS status passed.
  No model request was made for this health check.

Artifact: `backend/.pytest_cache/assistant-local-android/Contexify-Wake-Live-Test-1.4.9-33.apk`
(version code 33, `1.4.9-assistant-test33`, 102846491 bytes).
SHA-256: `98b167a03c3043465718c466fafaa557d47762ec3f3babbdc9aaeeeeb39a5282`.
Source proof: 848 inputs, SHA-256
`33cdbf76c1bf9f77fc80878eb6a701c3c8cac33b0fbc43dcf5339bf7b1d51501`.

Physical S25 acceptance is **pending**; use [wake-live-tests.txt](wake-live-tests.txt).
Background/locked starts, native recorder stop, route changes, calls, cue audibility,
battery/memory and OEM process management require device observation. Mocked tests
and successful compilation do not establish those results. No new battery-life
or Gemini-equivalent latency claim is inferred. Android wake is the new capability;
ordinary Web Talk remains unchanged and was type/regression checked, not retested
in a real browser for this Android change.

Platform references: [microphone service rules](https://developer.android.com/develop/background-work/services/fgs/service-types#microphone),
[background service restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start),
[background activity restrictions](https://developer.android.com/guide/components/activities/secure-bal).
These document constraints; they do not certify the device handoff.
