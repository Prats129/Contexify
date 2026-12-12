"""Local assistant practice API with real auth/protocol code, isolated data and TLS.

Run with backend/venv/Scripts/python.exe -B scripts/assistant_local_backend.py.
Default startup blocks external networking and uses no production dotenv or providers.
Explicit --live-planner evaluation permits only reviewed public commands to Gemini.
For manual phone testing, --lan-host binds HTTPS to the selected private PC interface.
Use --pilot to check/reuse the prepared PC backend, or --pilot-status for a read-only check.
"""

import argparse
import errno
import ipaddress
import json
import os
import secrets
import socket
import ssl
import sys
import urllib.error
import urllib.request
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATE_ROOT = ROOT / "backend/.pytest_cache/assistant-local-android"
STATE = STATE_ROOT / "backend"
ORIGIN = "https://localhost"


class PilotPreflightError(RuntimeError):
    """Safe, fixed-text diagnostics for the existing PC-backed test pilot."""


class _NoPilotRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def lan_state(host: str) -> Path:
    address = ipaddress.ip_address(host)
    networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    if address.version != 4 or not any(
        address in ipaddress.ip_network(value) for value in networks
    ):
        raise ValueError("LAN testing requires an explicit private IPv4 address.")
    return STATE_ROOT / ("backend-" + str(address).replace(".", "-"))


def web_loopback_state(host: str) -> Path:
    """Reuse prepared test TLS/accounts without creating or replacing trust."""
    state = lan_state(host)
    required = ("assistant-local-test-state", "ca.pem", "server.pem", "server.key.pem")
    if state.is_symlink() or any(
        not (state / name).is_file() or (state / name).is_symlink() for name in required
    ):
        raise ValueError(
            "Web loopback requires the existing prepared LAN test state/TLS."
        )
    return state


def pilot_backend_ready(host: str) -> bool:
    """Read-only, pinned local probe. False means connection refused, not any error."""
    state = lan_state(host)
    required = ("assistant-local-test-state", "ca.pem", "server.pem", "server.key.pem")
    if state.is_symlink() or any(
        not (state / name).is_file() or (state / name).is_symlink() for name in required
    ):
        raise PilotPreflightError(
            "Prepared local test state/TLS files are missing or linked. "
            "Restore the existing test setup; no certificate or account was replaced."
        )
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.bind((host, 0))
    except OSError as error:
        raise PilotPreflightError(
            "The PC hotspot address is unavailable. Turn on Windows Mobile hotspot "
            "and reconnect the S25, then run this command again."
        ) from error
    try:
        context = ssl.create_default_context(cafile=str(state / "ca.pem"))
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPSHandler(context=context),
            _NoPilotRedirect(),
        )
        with opener.open(f"https://{host}/api/v1/health", timeout=3) as response:
            content = response.read(8193)
            if response.status != 200 or len(content) > 8192:
                raise PilotPreflightError("The local test health response is invalid.")
            result = json.loads(content)
        if (
            not isinstance(result, dict)
            or result.get("status") != "online"
            or result.get("project") != "Contexify isolated assistant test"
        ):
            raise PilotPreflightError(
                "The HTTPS endpoint is not the expected isolated test backend. "
                "No server was started or reconfigured."
            )
        return True
    except urllib.error.HTTPError as error:
        raise PilotPreflightError(
            "The local test endpoint refused its health check or redirected it. "
            "No redirect was followed and no second server was started."
        ) from error
    except urllib.error.URLError as error:
        reason = error.reason
        if isinstance(reason, OSError) and (
            reason.errno == errno.ECONNREFUSED
            or getattr(reason, "winerror", None) == 10061
        ):
            return False
        raise PilotPreflightError(
            "Pinned HTTPS could not be verified. Check the existing backend, "
            "test certificate and scoped firewall rules. Nothing was changed."
        ) from error
    except (OSError, ValueError) as error:
        raise PilotPreflightError(
            "The local test certificate or health response could not be verified. "
            "No server was started or reconfigured."
        ) from error


@contextmanager
def pilot_start_lock(state: Path):
    """Windows releases this local startup lease even if the terminal crashes."""
    if os.name != "nt":
        raise PilotPreflightError("The PC pilot launcher requires Windows.")
    import msvcrt

    target = state / "pilot-start.lock"
    if target.is_symlink():
        raise PilotPreflightError("Refusing a linked pilot startup lock.")
    try:
        handle = target.open("a+b")
    except OSError as error:
        raise PilotPreflightError(
            "The pilot startup lock is unavailable. Check the local test directory; "
            "no backend was started."
        ) from error
    with handle:
        if handle.seek(0, os.SEEK_END) == 0:
            handle.write(b"\0")
            handle.flush()
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise PilotPreflightError(
                "Another PC pilot startup is active. Use --pilot-status to check it; "
                "no second backend was started."
            ) from error
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def prepare_tls(state: Path) -> None:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    names = ("ca.pem", "server.pem", "server.key.pem")
    present = [(state / name).is_file() for name in names]
    if all(present):
        cert = x509.load_pem_x509_certificate((state / "server.pem").read_bytes())
        if cert.not_valid_after_utc <= datetime.now(timezone.utc) + timedelta(days=1):
            raise RuntimeError(
                "Local TLS certificate is expiring; renew it and rebuild the test app's debug trust resource."
            )
        return
    if any(present):
        raise RuntimeError(
            "Incomplete local TLS state; do not silently replace the test trust identity."
        )
    now = datetime.now(timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name(
        [x509.NameAttribute(NameOID.COMMON_NAME, "Contexify Local Assistant Test CA")]
    )
    ca = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=30))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=True,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(ca_key, hashes.SHA256())
    )
    key = ec.generate_private_key(ec.SECP256R1())
    sans = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
        x509.IPAddress(ipaddress.ip_address("::1")),
    ]
    if ORIGIN != "https://localhost":
        sans.append(
            x509.IPAddress(ipaddress.ip_address(ORIGIN.removeprefix("https://")))
        )
    server = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]))
        .issuer_name(ca.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=14))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName(sans), critical=False)
        .add_extension(
            x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False
        )
        .sign(ca_key, hashes.SHA256())
    )
    # Retain no CA signing key: this CA can authorize only the generated development leaf.
    (state / "ca.pem").write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    (state / "server.pem").write_bytes(server.public_bytes(serialization.Encoding.PEM))
    (state / "server.key.pem").write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )


def configure(live_planner: bool = False, live_conversation: bool = False) -> Path:
    STATE.mkdir(parents=True, exist_ok=True)
    marker = STATE / "assistant-local-test-state"
    if not marker.exists():
        if any(STATE.iterdir()):
            raise RuntimeError(
                "Refusing to adopt an existing unmarked state directory."
            )
        marker.write_text(
            "Contexify isolated local assistant data, not production.\n",
            encoding="utf-8",
        )
    prepare_tls(STATE)
    data = STATE / "data"
    config = STATE / ".env.test.local"
    lines = {
        "PROJECT_NAME": "Contexify isolated assistant test",
        "DATA_DIR": data.as_posix(),
        "DB_MODE": "local",
        "DATABASE_TYPE": "sqlite",
        "VECTOR_STORE_TYPE": "chromadb",
        "STORAGE_MODE": "local",
        "ASSISTANT_SECURITY_ENABLED": "true",
        "ASSISTANT_SIMULATION_ENABLED": "true",
        "ASSISTANT_EXECUTION_ENABLED": "true",
        "ASSISTANT_PLANNING_ENABLED": str(live_planner).lower(),
        "ASSISTANT_CONVERSATION_ENABLED": str(live_conversation).lower(),
        "ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED": str(live_conversation).lower(),
        "DEFAULT_LLM_MODEL": "gemini-3.5-flash-lite",
        "FALLBACK_LLM_MODELS": "[]",
        "ASSISTANT_API_ORIGIN": ORIGIN,
        "ASSISTANT_WEB_ORIGINS": json.dumps([ORIGIN]),
        "CORS_ORIGINS": json.dumps([ORIGIN]),
    }
    config.write_text(
        "\n".join(f"{key}={value}" for key, value in lines.items()) + "\n",
        encoding="utf-8",
    )
    # Never inherit app/provider credentials; changing this process leaves the user's shell unchanged.
    allowed = {
        "PATH",
        "SYSTEMROOT",
        "WINDIR",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "SYSTEMDRIVE",
        "COMSPEC",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
    }
    retained = {
        key: value for key, value in os.environ.items() if key.upper() in allowed
    }
    os.environ.clear()
    os.environ.update(retained)
    os.environ["CONTEXIFY_ENV_FILE"] = str(config)
    sys.path.insert(0, str(ROOT / "backend"))
    return data


def deny_external_network(event, args):
    if event == "socket.getaddrinfo":
        host = args[0]
        if host not in (None, "localhost", "127.0.0.1", "::1"):
            raise PermissionError(
                "External networking is disabled for the local assistant backend."
            )
    if event == "socket.connect":
        address = args[1]
        if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "::1"):
            raise PermissionError(
                "External networking is disabled for the local assistant backend."
            )


def load_private_storage_keyring() -> str:
    """Read a separately prepared, Windows-user-protected test key; never replace it."""
    from app.assistant.private_data import PrivateDataKeys
    from app.assistant.public_evaluation import _protect

    key_file = STATE_ROOT / "private-storage" / f"{STATE.name}.dpapi"
    if (
        not key_file.is_file()
        or key_file.is_symlink()
        or not 1 <= key_file.stat().st_size <= 16384
    ):
        raise RuntimeError(
            "Prepare the separate protected test-storage key before account-storage startup."
        )
    encoded = _protect(key_file.read_bytes(), decrypt=True).decode("utf-8")
    PrivateDataKeys.parse(encoded)
    return encoded


def mount_web_client(app):
    """Serve only the dedicated test build, alongside the existing test API."""
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    directory = STATE_ROOT / "web-client"
    if directory.is_symlink() or not (directory / "index.html").is_file():
        raise RuntimeError(
            "Prepare the isolated Web test build before --web-client startup."
        )

    @app.get("/c/{session_id}", include_in_schema=False)
    @app.get("/uc/{session_id}", include_in_schema=False)
    def web_conversation_entry():
        return FileResponse(directory / "index.html")

    app.mount("/", StaticFiles(directory=directory, html=True), name="test-web-client")


def create_app(
    live_planner: bool = False,
    *,
    flash_lite_evaluation: bool = False,
    account_storage: bool = False,
    live_conversation: bool = False,
    web_client: bool = False,
):
    if flash_lite_evaluation and not live_planner:
        raise ValueError(
            "The public evaluation budget requires an explicit live planner."
        )
    data = configure(live_planner, live_conversation)
    if account_storage:
        os.environ["ASSISTANT_PRIVATE_DATA_KEYRING"] = load_private_storage_keyring()
    provider = None
    if live_planner or live_conversation:
        from app.assistant.public_evaluation import (
            PublicEvaluationProvider,
            google_addresses,
            load_key,
            network_guard,
        )

        addresses = google_addresses()
        key = load_key()
        if live_planner:
            provider = PublicEvaluationProvider(
                key, flash_lite_evaluation=flash_lite_evaluation
            )
        if live_conversation:
            os.environ["GEMINI_API_KEY"] = key
        sys.addaudithook(network_guard(addresses, allow_search=live_conversation))
    else:
        sys.addaudithook(deny_external_network)
    from fastapi import APIRouter, FastAPI, Request
    from fastapi.exceptions import RequestValidationError
    from fastapi.responses import JSONResponse
    from fastapi.routing import APIRoute

    from app.api.v1.endpoints import (
        assistant,
        assistant_alarm,
        assistant_application,
        assistant_brightness,
        assistant_conversation,
        assistant_planning,
        assistant_reminder,
        assistant_security,
        assistant_system,
        assistant_volume,
        health,
        session,
        user,
    )
    from app.core.assistant_http import (
        AssistantSecurityHTTP,
        assistant_validation_error,
    )
    from app.core.config import settings
    from app.db.database import get_db_connection, init_db
    from app.schemas.user import UserRegisterRequest
    from app.services.user_service import user_service

    if (
        settings.DATA_DIR.resolve() != data.resolve()
        or settings.DATABASE_TYPE != "sqlite"
        or settings.STORAGE_MODE != "local"
        or settings.ASSISTANT_API_ORIGIN != ORIGIN
    ):
        raise RuntimeError("Local backend configuration did not remain isolated.")
    init_db()
    account_path = STATE / "test-account.json"
    with get_db_connection() as conn:
        exists = conn.execute(
            "SELECT id FROM users WHERE username=?", ("assistant_test",)
        ).fetchone()
    if not exists:
        account = (
            json.loads(account_path.read_text())
            if account_path.exists()
            else {
                "username": "assistant_test",
                "password": "T!9a" + secrets.token_urlsafe(18),
            }
        )
        account_path.write_text(json.dumps(account, indent=2), encoding="utf-8")
        user_service.register_user(
            UserRegisterRequest(
                username=account["username"],
                password=account["password"],
                email="assistant-test@example.invalid",
                display_name="Assistant Test",
            )
        )
    elif not account_path.is_file():
        raise RuntimeError(
            "Existing test account has no local credential record; no password is reset automatically."
        )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            if provider is not None:
                await provider.aclose()

    app = FastAPI(
        title="Contexify isolated assistant test",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    if provider is not None:
        from app.assistant.planning_engine import PlanningEngine, get_planning_engine

        evaluation_engine = PlanningEngine(provider)
        app.dependency_overrides[get_planning_engine] = lambda: evaluation_engine
    app.add_middleware(AssistantSecurityHTTP)

    def validation_error(request: Request, error: Exception) -> JSONResponse:
        if not isinstance(error, RequestValidationError):
            raise error
        return assistant_validation_error(request, error)

    app.add_exception_handler(RequestValidationError, validation_error)
    # Reuse auth/assistant handlers; no mail, cloud or upload endpoints.
    selected = APIRouter()
    selected.routes.extend(
        route
        for route in user.router.routes
        if isinstance(route, APIRoute)
        and route.path in {"/register", "/login", "/logout", "/me", "/{user_id}"}
    )
    app.include_router(selected, prefix="/api/v1/user")
    app.include_router(session.router, prefix="/api/v1/session")
    app.include_router(health.router, prefix="/api/v1/health")
    app.include_router(assistant_security.router, prefix="/api/v1/assistant/security")
    app.include_router(assistant.router, prefix="/api/v1/assistant")
    app.include_router(assistant_alarm.router, prefix="/api/v1/assistant/alarm")
    app.include_router(assistant_system.router, prefix="/api/v1/assistant/system")
    app.include_router(assistant_reminder.router, prefix="/api/v1/assistant/reminder")
    app.include_router(
        assistant_application.router, prefix="/api/v1/assistant/application"
    )
    app.include_router(assistant_volume.router, prefix="/api/v1/assistant/volume")
    app.include_router(
        assistant_brightness.router, prefix="/api/v1/assistant/brightness"
    )
    # The ordinary practice host remains offline; only explicit live evaluation binds a provider.
    app.include_router(assistant_planning.router, prefix="/api/v1/assistant/planning")
    app.include_router(
        assistant_conversation.router, prefix="/api/v1/assistant/conversation"
    )
    if live_conversation:
        mount_saved_text_chat(app, allow_web_search=web_client)
    if web_client:
        mount_web_client(app)
    return app


def saved_text_routing(allow_web_search: bool):
    from app.schemas.chat import ChatMode
    from app.services.chat_routing import ChatRoutingPolicy

    class EvaluationRouting(ChatRoutingPolicy):
        def choose_route(self, request, mode, document_ids, history):
            if allow_web_search:
                route, _ = super().choose_route(request, mode, document_ids, history)
                if route == ChatMode.WEB_SEARCH:
                    return route, None
            return ChatMode.AUTO, None

    return EvaluationRouting()


def mount_saved_text_chat(app, *, allow_web_search: bool) -> None:
    """Public-text practice only, reusing canonical auth, SSE and persistence.

    The live evaluation flag is the existing explicit provider authorization.
    The ordinary offline host exposes no text-generation endpoint.
    """
    from fastapi import Depends, HTTPException

    from app.api.v1.endpoints import chat
    from app.core.concurrency import run_blocking
    from app.core.rate_limits import Budget, consume_budgets, require_ai_budget
    from app.core.security import Principal
    from app.schemas.chat import ChatMode, ChatRequest
    from app.services.orchestrator import ChatOrchestrator

    allowed_modes = (None, ChatMode.AUTO)
    mode_hint = "Auto mode"
    if allow_web_search:
        allowed_modes = (None, ChatMode.AUTO, ChatMode.WEB_SEARCH)
        mode_hint = "Auto or Web Search mode"

    # This process uses a disposable database and never hosts the production app.
    chat.chat_orchestrator = ChatOrchestrator(saved_text_routing(allow_web_search))

    @app.post("/api/v1/chat/stream")
    async def saved_text_chat(
        request: ChatRequest, principal: Principal = Depends(require_ai_budget)
    ):
        if principal.user_id.startswith("guest_"):
            raise HTTPException(403, "Sign into the isolated test account first.")
        if (
            request.attachments
            or request.mode not in allowed_modes
            or len(request.message or "") > 2000
        ):
            raise HTTPException(
                422, f"Use short public text in {mode_hint} for this evaluation."
            )
        await run_blocking(
            consume_budgets,
            [Budget("saved-chat-evaluation", "all", 30, 86400)],
        )
        return await chat.chat_stream(request, principal)


def main():
    global STATE, ORIGIN
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare-only", action="store_true")
    pilot = parser.add_mutually_exclusive_group()
    pilot.add_argument(
        "--pilot",
        action="store_true",
        help="Check the prepared PC test setup; reuse a healthy backend or start it in this terminal.",
    )
    pilot.add_argument(
        "--pilot-status",
        action="store_true",
        help="Check the prepared PC test backend without starting or changing it.",
    )
    parser.add_argument("--live-planner", action="store_true")
    parser.add_argument(
        "--live-conversation",
        action="store_true",
        help="Allow explicitly consented non-sensitive Gemini Live audio; no paid/model fallback.",
    )
    parser.add_argument(
        "--web-client",
        action="store_true",
        help="Serve the dedicated local Web test build from the test HTTPS origin.",
    )
    parser.add_argument(
        "--web-loopback",
        action="store_true",
        help="Serve Web on HTTPS localhost using the prepared --lan-host TLS/accounts; no hotspot needed.",
    )
    parser.add_argument("--confirm-free-tier", action="store_true")
    parser.add_argument(
        "--account-storage",
        action="store_true",
        help="Load the separately prepared Windows-protected local account-storage key.",
    )
    parser.add_argument(
        "--flash-lite-evaluation",
        action="store_true",
        help="Use the separately approved 30/day public-test cap with the pinned Flash-Lite model.",
    )
    parser.add_argument(
        "--lan-host",
        help="Explicit private LAN IPv4 address for manual phone testing without USB.",
    )
    args = parser.parse_args()
    if args.web_loopback and (
        not args.web_client or not args.lan_host or args.pilot or args.pilot_status
    ):
        parser.error(
            "--web-loopback requires --web-client and prepared --lan-host state; it cannot use LAN pilot checks."
        )
    if args.web_client and (
        not args.live_conversation or args.prepare_only or args.pilot_status
    ):
        parser.error(
            "--web-client requires live-conversation server startup, not preparation/status mode."
        )
    if args.prepare_only and (args.pilot or args.pilot_status):
        parser.error("Pilot preflight cannot prepare or replace test state/TLS files.")
    if args.pilot or args.pilot_status:
        args.lan_host = args.lan_host or "192.168.137.1"
    if args.flash_lite_evaluation and not args.live_planner:
        parser.error("--flash-lite-evaluation requires --live-planner.")
    if (args.live_planner or args.live_conversation) and (
        not args.confirm_free_tier or args.prepare_only
    ):
        parser.error(
            "Live evaluation requires --confirm-free-tier and cannot run in preparation mode."
        )
    if args.account_storage and args.prepare_only:
        parser.error("Account storage is a server option, not TLS/config preparation.")
    if args.lan_host:
        try:
            STATE = (
                web_loopback_state(args.lan_host)
                if args.web_loopback
                else lan_state(args.lan_host)
            )
        except ValueError:
            parser.error(
                "A private IPv4 address and, for Web loopback, prepared test state/TLS are required."
            )
        ORIGIN = (
            "https://localhost" if args.web_loopback else "https://" + args.lan_host
        )
    if args.pilot or args.pilot_status:
        try:
            ready = pilot_backend_ready(args.lan_host)
        except PilotPreflightError as error:
            parser.exit(2, str(error) + "\n")
        if ready:
            print(
                "PC pilot check: pinned HTTPS is online; existing test backend reused."
            )
            print("Existing startup options are unchanged. No model request was made.")
            return 0
        if args.pilot_status:
            print("PC hotspot is available, but the local test backend is stopped.")
            return 1
        print(
            "Starting the isolated test backend here. Keep this terminal open; Ctrl+C stops it."
        )
        print(
            "AI planning is "
            + ("enabled by explicit startup options." if args.live_planner else "off.")
        )
    if args.prepare_only:
        configure()
        print("Local TLS/config prepared; production dotenv was not read.")
        return
    if args.pilot:
        try:
            with pilot_start_lock(STATE):
                # A concurrent launch may have finished since the first probe.
                if pilot_backend_ready(args.lan_host):
                    print(
                        "Existing pinned HTTPS test backend is online; no second server started."
                    )
                    return 0
                serve(args)
        except PilotPreflightError as error:
            parser.exit(2, str(error) + "\n")
        return 0
    serve(args)


def serve(args):
    if args.live_planner or args.live_conversation:
        import logging

        for name in ("google_genai", "httpx", "httpcore"):
            logging.getLogger(name).setLevel(logging.CRITICAL)
    app = create_app(
        args.live_planner,
        flash_lite_evaluation=args.flash_lite_evaluation,
        account_storage=args.account_storage,
        live_conversation=args.live_conversation,
        web_client=args.web_client,
    )
    import uvicorn

    host, port = (args.lan_host, 443) if args.lan_host else ("127.0.0.1", 8443)
    if args.web_loopback:
        host, port = "127.0.0.1", 443
    print(
        "Local assistant API: HTTPS test service; no phone debugging or remote control is used."
    )
    print(
        "Synthetic sign-in details are in the ignored backend state/test-account.json file."
    )
    uvicorn.run(
        app,
        host=host,
        port=port,
        ssl_keyfile=str(STATE / "server.key.pem"),
        ssl_certfile=str(STATE / "server.pem"),
        proxy_headers=False,
        access_log=False,
        ws_max_size=16384,
        ws_max_queue=4,
    )


if __name__ == "__main__":
    raise SystemExit(main())
