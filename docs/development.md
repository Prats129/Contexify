# Development and configuration

For features and platform limits, start with the [README](../README.md) and [Assistant guide](assistant/current-capabilities.md). The root, web, and mobile directories have independent npm lockfiles. Each client consumes the shared assistant package as a local file dependency.

## Local setup

Install Python 3.11.5 or later in the 3.11 series and a Node version accepted by the package manifests. Node 22.13+ in the 22 series is one option. See [Windows setup](../README.md#run-locally) for the root scripts.

The root Python scripts assume a Windows virtual environment. On macOS or Linux, use the following from the repository root. Copy the template only if you have no existing backend configuration.

```sh
npm ci --prefix frontend
python3.11 -m venv backend/venv
backend/venv/bin/python -m pip install --require-hashes -r backend/requirements.txt
cp backend/.env.example backend/.env
```

In one terminal start the API. In a second terminal, from the repository root, run `npm run frontend`.

```sh
cd backend
venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

Use `--host 0.0.0.0` when intentionally testing from a phone on your local network. Use the computer's reachable address in the client configuration and allow the local connection in your firewall. `localhost` on the phone refers to the phone.

For the mobile client, run `npm run setup:mobile` and copy [`mobile/.env.example`](../mobile/.env.example) to `mobile/.env` for a new setup. Set `EXPO_PUBLIC_API_URL` to the reachable backend origin, then run `npm run mobile`. Setup installs locked dependencies with install hooks disabled and checks the pinned Android wake inputs. Repeat the verification with `npm --prefix mobile run native:check`. The mobile start script uses Expo Go for development. Use a compatible native binary for custom modules.

## Environment variables

Use the checked-in [backend](../backend/.env.example), [web](../frontend/.env.example), and [mobile](../mobile/.env.example) templates as the starting point. Backend values can also be supplied as runtime environment variables. [Settings](../backend/app/core/config.py) defines the current defaults, validation, and resource limits.

| Setting                                               | Purpose                                                                                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`                                      | Server credential for Gemini text, vision, embeddings, and configured Live access.                                                  |
| `CLOUDFLARE_AI_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN` | Workers AI image generation and editing. These keys are separate from R2 credentials.                                               |
| `GOOGLE_CLIENT_ID`                                    | Expected Google ID-token audience. Pair it with the public client ID in the corresponding client configuration.                     |
| `BREVO_*` or `SMTP_*`                                 | Optional email delivery configuration for OTP and password reset. Configure a verified sender for your provider.                    |
| `DB_MODE`, `DATABASE_TYPE`, `VECTOR_STORE_TYPE`       | Local mode selects SQLite and ChromaDB. Cloud mode selects Turso and Pinecone. Use overrides for an intentional mixed setup.        |
| `STORAGE_MODE`, `DATA_DIR`                            | The template uses local files. Cloudflare mode uses R2. The default local data directory is `backend/data`.                         |
| `VITE_API_BASE_URL`, `EXPO_PUBLIC_API_URL`            | Backend origins without `/api/v1`. An empty web value uses the Vite proxy in development or the same origin when deployed together. |
| `CORS_ORIGINS`                                        | Allowed browser origins. Use explicit origins for separate hosting and when Assistant security is enabled.                          |

Configured cloud stores require their own credentials. A configured provider or model name does not guarantee availability. Keep secrets in server-side settings. Variables prefixed with `VITE_` or `EXPO_PUBLIC_` are visible in client bundles. Restart or rebuild the relevant client after changing these values.

Document ingestion defaults to 25 MiB per file and 2 million extracted text characters. The backend also limits chunk counts and concurrent ingestions. PDF parsing runs in a subprocess with limits on pages, duration, and concurrent workers. See [the settings](../backend/app/core/config.py) for the defaults.

Live voice is opt-in. Follow the [rollout guide](assistant/normal-app-rollout.md) for HTTPS, browser origins, client build flags, and backend admission settings. Use the [separate Android test setup](assistant/local-android-testing.md) for device controls and wake tests.

## Docker and mobile delivery

The root Dockerfile builds the web client and serves it with the API on port 7860. Its default database mode is cloud. For local stores, mount a persistent data volume and override the mode.

```sh
docker build -t contexify .
docker run --rm -p 7860:7860 -e DB_MODE=local -e STORAGE_MODE=local -v contexify-data:/data contexify
```

Set backend secrets at runtime. The Dockerfile accepts public web build arguments `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`, and `VITE_ASSISTANT_VOICE_ENABLED`. Local storage still requires provider configuration for features that use external AI or email.

Review [EAS profiles](../mobile/eas.json) and [app configuration](../mobile/app.json) before using the root deployment helpers. `npm run deploy:mobile` requests a preview Android APK, `npm run deploy:mobile:bundle` requests a production Android bundle, and `npm run deploy:mobile:ios` requests a production iOS build. The helpers can select the configured backend from `mobile/.env`. Check the target, account, and signing settings before invoking them. `npm run update:mobile -- "Describe the change"` publishes to the preview channel. Native code and configuration changes require a compatible binary. OTA updates target the configured channel and app-version runtime policy.

## Verification and maintenance

The following are representative offline checks with installed dependencies. Run them from the repository root. On macOS or Linux, use `backend/venv/bin/python` in place of the Windows Python path.

```powershell
backend/venv/Scripts/python.exe -B -m unittest discover -s backend/tests -p test_configuration.py
backend/venv/Scripts/python.exe -B scripts/generate_api_contracts.py --check
node tests/auth_clients.test.cjs
node tests/assistant_communications.test.cjs
node frontend/node_modules/typescript/bin/tsc --project frontend/tsconfig.json --noEmit --incremental false
node mobile/node_modules/typescript/bin/tsc --project mobile/tsconfig.json --noEmit --incremental false
```

After changing Pydantic schemas, run the [contract generator](../scripts/generate_api_contracts.py) and review the generated files in both clients and the shared package. Root `contracts:generate` and `contracts:check` use the Windows virtual environment. Update the Python hash lock using the command in [its header](../backend/requirements.txt) after intentional changes to [the direct pins](../backend/requirements.in).

Review fixtures before running other tests or diagnostic scripts. Older `backend/test_*.py` and `backend/verify_*.py` scripts may reach configured services. The database reset script deletes data. Use disposable stores for integration checks.
