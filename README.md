<h1 align="center">Contexify</h1>

<p align="center">
  A context-aware AI assistant for web and mobile, combining document Q&amp;A, web search, image tools, live voice, and Android device controls.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-28597A?style=flat&amp;logo=python&amp;logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/FastAPI-00695C?style=flat&amp;logo=fastapi&amp;logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/TypeScript-235A97?style=flat&amp;logo=typescript&amp;logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-26384A?style=flat&amp;logo=react&amp;logoColor=61DAFB" alt="React">
  <img src="https://img.shields.io/badge/Expo-312D4A?style=flat&amp;logo=expo&amp;logoColor=white" alt="Expo">
  <img src="https://img.shields.io/badge/Gemini-5140A2?style=flat&amp;logo=googlegemini&amp;logoColor=white" alt="Gemini">
</p>

<p align="center">
  <a href="#what-it-does">Features</a> &middot;
  <a href="#run-locally">Quick Start</a> &middot;
  <a href="#architecture">Architecture</a> &middot;
  <a href="docs/assistant/current-capabilities.md">Assistant Guide</a>
</p>

## What it does

Ask about an uploaded document, follow up by voice in the same chat, and return later to read the transcript and sources. Contexify uses the conversation and its attachments to choose how to answer. On supported Android builds, it can also carry out selected device actions or prepare a draft for you to review.

### Ask, research, and work with images

- **Contextual chat.** Ask follow-up questions or reply to an earlier message.
- **Document Q&A.** Retrieval-augmented generation (RAG) finds relevant passages in uploaded documents and cites them in the answer.
- **Automatic routing.** Auto mode uses the request and chat context to choose general chat, document retrieval, web search, or an image task. You can also select a mode directly.
- **Web search.** Answers use retrieved excerpts and link back to their sources.
- **Image tools.** Gemini answers questions about uploaded images. Cloudflare Workers AI generates images and edits them from a reference.

### Talk and control Android

- **Live voice in the same chat.** Opt-in Gemini Live streams audio in both directions and lets you interrupt a spoken reply. Signed-in chat history can include text, voice transcripts, sources, and recorded action outcomes.
- **Wake word and background voice.** Compatible Android builds use Sherpa-ONNX to detect **Hello world** on the phone. Choose whether wake opens a Gemini Live conversation or captures a private command locally. Background microphone access requires opt-in and follows Android lifecycle and lock-screen restrictions.
- **Native device actions.** Open supported apps, adjust media volume or Contexify's window brightness, control the torch or media playback, and manage reminders. Clock, Calendar, Maps, Spotify, and Wi-Fi or Bluetooth settings open in their respective apps or system screens.
- **Private calls and messages.** Say **“Private command”** in Talk or choose **Private wake commands** in Hands-free. Both use on-device speech and contact lookup to request a call or open an SMS or WhatsApp draft. Send the draft in the receiving app.
- **Assistant settings.** Open setup, support checks, or the local command fallback from Talk or Hands-free. Voice can open the existing alarm and reminder editors for review.

### Accounts and workspace

- Create and manage an account with password sign-in, optional Google sign-in, and email verification codes when email delivery is configured.
- Search, sort, and pin saved chats. Browse paginated message history or jump to the message a reply references.
- Reuse library documents across chats. The web app supports attachment previews and downloads, and both clients offer light and dark themes.

## Architecture

```mermaid
flowchart LR
    Web["React web"] -->|"HTTP, SSE, WebSocket"| API["FastAPI"]
    Mobile["Expo mobile"] -->|"HTTP, SSE, WebSocket"| API
    API --> Chat["Chat routing"]
    API --> Live["Live voice relay"]
    Chat --> RAG["Document retrieval"]
    Chat --> Search["Web search"]
    Chat --> Models["Gemini and Workers AI"]
    Live --> Search
    Live <-->|"Audio and events"| GeminiLive["Gemini Live"]
    API --> SQL["SQL chat and account storage"]
    API --> Files["File storage"]
    RAG --> Vectors["Vector index"]
    RAG --> Files
    Mobile -->|"Local speech, wake, reviewed actions"| Native["Android native modules"]
```

The [architecture and API guide](docs/architecture.md) explains the request paths and storage boundaries in more detail.

## Technology stack

| Responsibility          | Technologies                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Web interface           | React 19, TypeScript, Vite 8, Tailwind CSS 4                                                     |
| Mobile and native voice | Expo SDK 58, React Native 0.88, Kotlin, Sherpa-ONNX                                              |
| API and streaming       | Python 3.11, FastAPI, Pydantic, Uvicorn, server-sent events, WebSockets                          |
| AI providers            | Gemini for text, vision, and embeddings, Gemini Live for voice, Cloudflare Workers AI for images |
| Data                    | SQLite or Turso for SQL, ChromaDB or Pinecone for vectors, local disk or Cloudflare R2 for files |

[Backend](backend/), [web](frontend/), and [mobile](mobile/) build separately. Both clients use [assistant-core](packages/assistant-core/) for shared contracts, validation, and conversation logic.

## Run locally

Use Python **3.11.5+ in the 3.11 series**, Node **22.13+ in the 22 series** or another version listed in [the package manifest](package.json), and npm. On Windows, start from the repository root in PowerShell.

```powershell
npm ci
npm run setup
```

Create the backend environment file if you are setting up a new checkout.

```powershell
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

The template selects local storage. Set `GEMINI_API_KEY` in `backend/.env` for Gemini text, vision, and embeddings. Workers AI, email, and Google sign-in use separate settings. Start the API and web client together.

```powershell
npm run dev
```

| Service                   | Local URL                             |
| ------------------------- | ------------------------------------- |
| Web                       | `http://localhost:8000`               |
| API health                | `http://127.0.0.1:8001/api/v1/health` |
| Interactive API reference | `http://127.0.0.1:8001/docs`          |

Open the web app, start a conversation, and select a mode or attach a document. Use a text-based PDF or a TXT, MD, CSV, JSON, or LOG file. Scanned PDF OCR and DOCX ingestion are unavailable.

The [development guide](docs/development.md) covers macOS and Linux setup and environment variables. The default mobile command starts Expo Go. Android Live voice, wake detection, and device controls require a [compatible native build](docs/assistant/current-capabilities.md#voice-and-history).

## Verification and deployment

- **Verification.** The repository includes backend regression tests for authentication, history, and Assistant behavior, client tests with mocked platform interfaces, TypeScript checks, and a check that generated API types match the backend schemas. See the [offline commands](docs/development.md#verification-and-maintenance).
- **Deployment.** The [Dockerfile](Dockerfile) builds the web app and serves it with FastAPI. EAS configures a development client profile, a preview Android APK, and production Android and iOS build targets. The OTA helper publishes JavaScript and asset updates to the preview channel for compatible native runtimes. See the [deployment guide](docs/development.md#docker-and-mobile-delivery).

## Privacy, permissions, and platform limits

- **Account data.** Server-issued credentials and ownership checks govern access to saved chats and files. Guest and temporary chats use expiry-based storage with cleanup while the backend runs.
- **Voice and consent.** Live requires microphone permission and opt-in. It sends audio and selected chat context to Gemini, whose data handling is governed by its own terms. Contexify can retain transcripts in chat history and does not store raw Live recordings. Supported private Android voice commands are recognized on-device. After approval, the receiving app gets the details needed to open the draft and may retain it.
- **Device actions.** The model proposes actions through a validated tool interface. Native code checks device and action eligibility. Sensitive requests require review. Supported low-risk actions can run without an extra prompt while Contexify is open and the phone is unlocked. A handoff records the request to open or dispatch the action.
- **Platform scope.** Android Live requires Android 12 or later. Browser Live requires a secure context and microphone support. Native device execution and wake are Android test-build features in the current test scope. iOS Assistant companion code is present, with device acceptance still deferred.

## Project status

Live voice and shared chat history have been tested in local Android and browser environments. The updated Android Talk and Hands-free controls passed focused automated checks and require a new test APK for phone verification. The Live music playback retest and public release are also pending. See the [Assistant guide](docs/assistant/current-capabilities.md#test-status) for the test record.

[Contributor guidance](AGENTS.md) and the [docs index](docs/project-overview.md) cover repository conventions and project records.

## License

**Proprietary — All Rights Reserved.** Copyright © 2026 Pratush Porwal. Contexify's original materials are publicly available for informational, professional portfolio, recruitment, and technical evaluation purposes under the [project license](LICENSE), subject to applicable law and [GitHub's Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service).

Third-party materials retain their own terms, including the [Expo license notice](mobile/LICENSE) and [bundled wake notices](mobile/modules/assistant-wake/NOTICE.md). See the [third-party licensing review](docs/third-party-licensing.md) for artifact-specific gaps.
