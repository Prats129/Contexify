"""Saved chat regressions with disposable SQL and no model/network requests."""

import asyncio
import json
import time
import unittest
import uuid
from unittest.mock import AsyncMock, patch

import test_auth_security as fixture
from fastapi import HTTPException

from app.core.security import ensure_session
from app.db.database import get_db_connection, init_db
from app.schemas.assistant_conversation import ConversationConsent
from app.schemas.chat import ChatRequest
from app.services.chat_history_service import chat_history_service as history
from app.services.conversation_history import (
    TranscriptRecorder,
    acquire_run,
    action_record,
    begin_text,
    current_run,
    end_run,
    saved_context,
    validate_run,
)


class SavedConversationTests(unittest.TestCase):
    def setUp(self):
        self.account = fixture.SecurityTests()
        self.account._testMethodName = self.id()
        self.account.setUp()
        self.addCleanup(self.account.doCleanups)
        self.principal = self.account.principal
        self.chat = "saved-chat"
        ensure_session(self.chat, self.principal)

    def run_voice(self):
        with get_db_connection(write=True) as conn:
            return acquire_run(conn, self.chat, str(uuid.uuid4()), "voice")

    def test_additive_migration_is_repeatable_and_keeps_old_chat(self):
        import sqlite3

        from app.db.conversation_migrations import migrate_conversation_history

        with sqlite3.connect(":memory:") as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("CREATE TABLE chat_sessions(id TEXT PRIMARY KEY)")
            conn.execute(
                "CREATE TABLE assistant_conversation_sessions(id TEXT PRIMARY KEY)"
            )
            conn.execute(
                "CREATE TABLE messages(id TEXT PRIMARY KEY,session_id TEXT,role TEXT,content TEXT,created_at TEXT)"
            )
            conn.execute("INSERT INTO chat_sessions VALUES('legacy')")
            conn.execute(
                "INSERT INTO messages VALUES('old','legacy','user','Original public message','2026-12-01')"
            )
            migrate_conversation_history(conn)
            migrate_conversation_history(conn)
            legacy = conn.execute("SELECT * FROM messages").fetchone()
            self.assertEqual(legacy["content"], "Original public message")
            self.assertEqual(legacy["origin"], "text")
            self.assertEqual(legacy["state"], "complete")
            self.assertIsNone(legacy["metadata_json"])
        saved = history.save_message(self.chat, "user", "public fixture")
        init_db()
        init_db()
        messages = history.get_session_messages(self.chat)
        self.assertEqual(messages[0].id, saved.id)
        self.assertEqual(messages[0].origin, "text")
        self.assertEqual(messages[0].state, "complete")
        self.assertIsNone(messages[0].metadata)

    def test_late_input_transcript_precedes_output_and_checkpoint_is_idempotent(self):
        recorder = TranscriptRecorder(self.run_voice())
        recorder.transcript("assistant", "Four.", True)
        recorder.complete()
        recorder.transcript("user", "What is two plus two?", True)
        recorder.checkpoint()
        recorder.complete()
        messages = history.get_session_messages(self.chat)
        self.assertEqual([m.role for m in messages], ["user", "assistant"])
        self.assertEqual(
            [m.content for m in messages], ["What is two plus two?", "Four."]
        )
        self.assertEqual(len({m.id for m in messages}), 2)
        self.assertEqual(messages[0].turn_id, messages[1].turn_id)
        recorder.finish("interrupted")
        self.assertEqual(
            [m.state for m in history.get_session_messages(self.chat)],
            ["complete", "complete"],
        )

    def test_new_turns_have_separate_ids_and_resume_context(self):
        run = self.run_voice()
        recorder = TranscriptRecorder(run)
        for user, answer in (
            ("Call this project Comet.", "Comet it is."),
            ("What is its name?", "Comet."),
        ):
            recorder.transcript("user", user, True)
            recorder.transcript("assistant", answer, True)
            recorder.complete()
        recorder.finish()
        end_run(run)
        messages = history.get_session_messages(self.chat)
        self.assertEqual(len(messages), 4)
        self.assertNotEqual(messages[0].turn_id, messages[2].turn_id)
        self.assertEqual(saved_context(self.chat)[-1]["content"], "Comet.")

    def test_text_after_voice_keeps_order_despite_a_clock_rollback(self):
        run = self.run_voice()
        recorder = TranscriptRecorder(run)
        recorder.transcript("user", "Public voice question", True)
        recorder.transcript("assistant", "Public voice answer", True)
        recorder.finish()
        end_run(run)
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE messages SET created_at='2090-01-01T00:00:00.000000' WHERE session_id=? AND role='assistant'",
                (self.chat,),
            )
        request = ChatRequest(
            session_id=self.chat,
            user_id=self.principal.user_id,
            message="Text follow-up",
            request_id=uuid.uuid4().hex,
        )
        text_run, _ = begin_text(request)
        token = current_run.set(text_run)
        try:
            assert request.message is not None
            saved = history.save_message(self.chat, "user", request.message)
        finally:
            current_run.reset(token)
        self.assertEqual(history.get_session_messages(self.chat)[-1].id, saved.id)
        self.assertGreater(saved.created_at, "2090-01-01T00:00:00.000000")

    def test_sources_and_interrupted_response_survive_reopening(self):
        run = self.run_voice()
        recorder = TranscriptRecorder(run)
        recorder.transcript("user", "Public NASA fixture", True)
        recorder.search(
            {
                "id": str(uuid.uuid4()),
                "query": "NASA fixture",
                "status": "complete",
                "sources": [{"title": "NASA", "url": "https://www.nasa.gov/"}],
                "retrieved_at": "2026-12-05T00:00:00Z",
            }
        )
        recorder.transcript("assistant", "The available excerpt says")
        recorder.finish("interrupted")
        end_run(run, "interrupted")
        messages = history.get_session_messages(self.chat)
        self.assertEqual(messages[1].state, "interrupted")
        assert messages[1].metadata is not None
        self.assertEqual(
            messages[1].metadata.searches[0].sources[0].url, "https://www.nasa.gov/"
        )
        self.assertIn("Historical search", saved_context(self.chat)[1]["content"])

    def test_cross_worker_admission_and_crashed_writer_cannot_publish_late(self):
        run = self.run_voice()
        recorder = TranscriptRecorder(run)
        recorder.transcript("user", "Public partial")
        with self.assertRaises(HTTPException):
            self.run_voice()
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE conversation_runs SET lease_expires_at=? WHERE id=?",
                (time.time() - 1, run.id),
            )
        replacement = self.run_voice()
        with self.assertRaises(HTTPException):
            recorder.checkpoint()
        self.assertEqual(history.get_session_messages(self.chat)[0].state, "incomplete")
        end_run(replacement)

    def test_clear_invalidates_late_writes_and_allows_new_run(self):
        old = self.run_voice()
        recorder = TranscriptRecorder(old)
        recorder.transcript("user", "Discard this public fixture")
        history.clear_session_messages(self.chat)
        with self.assertRaises(HTTPException):
            recorder.finish()
        replacement = self.run_voice()
        self.assertEqual(history.get_session_messages(self.chat), [])
        with get_db_connection() as conn:
            with self.assertRaises(HTTPException):
                validate_run(conn, old)
        end_run(replacement)

    def test_old_results_never_supply_action_authority(self):
        record = action_record(
            self.principal.user_id,
            None,
            str(uuid.uuid4()),
            "media_volume.set",
            "verified",
        )
        self.assertEqual(record["outcome"], "outcome_unknown")
        self.assertEqual(record["evidence"], "client_report")
        self.assertNotIn("permit", json.dumps(record))

    def test_history_binding_requires_explicit_consent(self):
        from pydantic import ValidationError

        consent = {
            "consent": True,
            "consent_policy_version": 1,
            "data_scope": "non_sensitive_live_audio",
        }
        with self.assertRaises(ValidationError):
            ConversationConsent.model_validate(
                {**consent, "chat_session_id": self.chat}
            )
        for invalid in (False, 1, "true"):
            with self.subTest(consent=invalid), self.assertRaises(ValidationError):
                ConversationConsent.model_validate(
                    {
                        **consent,
                        "chat_session_id": self.chat,
                        "history_consent": invalid,
                    }
                )
        self.assertEqual(
            ConversationConsent.model_validate(
                {**consent, "chat_session_id": self.chat, "history_consent": True}
            ).chat_session_id,
            self.chat,
        )

    def test_typed_retry_returns_saved_answer_without_generating_twice(self):
        chat_orchestrator = self.account.reply_orchestrator()
        request = ChatRequest(
            session_id=self.chat,
            user_id=self.principal.user_id,
            message="Public question",
            request_id="fixture_request_0001",
        )
        generated = []

        async def answer(value, principal, *, history_version):
            generated.append(value.message)
            yield chat_orchestrator._persist_message(self.chat, "user", value.message)
            yield chat_orchestrator._persist_message(
                self.chat, "assistant", "Public answer"
            )
            yield 'data: {"event":"token","data":"Public answer"}\n\n'
            yield 'data: {"event":"done","data":"[DONE]"}\n\n'

        async def collect():
            with patch.object(chat_orchestrator, "_persisted_stream", answer):
                first = [
                    frame
                    async for frame in chat_orchestrator.route_and_stream(
                        request, self.principal
                    )
                ]
                second = [
                    frame
                    async for frame in chat_orchestrator.route_and_stream(
                        request, self.principal
                    )
                ]
            return first, second

        first, second = asyncio.run(collect())
        self.assertEqual(generated, ["Public question"])
        self.assertEqual(len(history.get_session_messages(self.chat)), 2)
        self.assertIn("Public answer", "".join(second))
        self.assertTrue(first and second)
        with self.assertRaises(HTTPException):
            begin_text(request.model_copy(update={"message": "Changed body"}))

    def test_summary_is_bounded_shared_cached_and_cleared_with_history(self):
        from app.repositories.session_store import session_store_repo
        from app.services.conversation_context import (
            cached_summary,
            save_summary,
            summary_input,
        )

        for index in range(62):
            history.save_message(
                self.chat,
                "user" if index % 2 == 0 else "assistant",
                f"Public turn {index}",
            )
        snapshot = summary_input(self.chat)
        self.assertIsNotNone(snapshot)
        assert snapshot is not None
        self.assertNotIn("Public turn 61", snapshot["text"])
        self.assertLessEqual(len(snapshot["text"]), 46_000)
        save_summary(self.chat, snapshot, "The public project is Comet.")
        self.assertIsNone(summary_input(self.chat))
        self.assertTrue(
            session_store_repo.get_history_messages(self.chat)[0]["is_summary"]
        )
        self.assertIn("Comet", saved_context(self.chat)[0]["content"])
        history.clear_session_messages(self.chat)
        save_summary(self.chat, snapshot, "Late summary must not come back.")
        with get_db_connection() as conn:
            self.assertEqual(cached_summary(conn, self.chat, snapshot["version"]), "")
            self.assertEqual(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM conversation_summaries"
                ).fetchone()["n"],
                0,
            )

    def test_summary_failure_keeps_recent_context_and_does_not_retry(self):
        from app.core.errors import TextGenerationError
        from app.services.conversation_context import prepare_saved_context
        from app.services.llm_service import llm_service

        for index in range(42):
            history.save_message(self.chat, "user", f"Public turn {index}")
        summary = AsyncMock(
            side_effect=TextGenerationError("Fixture provider unavailable")
        )
        with patch.object(llm_service, "summarize_history", summary):
            first = asyncio.run(prepare_saved_context(self.chat))
            second = asyncio.run(prepare_saved_context(self.chat))
        self.assertIn("Public turn 41", first[-1]["content"])
        self.assertEqual(first, second)
        self.assertEqual(summary.await_count, 1)

    def test_saved_turns_work_through_turso_http_adapter(self):
        from turso_http_fixture import TursoHTTPFixture

        from app.db import database, turso_http

        server = TursoHTTPFixture(database.get_db_path)
        self.addCleanup(server.close)
        self.addCleanup(turso_http.close_http_client)
        with (
            patch.object(fixture.settings, "DATABASE_TYPE", "turso"),
            patch.object(fixture.settings, "TURSO_DATABASE_URL", server.url),
            patch.object(fixture.settings, "TURSO_AUTH_TOKEN", "fixture-token"),
        ):
            init_db()
            run = self.run_voice()
            recorder = TranscriptRecorder(run)
            recorder.transcript("assistant", "Public answer", True)
            recorder.transcript("user", "Public question", True)
            recorder.finish()
            end_run(run)
            self.assertEqual(
                [m.content for m in history.get_session_messages(self.chat)],
                ["Public question", "Public answer"],
            )
            history.clear_session_messages(self.chat)
            self.assertEqual(history.get_session_messages(self.chat), [])

    def test_late_action_receipt_stays_on_its_original_turn(self):
        recorder = TranscriptRecorder(self.run_voice())
        recorder.transcript("user", "Set volume to 40 percent", True)
        action = {
            "id": "fixture-action",
            "capability_id": "media_volume.set",
            "outcome": "outcome_unknown",
            "evidence": "client_report",
        }
        recorder.action(action)
        original = recorder.turn_id
        recorder.complete()
        recorder.speech_started()
        recorder.transcript("user", "What is two plus two?", True)
        recorder.transcript("assistant", "Four", True)
        recorder.action(
            {**action, "outcome": "verified", "evidence": "device_receipt"}, original
        )
        recorder.complete()
        messages = history.get_session_messages(self.chat)
        self.assertEqual(len(messages), 4)
        assert messages[1].metadata is not None
        assert messages[3].metadata is not None
        self.assertEqual(messages[1].metadata.actions[0].outcome, "verified")
        self.assertEqual(messages[3].metadata.actions, [])

    def test_unfinished_search_is_cancelled_and_late_sources_keep_the_original_turn(
        self,
    ):
        recorder = TranscriptRecorder(self.run_voice())
        recorder.transcript("user", "Public NASA question", True)
        search = {
            "id": "search-fixture",
            "query": "NASA public fixture",
            "status": "searching",
            "sources": [],
            "retrieved_at": "2026-12-05T00:00:00Z",
        }
        recorder.search(search)
        recorder.complete()
        original = recorder.turn_id
        recorder.speech_started()
        previous = history.get_session_messages(self.chat)[-1].metadata
        assert previous is not None
        self.assertEqual(previous.searches[0].status, "cancelled")
        recorder.transcript("user", "What is two plus two?", True)
        recorder.transcript("assistant", "Four", True)
        recorder.search(
            {
                **search,
                "status": "complete",
                "sources": [{"title": "NASA", "url": "https://www.nasa.gov/"}],
            },
            original,
        )
        recorder.complete()
        messages = history.get_session_messages(self.chat)
        assert messages[1].metadata is not None and messages[3].metadata is not None
        self.assertEqual(messages[1].metadata.searches[0].status, "complete")
        self.assertEqual(messages[3].metadata.searches, [])

    def test_admission_conflict_is_a_controlled_stream_error(self):
        self.run_voice()
        orchestrator = self.account.reply_orchestrator()
        request = ChatRequest(
            session_id=self.chat,
            user_id=self.principal.user_id,
            message="Public question",
            request_id=uuid.uuid4().hex,
        )

        async def collect():
            return [
                frame
                async for frame in orchestrator.route_and_stream(
                    request, self.principal
                )
            ]

        events = [json.loads(frame[6:]) for frame in asyncio.run(collect())]
        self.assertEqual([event["event"] for event in events], ["error"])
        self.assertEqual(history.get_session_messages(self.chat), [])

    def test_failed_text_reply_is_marked_incomplete_and_never_regenerated(self):
        orchestrator = self.account.reply_orchestrator(fail=True)
        request = ChatRequest(
            session_id=self.chat,
            user_id=self.principal.user_id,
            message="Public question",
            request_id=uuid.uuid4().hex,
        )

        async def collect():
            return [
                frame
                async for frame in orchestrator.route_and_stream(
                    request, self.principal
                )
            ]

        asyncio.run(collect())
        messages = history.get_session_messages(self.chat)
        self.assertEqual(messages[-1].state, "failed")
        retry = asyncio.run(collect())
        self.assertEqual(json.loads(retry[0][6:])["event"], "error")
        self.assertEqual(len(history.get_session_messages(self.chat)), 2)

    def test_isolated_live_host_reuses_text_persistence_and_rejects_other_modes(self):
        import runpy
        import sys
        from pathlib import Path
        from types import SimpleNamespace

        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from app.api.v1.endpoints import chat
        from app.core.rate_limits import require_ai_budget

        original = chat.chat_orchestrator
        self.addCleanup(setattr, chat, "chat_orchestrator", original)
        orchestrator = self.account.reply_orchestrator()
        launcher = runpy.run_path(
            str(
                Path(__file__).resolve().parents[2]
                / "scripts/assistant_local_backend.py"
            )
        )

        def mount_profile(allow_web_search: bool):
            app = FastAPI()
            app.dependency_overrides[require_ai_budget] = lambda: self.principal
            with patch.dict(
                sys.modules,
                {
                    "app.services.orchestrator": SimpleNamespace(
                        ChatOrchestrator=type(orchestrator)
                    )
                },
            ):
                launcher["mount_saved_text_chat"](
                    app, allow_web_search=allow_web_search
                )
            return app

        with TestClient(mount_profile(allow_web_search=False)) as client:
            payload = {
                "session_id": self.chat,
                "user_id": self.principal.user_id,
                "message": "Public fixture",
                "request_id": uuid.uuid4().hex,
            }
            response = client.post("/api/v1/chat/stream", json=payload)
            self.assertEqual(response.status_code, 200)
            events = [
                json.loads(frame[6:])
                for frame in response.text.split("\n\n")
                if frame.startswith("data: ")
            ]
            self.assertEqual(
                "".join(event["data"] for event in events if event["event"] == "token"),
                "Fixture answer",
            )
            self.assertEqual(len(history.get_session_messages(self.chat)), 2)
            self.assertEqual(
                client.post(
                    "/api/v1/chat/stream", json={**payload, "mode": "WEB_SEARCH"}
                ).status_code,
                422,
            )
            self.assertEqual(
                client.post(
                    "/api/v1/chat/stream", json={**payload, "message": "x" * 2001}
                ).status_code,
                422,
            )

        with TestClient(mount_profile(allow_web_search=True)) as client:
            for mode in ("WEB_SEARCH", "AUTO"):
                with self.subTest(mode=mode):
                    response = client.post(
                        "/api/v1/chat/stream",
                        json={
                            **payload,
                            "request_id": uuid.uuid4().hex,
                            "mode": mode,
                            "message": "Search the web for the latest NASA news.",
                        },
                    )
                    self.assertEqual(response.status_code, 200)
                    events = [
                        json.loads(frame[6:])
                        for frame in response.text.split("\n\n")
                        if frame.startswith("data: ")
                    ]
                    self.assertEqual(events[-1]["event"], "done")
                    citations = next(
                        event["citations"]
                        for event in events
                        if event["event"] == "citations"
                    )
                    self.assertTrue(citations)
                    saved = history.get_session_messages(self.chat)[-1]
                    assert saved.citations is not None
                    self.assertEqual(
                        [citation.model_dump() for citation in saved.citations],
                        citations,
                    )
            self.assertEqual(
                client.post(
                    "/api/v1/chat/stream",
                    json={**payload, "mode": "IMAGE_GENERATION"},
                ).status_code,
                422,
            )

    def test_summary_provider_uses_one_bounded_request_and_shared_context_notes(self):
        import runpy
        from pathlib import Path
        from types import SimpleNamespace

        from google.genai import types
        from httpx import ReadTimeout

        from app.core.errors import TextGenerationError

        module = runpy.run_path(
            str(Path(__file__).resolve().parents[1] / "app/services/llm_service.py")
        )
        model_setting = patch.object(
            module["settings"], "DEFAULT_LLM_MODEL", "fixture-model", create=True
        )
        model_setting.start()
        self.addCleanup(model_setting.stop)
        service = module["LLMService"]()
        generate = AsyncMock(return_value=SimpleNamespace(text="public summary"))
        service.client = SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate))
        )
        self.assertEqual(
            asyncio.run(service.summarize_history("x" * 50_000)), "public summary"
        )
        self.assertEqual(generate.await_count, 1)
        request = generate.call_args.kwargs
        self.assertEqual(len(request["contents"]), 46_000)
        config = types.GenerateContentConfig.model_validate(request["config"])
        assert (
            config.http_options is not None
            and config.http_options.retry_options is not None
        )
        self.assertEqual(config.http_options.retry_options.attempts, 1)
        self.assertEqual(config.http_options.timeout, 5000)
        generate.side_effect = ReadTimeout("fixture timeout")
        with self.assertRaises(TextGenerationError):
            asyncio.run(service.summarize_history("public fixture"))
        self.assertEqual(generate.await_count, 2)
        formatted = service._format_chat_history(
            [
                {
                    "role": "assistant",
                    "content": "Partial answer",
                    "context_note": "[Previous turn was interrupted.]\n",
                }
            ]
        )
        self.assertIn("interrupted", formatted)
        self.assertIn("Partial answer", formatted)


if __name__ == "__main__":
    unittest.main()
