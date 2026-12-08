"""Authenticated bounded WSS relay. Neither model nor socket carries execution authority."""

import asyncio
import json
import logging
import time
import uuid
from contextlib import suppress
from datetime import datetime, timezone

from anyio import CancelScope
from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from google.genai import errors, live, types
from starlette.concurrency import run_in_threadpool
from websockets.exceptions import WebSocketException

from app.assistant import conversation
from app.assistant.conversation_provider import connect_live
from app.assistant.conversation_search import (
    SEARCH_TOOL,
    ConversationSearch,
    search_query,
)
from app.assistant.conversation_tools import (
    DEVICE_TOOLS,
    SYSTEM_TOOL,
    TIMER_TOOL,
    parse_device_action,
)
from app.core.concurrency import run_blocking
from app.core.config import settings
from app.core.rate_limits import Budget, client_address, consume_budgets
from app.schemas.assistant_conversation import (
    BackgroundConversationAccess,
    ConversationConsent,
    ConversationTicket,
)
from app.services.conversation_history import (
    ChatRun,
    TranscriptRecorder,
    action_record,
    end_run,
)

router = APIRouter()
IO_TIMEOUT = 3
logger = logging.getLogger(__name__)


@router.post("/sessions", response_model=ConversationTicket)
def create_session(payload: ConversationConsent, request: Request):
    return conversation.create_ticket(request, payload.chat_session_id)


@router.post("/background-access", response_model=BackgroundConversationAccess)
def background_access(payload: ConversationConsent, request: Request):
    return conversation.create_background_access(request, payload.chat_session_id)


@router.post("/background-access/revoke", status_code=204)
def revoke_background_access(request: Request):
    conversation.revoke_background_access(request)


class InvalidStream(ValueError):
    pass


async def relay(
    socket: WebSocket,
    provider: live.AsyncSession,
    authority: conversation.ConversationAuthority,
    *,
    web_search: bool = False,
    voice_end: bool = False,
    expanded_app_catalog: bool = False,
    system_controls: bool = False,
    clock_timers: bool = False,
) -> None:
    device_tools = set(DEVICE_TOOLS)
    if system_controls:
        device_tools.add(SYSTEM_TOOL)
    if clock_timers:
        device_tools.add(TIMER_TOOL)
    pending: dict[str, tuple[str, str]] = {}
    seen: set[str] = set()
    provider_calls: set[str] = set()
    send_lock = asyncio.Lock()
    search = ConversationSearch(authority.session.user_id)
    search_task: asyncio.Task | None = None
    search_info: tuple[str, str, str] | None = None
    recorder = (
        TranscriptRecorder(
            ChatRun(
                authority.id, authority.chat_session_id, authority.history_version or 0
            )
        )
        if authority.chat_session_id
        else None
    )
    record_lock = asyncio.Lock()
    capabilities: dict[str, str] = {}
    action_turns: dict[str, str] = {}
    search_turns: dict[str, str] = {}

    async def record(method: str, *args):
        if recorder:
            async with record_lock:
                await run_blocking(getattr(recorder, method), *args)

    async def send(value: dict | bytes):
        async with send_lock:
            async with asyncio.timeout(IO_TIMEOUT):
                if isinstance(value, bytes):
                    await socket.send_bytes(value)
                else:
                    await socket.send_json(value)

    async def respond(call_id: str, name: str, outcome: str | dict):
        async with asyncio.timeout(IO_TIMEOUT):
            await provider.send_tool_response(
                function_responses=[
                    types.FunctionResponse(
                        id=call_id,
                        name=name,
                        response=outcome
                        if isinstance(outcome, dict)
                        else {"outcome": outcome},
                    )
                ]
            )

    async def search_event(key: str, query: str, status: str, sources: list):
        await record(
            "search",
            {
                "id": key,
                "query": query,
                "status": status,
                "sources": sources,
                "retrieved_at": datetime.now(timezone.utc).isoformat(),
            },
            search_turns.get(key),
        )
        if recorder and key not in search_turns:
            search_turns[key] = recorder.turn_id
        await send(
            {
                "type": "web_search",
                "id": key,
                "query": query,
                "status": status,
                "sources": sources,
            }
        )

    async def read_web(call_id: str, key: str, query: str):
        result = await search.run(query)
        # A cancelled worker is drained by run_blocking; it cannot publish late evidence.
        await run_in_threadpool(conversation.authorize, authority)
        sources = [
            {"title": item["title"], "url": item["url"]}
            for item in result.get("results", [])
        ]
        await search_event(key, query, result["status"], sources)
        await respond(call_id, SEARCH_TOOL, result)

    async def cancel_search():
        if search_task and not search_task.done() and search_info:
            search_task.cancel()
            await search_event(search_info[1], search_info[2], "cancelled", [])

    async def incoming():
        window, count, total = time.monotonic(), 0, 0
        while True:
            event = await socket.receive()
            if event["type"] == "websocket.disconnect":
                return
            pcm = event.get("bytes")
            if pcm is not None:
                now = time.monotonic()
                if now - window >= 1:
                    window, count = now, 0
                count += len(pcm)
                total += len(pcm)
                if (
                    not 0 < len(pcm) <= 6400
                    or len(pcm) % 2
                    or count > 64000
                    or total > 32000 * conversation.SESSION_SECONDS
                ):
                    raise InvalidStream()
                # Do not send ambient speech during native confirmation.
                if not pending:
                    async with asyncio.timeout(IO_TIMEOUT):
                        await provider.send_realtime_input(
                            audio=types.Blob(data=pcm, mime_type="audio/pcm;rate=16000")
                        )
                continue
            text = event.get("text", "")
            if not text or len(text) > 4096:
                raise InvalidStream()
            value = json.loads(text)
            if not isinstance(value, dict):
                raise InvalidStream()
            if value == {"type": "stop"}:
                return
            if (
                set(value) != {"type", "id", "outcome"}
                or value["type"] != "action_result"
            ):
                raise InvalidStream()
            key = value["id"]
            outcome = value["outcome"]
            if not isinstance(key, str) or outcome not in (
                "verified",
                "handoff_requested",
                "failed",
                "cancelled",
                "outcome_unknown",
                "unsupported",
            ):
                raise InvalidStream()
            call = pending.pop(key, None)
            if call is None:
                # A cancelled model turn may finish native cleanup late. Never replay it.
                if key in seen:
                    continue
                raise InvalidStream()
            await run_in_threadpool(conversation.authorize, authority)
            capability = capabilities.pop(key, "unsupported")
            if recorder:
                evidence = await run_in_threadpool(
                    action_record,
                    authority.session.user_id,
                    authority.session.device_id,
                    key,
                    capability,
                    outcome,
                )
                await record("action", evidence, action_turns.pop(key, None))
                outcome = evidence["outcome"]
            await respond(*call, outcome)

    async def outgoing():
        nonlocal search_task, search_info
        while True:
            async for message in provider.receive():
                if (
                    recorder
                    and message.voice_activity
                    and message.voice_activity.voice_activity_type
                    == types.VoiceActivityType.ACTIVITY_START
                ):
                    await record("speech_started")
                if message.go_away:
                    raise InvalidStream("session_ended")
                if message.tool_call_cancellation:
                    ids = set(message.tool_call_cancellation.ids or [])
                    if search_info and search_info[0] in ids:
                        await cancel_search()
                    cancelled = [
                        key for key, value in pending.items() if value[0] in ids
                    ]
                    for key in cancelled:
                        pending.pop(key)
                    if cancelled:
                        await send({"type": "cancel_action", "ids": cancelled})
                content = message.server_content
                if content:
                    if content.interrupted:
                        await cancel_search()
                        await record("finish", "interrupted")
                        await send({"type": "interrupted"})
                    for role, transcript in (
                        ("user", content.input_transcription),
                        ("assistant", content.output_transcription),
                    ):
                        if transcript:
                            if len(transcript.text or "") > 4096:
                                raise InvalidStream()
                            await record(
                                "transcript",
                                role,
                                transcript.text or "",
                                transcript.finished is True,
                            )
                            if not transcript.text:
                                continue
                            await send(
                                {
                                    "type": "transcript",
                                    "role": role,
                                    "text": transcript.text,
                                    **(
                                        {
                                            "message_id": str(
                                                uuid.uuid5(
                                                    uuid.NAMESPACE_URL,
                                                    recorder.turn_id + ":" + role,
                                                )
                                            ),
                                            "created_at": recorder.timestamps[role],
                                        }
                                        if recorder
                                        else {}
                                    ),
                                }
                            )
                    if content.model_turn and not content.interrupted:
                        for part in content.model_turn.parts or []:
                            blob = part.inline_data
                            if blob and blob.data:
                                if (
                                    not blob.mime_type
                                    or not blob.mime_type.startswith("audio/pcm")
                                    or len(blob.data) % 2
                                ):
                                    raise InvalidStream()
                                for index in range(0, len(blob.data), 9600):
                                    await send(blob.data[index : index + 9600])
                    if content.turn_complete:
                        await record("complete")
                        await send({"type": "turn_complete"})
                        if recorder:
                            await send(
                                {
                                    "type": "history_changed",
                                    "chat_session_id": authority.chat_session_id,
                                }
                            )
                if message.tool_call:
                    for call in message.tool_call.function_calls or []:
                        if not call.id or not call.name or len(call.id) > 128:
                            raise InvalidStream()
                        if call.id in provider_calls:
                            continue
                        if len(provider_calls) >= 64:
                            raise InvalidStream()
                        provider_calls.add(call.id)
                        await run_in_threadpool(conversation.authorize, authority)
                        if call.name == "end_conversation" and voice_end:
                            if call.args not in ({}, None):
                                raise InvalidStream()
                            await cancel_search()
                            ids = list(pending)
                            pending.clear()
                            if ids:
                                await send({"type": "cancel_action", "ids": ids})
                            await respond(call.id, call.name, {"status": "ending"})
                            await send({"type": "end_conversation"})
                            continue
                        if call.name == SEARCH_TOOL and web_search:
                            try:
                                query = search_query(call.args)
                            except ValueError:
                                await respond(
                                    call.id,
                                    call.name,
                                    {
                                        "status": "unavailable",
                                        "message": "Invalid search query; ask for clarification.",
                                    },
                                )
                                continue
                            if (
                                search_task
                                and search_task.done()
                                and not search_task.cancelled()
                            ):
                                search_task.result()
                            if pending or (search_task and not search_task.done()):
                                await respond(
                                    call.id,
                                    call.name,
                                    {
                                        "status": "limited",
                                        "message": "Another request is active. Reuse its result; do not retry automatically.",
                                    },
                                )
                                continue
                            search_info = (call.id, str(uuid.uuid4()), query)
                            await search_event(search_info[1], query, "searching", [])
                            search_task = asyncio.create_task(read_web(*search_info))
                            continue
                        if (
                            authority.platform != "android"
                            or call.name not in device_tools
                        ):
                            await respond(call.id, call.name, "unsupported")
                            continue
                        if recorder and not recorder.texts["user"].strip():
                            await respond(call.id, call.name, "unsupported")
                            continue
                        try:
                            proposal = parse_device_action(
                                call.name,
                                call.args,
                                expanded_app_catalog=expanded_app_catalog,
                                system_controls=system_controls,
                                clock_timers=clock_timers,
                            )
                        except ValueError:
                            await respond(call.id, call.name, "failed")
                            continue
                        if (
                            pending
                            or len(seen) >= 64
                            or (search_task and not search_task.done())
                        ):
                            await respond(call.id, call.name, "failed")
                            continue
                        key = str(uuid.uuid4())
                        seen.add(key)
                        pending[key] = (call.id, call.name)
                        capabilities[key] = proposal.action.capability_id
                        if recorder:
                            await record(
                                "action",
                                {
                                    "id": key,
                                    "capability_id": proposal.action.capability_id,
                                    "outcome": "outcome_unknown",
                                    "evidence": "client_report",
                                },
                            )
                            action_turns[key] = recorder.turn_id
                        await send(
                            {
                                "type": "action",
                                "id": key,
                                "action": proposal.action.model_dump(),
                                "expires_at": min(
                                    time.time() + 60, authority.expires_at
                                ),
                            }
                        )

    async def watch():
        while True:
            await asyncio.sleep(2)
            if search_task and search_task.done() and not search_task.cancelled():
                search_task.result()
            await run_in_threadpool(conversation.authorize, authority)

    await send(
        {
            "type": "ready",
            "protocol_version": 1,
            "session_id": authority.id,
            "expires_at": authority.expires_at,
            "web_search": web_search,
            **({"chat_session_id": authority.chat_session_id} if recorder else {}),
        }
    )
    tasks = [
        asyncio.create_task(operation()) for operation in (incoming, outgoing, watch)
    ]
    try:
        async with asyncio.timeout(max(0.1, authority.expires_at - time.time())):
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
    finally:
        for task in tasks:
            task.cancel()
        if search_task:
            search_task.cancel()
            tasks.append(search_task)
        await asyncio.gather(*tasks, return_exceptions=True)
        if recorder:
            # Complete synchronous checkpoint work before releasing the lease. A
            # revoked/cleared chat rejects these writes rather than restoring it.
            try:
                for key in pending:
                    evidence = await run_in_threadpool(
                        action_record,
                        authority.session.user_id,
                        authority.session.device_id,
                        key,
                        capabilities.get(key, "unsupported"),
                        "outcome_unknown",
                    )
                    await record("action", evidence, action_turns.get(key))
                await record("finish", "interrupted")
                await run_blocking(end_run, recorder.run)
            except HTTPException:
                with suppress(RuntimeError, WebSocketDisconnect, TimeoutError, OSError):
                    await send({"type": "error", "code": "history_changed"})
            else:
                with suppress(RuntimeError, WebSocketDisconnect, TimeoutError, OSError):
                    await send(
                        {"type": "saved", "chat_session_id": authority.chat_session_id}
                    )


@router.websocket("/stream")
async def stream(socket: WebSocket):
    authority = None
    accepted = False
    stage = "admission"
    try:
        conversation.require_configured()
        expected = settings.ASSISTANT_API_ORIGIN.replace("https://", "wss://", 1)
        origin = socket.headers.get("origin", "")
        if (
            str(socket.base_url).rstrip("/") != expected
            or socket.query_params
            or origin
            not in ("", settings.ASSISTANT_API_ORIGIN, *settings.ASSISTANT_WEB_ORIGINS)
        ):
            raise HTTPException(403, "Untrusted conversation connection.")
        await run_in_threadpool(
            consume_budgets,
            [
                Budget(
                    "assistant-conversation-socket-ip", client_address(socket), 20, 60
                ),
                Budget("assistant-conversation-socket-global", "all", 60, 60),
            ],
        )
        await socket.accept()
        accepted = True
        stage = "ticket"
        # No persistent token or ticket in a URL, cookie-only socket or subprotocol.
        async with asyncio.timeout(5):
            first = await socket.receive()
        raw = first.get("text")
        if not isinstance(raw, str) or len(raw) > 256:
            raise InvalidStream()
        value = json.loads(raw)
        if (
            not isinstance(value, dict)
            or "ticket" not in value
            or set(value) - {"ticket", "web_search", "voice_end"}
        ):
            raise InvalidStream()
        web_search = value.get("web_search", False)
        voice_end = value.get("voice_end", False)
        if any(
            key in value and value[key] is not True
            for key in ("web_search", "voice_end")
        ):
            raise InvalidStream()
        authority = await run_in_threadpool(
            conversation.claim_ticket, value["ticket"], origin
        )
        expanded_app_catalog = (
            authority.platform == "android"
            and socket.headers.get("x-contexify-app-catalog") == "2"
        )
        system_controls = (
            authority.platform == "android"
            and socket.headers.get("x-contexify-system-controls") == "1"
        )
        clock_timers = (
            authority.platform == "android"
            and socket.headers.get("x-contexify-clock-timers") == "1"
        )
        history = []
        if authority.chat_session_id:
            from app.services.conversation_context import prepare_saved_context

            history = await prepare_saved_context(authority.chat_session_id)
            await run_in_threadpool(conversation.authorize, authority)
        stage = "provider_setup"
        async with asyncio.timeout(15):
            capabilities = {}
            if web_search:
                capabilities["web_search"] = True
            if voice_end:
                capabilities["voice_end"] = True
            if expanded_app_catalog:
                capabilities["expanded_app_catalog"] = True
            if system_controls:
                capabilities["system_controls"] = True
            if clock_timers:
                capabilities["clock_timers"] = True
            context = connect_live(authority.platform, **capabilities)
            provider = await context.__aenter__()
        try:
            if authority.chat_session_id:
                if history:
                    async with asyncio.timeout(5):
                        await provider.send_client_content(
                            turns=[
                                types.Content(
                                    role="model"
                                    if item["role"] == "assistant"
                                    else "user",
                                    parts=[types.Part(text=item["content"])],
                                )
                                for item in history
                            ],
                            turn_complete=False,
                        )
            if authority.chat_session_id:
                await run_in_threadpool(conversation.authorize, authority)
            stage = "streaming"
            await relay(
                socket,
                provider,
                authority,
                web_search=web_search,
                voice_end=voice_end,
                expanded_app_catalog=expanded_app_catalog,
                system_controls=system_controls,
                clock_timers=clock_timers,
            )
        finally:
            # A browser disconnect/server cancellation must not interrupt
            # provider shutdown or keep its generation slot reserved.
            with CancelScope(shield=True):
                async with asyncio.timeout(IO_TIMEOUT):
                    await context.__aexit__(None, None, None)
    except (
        HTTPException,
        InvalidStream,
        ValueError,
        TypeError,
        TimeoutError,
        errors.APIError,
        WebSocketException,
        OSError,
        WebSocketDisconnect,
    ) as error:
        status = error.code if isinstance(error, errors.APIError) else None
        if isinstance(error, WebSocketException):
            received = getattr(error, "rcvd", None)
            status = getattr(received, "code", None)
        # Exception messages/tracebacks may contain provider URLs or content.
        logger.warning(
            "Live session ended: stage=%s error=%s status=%s",
            stage,
            type(error).__name__,
            status,
        )
        if accepted:
            code = (
                "quota_exhausted"
                if isinstance(error, errors.APIError) and error.code == 429
                else "unavailable"
            )
            # A peer that stops reading must not hold the provider/session cleanup.
            with suppress(RuntimeError, WebSocketDisconnect, TimeoutError, OSError):
                async with asyncio.timeout(IO_TIMEOUT):
                    await socket.send_json({"type": "error", "code": code})
    finally:
        with CancelScope(shield=True):
            if authority:
                await run_blocking(conversation.release, authority.id)
            with suppress(RuntimeError, WebSocketDisconnect, TimeoutError, OSError):
                async with asyncio.timeout(IO_TIMEOUT):
                    await socket.close(code=1000 if authority else 1008)
