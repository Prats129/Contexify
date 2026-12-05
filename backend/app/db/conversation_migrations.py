"""Additive chat metadata and cross-worker generation leases; no stored audio."""


def migrate_conversation_history(conn) -> None:
    columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(messages)").fetchall()
    }
    for name, definition in {
        "origin": "TEXT NOT NULL DEFAULT 'text'",
        "state": "TEXT NOT NULL DEFAULT 'complete'",
        "turn_id": "TEXT",
        "metadata_json": "TEXT",
    }.items():
        if name not in columns:
            conn.execute(f"ALTER TABLE messages ADD COLUMN {name} {definition}")
    columns = {
        row["name"]
        for row in conn.execute(
            "PRAGMA table_info(assistant_conversation_sessions)"
        ).fetchall()
    }
    if "chat_session_id" not in columns:
        conn.execute(
            "ALTER TABLE assistant_conversation_sessions ADD COLUMN chat_session_id TEXT"
        )
    if "history_version" not in columns:
        conn.execute(
            "ALTER TABLE assistant_conversation_sessions ADD COLUMN history_version INTEGER"
        )
    conn.execute("""CREATE TABLE IF NOT EXISTS conversation_runs (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, history_version INTEGER NOT NULL,
        kind TEXT NOT NULL, state TEXT NOT NULL, lease_expires_at REAL NOT NULL, request_hash TEXT,
        FOREIGN KEY(session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    )""")
    run_columns = {
        row["name"]
        for row in conn.execute("PRAGMA table_info(conversation_runs)").fetchall()
    }
    if "request_hash" not in run_columns:
        conn.execute("ALTER TABLE conversation_runs ADD COLUMN request_hash TEXT")
    conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_conversation_active_run
        ON conversation_runs(session_id) WHERE state='active'""")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_messages_turn ON messages(session_id,turn_id)"
    )
    conn.execute("""CREATE TABLE IF NOT EXISTS conversation_summaries (
        session_id TEXT PRIMARY KEY, history_version INTEGER NOT NULL,
        through_id TEXT, through_created_at TEXT, content TEXT NOT NULL DEFAULT '',
        attempted_at REAL NOT NULL DEFAULT 0,
        FOREIGN KEY(session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    )""")
