# Architecture

Contexify has three independently built applications and a shared TypeScript assistant package. The root npm scripts start or build the applications. Docker packages the built web app with the FastAPI service.

| Boundary         | Entry point                                                      | Responsibility                                                                                                            |
| ---------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API              | [`backend/app/main.py`](../backend/app/main.py)                  | Registers routers under `/api/v1`, initializes stores, schedules expiry cleanup, and optionally serves the built web app. |
| Web              | [`frontend/src/App.tsx`](../frontend/src/App.tsx)                | Chat, library, account UI, and the browser voice controls.                                                                |
| Mobile           | [`mobile/App.tsx`](../mobile/App.tsx)                            | Native chat, account UI, and Assistant entry points.                                                                      |
| Shared Assistant | [`packages/assistant-core/src`](../packages/assistant-core/src/) | Shared contracts, validation, command parsing, and conversation state.                                                    |
| Native Assistant | [`mobile/modules`](../mobile/modules/)                           | Voice, wake, platform handoffs, and Android device authorization or execution.                                            |

## Text and attachments

The clients submit a chat request to FastAPI and consume server-sent events for response text, sources, and media. The [orchestrator](../backend/app/services/orchestrator.py) uses the [routing policy](../backend/app/services/chat_routing.py) to select general chat, document retrieval, web search, vision, or image generation. Documents are extracted and embedded during ingestion. Document answers retrieve bounded chunks. Web answers use excerpts returned by the [search service](../backend/app/services/web_search_service.py). Gemini handles text, vision, and embeddings. Cloudflare Workers AI handles image generation and edits.

SQL stores accounts, chat and transcript records, attachment references, and lifecycle state. SQLite and Turso are supported by the [database layer](../backend/app/db/database.py). Vectors use ChromaDB or Pinecone through the [vector adapter](../backend/app/repositories/vector_store.py). The [file service](../backend/app/services/storage_service.py) stores document objects and images on local disk or R2. Expiry cleanup and external-store retries have their own [lifecycle code](../backend/app/services/session_lifecycle.py). The health endpoint reports basic API liveness.

## Live voice and device boundaries

The Live client obtains a short-lived ticket over HTTPS and presents it on an authenticated WebSocket path. The [relay](../backend/app/api/v1/endpoints/assistant_conversation.py) exchanges audio and conversation events with Gemini Live. The [history service](../backend/app/services/conversation_history.py) manages saved turns and chat run state for text and voice. It can record transcripts, sources, and selected action outcomes in the signed-in chat.

Provider action proposals are validated before they reach native device controls. Review requirements depend on the action and device state. Private calls and messages use a separate on-device capture and draft flow. Android hands off the reviewed request to the destination app. The user performs the final call or send there.

## API reference

Start the backend and open `http://127.0.0.1:8001/docs` for generated OpenAPI documentation. Text chat streams through `POST /api/v1/chat/stream`. Live voice uses `POST /api/v1/assistant/conversation/sessions` to obtain a ticket, then connects to `/api/v1/assistant/conversation/stream` over WebSocket. See the [Live protocol record](assistant/live-conversation.md#data-flow-and-boundaries) for admission and event details.

See the [Assistant guide](assistant/current-capabilities.md) for platform and test scope, the [saved-history design](assistant/persistent-conversations.md) for storage and recovery, and the [development guide](development.md) for runtime configuration. The [October audit](audit/technical-findings.md) provides historical findings and evidence.
