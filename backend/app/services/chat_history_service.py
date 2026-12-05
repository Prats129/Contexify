import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

from app.core.logging import logger
from app.db.database import get_db_connection
from app.schemas.chat import (
    ChatMode,
    Citation,
    ConversationMetadata,
    MediaAttachment,
    MessageReplyReference,
)
from app.schemas.document import DocumentMetadata
from app.schemas.session import (
    ChatSessionResponse,
    MessageResponse,
    SessionHistoryResponse,
)
from app.services.session_lifecycle import (
    active_session,
    purge_expired_sessions,
    request_deletion,
)
from app.services.upload_lifecycle import publish_upload


def get_row_value(row: Any, key: str, default: Any = None) -> Any:
    """Safely extracts a column value from sqlite3.Row, libsql_client.Row, or dict without crashing."""
    try:
        val = row[key]
        return val if val is not None else default
    except (KeyError, IndexError, TypeError):
        return default


class ChatHistoryService:
    """Chat session, message history, and document persistence service."""

    def create_session(
        self,
        user_id: str,
        session_id: Optional[str] = None,
        title: str = "New Conversation",
        mode: ChatMode = ChatMode.WEB_SEARCH,
        is_temporary: bool = False,
    ) -> ChatSessionResponse:
        from app.core.security import Principal, ensure_session

        session_id = session_id or str(uuid.uuid4())
        ensure_session(
            session_id,
            Principal(user_id, "", user_id.startswith("guest_")),
            mode,
            title,
            is_temporary,
        )
        session = self.get_session(session_id)
        if session is None:
            from fastapi import HTTPException

            raise HTTPException(404, "Session not found.")
        return session

    def get_session(self, session_id: str) -> Optional[ChatSessionResponse]:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT 
                    s.id, s.user_id, s.title, s.mode, s.is_temporary, s.expires_at, 
                    s.is_pinned, s.pinned_at, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
                    (SELECT COUNT(*) FROM documents d WHERE d.id IN (
                        SELECT id FROM documents WHERE session_id=s.id
                        UNION SELECT document_id FROM session_documents WHERE session_id=s.id
                    )) AS document_count
                FROM chat_sessions s
                WHERE s.id = ? AND NOT EXISTS (SELECT 1 FROM session_deletions x WHERE x.session_id=s.id)
                """,
                (session_id,),
            )
            row = cursor.fetchone()
            if not row:
                return None
            return ChatSessionResponse(
                id=row["id"],
                user_id=row["user_id"],
                title=row["title"],
                mode=ChatMode(row["mode"]),
                is_temporary=bool(row["is_temporary"]),
                expires_at=row["expires_at"],
                is_pinned=bool(get_row_value(row, "is_pinned", 0)),
                pinned_at=get_row_value(row, "pinned_at", None),
                created_at=row["created_at"],
                updated_at=row["updated_at"],
                message_count=row["message_count"],
                document_count=row["document_count"],
            )

    def list_user_sessions(
        self,
        user_id: str,
        limit: Optional[int] = None,
        offset: int = 0,
        search: Optional[str] = None,
        sort_by: Optional[str] = "last_created",
    ) -> Tuple[List[ChatSessionResponse], int]:
        with get_db_connection() as conn:
            cursor = conn.cursor()

            where_clauses = [
                "s.user_id = ?",
                "(s.is_temporary IS NULL OR s.is_temporary = 0)",
                "NOT EXISTS (SELECT 1 FROM session_deletions x WHERE x.session_id=s.id)",
            ]
            params: list = [user_id]

            if search and search.strip():
                where_clauses.append("LOWER(s.title) LIKE ?")
                params.append(f"%{search.strip().lower()}%")

            where_sql = " AND ".join(where_clauses)

            # Count total matching sessions
            cursor.execute(
                f"SELECT COUNT(*) AS total FROM chat_sessions s WHERE {where_sql}",
                tuple(params),
            )
            total_row = cursor.fetchone()
            total = (
                int(total_row["total"])
                if total_row and total_row["total"] is not None
                else 0
            )

            # Determine sorting order (pinned always float to top)
            if sort_by == "first_created":
                order_sql = "COALESCE(s.is_pinned, 0) DESC, s.created_at ASC"
            else:
                order_sql = "COALESCE(s.is_pinned, 0) DESC, s.created_at DESC"

            query = f"""
                SELECT 
                    s.id, s.user_id, s.title, s.mode, s.is_temporary, s.expires_at, 
                    s.is_pinned, s.pinned_at, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
                    (SELECT COUNT(*) FROM documents d WHERE d.id IN (
                        SELECT id FROM documents WHERE session_id=s.id
                        UNION SELECT document_id FROM session_documents WHERE session_id=s.id
                    )) AS document_count
                FROM chat_sessions s
                WHERE {where_sql}
                ORDER BY {order_sql}
            """

            query_params = list(params)
            if limit is not None:
                query += " LIMIT ? OFFSET ?"
                query_params.extend([max(1, limit), max(0, offset)])

            cursor.execute(query, tuple(query_params))
            rows = cursor.fetchall()

            sessions = [
                ChatSessionResponse(
                    id=row["id"],
                    user_id=row["user_id"],
                    title=row["title"],
                    mode=ChatMode(row["mode"]),
                    is_temporary=bool(row["is_temporary"]),
                    expires_at=row["expires_at"],
                    is_pinned=bool(get_row_value(row, "is_pinned", 0)),
                    pinned_at=get_row_value(row, "pinned_at", None),
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                    message_count=row["message_count"],
                    document_count=row["document_count"],
                )
                for row in rows
            ]
            return sessions, total

    def toggle_pin_session(self, session_id: str, is_pinned: bool) -> bool:
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        pinned_at = now if is_pinned else None
        pin_val = 1 if is_pinned else 0
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE chat_sessions SET is_pinned = ?, pinned_at = ?, updated_at = ? WHERE id = ?",
                (pin_val, pinned_at, now, session_id),
            )
            return cursor.rowcount > 0

    def update_session_title(
        self, session_id: str, title: str, *, only_if_default: bool = False
    ) -> bool:
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        with get_db_connection() as conn:
            cursor = conn.cursor()
            query = "UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?"
            if only_if_default:
                # Check during the write so a concurrent manual rename wins.
                query += " AND (title = 'New Conversation' OR title = '')"
            cursor.execute(query, (title, now, session_id))
            return cursor.rowcount > 0

    def update_session_mode(self, session_id: str, mode: ChatMode) -> bool:
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        mode_val = mode.value if hasattr(mode, "value") else str(mode)
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE chat_sessions SET mode = ?, updated_at = ? WHERE id = ?",
                (mode_val, now, session_id),
            )
            return cursor.rowcount > 0

    def touch_session(self, session_id: str):
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
                (now, session_id),
            )

    def delete_session(self, session_id: str) -> bool:
        return request_deletion(session_id)

    def clear_session_messages(self, session_id: str) -> bool:
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        with get_db_connection(write=True) as conn:
            row = active_session(conn, session_id)
            history_version = row["history_version"] + 1
            cursor = conn.cursor()
            cursor.execute("DELETE FROM messages WHERE session_id = ?", (session_id,))
            cursor.execute(
                "DELETE FROM conversation_summaries WHERE session_id=?", (session_id,)
            )
            cursor.execute(
                "DELETE FROM conversation_runs WHERE session_id=?", (session_id,)
            )
            cursor.execute(
                "UPDATE chat_sessions SET updated_at = ?, history_version = ? WHERE id = ?",
                (now, history_version, session_id),
            )
        # Only invalidate after commit; other API workers check this version on read.
        from app.repositories.session_store import session_store_repo

        session_store_repo.invalidate_cached_history(session_id, history_version)
        return True

    def save_message(
        self,
        session_id: str,
        role: str,
        content: str,
        citations: Optional[List[Dict[str, Any]]] = None,
        attachments: Optional[List[Any]] = None,
        reply_to: Optional[Any] = None,
        expected_history_version: Optional[int] = None,
    ) -> MessageResponse:
        from app.services.conversation_history import (
            current_run,
            next_message_time,
            validate_run,
        )

        run = current_run.get()
        message_id = (
            str(uuid.uuid5(uuid.NAMESPACE_URL, run.id + ":" + role))
            if run
            else str(uuid.uuid4())
        )
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        citations_json = json.dumps(citations) if citations else None

        # Serialize attachments to JSON
        attachments_json = "[]"
        attachments_obj = None
        if attachments:
            try:
                dumped = []
                for a in attachments:
                    if hasattr(a, "model_dump"):
                        dumped.append(a.model_dump())
                    elif isinstance(a, dict):
                        dumped.append(a)
                attachments_json = json.dumps(dumped)
                attachments_obj = [
                    MediaAttachment(**a) if isinstance(a, dict) else a for a in dumped
                ]
            except Exception as e:
                logger.exception(
                    f"Error serializing attachments for session {session_id}: {e}"
                )
                attachments_json = "[]"

        # Serialize reply_to to JSON
        reply_to_json = None
        reply_to_obj = None
        if reply_to:
            try:
                if hasattr(reply_to, "model_dump"):
                    dumped_r = reply_to.model_dump()
                elif isinstance(reply_to, dict):
                    dumped_r = reply_to
                else:
                    dumped_r = dict(reply_to)
                reply_to_json = json.dumps(dumped_r)
                reply_to_obj = MessageReplyReference(**dumped_r)
            except Exception as e:
                logger.exception(
                    f"Error serializing reply_to for session {session_id}: {e}"
                )
                reply_to_json = None

        with get_db_connection(write=True) as conn:
            db_session = active_session(conn, session_id)
            if run:
                if run.session_id != session_id:
                    raise HTTPException(
                        409, "Message belongs to a different active chat."
                    )
                validate_run(conn, run)
                now = next_message_time(conn, session_id).isoformat(
                    timespec="microseconds"
                )
            if (
                expected_history_version is not None
                and db_session["history_version"] != expected_history_version
            ):
                raise HTTPException(
                    409, "The chat was cleared while the response was streaming."
                )
            if role == "user":
                for attachment in attachments_obj or []:
                    if attachment.file_type != "document":
                        continue
                    document = conn.execute(
                        "SELECT user_id,session_id FROM documents WHERE id=?",
                        (attachment.id,),
                    ).fetchone()
                    if not document:
                        raise HTTPException(404, "Document not found.")
                    owner = document["user_id"]
                    if document["session_id"]:
                        source = active_session(conn, document["session_id"])
                        owner = owner or source["user_id"]
                    if owner != db_session["user_id"]:
                        raise HTTPException(404, "Document not found.")
                    conn.execute(
                        "INSERT INTO session_documents (session_id,document_id) VALUES (?,?) "
                        "ON CONFLICT DO NOTHING",
                        (session_id, attachment.id),
                    )
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO messages (id, session_id, role, content, citations_json, attachments_json, reply_to_json, created_at,turn_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    message_id,
                    session_id,
                    role,
                    content,
                    citations_json,
                    attachments_json,
                    reply_to_json,
                    now,
                    run.id + ":text" if run else None,
                ),
            )
            cursor.execute(
                "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
                (now, session_id),
            )

        citations_obj = None
        if citations:
            citations_obj = [
                Citation(**c) if isinstance(c, dict) else c for c in citations
            ]

        return MessageResponse(
            id=message_id,
            session_id=session_id,
            role=role,
            content=content,
            citations=citations_obj,
            attachments=attachments_obj,
            reply_to=reply_to_obj,
            created_at=now,
            turn_id=run.id + ":text" if run else None,
        )

    def get_session_messages(
        self,
        session_id: str,
        *,
        limit: Optional[int] = None,
        before: Optional[str] = None,
        after: Optional[str] = None,
        through: Optional[str] = None,
        content_limit: Optional[int] = None,
    ) -> List[MessageResponse]:
        """Read a stable chronological window; cursors always belong to this chat."""
        with get_db_connection() as conn:
            conditions = ["session_id = ?"]
            params: List[Any] = [session_id]
            if sum(bool(value) for value in (before, after, through)) > 1:
                raise HTTPException(400, "Use only one history cursor.")
            anchor_id = before or after or through
            if anchor_id:
                anchor = conn.execute(
                    "SELECT created_at,id FROM messages WHERE session_id=? AND id=?",
                    (session_id, anchor_id),
                ).fetchone()
                if not anchor:
                    raise HTTPException(
                        404,
                        "The referenced message is no longer available in this chat.",
                    )
                comparison = ">" if after else ("<=" if through else "<")
                conditions.append(f"(created_at,id) {comparison} (?,?)")
                params.extend((anchor["created_at"], anchor["id"]))
            descending = limit is not None and not after
            content_column = (
                "content" if content_limit is None else "substr(content,1,?) AS content"
            )
            query = (
                f"SELECT id, session_id, role, {content_column}, citations_json, attachments_json, reply_to_json, created_at,origin,state,turn_id,metadata_json "
                "FROM messages WHERE "
                + " AND ".join(conditions)
                + (
                    " ORDER BY created_at DESC,id DESC"
                    if descending
                    else " ORDER BY created_at ASC,id ASC"
                )
            )
            if limit is not None:
                query += " LIMIT ?"
                params.append(max(1, min(limit, 200)))
            if content_limit is not None:
                params.insert(0, max(1, content_limit))
            rows = conn.execute(query, params).fetchall()
            if descending:
                rows = list(reversed(rows))

            messages = []
            for row in rows:
                citations = None
                if row["citations_json"]:
                    try:
                        raw_c = json.loads(row["citations_json"])
                        citations = [Citation(**c) for c in raw_c]
                    except Exception as e:
                        logger.exception(
                            f"Error parsing citations for message {row['id']}: {e}"
                        )

                attachments = None
                attachments_json = get_row_value(row, "attachments_json")
                if attachments_json:
                    try:
                        raw_att = json.loads(attachments_json)
                        if raw_att:
                            attachments = [MediaAttachment(**a) for a in raw_att]
                    except Exception as e:
                        logger.exception(
                            f"Error parsing attachments for message {row['id']}: {e}"
                        )

                reply_to = None
                reply_to_json = get_row_value(row, "reply_to_json")
                if reply_to_json:
                    try:
                        raw_r = json.loads(reply_to_json)
                        if raw_r and isinstance(raw_r, dict):
                            reply_to = MessageReplyReference(**raw_r)
                    except Exception as e:
                        logger.exception(
                            f"Error parsing reply_to for message {row['id']}: {e}"
                        )

                messages.append(
                    MessageResponse(
                        id=row["id"],
                        session_id=row["session_id"],
                        role=row["role"],
                        content=row["content"],
                        citations=citations,
                        attachments=attachments,
                        reply_to=reply_to,
                        created_at=row["created_at"],
                        origin=row["origin"],
                        state=row["state"],
                        turn_id=row["turn_id"],
                        metadata=ConversationMetadata.model_validate_json(
                            row["metadata_json"]
                        )
                        if row["metadata_json"]
                        else None,
                    )
                )
            return messages

    def save_document(
        self,
        document_id: str,
        user_id: Optional[str],
        session_id: str,
        filename: str,
        file_type: str,
        file_size_bytes: int,
        total_chunks: int,
        storage_url: str = "",
        embedding_space: Optional[str] = None,
    ) -> DocumentMetadata:
        now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        with get_db_connection(write=True) as conn:
            active_session(conn, session_id)
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT OR REPLACE INTO documents (id, user_id, session_id, filename, file_type, file_size_bytes, total_chunks, storage_url, created_at, embedding_space)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    document_id,
                    user_id,
                    session_id,
                    filename,
                    file_type,
                    file_size_bytes,
                    total_chunks,
                    storage_url,
                    now,
                    embedding_space,
                ),
            )
            publish_upload(conn)

        return DocumentMetadata(
            document_id=document_id,
            filename=filename,
            file_type=file_type,
            file_size_bytes=file_size_bytes,
            total_chunks=total_chunks,
            storage_url=storage_url if storage_url else None,
            uploaded_at=now,
        )

    def list_session_documents(self, session_id: str) -> List[DocumentMetadata]:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT d.id, d.filename, d.file_type, d.file_size_bytes,
                       d.total_chunks, d.storage_url, d.created_at
                FROM documents d
                JOIN chat_sessions target ON target.id = ?
                LEFT JOIN chat_sessions source ON source.id = d.session_id
                WHERE d.id IN (
                    SELECT id FROM documents WHERE session_id=target.id
                    UNION SELECT document_id FROM session_documents WHERE session_id=target.id
                )
                AND COALESCE(NULLIF(d.user_id,''),source.user_id) = target.user_id
                AND (d.session_id IS NULL OR (
                    source.id IS NOT NULL
                    AND (source.expires_at IS NULL OR source.expires_at > ?)
                    AND NOT EXISTS (
                        SELECT 1 FROM session_deletions deletion
                        WHERE deletion.session_id = source.id
                    )
                ))
                ORDER BY d.created_at DESC
                """,
                (
                    session_id,
                    datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),
                ),
            )
            rows = cursor.fetchall()
            return [
                DocumentMetadata(
                    document_id=row["id"],
                    filename=row["filename"],
                    file_type=row["file_type"],
                    file_size_bytes=row["file_size_bytes"],
                    total_chunks=row["total_chunks"],
                    storage_url=get_row_value(row, "storage_url", None),
                    uploaded_at=row["created_at"],
                )
                for row in rows
            ]

    def get_document_storage_url(self, document_id: str) -> Optional[str]:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT storage_url FROM documents WHERE id = ?", (document_id,)
            )
            row = cursor.fetchone()
            if row:
                storage_url = get_row_value(row, "storage_url", None)
                if storage_url:
                    return storage_url
        return None

    def delete_document(self, document_id: str) -> bool:
        with get_db_connection(write=True) as conn:
            cursor = conn.cursor()
            cursor.execute(
                "DELETE FROM session_documents WHERE document_id = ?", (document_id,)
            )
            cursor.execute("DELETE FROM documents WHERE id = ?", (document_id,))
            return cursor.rowcount > 0

    def get_session_history(
        self,
        session_id: str,
        *,
        limit: Optional[int] = None,
        before: Optional[str] = None,
        after: Optional[str] = None,
        through: Optional[str] = None,
        around: Optional[str] = None,
    ) -> Optional[SessionHistoryResponse]:
        session = self.get_session(session_id)
        if not session:
            return None
        if around is not None:
            if not around or any(
                cursor is not None for cursor in (before, after, through)
            ):
                raise HTTPException(
                    status_code=400, detail="Use only one history cursor."
                )
            # Reply navigation includes the target and up to five neighbors on each side.
            messages = self.get_session_messages(session_id, limit=6, through=around)
            messages += self.get_session_messages(session_id, limit=5, after=around)
        else:
            messages = self.get_session_messages(
                session_id, limit=limit, before=before, after=after, through=through
            )
        older = newer = False
        if messages:
            with get_db_connection() as conn:
                first, last = messages[0], messages[-1]
                older = (
                    conn.execute(
                        "SELECT 1 FROM messages WHERE session_id=? AND (created_at,id)<(?,?) LIMIT 1",
                        (session_id, first.created_at, first.id),
                    ).fetchone()
                    is not None
                )
                newer = (
                    conn.execute(
                        "SELECT 1 FROM messages WHERE session_id=? AND (created_at,id)>(?,?) LIMIT 1",
                        (session_id, last.created_at, last.id),
                    ).fetchone()
                    is not None
                )
        return SessionHistoryResponse(
            session=session,
            messages=messages,
            documents=self.list_session_documents(session_id),
            has_older=older,
            has_newer=newer,
        )

    def purge_expired_temporary_sessions(self) -> int:
        return purge_expired_sessions()


chat_history_service = ChatHistoryService()
