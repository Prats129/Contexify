"""One-use Live admission, optionally bound to the user's saved chat."""

import secrets
import time
import uuid
from dataclasses import dataclass

from fastapi import HTTPException, Request

from app.assistant.planning import _parent
from app.core.config import settings
from app.core.rate_limits import Budget, consume_budgets
from app.core.security import Principal, digest
from app.db.database import get_db_connection
from app.schemas.assistant_conversation import ConversationTicket
from app.services import assistant_security as security
from app.services.conversation_history import (
    ChatRun,
    acquire_run,
    touch_run,
    validate_run,
)
from app.services.session_lifecycle import active_session

SESSION_SECONDS = 600
LEASE_SECONDS = 30
MODEL = "gemini-4-live"


def _conversation_parent(conn, session: security.SecuritySession):
    # All existing account/device/origin checks are shared; only this pipeline opts
    # into the conversation kind. Planning and execution keep the restrictive default.
    return _parent(conn, session, allow_conversation=True)


def require_conversation_session(request: Request) -> security.SecuritySession:
    security.require_enabled(request)
    token = request.headers.get("authorization", "")
    if token.startswith("Bearer ") and 32 <= len(token[7:]) <= 128:
        with get_db_connection() as conn:
            row = conn.execute(
                "SELECT user_id,device_id FROM assistant_security_sessions WHERE token_hash=? AND kind='conversation'",
                (digest(token[7:]),),
            ).fetchone()
            if row:
                if request.cookies.get(security.COOKIE_NAME) or request.headers.get(
                    "origin", ""
                ) not in ("", settings.ASSISTANT_API_ORIGIN):
                    raise HTTPException(401, "Use one conversation credential.")
                session = security.SecuritySession(
                    row["user_id"], digest(token[7:]), row["device_id"]
                )
                _conversation_parent(conn, session)
                return session
    return security.require_security_session(request)


def create_background_access(request: Request, chat_id: str | None) -> dict:
    require_configured()
    session = security.require_security_session(request)
    consume_budgets([Budget("assistant-conversation-enable", session.user_id, 6, 60)])
    with get_db_connection(write=True) as conn:
        parent = _parent(conn, session)
        if parent["kind"] != "device" or parent["platform"] != "android" or not chat_id:
            raise HTTPException(403, "Enable automatic voice from the Android app.")
        chat = active_session(conn, chat_id)
        if chat["user_id"] != session.user_id:
            raise HTTPException(404, "Saved conversation not found.")
        account = security._parent(
            conn, Principal(session.user_id, parent["parent_token_hash"])
        )
        # Distinct kind: device-security/planning endpoints reject this credential.
        conn.execute(
            "DELETE FROM assistant_security_sessions WHERE user_id=? AND device_id=? AND kind='conversation'",
            (session.user_id, session.device_id),
        )
        token = secrets.token_urlsafe(32)
        conn.execute(
            "INSERT INTO assistant_security_sessions(token_hash,parent_token_hash,user_id,device_id,kind,origin,api_origin,expires_at) VALUES(?,?,?,?,?,?,?,?)",
            (
                digest(token),
                parent["parent_token_hash"],
                session.user_id,
                session.device_id,
                "conversation",
                settings.ASSISTANT_API_ORIGIN,
                settings.ASSISTANT_API_ORIGIN,
                account["expires_at"],
            ),
        )
    return {
        "access_token": token,
        "device_id": session.device_id,
        "expires_at": account["expires_at"],
        "scope": "conversation:live",
    }


def revoke_background_access(request: Request) -> None:
    session = require_conversation_session(request)
    with get_db_connection(write=True) as conn:
        conn.execute(
            "DELETE FROM assistant_security_sessions WHERE token_hash=? AND kind='conversation'",
            (session.token_hash,),
        )


def require_configured() -> None:
    if not (
        getattr(settings, "ASSISTANT_SECURITY_ENABLED", False)
        and getattr(settings, "ASSISTANT_CONVERSATION_ENABLED", False)
        and getattr(settings, "ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED", False)
        and settings.GEMINI_API_KEY
    ):
        raise HTTPException(503, "Live conversation is unavailable.")


@dataclass(frozen=True)
class ConversationAuthority:
    id: str
    session: security.SecuritySession
    platform: str
    origin: str
    expires_at: float
    chat_session_id: str | None = None
    history_version: int | None = None


def create_ticket(
    request: Request, chat_session_id: str | None = None
) -> ConversationTicket:
    require_configured()
    session = require_conversation_session(request)
    consume_budgets(
        [
            Budget("assistant-conversation-start-user", session.user_id, 6, 60),
            Budget("assistant-conversation-start-global", "all", 12, 60),
        ]
    )
    with get_db_connection(write=True) as conn:
        parent = _conversation_parent(conn, session)
        now = time.time()
        history_version = None
        if chat_session_id:
            chat = active_session(conn, chat_session_id)
            if chat["user_id"] != session.user_id or session.user_id.startswith(
                "guest_"
            ):
                raise HTTPException(404, "Saved conversation not found.")
            history_version = chat["history_version"]
        conn.execute(
            "DELETE FROM assistant_conversation_sessions WHERE expires_at<=? "
            "OR lease_expires_at<=? OR (claimed_at IS NULL AND ticket_expires_at<=?)",
            (now, now, now),
        )
        if (
            conn.execute(
                "SELECT 1 FROM assistant_conversation_sessions WHERE user_id=?",
                (session.user_id,),
            ).fetchone()
            or conn.execute(
                "SELECT COUNT(*) AS count FROM assistant_conversation_sessions"
            ).fetchone()["count"]
            >= 2
        ):
            raise HTTPException(
                429, "A live conversation is already active. Stop it first."
            )
        session_id, ticket = str(uuid.uuid4()), secrets.token_urlsafe(32)
        expiry = min(parent["expires_at"], now + SESSION_SECONDS)
        origin = request.headers.get("origin", "") if parent["kind"] == "web" else ""
        platform = "web" if parent["kind"] == "web" else parent["platform"]
        conn.execute(
            "INSERT INTO assistant_conversation_sessions "
            "(id,ticket_hash,session_hash,user_id,device_id,platform,origin,api_origin,"
            "ticket_expires_at,expires_at,lease_expires_at,chat_session_id,history_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                session_id,
                digest(ticket),
                session.token_hash,
                session.user_id,
                session.device_id,
                platform,
                origin,
                settings.ASSISTANT_API_ORIGIN,
                now + 30,
                expiry,
                now + LEASE_SECONDS,
                chat_session_id,
                history_version,
            ),
        )
    return ConversationTicket(
        session_id=session_id, ticket=ticket, expires_at=expiry, connect_before=now + 30
    )


def claim_ticket(ticket: str, origin: str) -> ConversationAuthority:
    require_configured()
    if not isinstance(ticket, str) or not 32 <= len(ticket) <= 128:
        raise HTTPException(401, "Invalid live conversation ticket.")
    with get_db_connection(write=True) as conn:
        row = conn.execute(
            "SELECT * FROM assistant_conversation_sessions WHERE ticket_hash=?",
            (digest(ticket),),
        ).fetchone()
        now = time.time()
        if not row or row["claimed_at"] is not None or row["ticket_expires_at"] <= now:
            raise HTTPException(401, "Live conversation ticket expired or used.")
        if (row["origin"] and origin != row["origin"]) or (
            not row["origin"] and origin not in ("", settings.ASSISTANT_API_ORIGIN)
        ):
            raise HTTPException(403, "Untrusted conversation origin.")
        authority = ConversationAuthority(
            row["id"],
            security.SecuritySession(
                row["user_id"], row["session_hash"], row["device_id"]
            ),
            row["platform"],
            row["origin"],
            row["expires_at"],
            row["chat_session_id"],
            row["history_version"],
        )
        if authority.chat_session_id:
            acquire_run(conn, authority.chat_session_id, authority.id, "voice")
        _validate(conn, authority)
        conn.execute(
            "UPDATE assistant_conversation_sessions SET claimed_at=?,lease_expires_at=? WHERE id=?",
            (now, min(authority.expires_at, now + LEASE_SECONDS), row["id"]),
        )
    return authority


def _validate(conn, authority: ConversationAuthority) -> None:
    parent = _conversation_parent(conn, authority.session)
    row = conn.execute(
        "SELECT * FROM assistant_conversation_sessions WHERE id=?", (authority.id,)
    ).fetchone()
    if (
        not row
        or row["expires_at"] <= time.time()
        or row["lease_expires_at"] <= time.time()
        or row["api_origin"] != settings.ASSISTANT_API_ORIGIN
        or parent["origin"] != (authority.origin or settings.ASSISTANT_API_ORIGIN)
    ):
        raise HTTPException(401, "Conversation sign-in expired or revoked.")
    if authority.chat_session_id:
        chat = active_session(conn, authority.chat_session_id)
        if (
            chat["user_id"] != authority.session.user_id
            or chat["history_version"] != authority.history_version
        ):
            raise HTTPException(409, "Saved conversation was cleared or changed.")
        validate_run(
            conn,
            ChatRun(
                authority.id, authority.chat_session_id, authority.history_version or 0
            ),
        )


def authorize(authority: ConversationAuthority) -> None:
    require_configured()
    with get_db_connection(write=True) as conn:
        _validate(conn, authority)
        if authority.chat_session_id:
            touch_run(
                conn,
                ChatRun(
                    authority.id,
                    authority.chat_session_id,
                    authority.history_version or 0,
                ),
            )
        conn.execute(
            "UPDATE assistant_conversation_sessions SET lease_expires_at=? WHERE id=?",
            (min(authority.expires_at, time.time() + LEASE_SECONDS), authority.id),
        )


def release(session_id: str) -> None:
    with get_db_connection(write=True) as conn:
        conn.execute(
            "UPDATE conversation_runs SET state='incomplete' WHERE id=? AND state='active'",
            (session_id,),
        )
        conn.execute(
            "DELETE FROM assistant_conversation_sessions WHERE id=?", (session_id,)
        )
