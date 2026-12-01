"""Real loopback TLS/proxy checks with synthetic accounts and disposable state.

No application dotenv, configured database, model provider or phone is used.
The optional browser fixture serves only this test's synthetic page and API.
"""

import base64
import hashlib
import ipaddress
import json
import socket
import ssl
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import httpx
import test_assistant_security as bootstrap
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.endpoints import assistant_planning, assistant_security, user
from app.core.assistant_http import AssistantSecurityHTTP


class HTTPSBoundaryTests(bootstrap.AssistantSecurityFixture):
    def setUp(self):
        super().setUp()
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        self.addCleanup(listener.close)
        self.backend_origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
        fixture = self

        class Proxy(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                pass

            def forward(self):
                if self.headers.get("Host") != fixture.origin.removeprefix("https://"):
                    self.send_error(400)
                    return
                if self.path == "/":
                    content = fixture.browser_page().encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(content)))
                    self.end_headers()
                    self.wfile.write(content)
                    return
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                headers = {
                    key: value
                    for key, value in self.headers.items()
                    if key.lower()
                    not in {
                        "connection",
                        "host",
                        "content-length",
                        "forwarded",
                        "x-forwarded-for",
                        "x-forwarded-proto",
                        "x-forwarded-host",
                    }
                }
                headers.update(
                    {
                        "Host": fixture.origin.removeprefix("https://"),
                        "X-Forwarded-Proto": "https",
                        "X-Forwarded-For": "127.0.0.1",
                    }
                )
                response = fixture.upstream.request(
                    self.command,
                    fixture.backend_origin + self.path,
                    headers=headers,
                    content=body,
                )
                self.send_response(response.status_code)
                for key, value in response.headers.multi_items():
                    if key.lower() not in {
                        "connection",
                        "content-length",
                        "transfer-encoding",
                    }:
                        self.send_header(key, value)
                self.send_header("Content-Length", str(len(response.content)))
                self.end_headers()
                self.wfile.write(response.content)

            do_GET = do_POST = do_DELETE = do_OPTIONS = forward

        self.proxy = ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
        self.addCleanup(self.proxy.server_close)
        self.origin = f"https://localhost:{self.proxy.server_port}"
        for name, value in {
            "ASSISTANT_API_ORIGIN": self.origin,
            "ASSISTANT_WEB_ORIGINS": [self.origin],
            "ASSISTANT_PLANNING_ENABLED": True,
        }.items():
            change = patch.object(bootstrap.fixture.settings, name, value, create=True)
            change.start()
            self.addCleanup(change.stop)

        app = FastAPI()
        app.add_middleware(AssistantSecurityHTTP)
        app.add_middleware(
            CORSMiddleware,
            allow_origins=[self.origin],
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
        app.include_router(
            assistant_security.router, prefix="/api/v1/assistant/security"
        )
        app.include_router(
            assistant_planning.router, prefix="/api/v1/assistant/planning"
        )
        app.include_router(user.router, prefix="/api/v1/user")
        self.server = uvicorn.Server(
            uvicorn.Config(
                app,
                host="127.0.0.1",
                loop="asyncio",
                http="h11",
                lifespan="off",
                log_config=None,
                access_log=False,
                proxy_headers=True,
                forwarded_allow_ips="127.0.0.1",
            )
        )
        thread = threading.Thread(
            target=self.server.run, kwargs={"sockets": [listener]}, daemon=True
        )
        thread.start()

        def stop_backend():
            self.server.should_exit = True
            thread.join(timeout=5)

        self.addCleanup(stop_backend)
        deadline = time.monotonic() + 10
        while not self.server.started:
            if not thread.is_alive() or time.monotonic() >= deadline:
                self.fail("Disposable API server did not start.")
            time.sleep(0.01)

        key = ec.generate_private_key(ec.SECP256R1())
        now = datetime.now(timezone.utc)
        subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
        certificate = (
            x509.CertificateBuilder()
            .subject_name(subject)
            .issuer_name(subject)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=1))
            .not_valid_after(now + timedelta(hours=1))
            .add_extension(
                x509.SubjectAlternativeName(
                    [
                        x509.DNSName("localhost"),
                        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
                    ]
                ),
                critical=False,
            )
            .sign(key, hashes.SHA256())
        )
        cert_path = bootstrap.fixture.root / (self.id() + ".crt")
        key_path = bootstrap.fixture.root / (self.id() + ".key")
        cert_path.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
        key_path.write_bytes(
            key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
        )
        self.addCleanup(cert_path.unlink, missing_ok=True)
        self.addCleanup(key_path.unlink, missing_ok=True)
        self.spki = base64.b64encode(
            hashlib.sha256(
                key.public_key().public_bytes(
                    serialization.Encoding.DER,
                    serialization.PublicFormat.SubjectPublicKeyInfo,
                )
            ).digest()
        ).decode()
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert_path, key_path)
        self.proxy.socket = context.wrap_socket(self.proxy.socket, server_side=True)
        self.tls = ssl.create_default_context(cafile=str(cert_path))
        self.upstream = httpx.Client(verify=self.tls, trust_env=False, timeout=10)
        self.addCleanup(self.upstream.close)
        proxy_thread = threading.Thread(target=self.proxy.serve_forever, daemon=True)
        proxy_thread.start()

        def stop_proxy():
            self.proxy.shutdown()
            proxy_thread.join(timeout=5)

        self.addCleanup(stop_proxy)

    def browser_page(self):
        # The bearer below exists only in this disposable account fixture.
        template = """<!doctype html><title>Isolated assistant HTTPS check</title>
<pre id="result">Running isolated HTTPS checks</pre><script>
(async()=>{
  const checks=[],api='/api/v1/assistant';
  const check=(label,ok)=>{if(!ok)throw Error(label);checks.push(label)};
  const headers={'Content-Type':'application/json','X-Contexify-Assistant':'1'};
  let r=await fetch(api+'/security/web-session',{method:'POST',headers:{...headers,Authorization:'Bearer '+TOKEN},body:'{}'});
  check('HTTPS bootstrap',r.status===200);const session=await r.json();
  check('HttpOnly cookie hidden',!document.cookie.includes('__Host-contexify_assistant'));
  const signed={...headers,'X-CSRF-Token':session.csrf_token};
  r=await fetch(api+'/security/session',{headers:signed});check('browser cookie and same-origin GET',r.status===200);
  r=await fetch(api+'/security/session',{headers:{...signed,'X-CSRF-Token':'invalid'}});check('bad CSRF denied',r.status===403);
  r=await fetch(api+'/planning/grants',{method:'POST',headers:signed,body:JSON.stringify({consent:true,consent_policy_version:1,data_scope:'synthetic_evaluation'})});
  check('planning consent granted',r.status===200);const grant=await r.json();
  r=await fetch(api+'/planning/grants/'+grant.grant_id+'/revoke',{method:'POST',headers:signed,body:'{}'});check('consent revoked',r.status===200);
  r=await fetch(api+'/planning/grants/'+grant.grant_id+'/capabilities',{headers:signed});check('revoked grant denied',r.status===404);
  r=await fetch('/api/v1/user/logout',{method:'POST',headers:{Authorization:'Bearer '+TOKEN}});check('parent logout',r.status===200);
  r=await fetch(api+'/security/session',{headers:signed});check('old cookie denied after logout',r.status===401);
  document.getElementById('result').textContent=JSON.stringify({passed:true,checks});
})().catch(error=>document.getElementById('result').textContent=JSON.stringify({passed:false,error:String(error)}));
</script>"""
        return template.replace("TOKEN", json.dumps(self.token))

    def test_https_proxy_preserves_cookie_csrf_revocation_and_logout_boundaries(self):
        headers = {
            "Origin": self.origin,
            "X-Contexify-Assistant": "1",
            "Authorization": "Bearer " + self.token,
        }
        with httpx.Client(
            base_url=self.origin, verify=self.tls, trust_env=False
        ) as client:
            response = client.post(
                "/api/v1/assistant/security/web-session", headers=headers, json={}
            )
            self.assertEqual(response.status_code, 200, response.text)
            for attribute in ("HttpOnly", "Secure", "SameSite=strict", "Path=/"):
                self.assertIn(attribute, response.headers["set-cookie"])
            csrf = response.json()["csrf_token"]
            signed = {
                "X-Contexify-Assistant": "1",
                "X-CSRF-Token": csrf,
                "Origin": self.origin,
            }
            status_path = "/api/v1/assistant/security/session"
            self.assertEqual(client.get(status_path, headers=signed).status_code, 200)
            self.assertEqual(
                client.get(
                    status_path, headers={**signed, "X-CSRF-Token": "invalid"}
                ).status_code,
                403,
            )
            self.assertEqual(
                client.get(
                    status_path, headers={**signed, "Origin": "https://foreign.invalid"}
                ).status_code,
                403,
            )
            # The TLS proxy overwrites forwarded headers supplied by a caller.
            self.assertEqual(
                client.get(
                    status_path, headers={**signed, "X-Forwarded-Proto": "http"}
                ).status_code,
                200,
            )
            consent = {
                "consent": True,
                "consent_policy_version": 1,
                "data_scope": "synthetic_evaluation",
            }
            granted = client.post(
                "/api/v1/assistant/planning/grants", headers=signed, json=consent
            )
            self.assertEqual(granted.status_code, 200, granted.text)
            grant = granted.json()["grant_id"]
            path = "/api/v1/assistant/planning/grants/" + grant
            self.assertEqual(
                client.post(path + "/revoke", headers=signed, json={}).status_code, 200
            )
            self.assertEqual(
                client.get(path + "/capabilities", headers=signed).status_code, 404
            )
            self.assertEqual(
                client.post(
                    "/api/v1/user/logout",
                    headers={"Authorization": "Bearer " + self.token},
                ).status_code,
                200,
            )
            self.assertEqual(client.get(status_path, headers=signed).status_code, 401)


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["--serve-browser"]:
        case = HTTPSBoundaryTests(
            "test_https_proxy_preserves_cookie_csrf_revocation_and_logout_boundaries"
        )
        try:
            case.setUp()
            print(json.dumps({"origin": case.origin, "spki": case.spki}), flush=True)
            sys.stdin.readline()
        finally:
            case.doCleanups()
    else:
        unittest.main()
