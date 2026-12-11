"""Offline pilot preflight tests: no app imports, configured data or provider calls."""

import errno
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from contextlib import nullcontext, redirect_stderr, redirect_stdout
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import assistant_local_backend as backend  # noqa: E402


class PilotTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="contexify-pilot-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.settings = patch.multiple(
            backend,
            STATE_ROOT=self.root,
            STATE=self.root / "backend",
            ORIGIN="https://localhost",
        )
        self.settings.start()
        self.addCleanup(self.settings.stop)
        self.host = "192.168.137.1"
        self.state = backend.lan_state(self.host)
        self.state.mkdir()
        for name in (
            "assistant-local-test-state",
            "ca.pem",
            "server.pem",
            "server.key.pem",
        ):
            (self.state / name).write_text("disposable fixture", encoding="utf-8")
        self.response = Mock()
        self.response.status = 200
        self.response.read.return_value = json.dumps(
            {"status": "online", "project": "Contexify isolated assistant test"}
        ).encode()
        self.opener = Mock()
        self.opener.open.return_value.__enter__ = Mock(return_value=self.response)
        self.opener.open.return_value.__exit__ = Mock(return_value=False)
        self.socket = Mock()
        self.socket.return_value.__enter__ = Mock(return_value=Mock())
        self.socket.return_value.__exit__ = Mock(return_value=False)
        self.context = Mock()
        self.make_context = Mock(return_value=self.context)
        self.build_opener = Mock(return_value=self.opener)
        self.stack = [
            patch.object(backend.socket, "socket", self.socket),
            patch.object(backend.ssl, "create_default_context", self.make_context),
            patch.object(backend.urllib.request, "build_opener", self.build_opener),
        ]
        for item in self.stack:
            item.start()
            self.addCleanup(item.stop)

    def invoke(self, *arguments):
        output = io.StringIO()
        with (
            patch.object(sys, "argv", ["assistant_local_backend.py", *arguments]),
            redirect_stdout(output),
            redirect_stderr(output),
        ):
            result = backend.main()
        return result, output.getvalue()

    def test_public_loopback_hostname_and_url_targets_are_refused_before_network(self):
        for host in (
            "8.8.8.8",
            "127.0.0.1",
            "::1",
            "169.254.1.2",
            "example.invalid",
            "https://192.168.137.1",
        ):
            with self.subTest(host=host), self.assertRaises(ValueError):
                backend.pilot_backend_ready(host)
        self.socket.assert_not_called()
        self.opener.open.assert_not_called()

    def test_missing_tls_state_is_not_recreated(self):
        (self.state / "ca.pem").unlink()
        with self.assertRaises(backend.PilotPreflightError):
            backend.pilot_backend_ready(self.host)
        self.assertFalse((self.state / "ca.pem").exists())
        self.socket.assert_not_called()

    def test_missing_hotspot_is_distinguished_before_https(self):
        self.socket.return_value.__enter__.return_value.bind.side_effect = OSError(
            "unavailable"
        )
        with self.assertRaisesRegex(backend.PilotPreflightError, "hotspot address"):
            backend.pilot_backend_ready(self.host)
        self.opener.open.assert_not_called()

    def test_healthy_probe_is_bounded_pinned_and_does_not_write_state(self):
        before = {p.name: p.read_bytes() for p in self.state.iterdir()}
        self.assertTrue(backend.pilot_backend_ready(self.host))
        self.make_context.assert_called_once_with(cafile=str(self.state / "ca.pem"))
        self.opener.open.assert_called_once_with(
            "https://192.168.137.1/api/v1/health", timeout=3
        )
        self.response.read.assert_called_once_with(8193)
        handlers = self.build_opener.call_args.args
        self.assertTrue(
            any(
                isinstance(h, urllib.request.ProxyHandler) and not h.proxies
                for h in handlers
            )
        )
        self.assertTrue(any(isinstance(h, backend._NoPilotRedirect) for h in handlers))
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.state.iterdir()})

    def test_connection_refusal_alone_is_reported_as_stopped(self):
        self.opener.open.side_effect = urllib.error.URLError(
            ConnectionRefusedError(errno.ECONNREFUSED, "refused")
        )
        self.assertFalse(backend.pilot_backend_ready(self.host))

    def test_windows_connection_refusal_is_recognized_without_other_errno(self):
        reason = OSError("connection refused")
        reason.winerror = 10061
        self.opener.open.side_effect = urllib.error.URLError(reason)
        self.assertFalse(backend.pilot_backend_ready(self.host))

    def test_timeouts_tls_failures_and_http_errors_never_allow_startup(self):
        for error in (
            urllib.error.URLError(TimeoutError("private diagnostic")),
            urllib.error.URLError(backend.ssl.SSLError("private diagnostic")),
            urllib.error.HTTPError(
                "https://192.168.137.1", 503, "private diagnostic", Message(), None
            ),
        ):
            with self.subTest(error=type(error).__name__):
                self.opener.open.side_effect = error
                with self.assertRaises(backend.PilotPreflightError) as raised:
                    backend.pilot_backend_ready(self.host)
                self.assertNotIn("private diagnostic", str(raised.exception))

    def test_wrong_service_malformed_or_oversized_responses_are_rejected(self):
        for response in (
            b"[]",
            b"not json",
            b"\xff",
            b"x" * 8193,
            b'{"status":"online","project":"production"}',
            b'{"status":"offline","project":"Contexify isolated assistant test"}',
        ):
            with self.subTest(response=response[:30]):
                self.response.read.return_value = response
                with self.assertRaises(backend.PilotPreflightError):
                    backend.pilot_backend_ready(self.host)

    def test_redirect_handler_cannot_contact_a_second_origin(self):
        opener = urllib.request.OpenerDirector()
        opener.add_handler(backend._NoPilotRedirect())
        opener.add_handler(urllib.request.HTTPDefaultErrorHandler())
        headers = Message()
        headers["location"] = "https://production.fixture.invalid"
        with patch.object(opener, "open") as follow:
            with self.assertRaises(urllib.error.HTTPError):
                opener.error(
                    "http",
                    urllib.request.Request("https://192.168.137.1/api/v1/health"),
                    Mock(),
                    302,
                    "redirect",
                    headers,
                )
            follow.assert_not_called()

    def test_status_does_not_start_or_reconfigure_a_ready_or_stopped_backend(self):
        with (
            patch.object(backend, "pilot_backend_ready") as probe,
            patch.object(backend, "serve") as serve,
            patch.object(backend, "configure") as configure,
        ):
            for ready, expected in ((True, 0), (False, 1)):
                probe.return_value = ready
                result, _ = self.invoke("--pilot-status")
                self.assertEqual(result, expected)
            serve.assert_not_called()
            configure.assert_not_called()

    def test_start_reuses_a_ready_backend_without_acquiring_a_startup_lock(self):
        with (
            patch.object(backend, "pilot_backend_ready", return_value=True),
            patch.object(backend, "serve") as serve,
            patch.object(backend, "pilot_start_lock") as lock,
        ):
            result, output = self.invoke("--pilot")
            self.assertEqual(result, 0)
            self.assertIn("existing test backend reused", output)
            serve.assert_not_called()
            lock.assert_not_called()

    def test_stopped_backend_starts_under_lease_with_cloud_processing_off_by_default(
        self,
    ):
        with (
            patch.object(backend, "pilot_backend_ready", return_value=False) as probe,
            patch.object(backend, "pilot_start_lock", return_value=nullcontext()),
            patch.object(backend, "serve") as serve,
        ):
            self.assertEqual(self.invoke("--pilot")[0], 0)
            self.assertEqual(probe.call_count, 2)
            args = serve.call_args.args[0]
            self.assertEqual(args.lan_host, self.host)
            self.assertFalse(args.live_planner)
            self.assertFalse(args.account_storage)

    def test_concurrent_backend_becoming_ready_is_reused_after_the_lease(self):
        with (
            patch.object(backend, "pilot_backend_ready", side_effect=[False, True]),
            patch.object(backend, "pilot_start_lock", return_value=nullcontext()),
            patch.object(backend, "serve") as serve,
        ):
            self.assertEqual(self.invoke("--pilot")[0], 0)
            serve.assert_not_called()

    def test_preflight_failure_never_reaches_application_startup(self):
        with (
            patch.object(
                backend,
                "pilot_backend_ready",
                side_effect=backend.PilotPreflightError("Pinned HTTPS unavailable"),
            ),
            patch.object(backend, "serve") as serve,
        ):
            with self.assertRaises(SystemExit) as raised:
                self.invoke("--pilot")
            self.assertEqual(raised.exception.code, 2)
            serve.assert_not_called()

    def test_pilot_cannot_prepare_state_or_bypass_existing_live_processing_confirmation(
        self,
    ):
        for arguments in (
            ("--pilot", "--prepare-only"),
            ("--pilot-status", "--prepare-only"),
            ("--pilot", "--live-planner"),
            ("--pilot", "--flash-lite-evaluation"),
        ):
            with (
                self.subTest(arguments=arguments),
                patch.object(backend, "configure") as configure,
                patch.object(backend, "serve") as serve,
            ):
                with self.assertRaises(SystemExit) as raised:
                    self.invoke(*arguments)
                self.assertEqual(raised.exception.code, 2)
                configure.assert_not_called()
                serve.assert_not_called()

    def test_explicit_existing_profile_options_are_forwarded_only_to_new_startup(self):
        with (
            patch.object(backend, "pilot_backend_ready", return_value=False),
            patch.object(backend, "pilot_start_lock", return_value=nullcontext()),
            patch.object(backend, "serve") as serve,
        ):
            self.invoke(
                "--pilot",
                "--live-planner",
                "--confirm-free-tier",
                "--flash-lite-evaluation",
                "--account-storage",
            )
            args = serve.call_args.args[0]
            self.assertTrue(args.live_planner)
            self.assertTrue(args.confirm_free_tier)
            self.assertTrue(args.flash_lite_evaluation)
            self.assertTrue(args.account_storage)

    def test_original_non_pilot_entrypoints_do_not_probe_or_reconfigure_before_serving(
        self,
    ):
        with (
            patch.object(backend, "pilot_backend_ready") as probe,
            patch.object(backend, "configure") as configure,
            patch.object(backend, "serve") as serve,
        ):
            self.invoke()
            self.assertIsNone(serve.call_args.args[0].lan_host)
            self.invoke("--lan-host", "192.168.137.1")
            self.assertEqual(serve.call_args.args[0].lan_host, self.host)
            probe.assert_not_called()
            configure.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "Windows startup lease")
    def test_windows_startup_lease_rejects_a_second_owner_and_can_be_reacquired(self):
        with backend.pilot_start_lock(self.state):
            with self.assertRaises(backend.PilotPreflightError):
                with backend.pilot_start_lock(self.state):
                    self.fail("A second launcher acquired an occupied lease")
        with backend.pilot_start_lock(self.state):
            pass
        with self.assertRaises(ValueError):
            with backend.pilot_start_lock(self.state):
                raise ValueError("startup fixture failed")
        with backend.pilot_start_lock(self.state):
            pass


if __name__ == "__main__":
    unittest.main()
