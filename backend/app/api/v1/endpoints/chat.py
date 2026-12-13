import json
from contextlib import aclosing

from anyio import CancelScope
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from starlette.types import Message, Send

from app.core.chat_timing import ChatTiming, active_chat_timing
from app.core.concurrency import run_blocking
from app.core.config import settings
from app.core.logging import logger
from app.core.rate_limits import require_ai_budget
from app.core.security import (
    Principal,
    check_asset,
    check_user_claim,
    ensure_session,
    present_attachment,
)
from app.schemas.chat import ChatMode, ChatRequest, MediaAttachment
from app.services.orchestrator import chat_orchestrator
from app.services.storage_service import storage_service

router = APIRouter()


class ChatStreamingResponse(StreamingResponse):
    def __init__(self, content, *, timing: ChatTiming | None = None, **kwargs):
        super().__init__(content, **kwargs)
        self.timing = timing

    async def stream_response(self, send: Send) -> None:
        timing = self.timing
        context_token = None
        if timing is not None:
            original_send = send

            async def timed_send(message: Message) -> None:
                await original_send(message)
                if message["type"] == "http.response.start":
                    timing.mark("headers_sent")
                elif "first_token_ready" in timing.stages_ms:
                    timing.mark("first_token_sent")

            send = timed_send
            context_token = active_chat_timing.set(timing)
        try:
            await super().stream_response(send)
        finally:
            # A socket write failure can leave the generator suspended at yield.
            # Close it before returning, including inside a cancelled task group.
            try:
                close = getattr(self.body_iterator, "aclose", None)
                if close is not None:
                    with CancelScope(shield=True):
                        await close()
            finally:
                if context_token is not None:
                    active_chat_timing.reset(context_token)
                if timing is not None:
                    timing.mark("stream_exit")
                    logger.info(
                        "Chat timing gemini_attempts=%d stages_ms=%s",
                        timing.gemini_attempts,
                        timing.stages_ms,
                    )


def _authorize_request(request: ChatRequest, principal: Principal) -> None:
    check_user_claim(request.user_id, principal)
    ensure_session(
        request.session_id,
        principal,
        request.mode or ChatMode.AUTO,
        is_temporary=request.is_temporary,
    )
    request.user_id = principal.user_id
    attachments = []
    for attachment in request.attachments or []:
        kind = "document" if attachment.file_type == "document" else "media"
        row = check_asset(attachment.id or "", principal, kind)
        key = storage_service.owned_storage_key(row, kind)
        attachments.append(
            attachment.model_copy(
                update={
                    "url": key,
                    "file_name": row["filename"],
                    "mime_type": row.get("mime_type", "application/octet-stream"),
                }
            )
        )
    request.attachments = attachments


@router.post("/stream")
async def chat_stream(
    request: ChatRequest, principal: Principal = Depends(require_ai_budget)
):
    """
    Server-Sent Events (SSE) streaming chat endpoint.
    Streams tokens, citations, and status events in real-time.
    """
    timing = ChatTiming() if settings.CHAT_TIMING_LOGS_ENABLED else None
    await run_blocking(_authorize_request, request, principal)
    if timing is not None:
        timing.mark("session_authorized")

    async def authorized_stream():
        async with aclosing(
            chat_orchestrator.route_and_stream(request, principal)
        ) as stream:
            async for frame in stream:
                if frame.startswith("data: "):
                    event = json.loads(frame[6:])
                    event_type = event.get("event")
                    if event_type == "media" and event.get("media"):
                        attachment = await run_blocking(
                            present_attachment,
                            MediaAttachment(**event["media"]),
                            principal,
                        )
                        event["media"] = attachment.model_dump()
                        frame = f"data: {json.dumps(event)}\n\n"
                    elif timing is not None:
                        if (
                            event_type == "message"
                            and (event.get("message") or {}).get("role") == "user"
                        ):
                            timing.mark("user_ack_ready")
                        elif event_type == "token" and event.get("data"):
                            timing.mark("first_token_ready")
                yield frame

    return ChatStreamingResponse(
        authorized_stream(),
        timing=timing,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
