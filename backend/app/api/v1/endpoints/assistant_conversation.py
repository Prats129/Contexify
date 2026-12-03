"""Authenticated bounded WSS relay. Neither model nor socket carries execution authority."""

import asyncio
import json
import logging
import time
import uuid
from contextlib import suppress

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from google.genai import errors, live, types
from starlette.concurrency import run_in_threadpool
from websockets.exceptions import WebSocketException

from app.assistant import conversation
from app.assistant.conversation_provider import connect_live
from app.assistant.conversation_tools import DEVICE_TOOLS, parse_device_action
from app.core.config import settings
from app.core.rate_limits import Budget, client_address, consume_budgets
from app.schemas.assistant_conversation import (
    ConversationConsent,
    ConversationTicket,
)

router = APIRouter()
IO_TIMEOUT = 3
logger = logging.getLogger(__name__)


@router.post("/sessions", response_model=ConversationTicket)
def create_session(payload: ConversationConsent, request: Request):
    return conversation.create_ticket(request)


class InvalidStream(ValueError):
    pass


async def relay(
    socket: WebSocket,
    provider: live.AsyncSession,
    authority: conversation.ConversationAuthority,
) -> None:
    pending: dict[str, tuple[str, str]] = {}
    seen: set[str] = set()
    provider_calls: set[str] = set()
    send_lock = asyncio.Lock()

    async def send(value: dict | bytes):
        async with send_lock:
            async with asyncio.timeout(IO_TIMEOUT):
                if isinstance(value, bytes):
                    await socket.send_bytes(value)
                else:
                    await socket.send_json(value)

    async def respond(call_id: str, name: str, outcome: str):
        async with asyncio.timeout(IO_TIMEOUT):
            await provider.send_tool_response(
                function_responses=[
                    types.FunctionResponse(
                        id=call_id,
                        name=name,
                        response={"outcome": outcome},
                    )
                ]
            )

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
            await respond(*call, outcome)

    async def outgoing():
        while True:
            async for message in provider.receive():
                if message.go_away:
                    raise InvalidStream("session_ended")
                if message.tool_call_cancellation:
                    ids = set(message.tool_call_cancellation.ids or [])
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
                        await send({"type": "interrupted"})
                    for role, transcript in (
                        ("user", content.input_transcription),
                        ("assistant", content.output_transcription),
                    ):
                        if transcript and transcript.text:
                            if len(transcript.text) > 4096:
                                raise InvalidStream()
                            await send(
                                {
                                    "type": "transcript",
                                    "role": role,
                                    "text": transcript.text,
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
                        await send({"type": "turn_complete"})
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
                        if (
                            authority.platform != "android"
                            or call.name not in DEVICE_TOOLS
                        ):
                            await respond(call.id, call.name, "unsupported")
                            continue
                        try:
                            proposal = parse_device_action(call.name, call.args)
                        except ValueError:
                            await respond(call.id, call.name, "failed")
                            continue
                        if pending or len(seen) >= 64:
                            await respond(call.id, call.name, "failed")
                            continue
                        key = str(uuid.uuid4())
                        seen.add(key)
                        pending[key] = (call.id, call.name)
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
            await run_in_threadpool(conversation.authorize, authority)

    await send(
        {
            "type": "ready",
            "protocol_version": 1,
            "session_id": authority.id,
            "expires_at": authority.expires_at,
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
        await asyncio.gather(*tasks, return_exceptions=True)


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
        if not isinstance(value, dict) or set(value) != {"ticket"}:
            raise InvalidStream()
        authority = await run_in_threadpool(
            conversation.claim_ticket, value["ticket"], origin
        )
        stage = "provider_setup"
        async with asyncio.timeout(15):
            context = connect_live(authority.platform)
            provider = await context.__aenter__()
        try:
            stage = "streaming"
            await relay(socket, provider, authority)
        finally:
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
        if authority:
            await run_in_threadpool(conversation.release, authority.id)
        with suppress(RuntimeError, WebSocketDisconnect, TimeoutError, OSError):
            async with asyncio.timeout(IO_TIMEOUT):
                await socket.close(code=1000 if authority else 1008)
