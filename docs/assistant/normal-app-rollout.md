# Normal-app conversation rollout preparation

Prepared 2026-12-06 for Android and Web together, targeting the existing hosted
backend as selected by the user. This prepares the deployment inputs; it does
not enable a hosted feature, publish an update or authorize a cloud build.

The saved text/voice history batch is complete at its tested Android/Web scope;
see [recorded acceptance](persistent-conversations.md#final-acceptance-and-cleanup-2026-12-06).
Those functional passes should not be repeated as unfinished implementation work.
The user supplied the hosted start command below; proxy topology still needs
operator confirmation. No hosting setting has been changed.

```text
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

For a later approved hosted rollout, preserve that entry point and platform port
and append the reviewed WebSocket settings:

```text
uvicorn app.main:app --host 0.0.0.0 --port $PORT --ws websockets --ws-max-size 16384 --ws-max-queue 4
```

## Local use remains supported

Hosting is optional for local development/testing. The existing separate Android
test app can keep using the prepared PC HTTPS backend while the PC is running
and the phone is connected to its hotspot. Live Gemini and web search still need
internet access; running the backend locally does not make those services offline.
Use the existing `scripts/assistant_local_backend.py` launcher and its explicit
Live options documented in [Live setup](live-conversation.md#configuration-and-local-setup),
not the Render `$PORT` command or the normal account database.

PC browser testing is local too, but its temporary site/build and certificate
trust were removed after acceptance. Reusing that setup needs rebuilding the site
and obtaining fresh explicit trust approval if needed. No certificate is restored
automatically. A local backend does not require publishing the normal app or
enabling hosted assistant settings.

## Reuse and configuration

Keep the existing account database, chat IDs, history migrations, conversation
relay, search service and trusted action executor. Do not copy the isolated test
database, test accounts, protected test keys or LAN CA into the hosted environment.
Existing privacy consent and the non-sensitive/public conversation restriction
remain applicable to this initial free-tier rollout.

| Deployment input                                     | Purpose and preparation                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Backend `ASSISTANT_SECURITY_ENABLED`                 | Required for Live admission. Defaults off; existing HTTPS origin and CORS validation still apply.                                     |
| Backend `ASSISTANT_CONVERSATION_ENABLED`             | Separately enables the existing Live relay. Defaults off.                                                                             |
| Backend `ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED` | Operator acknowledgement after checking the actual project's disabled paid billing; not a spending cap or a billing verification API. |
| Backend `ASSISTANT_API_ORIGIN`                       | Exact hosted HTTPS backend origin, with no path, query or trailing slash.                                                             |
| Backend `ASSISTANT_WEB_ORIGINS` and `CORS_ORIGINS`   | Explicit approved browser origins; assistant origins must be a subset of CORS origins. No wildcard.                                   |
| Backend `GEMINI_API_KEY`                             | Existing server-only secret for the reviewed project; never a public build variable.                                                  |
| Web `VITE_API_BASE_URL`                              | Backend origin; empty for a same-origin combined Docker deployment, explicit HTTPS origin for a separately hosted frontend.           |
| Web `VITE_ASSISTANT_VOICE_ENABLED`                   | Build-time opt-in for Talk/Live. Documented with a false default. Requires rebuilding Web assets.                                     |
| Android `EXPO_PUBLIC_API_URL`                        | Normal hosted backend, not the PC test address. Existing normal EAS profiles already select a hosted backend.                         |
| Android `EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED`        | Build-time opt-in for Talk/Live. Documented with a false default. Requires compatible native audio modules.                           |

No new feature gate, provider, dependency, command parser or chat store is needed.
Simulation, command planning, device execution and optional encrypted reminder
storage keep their existing independent settings and approval boundaries. Do not
enable them merely to turn on conversation history. Live search uses its existing
read-only tool and public-query consent, rather than a new search subscription.

Paid billing must remain disabled for the agreed zero-charge Google API boundary.
Free capacity and availability are not guaranteed. Other features share the
project's provider quota. The local planner's 30/day evaluation cap is not a Live
audio allowance or a hosted budget control. Existing Live admission remains one
active connection per account, two globally, and at most ten minutes per connection.
Rate limits and timeouts do not establish unlimited free use. No card, paid
fallback, new subscription or paid request is part of this preparation.

## Combined Docker path

The root Dockerfile now copies the shared `packages/assistant-core` manifest
before `npm ci` and its source before the frontend build. The narrow Docker
context includes those inputs while preserving its trailing secret/runtime-data
exclusions. Other packages and test tooling stay excluded. Manifest-first copying
keeps frontend dependency installation cached when only shared source changes.

`VITE_ASSISTANT_VOICE_ENABLED` is now an explicit Docker build argument, defaulting
to false. Backend runtime settings cannot change an already compiled browser
bundle. An approved Web voice build must explicitly supply it as true. It is a
public boolean, not a secret; Gemini/private-data keys remain runtime secrets.

The Docker command explicitly selects Uvicorn's `websockets` transport with a
16,384-byte incoming message limit and queue length four, matching the local
Live launcher. Other hosting paths must supply the same arguments to their
actual start command:

```text
--ws websockets --ws-max-size 16384 --ws-max-queue 4
```

Retain the hosting platform's required host/port settings. Do not replace a
dashboard command with the Docker port or assume Render uses this Dockerfile.
The proxy must support WSS upgrades and the bounded ten-minute Live connection,
without caching or buffering the stream. Confirm the real proxy overwrites
forwarded headers and that Uvicorn trusts only that proxy's documented source
addresses. Do not add wildcard forwarded-header trust to make HTTPS checks pass.
The API compares the trusted ASGI scheme and configured origin; that check stays.

References: [Docker build context](https://docs.docker.com/build/concepts/context/)
and [Uvicorn WebSocket/proxy settings](https://uvicorn.dev/settings/).

## Android binary and release boundary

Normal `preview` and `production` profiles preserve the normal package, signing
and existing backend target. They are not aliases for the separate test variant.
Both normal EAS profiles now compile voice in and auto-increment the Android
build number when an approved build actually runs. Their package/signing identity,
backend target and OTA channels are unchanged; no remote version was incremented
by these source edits.

The normal app still refuses `EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED=true`;
the native execution metadata and wake/platform plugins remain restricted to the
reviewed test variant. Enabling the voice flag alone cannot promote those native
capabilities. Android Live still needs an enrolled device binding, but no longer
requires enabling device controls to obtain it. The normal voice-enabled build
offers Talk independently of the execution flag. First use requests explicit
microphone/cloud/history/search consent; later explicit Talk taps can reuse the
versioned remembered choice for this account, backend and chat. Starting registers
the phone if needed through the existing key/proof path; opening the app never
starts capture or enrollment automatically. Consent text discloses registration.

The integrated UI also offers a separate Android background/locked-screen voice
choice. Voice-enabled builds declare the existing audio library's microphone
foreground service and notification permission. Runtime permission/consent is
still required, the service starts only from the visible app, and End, sign-out,
task dismissal or expiry ends it without automatic restart. Rebuild a compatible
APK to apply these manifest changes; an OTA cannot add the service configuration.
This is continuation of a user-started Live session, not promotion of background
wake-word or device-execution capabilities. Browser background continuation remains
subject to browser/OS suspension. Android/Web manual acceptance for this UI batch
is recorded in [the focused checklist](unified-voice-ui-tests.txt) and is pending.

An existing binding is reused, never silently replaced for another account or
host. Guests, missing parent credentials and aborted setup cannot start enrollment;
abort or account change during key creation deletes the newly created key before
any enrollment/session HTTP request. Command planning retains its prior-enrollment
requirement. Conversation registration grants no native execution permission:
the execution flag, manifest metadata and exact action approvals stay unchanged.
Promoting normal-package device actions/background wake is not completed by this
conversation-only wiring and remains a separate reviewed native build decision.
Normal prebuild also explicitly writes execution metadata as false. This clears
an enabled value if a generated test project is reused, rather than relying on
the execution plugin simply being absent. The test variant explicitly opts in;
the existing native gate cannot be enabled by an OTA/public JS setting alone.

The old normal APK cannot be assumed to contain the new native audio integration.
Prepare and inspect a newly signed compatible binary before any normal-app OTA.
The app/package/lock versions are now **1.4.4**, with the existing app-version
runtime policy retained. The new binary and its future updates will therefore
use a different runtime from the older normal app. This does not publish an OTA
or update the app already on the phone. The normal Talk entry is restricted to
Android 31+ and signed-in non-guest users; the iOS audio integration remains off.

The read-only Expo check found an existing default signing key for
`ai.contexify.app`. The latest finished Android build metadata reports app version
1.4.2 / build number 1; this is Expo metadata, not an inspection of the installed
phone's APK. No signing key/password was downloaded or printed and no cloud build
was started. A local key download or credit-consuming cloud build needs the
user's selected route before creating the final signed update. Signing continuity
still needs comparison with the previous normal APK before delivery.

Fresh dependency installation now has an explicit EAS post-install hash check:
`node scripts/check-native-dependencies.cjs`. A separate clean-package check
downloaded the exact npm-lock-pinned wrapper archive, verified its SHA-512, and
checked all 29 native files against the existing SHA-256 lock in disposable state.
All required binaries/headers already ship with that pinned package, so no
additional downloader, repair logic or vendor hook was retained. The checker
refuses missing/tampered/extra files and linked paths. No dependency or pin changed.
Local signing files and `credentials.json` are excluded from Git.

## Exact hosted settings prepared for this project

These values use the two public addresses supplied by the user. They have not
been applied to Render/Vercel. Backend settings belong in Render's environment;
frontend settings belong in the Vercel build environment, followed by a rebuild.

```dotenv
# Render backend: keep the existing server-only GEMINI_API_KEY and storage settings.
ASSISTANT_SECURITY_ENABLED=true
ASSISTANT_CONVERSATION_ENABLED=true
ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED=true
ASSISTANT_API_ORIGIN=https://contexify-backend.onrender.com
ASSISTANT_WEB_ORIGINS=["https://contexify.vercel.app"]
CORS_ORIGINS=["https://contexify.vercel.app"]
```

The acknowledgement requires the agreed disabled paid billing. Preserve other
needed explicit CORS origins when merging these settings, while removing wildcard
origins. Do not copy local test accounts, keys or CA files into this deployment.
Execution/planning/private-storage flags retain their existing independent scope.

```dotenv
# Vercel Production build environment: both are public client settings.
VITE_API_BASE_URL=https://contexify-backend.onrender.com
VITE_ASSISTANT_VOICE_ENABLED=true
```

For later OTA publishes, also keep `EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED=true`
in the corresponding Expo `preview` / `production` environment. The existing
update script uses `--environment preview`; EAS build-profile `env` values alone
do not configure that separate update operation. Neither builds nor OTA updates
have been published by this preparation. Keep all backend secrets out of Expo's
public variables.

Verify Vercel's configured root/build settings: this repository's `frontend`
package uses Vite and the `dist` output directory. Preserve equivalent working
commands if the dashboard builds from the repository root instead. The build
must include the sibling `packages/assistant-core` source required by the
existing file dependency; verify the project's outside-root source setting.
Preview deployment origins are not automatically authorized for Live.
See [Vercel monorepo guidance](https://vercel.com/docs/monorepos).
The backend keeps running on Render; the browser opens its WSS connection there,
not through the Vercel SPA rewrite. No Windows test certificate is needed for
these publicly trusted HTTPS addresses.

## Deployment sequence and focused verification

1. Confirm the hosted backend's start command, database persistence/backup and
   proxy settings. Inspect configuration key names without posting credentials.
   Verify disabled paid billing and retain the existing public-data restriction.
2. Back up the existing account database and rehearse the additive migration on
   a disposable copy. Run migrations with one deployment owner before accepting
   traffic; never reset the database or migrate the PC test accounts into it.
3. Prepare the reviewed backend and client builds together. Review the Android
   native promotion boundary above before enabling normal device
   features. Build with the approved public origin/voice settings; inspect for
   test CA, test identity, secrets, permissions and runtime mismatch.
4. Obtain approval for the concrete deployment/artifacts. After deployment, check
   real HTTPS/WSS, cookie/origin/CSRF admission, one short public text-to-voice
   continuation and retained history on the hosted environment. On Android,
   inspect the normal package update and any explicitly enabled action approval.
   These target deployment differences; do not repeat the entire accepted local
   test batch or claim the local tests certified an uninspected hosted proxy.
5. If rollout fails, disable Live on the backend and stop affected connections;
   ship/revert the reviewed client build as appropriate. Keep account history and
   additive schema intact. Do not replay actions, silently reconnect microphones
   or roll back the database by dropping conversation tables.

The older public-distribution/independent-review evidence remains separate from
this personal normal-app preparation; its states were not rewritten here. This
document does not assert iOS acceptance or hosted deployment success.

## Verification for this preparation

The Docker context regression includes shared-package source plus synthetic
private files nested inside that source, and an unrelated package that must stay
excluded. It uses no real application data or credentials. After the user started
Docker, the actual BuildKit context test passed on 2026-12-06: all required shared
source survived and all synthetic private files/unrelated packages were excluded.
It built only a disposable `FROM scratch` fixture with networking disabled.
That initial context-only check built no application image and made no provider
or hosted-endpoint request. Full local image verification followed below.

Passed locally: an isolated Vite 8.3.5 build with voice enabled and dotenv loading
disabled (including its separate capture worklet), the frontend TypeScript check,
13 existing Android/build-isolation tests, changed Python syntax/Ruff/type checks,
and Docker command parsing against the installed Uvicorn configuration class.
The first sandboxed test runner/build attempt hit Windows child-process denial;
direct test execution and the approved local build with Vite's runner loader then
passed. Those initial checks did not substitute for a full Linux application
image build; the subsequent actual build is recorded below.
The temporary Web output was removed afterward.

Android conversation-only setup checks: 20 security-client tests, seven entry-UI
tests and 25 existing Live protocol/UI tests passed (52 total); the mobile
TypeScript check passed too. New cases cover
first-start enrollment and binding reuse without execution, non-Live planning
refusal, guest/signed-out/cancelled setup, account-change/abort cleanup and refusal
to replace another account's binding. These are synthetic local checks, not
acceptance of a new signed normal APK or a deployed backend.

Full local Docker verification subsequently passed for
`contexify-live-verify:local` (manifest
`sha256:cdad13b9aeacbbb236b103933fb1b87f6a46fc4615e9a7325afc2cb58e0c25da`).
It built the actual frontend with the public hosted API address/voice flag and
installed the hash-locked Linux backend dependencies. An offline, non-root,
read-only-container smoke check used only synthetic settings, disposable tmpfs
SQLite and disabled networking. Application startup, static frontend/worklet,
unauthenticated HTTP rejection, invalid socket ticket rejection and repeated
history migration passed. The first smoke attempts corrected PowerShell JSON
quoting and tmpfs ownership, not application security checks. No real provider
request, hosted deployment or production database access occurred.

The updated native build/profile/platform suite passed 14 tests, including
clearing stale execution metadata and blocking Talk on unsupported native targets.
The existing native dependency suite passed 12 tests. Mobile TypeScript passed.
The real installed
29 pinned inputs and four notices passed the existing native verifier; the separate
clean npm archive passed the same verifier after integrity-checked extraction.
These checks do not claim
a completed fresh EAS build or normal-phone acceptance. The remaining APK signing
route and hosted setting/deployment approval are explicit operator actions.
