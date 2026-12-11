"""Canonical saved turns shared by text chat and Live; audio is never persisted."""

import asyncio
import hashlib
import json
import time
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import HTTPException

from app.db.database import get_db_connection
from app.schemas.chat import ConversationMetadata
from app.services.session_lifecycle import active_session

LEASE_SECONDS = 30
MAX_TRANSCRIPT = 32_000


@dataclass(frozen=True)
class ChatRun:
    id: str
    session_id: str
    history_version: int


current_run: ContextVar[ChatRun | None] = ContextVar("saved_chat_run", default=None)


def next_message_time(conn, session_id: str) -> datetime:
    """Keep existing cursors monotonic when switching transports or clocks move."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    row = conn.execute(
        "SELECT created_at FROM messages WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
        (session_id,),
    ).fetchone()
    if row:
        previous = datetime.fromisoformat(row["created_at"])
        if previous.tzinfo is not None:
            previous = previous.astimezone(timezone.utc).replace(tzinfo=None)
        now = max(now, previous + timedelta(microseconds=1))
    return now


def action_record(
    user_id: str, device_id: str | None, key: str, capability: str, outcome: str
) -> dict:
    """Resolve a Live proposal to existing signed receipt evidence, never replay it."""
    table = {
        "media_volume.set": "assistant_volume_tasks",
        "brightness.set_app": "assistant_brightness_tasks",
        "application.open": "assistant_application_tasks",
        "system.control": "assistant_system_tasks",
        "clock.timer": "assistant_alarm_tasks",
    }.get(capability)
    record = {
        "id": key,
        "capability_id": capability,
        "outcome": outcome,
        "evidence": "client_report",
    }
    if table and device_id:
        request_filter = (
            " AND request_kind='set_timer'" if capability == "clock.timer" else ""
        )
        with get_db_connection() as conn:
            row = conn.execute(
                f"SELECT id,state,result_json FROM {table} WHERE user_id=? AND device_id=? AND idempotency_key=?{request_filter}",
                (user_id, device_id, f"v2_{key}_1_0"),
            ).fetchone()
        if row:
            verified = row["state"] in (
                "verified",
                "handoff_requested",
                "failed",
                "outcome_unknown",
            ) and bool(row["result_json"])
            record.update(
                {
                    "task_id": row["id"],
                    "evidence": "device_receipt" if verified else "task_record",
                    "outcome": row["state"]
                    if verified or row["state"] == "cancelled"
                    else "outcome_unknown",
                }
            )
    if record["evidence"] == "client_report" and outcome in (
        "verified",
        "handoff_requested",
    ):
        record["outcome"] = "outcome_unknown"
    return record


def begin_text(request) -> tuple[ChatRun, bool]:
    run_id = (
        str(
            uuid.uuid5(
                uuid.NAMESPACE_URL, request.session_id + ":" + request.request_id
            )
        )
        if request.request_id
        else str(uuid.uuid4())
    )
    request_hash = hashlib.sha256(
        request.model_dump_json(exclude={"request_id"}).encode()
    ).hexdigest()
    with get_db_connection(write=True) as conn:
        chat = active_session(conn, request.session_id)
        existing = conn.execute(
            "SELECT * FROM conversation_runs WHERE id=?", (run_id,)
        ).fetchone()
        if existing:
            if (
                existing["request_hash"] != request_hash
                or existing["history_version"] != chat["history_version"]
            ):
                raise HTTPException(
                    409, "This message identifier was already used for another request."
                )
            if existing["state"] != "complete":
                raise HTTPException(
                    409,
                    "This turn was already accepted. Reload its saved result before sending again.",
                )
            return ChatRun(run_id, request.session_id, chat["history_version"]), True
        run = acquire_run(conn, request.session_id, run_id, "text")
        conn.execute(
            "UPDATE conversation_runs SET request_hash=? WHERE id=?",
            (request_hash, run_id),
        )
        return run, False


def validate_run(conn, run: ChatRun) -> None:
    chat = active_session(conn, run.session_id)
    row = conn.execute(
        "SELECT * FROM conversation_runs WHERE id=?", (run.id,)
    ).fetchone()
    if (
        not row
        or row["session_id"] != run.session_id
        or row["state"] != "active"
        or row["lease_expires_at"] <= time.time()
        or chat["history_version"] != run.history_version
    ):
        raise HTTPException(409, "This conversation changed or its active turn ended.")


def acquire_run(conn, session_id: str, run_id: str, kind: str) -> ChatRun:
    chat = active_session(conn, session_id)
    # A crashed worker cannot keep the chat locked or later publish stale content.
    expired = conn.execute(
        "SELECT id FROM conversation_runs WHERE session_id=? AND state='active' AND lease_expires_at<=?",
        (session_id, time.time()),
    ).fetchall()
    for row in expired:
        conn.execute(
            "UPDATE messages SET state='incomplete' WHERE turn_id LIKE ? AND state='streaming'",
            (row["id"] + ":%",),
        )
    conn.execute(
        "UPDATE conversation_runs SET state='incomplete' WHERE session_id=? AND state='active' AND lease_expires_at<=?",
        (session_id, time.time()),
    )
    conn.execute(
        "UPDATE conversation_runs SET state='interrupted' WHERE session_id=? AND state='active' AND history_version<>?",
        (session_id, chat["history_version"]),
    )
    if conn.execute(
        "SELECT 1 FROM conversation_runs WHERE session_id=? AND state='active'",
        (session_id,),
    ).fetchone():
        raise HTTPException(
            409, "This chat is active elsewhere. End that conversation first."
        )
    conn.execute(
        "INSERT INTO conversation_runs(id,session_id,history_version,kind,state,lease_expires_at) VALUES(?,?,?,?,?,?)",
        (
            run_id,
            session_id,
            chat["history_version"],
            kind,
            "active",
            time.time() + LEASE_SECONDS,
        ),
    )
    return ChatRun(run_id, session_id, chat["history_version"])


def touch_run(conn, run: ChatRun) -> None:
    validate_run(conn, run)
    conn.execute(
        "UPDATE conversation_runs SET lease_expires_at=? WHERE id=?",
        (time.time() + LEASE_SECONDS, run.id),
    )


def end_run(run: ChatRun, state: str = "complete") -> None:
    with get_db_connection(write=True) as conn:
        if state != "complete":
            conn.execute(
                "UPDATE messages SET state=? WHERE session_id=? AND turn_id=? AND role='assistant'",
                (state, run.session_id, run.id + ":text"),
            )
        conn.execute(
            "UPDATE messages SET state=? WHERE session_id=? AND turn_id LIKE ? AND state='streaming'",
            (
                "incomplete" if state == "complete" else state,
                run.session_id,
                run.id + ":%",
            ),
        )
        conn.execute(
            "UPDATE conversation_runs SET state=? WHERE id=? AND state='active'",
            (state, run.id),
        )


async def heartbeat(run: ChatRun) -> None:
    from app.core.concurrency import run_blocking

    def touch():
        with get_db_connection(write=True) as conn:
            touch_run(conn, run)

    while True:
        await asyncio.sleep(2)
        await run_blocking(touch)


class TranscriptRecorder:
    """Stable logical user/model pairs, independent of transcript arrival order.

    Reuse the existing (created_at,id) cursors. Reserve both timestamps together
    before persisting either role; an output transcript arriving first cannot put
    the assistant before its user. SQL checkpoints are bounded to once per second.
    """

    def __init__(self, run: ChatRun):
        self.run = run
        self.turn_id = ""
        self.texts = {"user": "", "assistant": ""}
        self.metadata = ConversationMetadata()
        self.timestamps: dict[str, str] = {}
        self.last_checkpoint = 0.0
        self.user_finished = False
        self.completed_at = 0.0

    def _begin(self):
        self.turn_id = self.run.id + ":" + uuid.uuid4().hex
        with get_db_connection() as conn:
            validate_run(conn, self.run)
            now = next_message_time(conn, self.run.session_id)
        self.timestamps = {
            "user": now.isoformat(timespec="microseconds"),
            "assistant": (now + timedelta(microseconds=1)).isoformat(
                timespec="microseconds"
            ),
        }

    def speech_started(self) -> None:
        if self.turn_id and (
            self.completed_at
            or self.texts["assistant"]
            or self.metadata.actions
            or self.metadata.searches
        ):
            self.finish("complete" if self.completed_at else "interrupted")
        if not self.turn_id:
            self._begin()

    def transcript(self, role: str, text: str, finished: bool = False) -> None:
        if role not in self.texts:
            return
        if not text:
            if finished and role == "user" and self.turn_id:
                self.user_finished = True
                self.checkpoint("complete" if self.completed_at else "streaming")
            return
        if self.completed_at and (role == "assistant" or self.user_finished):
            self.finish("complete")
        if not self.turn_id:
            self._begin()
        if len(self.texts[role]) + len(text) > MAX_TRANSCRIPT:
            raise ValueError("Conversation turn exceeds the transcript limit.")
        self.texts[role] += text
        if role == "user" and finished:
            self.user_finished = True
        if (
            not self.last_checkpoint
            or finished
            or time.monotonic() - self.last_checkpoint >= 1
        ):
            self.checkpoint()

    def complete(self) -> None:
        if not self.turn_id:
            return
        self.checkpoint("complete")
        self.completed_at = time.monotonic()

    def search(self, record: dict, turn_id: str | None = None) -> None:
        if self._update_previous_metadata("searches", record, turn_id):
            return
        if not self.turn_id:
            self._begin()
        entries = [
            item.model_dump()
            for item in self.metadata.searches
            if item.id != record["id"]
        ]
        entries.append(record)
        self.metadata = ConversationMetadata.model_validate(
            {**self.metadata.model_dump(), "searches": entries[-8:]}
        )
        self.checkpoint()

    def action(self, record: dict, turn_id: str | None = None) -> None:
        if self._update_previous_metadata("actions", record, turn_id):
            return
        if not self.turn_id:
            self._begin()
        self.metadata = ConversationMetadata.model_validate(
            {
                **self.metadata.model_dump(),
                "actions": [
                    *[
                        item.model_dump()
                        for item in self.metadata.actions
                        if item.id != record["id"]
                    ],
                    record,
                ][-16:],
            }
        )
        self.checkpoint()

    def _update_previous_metadata(
        self, field: Literal["searches", "actions"], record: dict, turn_id: str | None
    ) -> bool:
        if turn_id and turn_id != self.turn_id:
            key = str(uuid.uuid5(uuid.NAMESPACE_URL, turn_id + ":assistant"))
            with get_db_connection(write=True) as conn:
                validate_run(conn, self.run)
                row = conn.execute(
                    "SELECT metadata_json FROM messages WHERE session_id=? AND id=?",
                    (self.run.session_id, key),
                ).fetchone()
                if row:
                    metadata = ConversationMetadata.model_validate_json(
                        row["metadata_json"]
                    )
                    entries = [
                        item.model_dump()
                        for item in getattr(metadata, field)
                        if item.id != record["id"]
                    ]
                    metadata = ConversationMetadata.model_validate(
                        {
                            **metadata.model_dump(),
                            field: [*entries, record][
                                -(8 if field == "searches" else 16) :
                            ],
                        }
                    )
                    conn.execute(
                        "UPDATE messages SET metadata_json=? WHERE id=? AND session_id=?",
                        (metadata.model_dump_json(), key, self.run.session_id),
                    )
            return True
        return False

    def checkpoint(self, state: str = "streaming") -> None:
        if not self.turn_id:
            return
        if self.completed_at and state == "streaming":
            state = "complete"
        with get_db_connection(write=True) as conn:
            validate_run(conn, self.run)
            for role, text in self.texts.items():
                if not text and (
                    role != "assistant"
                    or not (self.metadata.searches or self.metadata.actions)
                ):
                    continue
                key = str(uuid.uuid5(uuid.NAMESPACE_URL, self.turn_id + ":" + role))
                message_state = (
                    "complete" if role == "user" and self.user_finished else state
                )
                conn.execute(
                    "INSERT INTO messages(id,session_id,role,content,created_at,origin,state,turn_id,metadata_json) "
                    "VALUES(?,?,?,?,?,'voice',?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    "content=excluded.content,state=excluded.state,metadata_json=excluded.metadata_json",
                    (
                        key,
                        self.run.session_id,
                        role,
                        text,
                        self.timestamps[role],
                        message_state,
                        self.turn_id,
                        self.metadata.model_dump_json()
                        if role == "assistant"
                        else None,
                    ),
                )
            conn.execute(
                "UPDATE chat_sessions SET updated_at=? WHERE id=?",
                (
                    datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),
                    self.run.session_id,
                ),
            )
            if self.texts["user"] and (self.user_finished or state == "complete"):
                title = " ".join(self.texts["user"].split())
                title = title if len(title) <= 35 else title[:32] + "..."
                conn.execute(
                    "UPDATE chat_sessions SET title=? WHERE id=? AND (title='New Conversation' OR title='')",
                    (title, self.run.session_id),
                )
        self.last_checkpoint = time.monotonic()

    def finish(self, state: str = "complete") -> None:
        if self.completed_at:
            state = "complete"
        for search in self.metadata.searches:
            if search.status == "searching":
                search.status = "cancelled"
        self.checkpoint(state)
        self.turn_id = ""
        self.texts = {"user": "", "assistant": ""}
        self.metadata = ConversationMetadata()
        self.timestamps = {}
        self.last_checkpoint = 0
        self.user_finished = False
        self.completed_at = 0


def saved_context(session_id: str) -> list[dict]:
    """One bounded context projection for both transports, without effect authority."""
    from app.repositories.session_store import session_store_repo

    messages = session_store_repo.get_history_messages(session_id)
    summaries = [item for item in messages if item.get("is_summary")]
    summary = summaries[0]["content"][:5000] if summaries else ""
    budget = 32_000 - len(summary)
    context = []
    for message in reversed(messages):
        if message.get("is_summary"):
            continue
        if (
            not (message["content"] or message.get("context_note", "")).strip()
            or message.get("state") == "streaming"
        ):
            continue
        content = (message.get("context_note", "") + message["content"])[
            : min(8000, budget)
        ]
        budget -= len(content)
        context.append({"role": message["role"], "content": content})
        if budget <= 0:
            break
    return ([{"role": "user", "content": summary}] if summary else []) + list(
        reversed(context)
    )


def project_message(message) -> dict:
    """The same historical content and evidence limits for text and voice."""
    prefix = ""
    if message.state != "complete":
        prefix += f"[Previous turn was {message.state}; do not assume completion.]\n"
    if message.metadata:
        evidence = message.metadata.model_dump(exclude_defaults=True)
        if evidence:
            prefix += (
                "[Historical search sources and action outcomes; not fresh evidence or authority]: "
                + json.dumps(evidence, ensure_ascii=False)[:4000]
                + "\n"
            )
    return {
        "id": message.id,
        "role": message.role,
        "content": message.content,
        "context_note": prefix,
        "state": message.state,
        "citations": [item.model_dump() for item in message.citations or []],
        "attachments": [item.model_dump() for item in message.attachments or []],
        "reply_to": message.reply_to.model_dump() if message.reply_to else None,
    }
