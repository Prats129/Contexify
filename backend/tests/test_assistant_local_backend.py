"""Local launcher isolation and protected storage-key checks; no app startup or network."""

import base64
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
spec = importlib.util.spec_from_file_location(
    "assistant_local_backend", ROOT / "scripts/assistant_local_backend.py"
)
assert spec is not None and spec.loader is not None
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)


class LocalBackendTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="contexify-local-storage-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for name, value in (
            ("STATE_ROOT", self.root),
            ("STATE", self.root / "backend-fixture"),
        ):
            patched = patch.object(local, name, value)
            patched.start()
            self.addCleanup(patched.stop)

    def test_configuration_discards_inherited_secrets_and_never_writes_them(self):
        with (
            patch.dict(
                os.environ, {"ASSISTANT_PRIVATE_DATA_KEYRING": "inherited-fixture"}
            ),
            patch.object(local, "prepare_tls"),
            patch.object(sys, "path", list(sys.path)),
        ):
            local.configure()
            self.assertNotIn("ASSISTANT_PRIVATE_DATA_KEYRING", os.environ)
            config = (local.STATE / ".env.test.local").read_text(encoding="utf-8")
            self.assertNotIn("KEYRING", config)
            self.assertNotIn("inherited-fixture", config)

    def test_web_loopback_reuses_prepared_state_and_origin_without_a_lan_probe(self):
        host = "192.168.137.1"
        state = local.lan_state(host)
        with self.assertRaises(ValueError):
            local.web_loopback_state(host)
        self.assertFalse(state.exists())
        state.mkdir()
        for name in (
            "assistant-local-test-state",
            "ca.pem",
            "server.pem",
            "server.key.pem",
        ):
            (state / name).write_text("synthetic fixture")
        argv = [
            "test",
            "--lan-host",
            host,
            "--web-loopback",
            "--web-client",
            "--live-conversation",
            "--confirm-free-tier",
        ]
        with (
            patch.object(sys, "argv", argv),
            patch.object(local, "ORIGIN", local.ORIGIN),
            patch.object(local, "serve") as serve,
            patch.object(local, "pilot_backend_ready") as probe,
        ):
            local.main()
            self.assertEqual(local.STATE, state)
            self.assertEqual(local.ORIGIN, "https://localhost")
            self.assertTrue(serve.call_args.args[0].web_loopback)
            probe.assert_not_called()
        run = Mock()
        args = SimpleNamespace(
            lan_host=host,
            web_loopback=True,
            live_conversation=False,
            live_planner=False,
            flash_lite_evaluation=False,
            account_storage=False,
            web_client=True,
        )
        with (
            patch.object(local, "create_app", return_value=object()),
            patch.dict(sys.modules, {"uvicorn": SimpleNamespace(run=run)}),
        ):
            local.serve(args)
        self.assertEqual(run.call_args.kwargs["host"], "127.0.0.1")
        self.assertEqual(run.call_args.kwargs["port"], 443)
        self.assertFalse(run.call_args.kwargs["proxy_headers"])

    def test_missing_or_oversized_key_is_rejected_without_replacement(self):
        with self.assertRaises(RuntimeError):
            local.load_private_storage_keyring()
        key_file = self.root / "private-storage/backend-fixture.dpapi"
        self.assertFalse(key_file.exists())
        key_file.parent.mkdir()
        key_file.write_bytes(b"x" * 16385)
        with self.assertRaises(RuntimeError):
            local.load_private_storage_keyring()
        self.assertEqual(key_file.stat().st_size, 16385)

    def test_explicit_storage_option_fails_before_startup_if_key_is_missing(self):
        with patch.object(local, "configure", return_value=self.root):
            with self.assertRaisesRegex(RuntimeError, "protected test-storage key"):
                local.create_app(account_storage=True)

    def test_web_test_build_is_explicit_and_never_serves_state_files(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        app = FastAPI()
        with self.assertRaisesRegex(RuntimeError, "isolated Web test build"):
            local.mount_web_client(app)
        directory = self.root / "web-client"
        (directory / "assets").mkdir(parents=True)
        (directory / "index.html").write_text("<title>synthetic web client</title>")
        (directory / "assets/capture.js").write_text("// synthetic capture worklet")
        (self.root / "private-test-state.txt").write_text("must not be served")

        @app.get("/api/v1/health")
        def health():
            return {"status": "synthetic"}

        local.mount_web_client(app)
        with TestClient(app) as client:
            for route in ("/", "/c/saved-chat", "/uc/temporary-chat"):
                page = client.get(route)
                self.assertEqual(page.status_code, 200)
                self.assertIn("synthetic web client", page.text)
            self.assertEqual(client.get("/assets/capture.js").status_code, 200)
            self.assertEqual(
                client.get("/api/v1/health").json(), {"status": "synthetic"}
            )
            for path in (
                "/api/v1/missing",
                "/assets/missing.js",
                "/c/nested/unmatched",
                "/private-test-state.txt",
                "/%2e%2e/private-test-state.txt",
            ):
                self.assertEqual(client.get(path).status_code, 404)

    def test_web_evaluation_routes_search_without_enabling_other_capabilities(self):
        from app.schemas.chat import ChatMode, ChatRequest

        for enabled, mode, message, expected in (
            (True, ChatMode.WEB_SEARCH, "NASA Artemis overview", ChatMode.WEB_SEARCH),
            (True, ChatMode.AUTO, "Latest Artemis news", ChatMode.WEB_SEARCH),
            (True, ChatMode.AUTO, "Hello", ChatMode.AUTO),
            (True, ChatMode.AUTO, "Generate an image of the moon", ChatMode.AUTO),
            (False, ChatMode.AUTO, "Latest Artemis news", ChatMode.AUTO),
        ):
            with self.subTest(enabled=enabled, mode=mode, message=message):
                routing = local.saved_text_routing(enabled)
                self.assertEqual(
                    routing.choose_route(ChatRequest(message=message), mode, [], []),
                    (expected, None),
                )

    @unittest.skipUnless(os.name == "nt", "Windows user protection is required")
    def test_protected_key_is_validated_reused_and_never_replaced(self):
        from app.assistant.private_data import PrivateStorageUnavailable
        from app.assistant.public_evaluation import _protect

        encoded = json.dumps(
            {
                "active": "fixture",
                "keys": {"fixture": base64.b64encode(bytes(32)).decode()},
            }
        )
        key_file = self.root / "private-storage/backend-fixture.dpapi"
        key_file.parent.mkdir()
        protected = _protect(encoded.encode())
        key_file.write_bytes(protected)
        self.assertNotIn(encoded.encode(), protected)
        self.assertEqual(local.load_private_storage_keyring(), encoded)
        self.assertEqual(local.load_private_storage_keyring(), encoded)
        self.assertEqual(key_file.read_bytes(), protected)
        malformed = _protect(b"{}")
        key_file.write_bytes(malformed)
        with self.assertRaises(PrivateStorageUnavailable):
            local.load_private_storage_keyring()
        self.assertEqual(key_file.read_bytes(), malformed)
        key_file.write_bytes(b"not-a-protected-key")
        with self.assertRaises(RuntimeError):
            local.load_private_storage_keyring()
        self.assertEqual(key_file.read_bytes(), b"not-a-protected-key")


if __name__ == "__main__":
    unittest.main()
