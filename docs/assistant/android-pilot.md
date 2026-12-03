# PC-backed Android pilot preparation

Authorized 2026-12-03. The user selected the existing PC test backend. This is an internal, PC-backed rehearsal using the implemented app, not production enablement, a hosted staging deployment or approval to distribute publicly.

## Reused app and scope

- Use the existing **Contexify Volume Test / APK 23**. It already contains the normal app screens and the approved assistant flow. Its separate package, test database, account/key material, pinned LAN certificate and disabled OTA updates remain unchanged. No new build, variant, dependency or per-command feature flag is needed for this preparation.
- Production app configuration, production backend/data and release evidence are unchanged. Existing action approvals and explicit public/synthetic-only AI consent remain authoritative. Do not use real private commands for live planning.
- [Hands-free implementation](hands-free-mode.md) is complete for sequencing. Its [three saved phone checks](hands-free-pending-tests.txt), Apple verification, UX and custom wake phrases remain deferred. Deferral does not supply release acceptance.

## Start or reuse the PC backend

Turn on Windows Mobile hotspot and connect the S25. From the repository root run:

```powershell
.\backend\venv\Scripts\python.exe -B scripts/assistant_local_backend.py --pilot
```

The command verifies the prepared state, hotspot address and the backend's pinned HTTPS identity. A healthy running backend is reused with its existing settings. If the connection is refused, it starts the existing isolated backend in the same terminal. Keep that terminal open; Ctrl+C stops a server started there. It does not install an auto-start service or restart after a PC/terminal shutdown.

New servers keep AI planning and account-copy storage off unless their existing explicit options are supplied. Reusing a running server does not enable, disable or otherwise change those options. For the previously approved public Flash-Lite evaluation and protected reminder account copies, use the existing options when starting a stopped server:

```powershell
.\backend\venv\Scripts\python.exe -B scripts/assistant_local_backend.py --pilot --live-planner --confirm-free-tier --flash-lite-evaluation --account-storage
```

This requires the retained protected test keys and confirmed free-tier account. It preserves the existing 30/day evaluation cap; a preflight makes no model request. Do not stop another running server just to change its profile without reviewing its current use.

For a read-only status check:

```powershell
.\backend\venv\Scripts\python.exe -B scripts/assistant_local_backend.py --pilot-status
```

Exit codes: `0` healthy/reused or normal server shutdown; status-only `1` stopped; `2` failed preflight or invalid options. The default host is `192.168.137.1`. An explicit private `--lan-host` must already match the installed APK and prepared TLS state; this command does not repoint the phone.

## Failure and concurrency rules

- A missing hotspot produces a connection instruction before server startup.
- Missing/linked state, bad TLS, an unexpected service, HTTP errors, redirects or timeouts stop preflight. Only connection refusal permits a new server. Health data is bounded and never printed; proxies and redirects cannot redirect the probe to production.
- The Windows startup lease and a second health probe prevent competing pilot launchers from starting the same stopped backend. The OS releases the lease on exit/crash; no stale PID is killed. An already healthy server is reused without acquiring a lease.
- Certificates, test accounts, protected keys and firewall policy are never recreated or relaxed by preflight. The existing standalone preparation/firewall tools retain their explicit boundaries.
- A successful PC check does not independently prove phone connectivity. Sign into the test app while connected to the PC hotspot; retain any reported connection error as a separate observation.

## Handoff and stop

Use only the current internal test account/app. Report failures against the saved checklist without repeating accepted phone cases. Stop hands-free mode and sign out when ending a session; stop a foreground backend with Ctrl+C when finished. A reused backend remains owned by its original terminal/process.

Moving from this local rehearsal to an actual staff/user pilot or the normal production package requires the existing release decisions and environment/artifact verification in [M8 operations](m8-operations.md#public-release-conditions). This command grants no runtime or release authority beyond the existing test setup.

## Verification - 2026-12-03

- **18 offline pilot tests passed**, including hostname/public-address refusal, TLS/identity/error handling, redirect prevention, healthy reuse, startup races, original entrypoints, explicit provider options and actual Windows startup-lock release/reacquisition. Application startup is mocked in the new launcher tests; they make no provider requests or configured-database writes.
- **4 existing local-backend isolation/key tests and 13 isolated configuration tests passed.** Changed-file Ruff, Python type checking and whitespace checks passed. No native app source, API schema, environment file, APK, cloud profile or production settings were changed.
- The actual PC `--pilot-status` invocation detected the missing hotspot address, printed the connection instruction and exited `2` before startup. Actual healthy-server reuse on this PC remains unverified until that address is available; offline tests cover that branch. This observation does not change the three deferred hands-free phone checks or claim phone connectivity.
