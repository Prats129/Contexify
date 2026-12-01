# M8 step 1: security and supply-chain review

Initial review: 2026-11-29 at `11681b9dd53c4768cde43390cadacfa8c420abb2`. **Review completed with open findings; release remains on hold.** The original review made no application/dependency/environment/firewall changes and used no APK build, live Gemini request, EAS credit, production connection or phone access. Later changes and verification are recorded in the dated follow-ups below.

## Current finding disposition - 2026-11-30

Use the [remaining M8 work](m8-operations.md#remaining-m8-work) for current ordering. Original findings below describe their review baseline, not a request to repeat completed work.

| Finding                      | Current disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M8-S1-01 dependencies | Patched backend/mobile findings retain their recorded verification. Chroma now has explicit embedded-only containment (no telemetry, implicit embedding function or reset), with focused regression and real embedded checks passing. Upstream advisories remain unpatched; independent deployment/risk acceptance remains open. |
| M8-S1-02 native installation | The Android install policy, 29-input hash guard and actual Gradle verification are implemented and passed. Independent publisher/build attestation is not established by those checks; do not rebuild the compatibility probe.                                                                                                                                                                                                                                                               |
| M8-S1-03 permissions         | Source policy, cached-project preparation and actual code-16 APK permission checks passed. Both limited attachment/avatar chooser checks are user-reported passed. Inspect a final production artifact when one is authorized; do not repeat the unchanged test-app picker batch.                                                                                                                                                                                                            |
| M8-S1-04 source proof | The final code-17 internal test APK passed its pre/post-build proof; an independent rehash matches 257 current input files. The stale code-15 record and code-16 checkpoint remain historical. Final public artifact signing and approval remain separate. |
| M8-S1-05 licenses | Existing Sherpa/ONNX and Android/JavaScript records are retained. The approved follow-up adds 41 runtime/font legal sections, a fourth pinned bundle and an offline reader; three used font families replace 19 exported families. Final package-specific notice/source-access/supplier-term review and independent distribution approval remain open. Apple stays deferred. |

## Scope and results

Reviewed current locks, installed Python metadata, local Git history, assistant configuration/native boundaries and the existing code-15 Android APK. OSV received only public package names/versions: no private package, source, command, recording, credential or production address. These results describe this baseline/date, not future dependency safety.

Local evidence: `backend/.pytest_cache/assistant-m8-review/20261129/` (ignored, disposable, not uploaded). The tables preserve the important results if the cache is removed. Portable scanner binaries and the original redacted secret report were removed after metadata-only triage; no audit dependency was added.

| Check              | Result / limit                                                                                                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advisory scan      | 673 unique package/version pairs queried: 566 npm and 107 PyPI. **17 locked package versions have advisory matches.** 181 advisory records retrieved; overlapping aliases mean this is not a distinct vulnerability count.                                                         |
| npm inventory      | Offline lock-only CycloneDX SBOMs generated with npm 11.15.0: root/web/mobile component counts 20/96/487. Graph deduplication differs from raw lock-entry counts.                                                                                                                  |
| Integrity          | Registry npm entries have integrity. Local `assistant-core` and nested `inBundle` entries are expected exceptions; bundles are covered by their containing tarball. Python requirements contain 107 pins and 2,448 SHA-256 hashes.                                                 |
| Python environment | No installed/locked version mismatch; `pip check` passed. 23 installed extras are separate from the deployment lock. Missing `uvloop` is expected under its non-Windows marker. This does not prove a clean deployment environment.                                                |
| Git secrets        | Gitleaks 8.30.1, official release checksum verified; all local refs, 208 reachable commits, complete redaction. Exit 1: six candidates, all reviewed false positives. **No confirmed credential finding in this scope.** Ignored files and unfetched/unreachable history excluded. |
| Backend fixtures   | Auth 435, assistant security 17, core 31, planning 51: **534 passed**. Fixture isolation was inspected first; disposable databases and provider stubs avoid configured services.                                                                                                   |
| Client boundaries  | Security clients, build isolation, wake, adapter and UI: **46 passed**. Source checks do not establish phone or independent-assessment acceptance.                                                                                                                                 |
| Android artifact   | Code 15, 96,929,831 bytes, SHA-256 `8e5d1f3631cf6a778f25bd7278806a6b2ba0df4b0099a55f4bccc0c63e3d47ab`. Compiled manifest/backup rules inspected. Current source differs from its saved build proof.                                                                                |

This is targeted first-party review plus dependency/secret scanning, not completed repository-wide SAST, native vulnerability inventory, penetration testing, deployed-web verification, Apple compilation or legal assessment.

## M8-S1-01: dependency advisories

**Priority: resolve relevant dependency risks before release.** Lock matches are not proof that every reported exploit is reachable. Preserve runtime/build context during remediation.

| Package           | Locked    | Context                             | Newer fixed version(s) reported by retrieved advisories |
| ----------------- | --------- | ----------------------------------- | ------------------------------------------------------- |
| aiohttp           | 3.14.3    | Backend SDK/client dependency       | 3.14.4                                                  |
| certifi           | 2026.7.22 | Backend TLS trust store             | 2026.10.18                                              |
| chromadb          | 1.5.9     | Backend embedded `PersistentClient` | No fix returned; assess server-specific conditions      |
| filelock          | 3.32.2    | Backend dependency                  | 4.0.9 / 4.2.1                                           |
| multidict         | 6.7.1     | Backend dependency                  | 6.9.1                                                   |
| oauthlib          | 3.3.1     | Backend dependency                  | 4.0.0 / 4.0.1                                           |
| opentelemetry-api | 1.44.0    | Backend dependency                  | 1.45.1 / 1.45.2                                         |
| pillow            | 12.3.0    | Backend user-image decoding         | 13.0.0                                                  |
| pyasn1            | 0.6.4     | Backend dependency                  | 0.6.5                                                   |
| pypdf             | 6.21.2    | Backend user-PDF parsing            | 6.21.3 / 6.21.4                                         |
| soupsieve         | 2.9.1     | Backend dependency                  | 2.10.0 / 3.0.2 / 4.0.0                                  |
| urllib3           | 2.7.0     | Backend HTTP dependency             | 2.8.0                                                   |
| adm-zip           | 0.5.18    | Sherpa wrapper Node installer       | 0.6.0 / 0.6.1                                           |
| glob              | 13.0.6    | Expo/Metro build tooling            | 14.0.2                                                  |
| minimatch         | 10.2.6    | Expo/glob build tooling             | 11.0.1                                                  |
| node-forge        | 1.4.0     | Expo CLI/code-signing tooling       | 1.4.1 / 1.4.3                                           |
| zod               | 3.25.76   | Expo CLI dependency                 | 4.6.6                                                   |

The final column combines different advisory ranges; it is **not an approved upgrade set**. Resolve all applicable advisories while satisfying parent constraints; review major upgrades for compatibility. No forced npm fix, unverified override, downgrade or replacement was applied. Root/web locks had no returned matches; this does not establish absence of vulnerabilities.

Start with the following backend paths:

- **Pillow:** [GHSA-8g5g-8vmr-9782](https://github.com/advisories/GHSA-8g5g-8vmr-9782) concerns JPEG decoding. `image_validation.py` allows JPEG and decodes uploads in-process. Size/pixel/frame/concurrency bounds help resource control but do not establish memory safety. Review other format-specific advisories individually.
- **certifi:** [GHSA-6q48-6c7w-9gw2](https://github.com/advisories/GHSA-6q48-6c7w-9gw2) concerns bundled CA trust. Patch the dependency; no production TLS connection or exploitation was investigated.
- **pypdf:** [GHSA-5849-834g-hvw5](https://github.com/advisories/GHSA-5849-834g-hvw5) concerns malformed-PDF parsing. Retain `pdf_worker.py` process/resource/time isolation while patching and verifying compatibility.

Reachability distinctions:

- aiohttp's [multipart server advisory](https://github.com/advisories/GHSA-24c4-3p7v-29cm) is not automatically exposed by this FastAPI/Starlette server. Client advisories still need review.
- Chroma server/code-execution/tenant advisories must be compared with embedded `PersistentClient`. No Chroma server exposure was established or probed.
- The five npm matches enter through Node install/build tooling, not automatically phone runtime code. [adm-zip](https://github.com/advisories/GHSA-7q85-xj36-vmfc) is used by the Sherpa installer; node-forge by Expo tooling. Neither establishes a flaw in native action signing.

Completion evidence: reviewed lock changes, applicable mitigation/reachability notes, compatible clean installs, relevant image/PDF/HTTP/native checks and a refreshed scan. Production versions still require deployment evidence.

## M8-S1-02: native download provenance

**Priority: before distributable native builds.** The pinned Sherpa wrapper's `postinstall` downloads/extracts a release archive if prebuilts are missing. No archive hash/signature verification was found in that path. npm integrity covers its tarball, not a later external download. Existing local preparation uses `npm ci --ignore-scripts`; this does not prove every future install/EAS path follows that policy.

Installed metadata identifies Sherpa 2.0.1 / ONNX Runtime 1.28.2, which is version evidence rather than signed provenance or a complete native/Maven SBOM. No malicious binary was found or claimed. Control hooks, record approved archive/library hashes and provenance, and review the actual native graph before release. No replacement dependency is needed just for this review.

## M8-S1-03: release permission minimization

**Priority: before public distribution.** The APK is intentionally a separate debug/custom-CA test app. `SYSTEM_ALERT_WINDOW` is inherited through Expo/debug dependencies; bounded foreground wake does not require it. Review/remove unnecessary declarations in the production build, then inspect that artifact. No special overlay grant was observed or requested here.

Legacy storage permissions are capped at SDK 32; declaration does not establish an active grant on S25/Android 17. No direct-call, direct-SMS, contacts, package-wide query or accessibility-control permission was found. Reminder receivers are not exported. Other exported components are the launcher and two dependency components protected by their declared permissions.

`allowBackup=true` alone is not a confirmed secret-backup flaw: compiled backup/device-transfer XML excludes SecureStore, while reminder vault/installation markers use `noBackupFilesDir`. Other preference/restore semantics retain the existing operations-drill requirement. Debuggability, test CA and execution/wake flags are expected in this isolated variant and cannot qualify it for public release.

## M8-S1-04: current source and artifact proof differ

**Priority: before delivery claiming current-source equivalence.** Code-15 APK bytes are unchanged. Saved source SHA-256: `d7f6cb6fbef713678d5c4d84349c336344fae3d699561748120705ca4c5cb405`. Current source SHA-256: `dbadcdbd58481240ddd92495045fea8c777754788cd22439a7c71ef4b2e53077` (219 files each). Later changes, including formatting, invalidate exact-byte proof even if behavior may be unchanged.

Preserve historical proof and artifact-specific phone reports. Rebuild/inspect through the existing launcher when a new APK is actually needed; do not rewrite old proof or repeat all unchanged phone tests. This review did not rebuild/redeliver it.

## M8-S1-05: distribution license inventory

**Priority: before distribution.** The [Sherpa engine](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) is Apache-2.0, the [wrapper](https://github.com/deeeed/audiolab/tree/main/packages/sherpa-onnx.rn) MIT, and ONNX Runtime MIT with notices. The pinned GigaSpeech model README declares Apache-2.0, supported by [model-specific maintainer clarification](https://github.com/k2-fsa/sherpa-onnx/issues/3802). This does not replace artifact/notice review. No evidence supports adding an espeak-ng/GPL linkage finding for this version.

npm metadata includes MPL-2.0 Lightning CSS and CC-BY-4.0 caniuse-lite. Identify redistributed files/data and satisfy notice/source/attribution obligations; neither license alone proves incompatibility. Installed-extra docutils has [mixed per-file terms](https://docutils.sourceforge.io/COPYING.html), is outside the deployment lock, and must not become a whole-project GPL finding from a classifier.

Complete native/Maven/Apple, model/asset and shipped-license inventories/notices separately. npm SBOMs and Python inventory do not close that gap or grant legal/store approval.

## Secret triage and retained boundaries

Six Gitleaks candidates were inspected without exposing values: three historical recovery-table prose matches, one synthetic idempotency identifier and two variable-reference expressions in owned-storage download code. No broad suppression or credential-liveness probe was added. Retained metadata records file/commit/rule/reason; this does not claim secrets can never exist.

Current checks retain resumed/unlocked native execution, account/device binding, transaction approval, one-use authority and public-only planning consent. Wake grants no identity/action authority. Android wake remains bounded/foreground-only and stops on leaving. No background service, cloud speech fallback, audio persistence or runtime model download was introduced. Apple Sherpa autolinking remains disabled pending separate review.

## Next work and gates

The initial remediation order is superseded by the disposition table above and the [single remaining-work checklist](m8-operations.md#remaining-m8-work). Existing regression/scan/build/phone evidence must be reused within its recorded scope. This document preserves the dated review results rather than adding another pending-task list.

All A-F entries in `release-evidence.json` remain unchanged. No pilot, production wake, private Gemini scope, Apple acceptance or reviewer approval is inferred. No additional phone test is required for this read-only review.

Methods: [OSV API](https://google.github.io/osv.dev/api/), [npm SBOM](https://docs.npmjs.com/cli/v11/commands/npm-sbom/), [Gitleaks](https://github.com/gitleaks/gitleaks). Refresh upstream advisories during remediation.

## Follow-up: first dependency remediation batch (2026-11-29)

The initial review above remains a record of its original baseline. This follow-up changes only three locked versions: **certifi 2026.10.18**, **Pillow 13.0.0** and **pypdf 6.21.4**. The other 104 pins are unchanged. certifi is now explicitly pinned in `requirements.in` so HTTP clients retain the reviewed CA bundle; the hash lock was regenerated with the existing uv 0.13.5 workflow.

Pillow 13 requires Python 3.11 or newer, matching the recorded backend runtime and Docker base. Its [removed APIs](https://pillow.readthedocs.io/en/stable/releasenotes/13.0.0.html#backwards-incompatible-changes) are not used by the application image paths. Preserve existing image size/frame/concurrency checks and PDF subprocess/resource/time limits; no application workaround or new package was introduced. pypdf stays on its patched 6.x line rather than introducing an unrelated major upgrade.

Validation uses a new disposable environment, leaving `backend/venv`, the running local backend and production untouched. All 106 applicable Windows packages installed from hash-verified wheels; dependency consistency passed. Linux x86-64/Python 3.11 installation planning resolved successfully with binary wheels, but no Linux runtime/container test was performed. The updated CA bundle loads into an SSL context and HTTPX client without network access, and excludes the affected emSign ECC Root CA - G3.

A fresh OSV query for all 107 backend pins returned **zero matches for these three updated versions**. Nine other backend package versions still match advisories; the five unchanged mobile/tooling matches from the first review also remain open. This batch does not close M8-S1-01, the other findings or any A-F release gate. No phone test or new APK is needed for these backend-only changes.

Regression verification passed: **435 auth/upload/image/PDF checks and 51 assistant-planning checks (486 total)** in the clean environment. Coverage includes allowed raster formats, animation/resource limits, JPEG orientation/resizing/metadata removal, PDF extraction/encryption/timeout/concurrency and planning failure handling. No live provider call was used. Dependency consistency, lock-entry/hash scope and `git diff --check` passed. The updated packages retain MPL-2.0 (certifi), MIT-CMU (Pillow) and BSD-3-Clause (pypdf) metadata; distribution notice review remains open.

The disposable environment was removed after verification; small inventories, scan results and fixture logs remain under `backend/.pytest_cache/assistant-m8-remediation/`. Previously staged review documents remain staged; these dependency changes and this follow-up are unstaged. Nothing was committed or pushed.

## Follow-up: remaining patched backend dependencies (2026-11-29)

Baseline `21c74dc`. This batch pins the eight remaining backend packages with published fixes and regenerates their hash lock:

| Package           | Previous | Updated |
| ----------------- | -------- | ------- |
| aiohttp           | 3.14.3   | 3.14.4  |
| filelock          | 3.32.2   | 4.2.1   |
| multidict         | 6.7.1    | 6.9.1   |
| oauthlib          | 3.3.1    | 4.0.1   |
| opentelemetry-api | 1.44.0   | 1.45.2  |
| pyasn1            | 0.6.4    | 0.6.5   |
| soupsieve         | 2.9.1    | 4.0.1   |
| urllib3           | 2.7.0    | 2.8.0   |

Required supporting changes: yarl 1.25.1 satisfies aiohttp's new minimum; the OpenTelemetry SDK/protocol/exporter/semantic-convention family moves together to 1.45.2/0.66b2, including its newly required `opentelemetry-exporter-otlp-common` package. These are dependency requirements, not added assistant features or enabled telemetry. There are 14 changed existing pins and one new transitive package; the other 93 entries, including their hashes, are preserved. The three packages fixed in the first batch remain unchanged.

**Runtime minimum:** patched Soup Sieve requires Python 3.11.5. The universal lock now targets that minimum and README states it. Local verification uses Python 3.11.9. A read-only inspection of the already-pinned Docker base's Linux/amd64 manifest/config identifies Python 3.11.17, so no Docker image change or layer download was needed. Older 3.11 patch versions must be updated before installing this lock. Linux binary-wheel resolution passed at the new minimum; this is not a Linux runtime/container test.

Compatibility review: Soup Sieve 4 changes selector behavior inside templates/iframes; the application search adapters use Beautiful Soup's normal find/get-text paths. OAuthLib's device-grant validator hook changes do not affect this app's existing Google credential verification or requests-oauthlib client use. Filelock 4 changes the SoftReadWriteLock disk protocol, which the application's Hugging Face integration does not use; its actual WeakFileLock/FileLock path is exercised locally. No running backend, configured database, provider, production environment, mobile dependency or APK was changed.

The clean disposable Windows environment installed all 107 applicable packages from hash-verified wheels and passed dependency consistency. Seven focused library checks passed: local-only requests/urllib3 and aiohttp/multidict/yarl transport, OAuth client authorization parsing, RSA DER identity parsing, HTML selection, Hugging Face lock exclusion, OpenTelemetry invalid-header handling/in-memory spans, and real embedded Chroma add/query/delete with supplied embeddings. Outbound network was blocked, Chroma telemetry disabled, and no embedding/model download or application configuration import was used. The initial local HTTP fixture omitted its JSON Content-Type; correcting only that fixture and rerunning only the affected check passed. This was a test-fixture error, with no application workaround.

A fresh scan of all **108 locked backend package versions** returns advisory matches only for **Chroma 1.5.9**. No matches were returned for the eight updates or their supporting packages. Five unchanged mobile/tooling package findings from the initial review remain open; this batch does not refresh or clear those locks.

### Chroma remains open

Public PyPI metadata still identifies 1.5.9 as the latest release; the retrieved advisories provide no patched version. Their reported code-execution paths require Chroma's HTTP collection endpoints with attacker-controlled model configuration, while the authorization findings concern Chroma's server tenant/RBAC providers. This repository creates a fixed embedded `PersistentClient` collection and supplies embeddings; it does not start/expose those Chroma HTTP endpoints or pass request-supplied embedding functions/model configuration. The authenticated Contexify API enforces its own document ownership/filtering. This is source-based reachability evidence, not a deployment inspection, suppression, accepted-risk approval or proof that the vulnerable package is safe.

Keep the Chroma finding open. Do not expose a separate Chroma server or enable untrusted remote-model code. Before release, require a reviewed patched upstream artifact or an explicitly approved mitigation/replacement decision with migration and deployment evidence; do not downgrade, remove local storage or silently switch providers. See the [pre-authentication code-execution advisory](https://github.com/advisories/GHSA-f4j7-r4q5-qw2c) and [tenant authorization advisory](https://github.com/advisories/GHSA-2wm9-hf6c-p5cr).

Regression verification passed: **534 fixture tests** (435 auth/application, 51 planning, 17 device security and 31 core), plus **seven focused integration checks**. No configured database or live provider was used. Dependency consistency, unchanged-lock-entry/hash scope and `git diff --check` passed. The disposable environment was removed after verification; small inventories, fixture logs, public runtime metadata and scan records remain under `backend/.pytest_cache/assistant-m8-remediation-2/`. Only requirements, the documented Python minimum and these review notes changed; nothing was staged, committed or pushed. All M8 release gates and earlier platform/operations deferrals remain unchanged.

Compatibility sources: [aiohttp](https://docs.aiohttp.org/en/stable/changes.html), [filelock](https://py-filelock.readthedocs.io/en/latest/changelog.html), [OAuthLib 4.0.1](https://github.com/oauthlib/oauthlib/releases/tag/v4.0.1), [Soup Sieve](https://facelessuser.github.io/soupsieve/about/changelog/), [OpenTelemetry 1.45.2](https://github.com/open-telemetry/opentelemetry-python/releases/tag/v1.45.2), [urllib3](https://urllib3.readthedocs.io/en/stable/changelog.html). Installed wheel metadata, exact lock changes and public OCI runtime metadata are retained with local evidence. License/notice and native-provenance review remain separate release requirements.

## Follow-up: mobile/build-tool dependency findings (2026-11-29)

Baseline `206d968`. All five mobile/tooling findings from the initial review are addressed in this lockfile:

| Package    | Previous | Updated / removal                               |
| ---------- | -------- | ----------------------------------------------- |
| adm-zip    | 0.5.18   | 0.6.1, scoped to Sherpa 2.0.1's installer       |
| glob       | 13.0.6   | 14.0.6                                          |
| minimatch  | 10.2.6   | 11.0.9                                          |
| node-forge | 1.4.0    | 1.4.4                                           |
| zod        | 3.25.76  | Removed by updating Expo CLI 58.1.15 to 58.1.18 |

The CLI update stays within Expo 58.0.19's existing dependency range and removes its Zod dependency, avoiding a forced Zod 4 substitution. Exact npm overrides select the reviewed versions; the ZIP override is limited to the pinned Sherpa wrapper. Glob/minimatch cross their parents' original version ranges, so their CommonJS APIs and actual Expo consumers were checked before application. Review/remove these overrides when upgrading Expo/Sherpa or when upstream parents adopt compatible fixes; they are not permission to apply arbitrary future majors. Related CLI/config, matching and schema-tool dependencies update as required by npm's resolution. No new direct runtime feature dependency was added.

Expo 58.0.19, React 19.3.0, React Native 0.88.0, Sherpa wrapper 2.0.1 and the selected native Android module/version set are unchanged. Seven existing Sherpa native inputs, including its six Android shared libraries, retain their SHA-256 hashes. Native preservation is not a new provenance attestation or compilation/phone pass. Application commands, wake phrase/model, consent, confirmations, permissions, endpoints and environment files are unchanged.

Validation:

- An isolated clean `npm ci --ignore-scripts` install passed before applying the manifest/lock. The actual mobile installation was then updated offline with scripts disabled, preserving the existing Sherpa binaries. Both npm dependency trees passed `npm ls --all`; the applied lock is byte-identical to the tested candidate. Public registry entries retain npm integrity verification.
- A fresh OSV scan of **496 unique public npm package/version pairs** in the resulting mobile graph returned **no advisory matches**, including its newly resolved supporting packages. Local `assistant-core` was excluded from the public query. This is a dated scan, not a claim that vulnerabilities cannot exist. Root/web/backend locks were unchanged by this batch; Chroma remains open as documented above.
- **Six focused integration checks passed:** synchronous/asynchronous glob parity; minimatch/Expo fingerprint ignore behavior; Android/iOS project-file discovery; Sherpa's ZIP extraction API; Expo certificate signing with tamper rejection; and Android native-module/version selection. Windows path separators were normalized in the discovery comparison, with resolved paths and file contents checked. Temporary signing keys stayed in memory.
- **102 client tests passed**, covering build isolation, security clients, wake, voice, platform boundaries and operations. Mobile TypeScript and Expo's offline `install --check` passed. No backend or unchanged manual phone batch was rerun.
- An offline Android **JavaScript export** completed with exit 0, using fixture settings, one worker and no minification/bytecode. This was not an APK/native build, EAS build, OTA update or deployment. Both baseline and candidate Expo CLIs stalled on exit inside the Windows sandbox; bounded host checks completed normally for both, and the final host export completed normally. No application workaround was introduced for that sandbox restriction. The Node test runner's sandbox spawn restriction was handled by running the same tests in one process.

No live model/provider request, production connection, cloud credit, phone access or Mac/iPhone build was used. The disposable candidate project and export outputs were removed after verification; small scan, dependency, hash and check records remain under `backend/.pytest_cache/assistant-m8-mobile-remediation/`. Only `mobile/package.json`, its lockfile and this review changed; nothing was staged, committed or pushed.

This closes the five listed mobile dependency matches at this scope. Chroma's unresolved upstream finding, native download provenance, distribution licenses/notices, final artifact/source proof and all other A-F/platform/wake/operations acceptance remain open. In particular, Node dependency scanning does not inventory native Maven/Apple/model binaries or close Apple compilation and testing.

Sources: [npm overrides](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#overrides), [Expo CLI changelog](https://github.com/expo/expo/blob/main/packages/@expo/cli/CHANGELOG.md), [adm-zip releases](https://github.com/cthackers/adm-zip/releases), [glob security release](https://github.com/isaacs/node-glob/releases/tag/v14.0.2), [minimatch security release](https://github.com/isaacs/minimatch/releases/tag/v11.0.1), [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). Exact public npm metadata and tested dependency paths are retained in local evidence.

## Follow-up: Android native installation verification (2026-11-29)

Baseline `5418b38`. The configured Android workflow now uses the native files already shipped in the pinned npm package, with dependency lifecycle hooks disabled. No new downloader, dependency, engine/model upgrade, runtime permission or provider scope was added. The upstream fallback installer is not invoked by setup or prebuild.

Trust records:

- `mobile/native-dependencies.json` pins the wrapper's npm SHA-512 integrity, Sherpa 2.0.1 / ONNX Runtime 1.28.2, and 29 SHA-256/size records: six Android libraries, 22 include files and Android build metadata.
- The upstream release API reports a 79,982,064-byte archive with SHA-256 `6d9a0355d529104895ee9d0ae67d1f466392a3994178b71a7ccc5c9636cf5dc1`. The archive was downloaded once for review and verified against that digest. All 29 selected entries match both the existing installation and the exact published npm tarball authenticated by the project's pinned SHA-512 integrity. Fresh Android setup therefore needs no external prebuilt download or vendor hook.
- GitHub reports the release as mutable. The reviewed digests are committed pins, not fetched/accepted dynamically at build time. This establishes byte provenance to the reviewed npm/GitHub publications; it is not an independent publisher identity audit, signed build attestation, native/Maven SBOM or reproducibility proof.

Enforcement:

1. `mobile/.npmrc` disables dependency install scripts; root `setup:mobile` explicitly installs with hooks disabled and runs `native:check`. The verifier checks installed wrapper/native versions, npm-lock integrity, exact file sizes/hashes, regular-file paths and an allowlist of JNI/header inputs. Missing/changed files, symlinks/junctions, extra libraries/headers and wrapper/lock substitutions fail closed. Verification is read-only and never downloads or repairs files.
2. `.easignore` continues to exclude `.npmrc` and credentials. The standard first-party `eas-build-pre-install` hook recreates only `engine-strict=true` / `ignore-scripts=true` before npm installation. It refuses an existing custom/unsafe policy rather than overwriting it. Private npm auth remains outside the project file. Explicit trusted npm scripts still run; dependency pre/post-install hooks do not.
3. The existing Expo plugin verifies Android inputs during prebuild even when foreground wake is off, since Sherpa is still linked as an Android dependency. Direct Gradle builds attach the same read-only verification task to both Sherpa and wake-module `preBuild`; the local launcher checks before preparation/build as well.
4. The existing artifact source boundary now includes these native inputs and the verifier/policy/lock. Concurrent or later native input changes invalidate snapshot equivalence. Existing APK proofs are not rewritten and no old binary gains retroactive acceptance.

The CLI is `npm --prefix mobile run native:check`. Restoring a damaged installation uses `npm ci --ignore-scripts` from the mobile directory, followed by verification; no unverified fallback or manual native rebuild is accepted by the pins. Updating the wrapper/native release requires reviewing and replacing the lock records and rerunning checks. A developer who changes trusted source or deliberately overrides npm policy remains outside this local control's trust boundary.

**Verification:** 102 client/native-verifier tests, 16 artifact tests and two model tests passed (**120 total**). These include corrupted/missing/extra native inputs, shadow headers, junctions, wrapper/integrity changes, malformed paths, EAS bootstrap refusal of custom policy, prebuild verification with wake off, and native file changes invalidating source proof. The real read-only verifier passes all 29 installed inputs. Offline npm fixtures passed both default hook blocking and EAS-style policy generation before install, without executing their synthetic vendor hooks. Python parsing, PowerShell syntax and diff checks passed. The **live Gradle wiring/task check remains pending for insufficient free RAM**; its memory precheck prevented starting Gradle. Do not report the native-build verification complete until that check passes. No new APK or native compilation was attempted.

Evidence is under `backend/.pytest_cache/assistant-native-provenance/`; small metadata, hash records, test logs and the pending Gradle assertion are retained. The review-only archive and synthetic install fixtures were removed after their checks. No cloud build, production connection, phone access or live provider request was used. Sherpa Apple autolinking remains disabled; Apple binaries/compilation and all independent/license/platform/operations release gates retain their existing pending/deferred status. This addresses the Android unverified-install path without claiming complete native supply-chain/release acceptance.

Sources: [public release metadata](https://api.github.com/repos/deeeed/audiolab/releases/tags/sherpa-onnx-prebuilt-v2.0.1), [npm package metadata](https://registry.npmjs.org/@siteed%2fsherpa-onnx.rn/2.0.1), [npm ignore-scripts behavior](https://docs.npmjs.com/cli/v11/using-npm/config#ignore-scripts), [EAS pre-install timing](https://docs.expo.dev/build-reference/npm-hooks/), [Expo native mods](https://docs.expo.dev/config-plugins/mods/). The first-party checks run independently of dependency lifecycle hooks; custom external build workflows must preserve these steps and gates.

## M8-S1-03 / M8-S1-05 follow-up: permissions and native notices — 2026-11-29

Baseline `542d298`. This focused batch changes the Android source permission policy and pins existing notice links to the reviewed releases. It does not rebuild or alter the installed code-15 APK, enable production actions/wake, change dependencies or close any A-F gate.

### Android permission policy

`mobile/app.json` now blocks `android.permission.SYSTEM_ALERT_WINDOW`, `android.permission.READ_EXTERNAL_STORAGE` and `android.permission.WRITE_EXTERNAL_STORAGE` for normal, production and online test builds. The offline verification variant inherits that policy and retains its additional network/audio-action/Clock denials. This removes duplicate policy lists rather than adding another permission plugin.

The reviewed application has no overlay feature. Both chat attachments and profile images use `expo-document-picker`; its installed Android implementation uses `ACTION_OPEN_DOCUMENT` with `CATEGORY_OPENABLE`, then copies selected content into app cache. The [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) grants access to the user's selected files without broad storage access. Existing private reminder storage needs neither permission. Microphone, notifications, audio settings, boot delivery and Clock intent permissions are preserved for their existing flows.

[Expo's blocked-permission policy](https://docs.expo.dev/guides/permissions/) generates manifest merger removal directives, including for declarations inherited from dependencies. The new contract check exercises the installed Expo transform in memory across normal/production, offline and online test configurations: each unwanted grant becomes a single removal directive, microphone access survives, retained action permissions are not blocked, and repeat transformation is idempotent. Existing identity/isolation and native opt-in checks also pass.

**M8-S1-03 remains open for compiled-release verification.** No prebuild, manifest merge, native build or phone test ran. Generated debug manifests and historical APK inspection results are not edited. On the next required release build, inspect the merged manifest/APK for absence of these three permissions and smoke-check attachment/avatar selection. Source configuration and an in-memory transform do not establish the final artifact's permissions. No repeat of unchanged action tests is requested by this source-only batch.

### Android wake license inventory

| Component / shipped material                     | Evidence checked                                                                                                                                                                                                                                                                                                        | Notice status                                                                                                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@siteed/sherpa-onnx.rn` 2.0.1 wrapper           | The [release-tagged root license](https://github.com/deeeed/audiolab/blob/sherpa-onnx-prebuilt-v2.0.1/LICENSE) is MIT, copyright 2024 Arthur Breton. Installed npm package metadata agrees; the package does not include that license file.                                                                             | Existing bundled `MIT.txt` matches upstream after whitespace normalization. NOTICE now links to this version instead of `main`.                                   |
| Sherpa 2.0.1 engine / three ABI JNI libraries    | [Version-specific Apache-2.0 text](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.1/LICENSE); binary hashes and published archive mapping remain in `mobile/native-dependencies.json`. This is not a reconstruction of the linked third-party graph.                                                                   | Existing `APACHE-2.0.txt` matches upstream after whitespace normalization. Further linked-component notices remain to be established.                             |
| English GigaSpeech KWS 3.3M model, 2024-01-01    | Prepared assets retain the upstream `MODEL-README.md` declaring Apache License 2.0; archive/file pins remain in `scripts/assistant_wake_model.py`.                                                                                                                                                                      | Existing Apache text/model README retained. Model-specific rights review is separate from the engine's license.                                                   |
| ONNX Runtime 1.28.2 / three ABI shared libraries | Sherpa's [pinned Android CMake recipe](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.1/cmake/onnxruntime-android-aarch64.cmake) selects `csukuangfj/onnxruntime-libs`' Android archive. Its SHA-256 was verified and its arm64-v8a, armeabi-v7a and x86_64 runtime libraries match all three installed files exactly. | Existing Microsoft MIT attribution retained. **Complete version-matched third-party notices are missing; public distribution remains blocked on resolving this.** |

The inspected runtime archive is `onnxruntime-android-1.28.2.zip`, 33,765,715 bytes, SHA-256 `01518867f78241138b6aa25925802e843a4fa9085af8d303d49e35bbb52aff4d`. It contains no license or notice file. The wrapper's prebuilt inputs likewise contain no license/notice files. Its packaging [workflow at the release tag](https://github.com/csukuangfj/onnxruntime-libs/blob/v1.28.2/.github/workflows/android-shared.yaml) uses Microsoft's version-tagged sources and replaces runtime libraries in an AAR, with an AAR-version fallback. That recipe is not proof of the particular run or of complete notice coverage.

The installed arm64 runtime embeds `git-commit-id=33ca962`. At review time, Microsoft's `v1.28.2` tag, that short commit and their `ThirdPartyNotices.txt`/license paths were not retrievable (HTTP 404). Do not substitute notices from `main`, assume a different release matches, or infer that the project's MIT license covers every linked dependency. Obtain the matching source/build revision and third-party license bundle from the binary publisher, validate their mapping to these pinned files and package the required notices before distribution. This gap does not establish malicious code or an incompatible license.

The existing Gradle asset mapping includes `../licenses` and `../model`; the full existing MIT/Apache texts, revised NOTICE and upstream model README therefore remain build inputs. No license terms were rewritten, new dependency added or native binary replaced. Exact packaged asset inspection remains part of the next artifact build.

**M8-S1-05 remains open.** This is the Android assistant wake subset, not a complete app SBOM, Maven/React Native/Android runtime notice inventory, Apple inventory, source-offer assessment or legal/store approval. Those release requirements remain explicit; Apple Sherpa linking stays disabled.

**Verification:** 55 focused build-isolation, native-input, platform and wake tests passed, including the new permission/manifest-transform contract; diff checks passed. Upstream MIT/Apache comparisons, archive hash and all three runtime byte comparisons passed. Small metadata/hash evidence is retained under `backend/.pytest_cache/assistant-license-permission-review/`; the review-only runtime archive was removed after inspection. No provider calls, app/backend imports, cloud build credits or production/phone access were used. The earlier live Gradle guard check is still pending for insufficient RAM, independently of these passing source checks.

## M8-S1-02 / M8-S1-03 live Gradle follow-up — 2026-11-29

Baseline `8557600`. The previously pending live native-input guard check **passed** on local Gradle 9.4.1 / JDK 21. This supersedes the earlier RAM-related pending status for that specific check. The host-project assertion confirms both Sherpa and `assistant-wake` `preBuild` tasks depend on `verifySherpaNativeInputs`; executing the real task verified all 29 pinned Android native inputs without downloads or dependency install hooks. The Gradle log reports `BUILD SUCCESSFUL` (33 actionable tasks, including build-plugin preparation).

The verification init script is scoped to the host Android project, excluding Gradle's included plugin builds. The completed bounded run used one worker, a 384 MB Gradle heap, 256 MB metaspace and in-process Kotlin compilation. An earlier attempt was stopped when separate compiler daemons consumed available memory. These are review-only process settings; no tracked build settings, runtime feature flags, dependency pins or native libraries were changed.

The **local release-manifest merge also passed** (`:app:processReleaseMainManifest`, 89 actionable tasks). The installed Expo blocked-permission mod processed an isolated copy of the existing test project's main manifest; a review-only Gradle init script selected that copy without changing the original. The merged XML contains none of `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE` or `WRITE_EXTERNAL_STORAGE`. Internet, microphone, audio settings, notifications, boot delivery and the Clock alarm intent permissions remain present. The output SHA-256 is `5301054c2cd65c3b85f93a011a53b303b272ea700db1a5c373e195ee938e7fa2`.

For this permission-only probe, the React Native JavaScript bundle task was disabled while preserving its generated-resource dependency ordering. No JavaScript bundle, app native compilation, APK assembly, signing or installation was performed. Gradle build-plugin compilation and manifest/code-generation preparation are separate from app compilation. An offline attempt identified the uncached Hermes release AAR; the successful run allowed existing Gradle repositories to retrieve it while Expo stayed offline. The cached `hermes-android-260318099.0.4-release.aar` is 85,432,291 bytes, SHA-256 `3e79e1232d198aed2d984cc6d9cb8a4f7eb1f94defd4391aef24eb89016579d8`. No dependency pin or source policy was substituted to obtain a pass.

This proves the source permission policy works with the installed Gradle/Android dependency graph in the **isolated test project's release build type**. It is not a clean production prebuild, binary-manifest/APK inspection, signed release or production acceptance. M8-S1-03 remains open for the final production artifact and attachment/avatar smoke check when a release build is required; no repeat phone batch is requested now. Release gates and the earlier APK's exact-source status are unchanged.

Evidence is retained in `backend/.pytest_cache/assistant-native-provenance/`; the temporary review harness was removed in the cleanup recorded below. The historical code-15 APK still has SHA-256 `8e5d1f3631cf6a778f25bd7278806a6b2ba0df4b0099a55f4bccc0c63e3d47ab`; its proof is not rewritten. No phone, backend, provider or EAS build was used. This Gradle result does not close the missing native notices, final artifact acceptance, Apple deferrals or other A-F gates.

## M8-S1-05: recovered ONNX Runtime source notices — 2026-11-29

The earlier **source-notice retrieval gap is resolved** for the bundled ONNX Runtime 1.28.2 libraries. All three installed architectures (`arm64-v8a`, `armeabi-v7a`, `x86_64`) embed `git-commit-id=33ca962`. The binary publisher's [source fork resolves that ID](https://github.com/csukuangfj/onnxruntime/commit/33ca9628233dc8f002435e868d4c2e9f82766ca1) to full commit `33ca9628233dc8f002435e868d4c2e9f82766ca1`, tree `7841f821d01a42a4ae981810242278258898e61f`. Its `VERSION_NUMBER` confirms `1.28.2`. Microsoft's earlier URLs still returned 404; these files were recovered from the publisher's matching commit, not from another release or `main`.

The [source MIT license](https://github.com/csukuangfj/onnxruntime/blob/33ca9628233dc8f002435e868d4c2e9f82766ca1/LICENSE) and [aggregate third-party notices](https://github.com/csukuangfj/onnxruntime/blob/33ca9628233dc8f002435e868d4c2e9f82766ca1/ThirdPartyNotices.txt) are copied without edits/filtering into `mobile/modules/assistant-wake/licenses/assistant-wake-notices/`. This replaces the previous generic runtime MIT text with the exact source text. The large new file is required notice material, not application logic. Source file bytes were verified against both SHA-256 and their Git blob hashes in the pinned commit's tree:

| File                                  |   Bytes | SHA-256 of upstream LF bytes                                       |
| ------------------------------------- | ------: | ------------------------------------------------------------------ |
| `ONNXRUNTIME-MIT.txt`                 |   1,073 | `2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c` |
| `ONNXRUNTIME-THIRD-PARTY-NOTICES.txt` | 325,054 | `0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2` |

`mobile/native-dependencies.json` now records the source commit, version, URLs and notice hashes. The existing native-input verifier also requires both notice entries and files, rejects version drift, changed/missing text and paths outside the asset boundary, and accepts only CRLF-to-LF differences for Windows checkouts. It does not download/repair files or execute install hooks. The existing setup, prebuild and Gradle guard paths therefore cover these notices without another tool/dependency or new runtime flag.

**Verification:** 58 focused native-input, build-isolation, platform and wake tests passed. The real offline `:assistant-wake:verifySherpaNativeInputs :assistant-wake:mergeReleaseAssets` run passed (34 actionable tasks); it checked all 29 binary/header/metadata inputs plus both notices, with both native projects' guard dependencies still asserted. The merged release assets contain both pinned texts and the updated NOTICE byte-for-byte. No JavaScript bundle, app native compilation, APK assembly, EAS credit, phone test, production/backend access or live provider request was needed. Public source metadata/downloads and ignored local build/cache outputs are the only external/build side effects. Recovery and asset evidence are retained in `backend/.pytest_cache/assistant-license-permission-review/notice-recovery.json` and the native-provenance Gradle logs.

**M8-S1-05 remains open for the wider distribution review.** The recovered file is upstream's aggregate set; it does not establish which optional components are linked or satisfy every applicable source-access obligation by itself. Complete the build-specific linked-component/source-obligation assessment, remaining Sherpa/Maven/React Native/Android/Apple inventories and final APK notice inspection before public distribution. Embedded revision strings and matching source objects are not a reproducible-build or signed-binary attestation. No A-F gate, production feature setting or Apple deferral changed.

## Native dependency notices and code-16 verification — 2026-11-30

Continued from `8134042` after the usage-limit interruption; the interrupted APK preparation did not execute. Existing approved Android testing boundaries, INR 0 provider budget, deferred Apple checks and disabled production execution/wake are preserved.

### Remaining native sources

[The versioned Sherpa inventory](sherpa-native-license-inventory.json) records ten source-recipe dependencies: kaldi-native-fbank 1.22.4, KissFFT commit `febd4caeed32e33ad8b2e0bb5ea77542c40f18ec`, kaldi-decoder 0.3.0, kaldifst 1.8.0, OpenFST 1.8.5-2026-07-09, simple-sentencepiece 0.7, utf8proc 2.12.0, nlohmann JSON 3.12.0, hclust-cpp 2026-02-25 and Eigen 5.0.1. All ten archives were retrieved and matched the SHA-256 values in the pinned CMake recipes. The inventory retains source/archive URLs, hashes and original license file hashes; it distinguishes recipe evidence from an independent binary/linker attestation.

Sherpa puts its own CMake module directory first, so the nested decoder's `include(eigen)` and `include(openfst)` select Sherpa's recipes. The decoder's standalone Eigen 3.4.0 recipe must not be substituted for the selected Eigen 5.0.1 source. This conclusion follows the reviewed module search order; no new native rebuild or claim about an undocumented publisher override is made.

The original license texts, including Unicode data terms and Eigen's accompanying notices, are bundled in `SHERPA-THIRD-PARTY-NOTICES.txt` (109,178 bytes; LF SHA-256 `ca4edf4d8382027c55cf55bc02016cba5277a1c87220f2c0c9d9a4fc5be2fa93`). Source locations and exact source-archive hashes accompany each component. Eigen's [MPL-2.0 section 3.2](https://www.mozilla.org/en-US/MPL/2.0/#distribution-of-executable-form) requires source availability and informing recipients how to obtain it; public distribution still needs an approved recipient-access/source-retention process. This is not a claim that adding an asset alone completes every obligation.

The existing native guard now requires the Sherpa notice bundle, checks its hash, and binds notice records to both Sherpa and ONNX Runtime versions. The single-file `.gitattributes` rule preserves the copied legal text's original bytes/whitespace; it does not relax checks for project code. Runtime dependencies, native binaries, wake phrases, provider scopes and phone controls are unchanged.

### Android dependency declarations

[The Android runtime inventory](android-runtime-license-inventory.json) records 159 external components resolved from the test project's `releaseRuntimeClasspath`. All now have license-declaration evidence from cached POMs, inherited POMs, the exact JAR notices, matching installed Expo package versions, versioned supplier sources or the javax.inject 1 source archive. Seven components declare Android SDK supplier terms; these are explicitly flagged for distribution review and are not relabeled as open-source licenses. The inventory is not a statement that every resolved component has bytes in the APK, nor a complete inventory of native code inside React Native/Hermes or other AARs. Apple resolution remains deferred.

### Local test build policy

The generated test project's main/debug manifests still contained older overlay/storage declarations, despite the updated Expo source policy. `assistant_local_android.py` now reapplies `app.json`'s reviewed blocked permissions to both source sets during every local preparation, removing stale grant/max-SDK declarations before adding merger removal directives. Existing microphone and action permissions remain untouched. The fixture checks both source sets, repeated preparation, stale `uses-permission-sdk-23` removal and preservation of microphone access. The APK inspector now rejects the three unwanted permissions as well.

The test artifact advances to code 16 (`1.4.3-assistant-test16`) so the historical code-15 APK and its proof remain separate. Source preparation, copying and inspection continue to share one artifact identity. The existing exact source fingerprint and pre/post-copy checks remain in force. This is an internal debug/test-CA artifact, not a public production release.

Before the build, 58 focused client/native tests, 16 offline artifact/readiness tests, Python lint and type checks passed. The bounded local build and first-party APK inspection then passed: 480 Gradle tasks (34 executed, 446 up-to-date). All three native unit-test tasks succeeded; their XML reports contain 56 cases with no failures/errors (7 voice, 47 device security, 2 platform), including unchanged cached results. No EAS credits, live Gemini call, production connection or phone access were used.

The verified output is `backend/.pytest_cache/assistant-local-android/Contexify-Assistant-M8-Wake-Test-1.4.3-16.apk`, 97,015,632 bytes, SHA-256 `8c75806bb9a684114e9c6214bcee1afadb36fcbf2762d01a3236c060bbecec4c`. Package `ai.contexify.app.assistantvolumetest`, the existing test signing identity, test-only TLS scope, embedded model/keywords, required permissions and all three pinned notice assets pass inspection. Overlay and broad storage permissions are absent from the actual APK, not merely its source configuration. The 253-file source proof is `9c672e785fe7e3447c3f50469992f51fdaa7616771126465d08f9c8abcbe9e51`; pre/post-build checks and comparison to the current Gradle output passed. The historical code-15 file and saved inspection remain separate.

The packaged arm64 Sherpa JNI library matches the reviewed input byte-for-byte. Android strips the ONNX Runtime library: both NDK 27.1 `llvm-strip --strip-unneeded` and `--strip-debug` reproduce its APK bytes exactly from the pinned input. The packaged runtime also equals code-15's packaged runtime. This is expected packaging postprocessing, not a native version change or an unexplained substituted library.

The newly generated source map identifies 43 JavaScript package/version entries; the inventory records their declarations and lock integrities. Its generated bundle SHA-256 matches `assets/index.android.bundle` inside the inspected APK. This still does not inventory every transitive native component or font inside those packages. Supplier SDK terms, full app-level notice/source-access review, independent public-release acceptance and deferred Apple work remain open. The optional comparison against a live backend Gemini key was not performed (`gemini_key_bundled: not_checked`); it is not claimed as a passed secret scan. The inspector did verify that local test private TLS/storage keys were absent.

Detailed build, immutable code-16 inspection, source-archive and postprocessing records are under `backend/.pytest_cache/assistant-native-license-inventory/`. The candidate digest in `release-evidence.json` now identifies code 16; A-F gate and smoke statuses are unchanged. The attachment and avatar chooser/selection checks are now user-reported passed within the limited scope recorded below. This is not complete upload or whole-device acceptance. Previously accepted command/voice flows are not requested again merely for these changes. The other distribution requirements keep M8 and public release on hold.

The readiness CLI returns the expected `hold` (exit 1): A-F gates remain pending, the artifact is an internal test build, and live-key comparison remains unchecked. The new artifact digest and current-source proof pass; there is no stale-artifact/source blocker for this inspected candidate. `runtime_authority` remains `none`.

### Phone-test instruction correction — 2026-11-30

The user reported attachment upload failure during the requested picker check. Code inspection confirms both attachment and avatar selection use `DocumentPicker.getDocumentAsync` with `copyToCacheDirectory: true`, then automatically call their upload handlers. Pressing Send is not required to start that upload. The isolated assistant backend intentionally exposes no media/document/avatar upload routes. Therefore an attachment preview, avatar update or successful server upload cannot be the acceptance condition for this setup. The earlier instruction to expect an attachment preview was incorrect.

For this permission check, confirm the system chooser opens and lets the user choose a synthetic file, distinguishing a picker/cache-copy permission error from a later unsupported-upload or connection error. The report of an upload failure alone is not recorded as a full phone pass; picker/selection confirmation is still needed. The avatar path also auto-uploads, so do not ask the user to repeat it expecting upload success. Full upload behavior needs its own supported isolated environment if it is later tested. No upload route, production endpoint or app permission is added to make this limited check pass.

The user subsequently confirmed that the attachment picker allowed file selection and the error occurred only when the upload was attempted. The user also confirmed image selection in the avatar picker and supplied a screenshot showing **Upload Failed — Not Found**. That response is consistent with the absent `/api/v1/user/avatar` route in this isolated host; it does not indicate a storage-permission error. Record **both attachment and avatar chooser/selection: user-reported pass on code 16**, within this limited permission check. This is not successful upload/backend acceptance, instrumented traffic evidence or whole-device acceptance. No further picker retry is requested for this change; all broader release gates retain their status.

### Review cleanup - 2026-11-30

Removed 27 disposable review files (about 14.5 MiB): downloaded source archives, one-off runners and Gradle tasks, temporary manifest fixtures, superseded intermediate reports and failed-attempt logs. Retained the copied legal/source evidence, successful verification records, APKs, reusable build/security tools and regression checks. Backend state, credentials, SDKs and dependency caches were not cleanup targets.

Removed redundant cache listings, null parent fields and repeated scope/basis text from the inventories; the Android inventory shrank from 83,223 to 66,887 bytes. All 159 Android components, 43 JavaScript entries, ten native recipe components and their license/provenance evidence remain. The native-input guard and artifact preparation/inspection regression passed; current APK bytes and source proof are unchanged. No rebuild or repeated phone test is needed for this cleanup. Broader M8/public-release gates retain their existing status.

## Combined M8 follow-up - 2026-11-30

The user authorized handling M8-R1/R2/R3 together. [Combined results and outstanding verification](m8-operations.md#combined-local-verification---2026-11-30) record 127 passing backend tests, 14 platform checks, frontend type checking and a real isolated Edge preview smoke check. Four focused regression methods extend existing modules: pre-revocation backup quarantine, historical private-key loss/recovery, post-backup deletion reconciliation and a 32-request fake-provider burst. SQLite/loopback-Turso and existing iOS-backend variants retain their fixture scope; no hosted database, physical platform, live provider, independent assessment or release approval is inferred.

The actual code-16 file-level inventory now covers 22 native libraries and 19 fonts. Twelve native files match cached AAR inputs directly or after NDK stripping; all 22 match the retained stripped build output, and every font matches its pinned vector-icons package file. Embedded font metadata is evidence of identity, not a substitute for complete font-specific copyright/license texts. Missing static-native/font distribution notices remain explicit; the completed Sherpa legal recovery is not repeated. Seven Play Services supplier declarations and Eigen/source-retention approval keep their existing boundaries.

Both [Chroma code-injection](https://github.com/advisories/GHSA-f4j7-r4q5-qw2c) and [tenant-authorization](https://github.com/advisories/GHSA-2wm9-hf6c-p5cr) advisory records still list no patched version at this review. The fixed embedded client, application ownership checks and repository Docker entrypoint remain the proposed mitigation evidence, not a verified deployment or accepted-risk signature. No dependency replacement, version downgrade, broad suppression or new runtime flag was introduced.

The recovery drill exposed a procedure detail: explicitly remove restored challenge/security-session rows rather than relying on foreign-key cascades across adapters. The corresponding runbook now records the tested transaction and the need for an independent post-backup deletion/revocation journal. Restored credentials/data without that reconciliation remain a hold. These changes add tests, inventory evidence and operational instructions; runtime application behavior and A-F evidence statuses are unchanged.

## Approved containment and measurement follow-up - 2026-11-30

See the [single operational follow-up](m8-operations.md#approved-local-performance-and-distribution-follow-up---2026-11-30) for the current consolidated scope and phone batch. The top disposition table and earlier APK records retain their dated verification scope.

Chroma's actual embedded constructor now denies reset, disables optional telemetry and omits the implicit embedding function. Twenty-two selected vector/document regression tests pass; a disposable real Chroma probe verifies caller vectors and reset denial. No local-storage removal, remote Chroma server, model download, version downgrade or new command gate was introduced. This does not patch the upstream server advisories or grant risk acceptance.

A real loopback TLS/reverse-proxy test of the application security, planning-grant and logout endpoints passes, including hostile forwarded-header overwrite. Nine actual Edge checks pass across secure/HttpOnly cookies, valid access, invalid CSRF, consent revocation and logout. All identities/state are synthetic, and no configured provider/database or public service is contacted. External deployment settings and operator approvals remain unverified.

The additional pinned Android runtime/font bundle contains 41 supplier legal sections; the reader exposes all four bundles offline. Direct icon imports remove 16 unused font families, reducing the Metro-exported font bytes by 2,323,860 before APK compression. The original code-16 22-native/19-font mapping remains historical; a new source-bound artifact is required for the changed binary. Static source recipe correspondence and notice retention are not independent binary attestation or complete distribution authorization.

The user explicitly authorized an opt-in local summary-only performance check, one local APK and a consolidated S25 batch, without USB access. The new tool reuses bounded foreground capture without recognition/planning/execution; baseline capture stays off. Consent withdrawal, close/background and account changes cancel and clear ephemeral results. No audio/transcript/report is stored or uploaded. CPU/PSS/heap/charge-counter summaries have explicit sampling and whole-phone battery limitations; short or zero charge changes cannot be counted as battery-life acceptance. The normal wake model, phrase, feed/settings and action approval stay unchanged.

Final code-17 artifact inspection and current-source rehash passed, including exactly three fonts and all seven legal files exposed through four reader sections. The verified APK hash is `885f32a49128df5568cd1879350d4722f901de5cbf6fbd57b64d25e080941a95`. See the [verified delivery record](m8-operations.md#verified-delivery-internal-apk-17). The [S25 phone results](m8-operations.md#s25-phone-results---2026-11-30) now record screenshot-backed baseline/wake summaries and user-confirmed notice opening/background cleanup. This functional batch is user-reported passed; short, separate samples do not establish performance/battery-life targets or public-release approval.
