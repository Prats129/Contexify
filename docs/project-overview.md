# Project documentation

Start with the [README](../README.md) for the project overview and Windows setup.

| Guide                                                                       | Contents                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Development and configuration](development.md)                             | Environment variables, local setup, Docker, build commands, and offline checks. |
| [Architecture](architecture.md)                                             | Package boundaries, request flows, and storage.                                 |
| [Assistant capabilities and test status](assistant/current-capabilities.md) | Voice, Android device tools, platform limits, and pending device checks.        |
| [Third-party licensing review](third-party-licensing.md)                    | Dependency and asset evidence, preserved notices, and distribution checks.      |
| [API reference](architecture.md#api-reference)                              | Generated OpenAPI docs and the chat streaming entry points.                     |

## Historical records

The [module map](module-map.md), [workflow audit](business-workflows.md), [coverage ledger](review-coverage.md), and [technical findings](audit/technical-findings.md) record the October 2026 audit baseline. The [audit roadmap](audit/prioritized-roadmap.md) reflects priorities at that revision. Recheck the current code before using these records to diagnose an issue.

The Assistant has separate [architecture and planning records](assistant/architecture.md), [early implementation checkpoints](assistant/early-implementation-checkpoints.md), [Android acceptance evidence](assistant/android-acceptance.md), and [operational release gates](assistant/m8-operations.md). The milestone labels record different batches. Use the capability guide above for the current device-control phases.
