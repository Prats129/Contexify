"""Disposable SQL + synthetic Live socket. Never loads an API key or contacts Gemini."""

import asyncio
import json
import threading
import time
import unittest
from collections.abc import Sequence
from contextlib import asynccontextmanager
from unittest.mock import patch

import httpx
import test_assistant_security as bootstrap
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.testclient import TestClient
from google.genai import types
from starlette.types import Message, Scope

from app.api.v1.endpoints import assistant_conversation as endpoint
from app.assistant import conversation
from app.assistant.conversation_provider import connect_live, live_config
from app.assistant.conversation_search import ConversationSearch, search_query
from app.assistant.conversation_tools import (
    SYSTEM_TOOL,
    TIMER_TOOL,
    live_functions,
    parse_device_action,
)
from app.db.database import get_db_connection

CONSENT = {
    "consent": True,
    "consent_policy_version": 1,
    "data_scope": "non_sensitive_live_audio",
}


def tool_names(config: types.LiveConnectConfig) -> set[str]:
    return {
        function.name
        for tool in config.tools or []
        if isinstance(tool, types.Tool)
        for function in tool.function_declarations or []
        if function.name is not None
    }


class FakeLive:
    def __init__(self, messages: Sequence[types.LiveServerMessage] = ()):
        self.messages: list[types.LiveServerMessage] = list(messages)
        self.audio = []
        self.results = []
        self.result_ready = threading.Event()
        self.context = []

    async def send_client_content(self, **kwargs):
        self.context.append(kwargs)

    async def send_realtime_input(self, **kwargs):
        self.audio.append(kwargs)

    async def send_tool_response(self, **kwargs):
        self.results.append(kwargs)
        self.result_ready.set()

    async def receive(self):
        for message in self.messages:
            yield message
        self.messages.clear()
        await asyncio.Event().wait()


class ConversationSocketFixture(bootstrap.AssistantSecurityFixture):
    app: FastAPI
    client: TestClient
    management: str

    def post(self, body=None, token=None):
        async def send():
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=self.app),
                base_url="https://api.fixture.invalid",
            ) as client:
                return await client.post(
                    "/api/v1/assistant/conversation/sessions",
                    json=CONSENT if body is None else body,
                    headers={"Authorization": "Bearer " + (token or self.management)},
                )

        return asyncio.run(send())

    def socket(self, headers=None):
        return self.client.websocket_connect(
            "wss://api.fixture.invalid/api/v1/assistant/conversation/stream",
            headers=headers or {},
        )


class ConversationTests(ConversationSocketFixture):
    def setUp(self):
        super().setUp()
        for name, value in {
            "ASSISTANT_CONVERSATION_ENABLED": True,
            "ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED": True,
            "GEMINI_API_KEY": "synthetic-not-a-key",
        }.items():
            item = patch.object(bootstrap.fixture.settings, name, value, create=True)
            item.start()
            self.addCleanup(item.stop)
        self.device = self.enroll()
        self.management = self.device_session(self.device)
        self.provider = FakeLive()
        self.closed = False
        self.search_enabled = False
        self.voice_end_enabled: bool = False
        self.expanded_app_catalog: bool = False
        self.system_controls: int = 0
        self.clock_timers: bool = False

        @asynccontextmanager
        async def connect(
            platform,
            *,
            web_search=False,
            voice_end=False,
            expanded_app_catalog=False,
            system_controls=0,
            clock_timers=False,
        ):
            self.assertIn(platform, ("android", "web"))
            self.search_enabled = web_search
            self.voice_end_enabled = voice_end
            self.expanded_app_catalog = expanded_app_catalog
            self.system_controls = system_controls
            self.clock_timers = clock_timers
            try:
                yield self.provider
            finally:
                self.closed = True

        item = patch.object(endpoint, "connect_live", connect)
        item.start()
        self.addCleanup(item.stop)
        self.app = FastAPI()
        self.app.include_router(
            endpoint.router, prefix="/api/v1/assistant/conversation"
        )
        self.client = TestClient(
            self.app,
            base_url="https://api.fixture.invalid",
            client=("127.0.0.1", 50000),
        )
        self.addCleanup(self.client.close)

    def ticket(self):
        response = self.post()
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_explicit_consent_and_feature_billing_gates(self):
        for value in (False, 1, "true"):
            self.assertEqual(self.post({**CONSENT, "consent": value}).status_code, 422)
        self.assertEqual(
            self.post({**CONSENT, "data_scope": "synthetic_evaluation"}).status_code,
            422,
        )
        self.assertEqual(self.post(token=self.token).status_code, 401)
        with patch.object(
            bootstrap.fixture.settings,
            "ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED",
            False,
        ):
            self.assertEqual(self.post().status_code, 503)

    def test_ticket_one_use_bound_to_origin_and_parent_and_contains_no_text(self):
        ticket = self.ticket()
        with self.assertRaises(HTTPException):
            conversation.claim_ticket(ticket["ticket"], "https://evil.invalid")
        authority = conversation.claim_ticket(ticket["ticket"], "")
        with self.assertRaises(HTTPException):
            conversation.claim_ticket(ticket["ticket"], "")
        with get_db_connection() as conn:
            row = dict(
                conn.execute("SELECT * FROM assistant_conversation_sessions").fetchone()
            )
        self.assertNotIn(ticket["ticket"], json.dumps(row))
        self.assertNotIn("transcript", row)
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE assistant_devices SET revoked_at=? WHERE id=?",
                (time.time(), self.device),
            )
        with self.assertRaises(HTTPException):
            conversation.authorize(authority)

    def test_concurrent_admission_and_expired_ticket(self):
        ticket = self.ticket()
        self.assertEqual(self.post().status_code, 429)
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE assistant_conversation_sessions SET ticket_expires_at=0"
            )
        with self.assertRaises(HTTPException):
            conversation.claim_ticket(ticket["ticket"], "")
        self.assertEqual(self.post().status_code, 200)

    def test_socket_pcm_transcripts_and_cleanup(self):
        ticket = self.ticket()
        self.provider.messages = [
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    input_transcription=types.Transcription(
                        text="public synthetic greeting"
                    ),
                    model_turn=types.Content(
                        parts=[
                            types.Part(
                                inline_data=types.Blob(
                                    data=b"\x00\x00" * 40,
                                    mime_type="audio/pcm;rate=24000",
                                )
                            )
                        ]
                    ),
                    turn_complete=True,
                )
            )
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            self.assertEqual(socket.receive_json()["type"], "transcript")
            self.assertEqual(len(socket.receive_bytes()), 80)
            self.assertEqual(socket.receive_json()["type"], "turn_complete")
            socket.send_bytes(b"\x00\x00" * 1600)
            socket.send_json({"type": "stop"})
            self.assertEqual(socket.receive()["type"], "websocket.close")
        self.assertTrue(self.closed)
        self.assertEqual(
            self.provider.audio[0]["audio"].mime_type, "audio/pcm;rate=16000"
        )
        with get_db_connection() as conn:
            self.assertEqual(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM assistant_conversation_sessions"
                ).fetchone()["n"],
                0,
            )

    def test_crashed_worker_lease_releases_admission_without_preserving_context(self):
        ticket = self.ticket()
        authority = conversation.claim_ticket(ticket["ticket"], "")
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE assistant_conversation_sessions SET lease_expires_at=0"
            )
        with self.assertRaises(HTTPException):
            conversation.authorize(authority)
        self.assertEqual(self.post().status_code, 200)

    def test_model_action_is_a_proposal_with_a_validated_result_only(self):
        ticket = self.ticket()
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="provider-call",
                            name="request_media_volume_set",
                            args={"percent": 40},
                        )
                    ]
                )
            )
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            socket.receive_json()
            action = socket.receive_json()
            self.assertEqual(action["type"], "action")
            self.assertEqual(self.provider.results, [])
            socket.send_json(
                {"type": "action_result", "id": action["id"], "outcome": "cancelled"}
            )
            socket.send_json({"type": "stop"})
            socket.receive()
        response = self.provider.results[0]["function_responses"][0]
        self.assertEqual(response.response, {"outcome": "cancelled"})
        with get_db_connection() as conn:
            self.assertEqual(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM assistant_volume_tasks"
                ).fetchone()["n"],
                0,
            )

    def test_out_of_range_action_and_unknown_function_never_dispatched(self):
        ticket = self.ticket()
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="a",
                            name="request_media_volume_set",
                            args={"percent": 90},
                        ),
                        types.FunctionCall(
                            id="b", name="run_shell", args={"command": "anything"}
                        ),
                    ]
                )
            ),
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    output_transcription=types.Transcription(
                        text="synthetic tool checks complete"
                    )
                )
            ),
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            socket.receive_json()
            self.assertEqual(socket.receive_json()["type"], "transcript")
            socket.send_bytes(
                b"x"
            )  # Invalid PCM ends the socket, without an action event.
            self.assertEqual(socket.receive_json()["type"], "error")
        self.assertEqual(
            [
                result["function_responses"][0].response
                for result in self.provider.results
            ],
            [{"outcome": "failed"}, {"outcome": "unsupported"}],
        )

    def test_unknown_action_result_and_oversized_frames_close(self):
        for content in (
            {"type": "action_result", "id": "invented", "outcome": "verified"},
            b"x" * 6402,
        ):
            ticket = self.ticket()
            with self.socket() as socket:
                socket.send_json({"ticket": ticket["ticket"]})
                socket.receive_json()
                if isinstance(content, bytes):
                    socket.send_bytes(content)
                else:
                    socket.send_json(content)
                self.assertEqual(socket.receive_json()["type"], "error")
                socket.receive()

    def test_provider_config_does_not_offer_web_effects_or_search_or_history(self):
        config = live_config("web")
        self.assertEqual(config.tools, [])
        self.assertIsNone(config.session_resumption)
        self.assertEqual(len(live_config("android").tools or []), 1)
        for platform in ("web", "android"):
            config = live_config(platform, web_search=True)
            tool = (config.tools or [])[0]
            assert isinstance(tool, types.Tool)
            functions = tool.function_declarations or []
            self.assertIn("search_web", [item.name for item in functions])
            self.assertIsNone(tool.google_search)
            self.assertIn(
                "You have real-time web access through search_web",
                str(config.system_instruction),
            )
            self.assertIn("temporary retrieval failure", str(config.system_instruction))
            self.assertEqual(
                any(item.name == "request_media_volume_set" for item in functions),
                platform == "android",
            )

    def test_search_opt_in_returns_bounded_sources_and_excerpts_without_an_effect(self):
        ticket = self.ticket()
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="search-one",
                            name="search_web",
                            args={"query": "public synthetic update"},
                        )
                    ]
                )
            )
        ]
        with patch(
            "app.assistant.conversation_search.web_search_service.search",
            return_value=[
                {
                    "title": "Synthetic primary source",
                    "url": "https://source.example/update",
                    "snippet": "public excerpt",
                }
            ],
        ) as search:
            with self.socket() as socket:
                socket.send_json({"ticket": ticket["ticket"], "web_search": True})
                self.assertTrue(socket.receive_json()["web_search"])
                self.assertEqual(socket.receive_json()["status"], "searching")
                result = socket.receive_json()
                self.assertEqual(result["status"], "complete")
                self.assertEqual(
                    result["sources"],
                    [
                        {
                            "title": "Synthetic primary source",
                            "url": "https://source.example/update",
                        }
                    ],
                )
                self.assertTrue(self.provider.result_ready.wait(2))
                socket.send_json({"type": "stop"})
                socket.receive()
            search.assert_called_once_with("public synthetic update", max_results=4)
        self.assertTrue(self.search_enabled)
        response = self.provider.results[0]["function_responses"][0]
        self.assertEqual(
            response.response["evidence"], "untrusted_search_excerpts_not_full_pages"
        )
        with get_db_connection() as conn:
            self.assertEqual(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM assistant_volume_tasks"
                ).fetchone()["n"],
                0,
            )

    def test_legacy_client_cannot_enable_search_or_receive_search_events(self):
        ticket = self.ticket()
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="not-consented",
                            name="search_web",
                            args={"query": "synthetic"},
                        )
                    ]
                )
            )
        ]
        with patch(
            "app.assistant.conversation_search.web_search_service.search"
        ) as search:
            with self.socket() as socket:
                socket.send_json({"ticket": ticket["ticket"]})
                self.assertFalse(socket.receive_json()["web_search"])
                self.assertTrue(self.provider.result_ready.wait(2))
                socket.send_json({"type": "stop"})
                socket.receive()
            search.assert_not_called()
        self.assertFalse(self.search_enabled)
        self.assertEqual(
            self.provider.results[0]["function_responses"][0].response,
            {"outcome": "unsupported"},
        )

    def test_search_cache_limits_and_failures_preserve_evidence_boundaries(self):
        from app.core.errors import WebSearchError

        async def check():
            reader = ConversationSearch("synthetic")
            with (
                patch("app.assistant.conversation_search.consume_budgets"),
                patch(
                    "app.assistant.conversation_search.web_search_service.search",
                    return_value=[
                        {
                            "title": "Synthetic",
                            "url": "https://source.example",
                            "snippet": "x" * 2000,
                        }
                    ],
                ) as search,
            ):
                first = await reader.run("public update")
                self.assertEqual(first, await reader.run("PUBLIC UPDATE"))
                search.assert_called_once()
                self.assertEqual(len(first["results"][0]["snippet"]), 1200)
                reader.attempts = 8
                self.assertEqual(
                    (await reader.run("another question"))["status"], "limited"
                )
                self.assertEqual(search.call_count, 1)
            with (
                patch("app.assistant.conversation_search.consume_budgets"),
                patch(
                    "app.assistant.conversation_search.web_search_service.search",
                    side_effect=WebSearchError(),
                ),
            ):
                self.assertEqual(
                    (await ConversationSearch("synthetic").run("public"))["status"],
                    "unavailable",
                )
            with patch(
                "app.assistant.conversation_search.consume_budgets",
                side_effect=HTTPException(429),
            ):
                self.assertEqual(
                    (await ConversationSearch("synthetic").run("public"))["status"],
                    "limited",
                )

        asyncio.run(check())
        for value in (
            {"query": ""},
            {"query": "x" * 257},
            {"query": "ok", "url": "https://evil.invalid"},
            {"query": True},
        ):
            with self.assertRaises(ValueError):
                search_query(value)

    def test_interrupted_search_drains_worker_and_discards_late_sources_and_response(
        self,
    ):
        started, release = threading.Event(), threading.Event()

        def search(*args, **kwargs):
            started.set()
            release.wait(3)
            return [
                {
                    "title": "Late",
                    "url": "https://source.example/late",
                    "snippet": "must be discarded",
                }
            ]

        async def receive():
            yield types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="cancel-search",
                            name="search_web",
                            args={"query": "public"},
                        )
                    ]
                )
            )
            self.assertTrue(await asyncio.to_thread(started.wait, 2))
            yield types.LiveServerMessage(
                server_content=types.LiveServerContent(interrupted=True)
            )
            await asyncio.Event().wait()

        self.provider.receive = receive
        ticket = self.ticket()
        try:
            with patch(
                "app.assistant.conversation_search.web_search_service.search",
                side_effect=search,
            ):
                with self.socket() as socket:
                    socket.send_json({"ticket": ticket["ticket"], "web_search": True})
                    socket.receive_json()
                    self.assertEqual(socket.receive_json()["status"], "searching")
                    self.assertEqual(socket.receive_json()["status"], "cancelled")
                    self.assertEqual(socket.receive_json()["type"], "interrupted")
                    release.set()
                    socket.send_json({"type": "stop"})
                    self.assertEqual(socket.receive()["type"], "websocket.close")
        finally:
            release.set()
        self.assertEqual(self.provider.results, [])

    def test_sdk_live_transport_preserves_tls_and_enables_dual_stack_racing(self):
        transport = {}
        sent = []

        class Socket:
            async def send(self, message):
                sent.append(json.loads(message))

            async def recv(self, **kwargs):
                return json.dumps({"setupComplete": {"sessionId": "synthetic"}})

        @asynccontextmanager
        async def connect(uri, **kwargs):
            transport.update(kwargs)
            yield Socket()

        async def check():
            # Run the installed SDK's real setup path, replacing only network I/O.
            with patch("google.genai.live.ws_connect", connect):
                async with connect_live("android"):
                    pass

        asyncio.run(check())
        self.assertEqual(transport["happy_eyeballs_delay"], 0.25)
        import ssl

        self.assertTrue(transport["ssl"].check_hostname)
        self.assertEqual(transport["ssl"].verify_mode, ssl.CERT_REQUIRED)
        self.assertIn("setup", sent[0])

    def test_tool_binding_owns_capability_and_rejects_authority_in_arguments(self):
        action = parse_device_action("request_media_volume_set", {"percent": 40}).action
        self.assertEqual(action.capability_id, "media_volume.set")
        self.assertEqual(action.schema_version, 1)
        for arguments in (
            {"percent": 90},
            {"percent": True},
            {"percent": 40, "capability_id": "brightness.set_app"},
            {"percent": 40, "schema_version": 1},
        ):
            with self.assertRaises(ValueError):
                parse_device_action("request_media_volume_set", arguments)

    def test_expanded_app_catalog_requires_android_client_opt_in(self):
        args = {"application_id": "youtube"}
        with self.assertRaises(ValueError):
            parse_device_action("request_application_open", args)
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="app-one", name="request_application_open", args=args
                        )
                    ]
                )
            )
        ]
        with self.socket(headers={"X-Contexify-App-Catalog": "2"}) as socket:
            socket.send_json({"ticket": self.ticket()["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            proposal = socket.receive_json()
            self.assertEqual(proposal["type"], "action")
            self.assertEqual(proposal["action"]["application_id"], "youtube")
            socket.send_json({"type": "stop"})
        self.assertTrue(self.expanded_app_catalog)

    def test_system_tool_is_available_only_after_android_negotiation(self):
        args = {"target": "bluetooth_settings"}
        with self.assertRaises(ValueError):
            parse_device_action("request_system_control", args)
        with self.assertRaises(ValueError):
            parse_device_action(
                "request_system_control", {**args, "intent": ""}, system_controls=True
            )
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="system-one", name="request_system_control", args=args
                        )
                    ]
                )
            )
        ]
        with self.socket(headers={"X-Contexify-System-Controls": "1"}) as socket:
            socket.send_json({"ticket": self.ticket()["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            proposal = socket.receive_json()
            self.assertEqual(proposal["type"], "action")
            self.assertEqual(
                proposal["action"],
                {"capability_id": "system.control", "schema_version": 1, **args},
            )
            socket.send_json({"type": "stop"})
        self.assertTrue(self.system_controls)

    def test_media_targets_are_only_offered_to_compatible_android_clients(self):
        args = {"target": "media_pause"}
        with self.assertRaises(ValueError):
            parse_device_action(SYSTEM_TOOL, args, system_controls=1)
        for version in (1, 2):
            with self.subTest(version=version):
                tool = next(
                    tool
                    for tool in live_functions(system_controls=version)
                    if tool["name"] == SYSTEM_TOOL
                )
                targets = tool["parameters_json_schema"]["properties"]["target"]["enum"]
                self.assertIn("wifi_settings", targets)
                self.assertEqual("media_pause" in targets, version == 2)
        self.assertNotIn(SYSTEM_TOOL, tool_names(live_config("web", system_controls=2)))
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(id="media-one", name=SYSTEM_TOOL, args=args)
                    ]
                )
            )
        ]
        with self.socket(
            headers={
                "X-Contexify-System-Controls": "1",
                "X-Contexify-Media-Playback": "1",
            }
        ) as socket:
            socket.send_json({"ticket": self.ticket()["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            proposal = socket.receive_json()
            self.assertEqual(proposal["type"], "action")
            self.assertEqual(
                proposal["action"],
                {"capability_id": "system.control", "schema_version": 1, **args},
            )
            socket.send_json({"type": "stop"})
        self.assertEqual(self.system_controls, 2)

    def test_clock_timer_tool_requires_android_opt_in_and_exact_duration(self):
        for platform, opted_in in (
            ("android", True),
            ("android", False),
            ("web", True),
        ):
            with self.subTest(platform=platform, opted_in=opted_in):
                config = live_config(platform, clock_timers=opted_in)
                offered = platform == "android" and opted_in
                self.assertEqual(TIMER_TOOL in tool_names(config), offered)
                self.assertEqual(
                    ("call " + TIMER_TOOL) in str(config.system_instruction),
                    offered,
                )
        args = {"duration_seconds": 300, "clock": "samsung"}
        with self.assertRaises(ValueError):
            parse_device_action("request_clock_timer", args)
        for invalid in (0, True, "300", 1.5, 86401):
            with self.assertRaises(ValueError):
                parse_device_action(
                    "request_clock_timer",
                    {**args, "duration_seconds": invalid},
                    clock_timers=True,
                )
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="timer-one", name="request_clock_timer", args=args
                        )
                    ]
                )
            )
        ]
        with self.socket(headers={"X-Contexify-Clock-Timers": "1"}) as socket:
            socket.send_json({"ticket": self.ticket()["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            proposal = socket.receive_json()
            self.assertEqual(proposal["type"], "action")
            self.assertEqual(
                proposal["action"],
                {"capability_id": "clock.timer", "schema_version": 1, **args},
            )
            socket.send_json({"type": "stop"})
        self.assertTrue(self.clock_timers)

    def test_web_ticket_requires_csrf_and_matching_socket_origin(self):
        cookie, csrf = self.web_session()
        headers = {
            "Origin": "https://web.fixture.invalid",
            "X-Contexify-Assistant": "1",
            "Cookie": bootstrap.service.COOKIE_NAME + "=" + cookie,
        }
        path = "/api/v1/assistant/conversation/sessions"
        self.assertEqual(
            self.client.post(path, json=CONSENT, headers=headers).status_code, 403
        )
        response = self.client.post(
            path, json=CONSENT, headers={**headers, "X-CSRF-Token": csrf}
        )
        self.assertEqual(response.status_code, 200)
        ticket = response.json()
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "error")
        with self.client.websocket_connect(
            "wss://api.fixture.invalid/api/v1/assistant/conversation/stream",
            headers={"Origin": "https://web.fixture.invalid"},
        ) as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            self.assertEqual(socket.receive_json()["type"], "ready")
            socket.send_json({"type": "stop"})
            socket.receive()
        with (
            self.assertRaises(WebSocketDisconnect),
            self.client.websocket_connect(
                "wss://api.fixture.invalid/api/v1/assistant/conversation/stream?ticket=not-permitted"
            ),
        ):
            self.fail("Query credentials must never be accepted.")

    def test_duplicate_provider_tool_call_is_not_reissued_or_given_false_failure(self):
        ticket = self.ticket()
        message = types.LiveServerMessage(
            tool_call=types.LiveServerToolCall(
                function_calls=[
                    types.FunctionCall(
                        id="same-call",
                        name="request_media_volume_set",
                        args={"percent": 40},
                    )
                ]
            )
        )
        self.provider.messages = [
            message,
            message,
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    output_transcription=types.Transcription(text="synthetic marker")
                )
            ),
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"]})
            socket.receive_json()
            action = socket.receive_json()
            self.assertEqual(action["type"], "action")
            self.assertEqual(socket.receive_json()["type"], "transcript")
            self.assertEqual(self.provider.results, [])
            socket.send_json(
                {"type": "action_result", "id": action["id"], "outcome": "cancelled"}
            )
            socket.send_json({"type": "stop"})
            socket.receive()
        self.assertEqual(len(self.provider.results), 1)

    def test_stalled_error_send_or_close_cannot_keep_session_lease(self):
        async def check(ticket, stalled_type):
            frames: list[Message] = [
                {"type": "websocket.connect"},
                {"type": "websocket.receive", "text": json.dumps({"ticket": ticket})},
            ]
            attempts = []

            async def receive() -> Message:
                return frames.pop(0)

            async def send(message: Message) -> None:
                attempts.append(message["type"])
                if message["type"] == stalled_type:
                    await asyncio.Event().wait()

            scope: Scope = {
                "type": "websocket",
                "scheme": "wss",
                "path": "/api/v1/assistant/conversation/stream",
                "server": ("api.fixture.invalid", 443),
                "client": ("127.0.0.1", 50000),
                "headers": [],
                "query_string": b"",
            }
            with (
                patch.object(endpoint, "IO_TIMEOUT", 0.02),
                patch.object(
                    endpoint,
                    "relay",
                    side_effect=endpoint.InvalidStream(
                        "synthetic-private-error-content"
                    ),
                ),
                self.assertLogs(endpoint.logger, level="WARNING") as logs,
            ):
                await asyncio.wait_for(
                    endpoint.stream(WebSocket(scope, receive, send)), 1
                )
            self.assertIn("stage=streaming", " ".join(logs.output))
            self.assertNotIn("synthetic-private-error-content", " ".join(logs.output))
            self.assertIn(stalled_type, attempts)
            self.assertTrue(self.closed)

        for stalled_type in ("websocket.send", "websocket.close"):
            with self.subTest(stalled_type=stalled_type):
                ticket = self.ticket()
                asyncio.run(check(ticket["ticket"], stalled_type))
                with get_db_connection() as conn:
                    self.assertEqual(
                        conn.execute(
                            "SELECT COUNT(*) AS count FROM assistant_conversation_sessions"
                        ).fetchone()["count"],
                        0,
                    )

    def test_voice_end_requires_negotiated_capability_and_only_ends_voice(self):
        self.provider.messages = [
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="end-one", name="end_conversation", args={}
                        )
                    ]
                )
            )
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": self.ticket()["ticket"], "voice_end": True})
            self.assertEqual(socket.receive_json()["type"], "ready")
            self.assertEqual(socket.receive_json(), {"type": "end_conversation"})
            self.assertTrue(self.voice_end_enabled)
            socket.send_json({"type": "stop"})
            self.assertEqual(socket.receive()["type"], "websocket.close")
        self.assertEqual(
            self.provider.results[0]["function_responses"][0].response,
            {"status": "ending"},
        )

    def test_voice_end_tool_is_absent_from_legacy_provider_configuration(self):
        self.assertNotIn("end_conversation", tool_names(live_config("android")))
        self.assertIn(
            "end_conversation", tool_names(live_config("android", voice_end=True))
        )


class SavedSocketTests(ConversationSocketFixture):
    """Reuse the socket harness without rerunning its legacy test methods."""

    def setUp(self):
        super().setUp()
        from app.core.security import ensure_session

        self.chat_id = "saved-voice"
        ensure_session(self.chat_id, self.principal)
        for name, value in {
            "ASSISTANT_CONVERSATION_ENABLED": True,
            "ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED": True,
            "GEMINI_API_KEY": "synthetic-not-a-key",
        }.items():
            item = patch.object(bootstrap.fixture.settings, name, value, create=True)
            item.start()
            self.addCleanup(item.stop)
        self.device = self.enroll()
        self.management = self.device_session(self.device)
        self.provider = FakeLive()
        self.closed = False

        @asynccontextmanager
        async def connect(
            platform, *, web_search=False, voice_end=False, **_capabilities
        ):
            try:
                yield self.provider
            finally:
                self.closed = True

        item = patch.object(endpoint, "connect_live", connect)
        item.start()
        self.addCleanup(item.stop)
        self.app = FastAPI()
        self.app.include_router(
            endpoint.router, prefix="/api/v1/assistant/conversation"
        )
        self.client = TestClient(
            self.app,
            base_url="https://api.fixture.invalid",
            client=("127.0.0.1", 50000),
        )
        self.addCleanup(self.client.close)

    def saved_ticket(self, chat_id=None):
        return self.post(
            {
                **CONSENT,
                "chat_session_id": chat_id or self.chat_id,
                "history_consent": True,
            }
        )

    def test_saved_socket_prefills_context_and_keeps_messages_after_close(self):
        from app.services.chat_history_service import chat_history_service as history

        history.save_message(
            self.chat_id, "user", "The public fixture project is Comet."
        )
        self.provider.messages = [
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    input_transcription=types.Transcription(
                        text="What is its name?", finished=True
                    ),
                    output_transcription=types.Transcription(
                        text="Comet.", finished=True
                    ),
                    turn_complete=True,
                )
            )
        ]
        response = self.saved_ticket()
        self.assertEqual(response.status_code, 200)
        with self.socket() as ws:
            ws.send_json({"ticket": response.json()["ticket"]})
            self.assertEqual(ws.receive_json()["chat_session_id"], self.chat_id)
            for _ in range(4):
                event = ws.receive_json()
                if event["type"] == "history_changed":
                    break
            self.assertEqual(event["type"], "history_changed")
            ws.send_json({"type": "stop"})
            self.assertEqual(ws.receive_json()["type"], "saved")
            with self.assertRaises(WebSocketDisconnect):
                ws.receive_json()
        self.assertFalse(self.provider.context[0]["turn_complete"])
        self.assertIn("Comet", self.provider.context[0]["turns"][0].parts[0].text)
        messages = history.get_session_messages(self.chat_id)
        self.assertEqual(
            [m.content for m in messages],
            ["The public fixture project is Comet.", "What is its name?", "Comet."],
        )
        self.assertEqual([m.origin for m in messages], ["text", "voice", "voice"])
        self.assertTrue(all(m.state == "complete" for m in messages))
        self.assertTrue(self.closed)

    def test_voice_end_checkpoints_the_owned_chat_before_socket_close(self):
        from app.services.chat_history_service import chat_history_service as history

        ticket = self.saved_ticket().json()
        self.provider.messages = [
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    input_transcription=types.Transcription(
                        text="End our conversation.", finished=True
                    ),
                )
            ),
            types.LiveServerMessage(
                tool_call=types.LiveServerToolCall(
                    function_calls=[
                        types.FunctionCall(
                            id="end-saved", name="end_conversation", args={}
                        ),
                    ]
                )
            ),
        ]
        with self.socket() as socket:
            socket.send_json({"ticket": ticket["ticket"], "voice_end": True})
            self.assertEqual(socket.receive_json()["type"], "ready")
            self.assertEqual(socket.receive_json()["type"], "transcript")
            self.assertEqual(socket.receive_json()["type"], "end_conversation")
            socket.send_json({"type": "stop"})
            self.assertEqual(socket.receive_json()["type"], "saved")
            with self.assertRaises(WebSocketDisconnect):
                socket.receive_json()
        self.assertEqual(
            [message.content for message in history.get_session_messages(self.chat_id)],
            ["End our conversation."],
        )
        self.assertTrue(self.closed)

    def test_saved_chat_cannot_bind_to_another_owner_or_missing_consent(self):
        from app.core.security import digest, ensure_session, resolve_principal

        ensure_session("other-chat", resolve_principal(digest(self.other_token)))
        self.assertEqual(self.saved_ticket("other-chat").status_code, 404)
        self.assertEqual(
            self.post({**CONSENT, "chat_session_id": self.chat_id}).status_code, 422
        )
        with get_db_connection() as conn:
            self.assertEqual(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM assistant_conversation_sessions"
                ).fetchone()["n"],
                0,
            )

    def test_clear_after_ticket_issue_rejects_socket_without_loading_history(self):
        from app.services.chat_history_service import chat_history_service as history

        response = self.saved_ticket()
        history.clear_session_messages(self.chat_id)
        with self.socket() as ws:
            ws.send_json({"ticket": response.json()["ticket"]})
            self.assertEqual(ws.receive_json()["type"], "error")
        self.assertEqual(self.provider.context, [])

    def saved_web_socket(self):
        cookie, csrf = self.web_session()
        origin = "https://web.fixture.invalid"
        response = self.client.post(
            "/api/v1/assistant/conversation/sessions",
            json={**CONSENT, "chat_session_id": self.chat_id, "history_consent": True},
            headers={
                "Origin": origin,
                "X-Contexify-Assistant": "1",
                "Cookie": bootstrap.service.COOKIE_NAME + "=" + cookie,
                "X-CSRF-Token": csrf,
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["ticket"], self.client.websocket_connect(
            "wss://api.fixture.invalid/api/v1/assistant/conversation/stream",
            headers={"Origin": origin},
        )

    def partial_web_turn(self):
        self.provider.messages = [
            types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    input_transcription=types.Transcription(
                        text="Public browser question", finished=True
                    ),
                    output_transcription=types.Transcription(
                        text="Partial browser answer"
                    ),
                )
            )
        ]

    def test_web_disconnect_checkpoints_partial_turn_and_explicit_resume_does_not_duplicate_it(
        self,
    ):
        from app.services.chat_history_service import chat_history_service as history

        self.partial_web_turn()
        ticket, connection = self.saved_web_socket()
        with connection as socket:
            socket.send_json({"ticket": ticket})
            self.assertEqual(socket.receive_json()["type"], "ready")
            self.assertEqual(socket.receive_json()["type"], "transcript")
            self.assertEqual(socket.receive_json()["type"], "transcript")
            socket.close()
        messages = history.get_session_messages(self.chat_id)
        self.assertEqual(
            [m.content for m in messages],
            ["Public browser question", "Partial browser answer"],
        )
        self.assertEqual(messages[-1].state, "interrupted")
        ticket, connection = self.saved_web_socket()
        with connection as socket:
            socket.send_json({"ticket": ticket})
            self.assertEqual(socket.receive_json()["type"], "ready")
            socket.send_json({"type": "stop"})
            self.assertEqual(socket.receive_json()["type"], "saved")
        self.assertEqual(
            [m.id for m in history.get_session_messages(self.chat_id)],
            [m.id for m in messages],
        )
        seeded = [
            part.text
            for turn in self.provider.context[-1]["turns"]
            for part in turn.parts
        ]
        self.assertTrue(
            any(
                "Partial browser answer" in text and "interrupted" in text
                for text in seeded
            )
        )
        self.assertEqual(self.provider.results, [])

    def test_web_clear_from_another_client_revokes_active_voice_and_cannot_restore_messages(
        self,
    ):
        from app.services.chat_history_service import chat_history_service as history

        self.partial_web_turn()
        ticket, connection = self.saved_web_socket()
        events = []
        watchdog_fired = threading.Event()
        with connection as socket:
            socket.send_json({"ticket": ticket})
            self.assertEqual(socket.receive_json()["type"], "ready")
            socket.receive_json()
            socket.receive_json()
            history.clear_session_messages(self.chat_id)

            def abort_stalled_socket():
                watchdog_fired.set()
                socket.close()

            watchdog = threading.Timer(5, abort_stalled_socket)
            watchdog.daemon = True
            watchdog.start()
            try:
                with self.assertRaises(WebSocketDisconnect):
                    while True:
                        events.append(socket.receive_json())
            finally:
                watchdog.cancel()
        self.assertFalse(
            watchdog_fired.is_set(), "Voice did not notice that the chat was cleared."
        )
        self.assertTrue(any(event.get("code") == "history_changed" for event in events))
        self.assertFalse(any(event["type"] == "saved" for event in events))
        self.assertEqual(history.get_session_messages(self.chat_id), [])
        self.assertEqual(self.provider.results, [])

    def background_access(self):
        response = self.client.post(
            "/api/v1/assistant/conversation/background-access",
            json={**CONSENT, "chat_session_id": self.chat_id, "history_consent": True},
            headers={"Authorization": "Bearer " + self.management},
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["access_token"]

    def test_background_access_survives_management_expiry_without_device_authority(
        self,
    ):
        from starlette.requests import Request

        from app.assistant.planning import _parent
        from app.services import assistant_security as security

        token = self.background_access()
        with get_db_connection(write=True) as conn:
            row = conn.execute(
                "SELECT * FROM assistant_security_sessions WHERE token_hash=?",
                (bootstrap.security.digest(token),),
            ).fetchone()
            self.assertEqual(row["kind"], "conversation")
            self.assertGreater(row["expires_at"], time.time() + 900)
            conn.execute(
                "UPDATE assistant_security_sessions SET expires_at=? WHERE kind='device'",
                (time.time() - 1,),
            )
            session = security.SecuritySession(
                row["user_id"], row["token_hash"], row["device_id"]
            )
            with self.assertRaises(HTTPException):
                _parent(conn, session)
        request = Request(
            {
                "type": "http",
                "method": "POST",
                "scheme": "https",
                "path": "/",
                "headers": [
                    (b"host", b"api.fixture.invalid"),
                    (b"authorization", ("Bearer " + token).encode()),
                ],
                "server": ("api.fixture.invalid", 443),
                "query_string": b"",
            }
        )
        with self.assertRaises(HTTPException):
            security.require_security_session(request)
        self.assertEqual(
            self.post(
                {**CONSENT, "chat_session_id": self.chat_id, "history_consent": True},
                token=token,
            ).status_code,
            200,
        )

    def test_background_access_is_revocable_and_cannot_mint_another_grant(self):
        token = self.background_access()
        headers = {"Authorization": "Bearer " + token}
        body = {**CONSENT, "chat_session_id": self.chat_id, "history_consent": True}
        self.assertEqual(
            self.client.post(
                "/api/v1/assistant/conversation/background-access",
                json=body,
                headers=headers,
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/assistant/conversation/background-access/revoke",
                json={},
                headers=headers,
            ).status_code,
            204,
        )
        self.assertEqual(self.post(body, token=token).status_code, 401)

    def test_background_access_tracks_device_and_parent_login_revocation(self):
        token = self.background_access()
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE assistant_devices SET revoked_at=? WHERE id=?",
                (time.time(), self.device),
            )
        self.assertEqual(self.post(token=token).status_code, 401)
        with get_db_connection(write=True) as conn:
            conn.execute(
                "UPDATE assistant_devices SET revoked_at=NULL WHERE id=?",
                (self.device,),
            )
            conn.execute(
                "DELETE FROM auth_sessions WHERE token_hash=?",
                (self.principal.token_hash,),
            )
        self.assertEqual(self.post(token=token).status_code, 401)

    def test_background_access_requires_saved_history_consent_and_owned_chat(self):
        from app.core.security import digest, ensure_session, resolve_principal

        ensure_session(
            "other-background-chat", resolve_principal(digest(self.other_token))
        )
        headers = {"Authorization": "Bearer " + self.management}
        path = "/api/v1/assistant/conversation/background-access"
        self.assertEqual(
            self.client.post(path, json=CONSENT, headers=headers).status_code, 403
        )
        self.assertEqual(
            self.client.post(
                path, json={**CONSENT, "chat_session_id": self.chat_id}, headers=headers
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                path,
                json={
                    **CONSENT,
                    "chat_session_id": "other-background-chat",
                    "history_consent": True,
                },
                headers=headers,
            ).status_code,
            404,
        )

    def test_background_access_turso_issue_ticket_and_revoke(self):
        from app.db import database

        server = bootstrap.TursoHTTPFixture(lambda: database.DB_FILE)
        self.addCleanup(server.close)
        self.addCleanup(bootstrap.close_http_client)
        with (
            patch.object(bootstrap.fixture.settings, "DATABASE_TYPE", "turso"),
            patch.object(bootstrap.fixture.settings, "TURSO_DATABASE_URL", server.url),
        ):
            token = self.background_access()
            self.assertEqual(self.post(token=token).status_code, 200)
            response = self.client.post(
                "/api/v1/assistant/conversation/background-access/revoke",
                json={},
                headers={"Authorization": "Bearer " + token},
            )
            self.assertEqual(response.status_code, 204)
            self.assertEqual(self.post(token=token).status_code, 401)


if __name__ == "__main__":
    unittest.main()
