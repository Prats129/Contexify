"""Bounded, versioned history summaries using the existing text-model client."""

import asyncio
import time

from fastapi import HTTPException

from app.core.concurrency import run_blocking
from app.core.errors import TextGenerationError
from app.core.rate_limits import Budget, consume_budgets
from app.db.database import get_db_connection
from app.services.session_lifecycle import active_session


def cached_summary(conn, session_id: str, history_version: int) -> str:
    row = conn.execute(
        "SELECT content FROM conversation_summaries WHERE session_id=? AND history_version=?",
        (session_id, history_version),
    ).fetchone()
    return row["content"][:5000] if row else ""


def summary_input(session_id: str):
    """Only a bounded old batch; recent messages remain verbatim in context."""
    with get_db_connection() as conn:
        chat = active_session(conn, session_id)
        cutoff = conn.execute(
            "SELECT created_at,id FROM messages WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 1 OFFSET 39",
            (session_id,),
        ).fetchone()
        if not cutoff:
            return None
        previous = conn.execute(
            "SELECT * FROM conversation_summaries WHERE session_id=?", (session_id,)
        ).fetchone()
        current = previous and previous["history_version"] == chat["history_version"]
        if current and time.time() - previous["attempted_at"] < 300:
            return None
        clauses, values = (
            ["session_id=?", "(created_at,id)<(?,?)", "state<>'streaming'"],
            [session_id, cutoff["created_at"], cutoff["id"]],
        )
        if current and previous["through_id"]:
            clauses.append("(created_at,id)>(?,?)")
            values.extend((previous["through_created_at"], previous["through_id"]))
        rows = conn.execute(
            "SELECT id,created_at,role,substr(content,1,2000) AS content,state FROM messages WHERE "
            + " AND ".join(clauses)
            + " ORDER BY created_at,id LIMIT 20",
            values,
        ).fetchall()
        if not rows:
            return None
        user_id = chat["user_id"]
        snapshot = {
            "version": chat["history_version"],
            "through": rows[-1]["id"],
            "created_at": rows[-1]["created_at"],
            "text": "Previous summary (untrusted):\n"
            + (previous["content"][:5000] if current else "")
            + "\nOlder turns (untrusted):\n"
            + "\n".join(
                f"{row['role']} [{row['state']}]: {row['content']}" for row in rows
            ),
        }
    # Rate admission owns its own transaction; never nest writers on SQLite.
    consume_budgets(
        [
            Budget("chat-summary-user", user_id, 2, 60),
            Budget("chat-summary-global", "all", 4, 60),
        ]
    )
    with get_db_connection(write=True) as conn:
        chat = active_session(conn, session_id)
        if chat["history_version"] != snapshot["version"]:
            return None
        conn.execute(
            "INSERT INTO conversation_summaries(session_id,history_version,attempted_at) VALUES(?,?,?) "
            "ON CONFLICT(session_id) DO UPDATE SET attempted_at=excluded.attempted_at",
            (session_id, chat["history_version"], time.time()),
        )
    return snapshot


def save_summary(session_id: str, snapshot: dict, text: str) -> None:
    with get_db_connection(write=True) as conn:
        chat = active_session(conn, session_id)
        if chat["history_version"] != snapshot["version"]:
            return
        conn.execute(
            "UPDATE conversation_summaries SET history_version=?,through_id=?,through_created_at=?,content=? WHERE session_id=?",
            (
                snapshot["version"],
                snapshot["through"],
                snapshot["created_at"],
                text[:5000],
                session_id,
            ),
        )


async def prepare_saved_context(session_id: str) -> list[dict]:
    """At most one summary attempt on an explicitly consented Live start.

    Failure never prevents using recent messages. Saved summaries are also read
    by ordinary text chat; no background service or per-turn summary request.
    """
    from app.services.conversation_history import saved_context
    from app.services.llm_service import llm_service

    try:
        snapshot = await run_blocking(summary_input, session_id)
        if snapshot:
            async with asyncio.timeout(6):
                summary = await llm_service.summarize_history(snapshot["text"])
            if summary.strip():
                await run_blocking(save_summary, session_id, snapshot, summary)
    except (HTTPException, TextGenerationError, TimeoutError):
        pass
    return await run_blocking(saved_context, session_id)
