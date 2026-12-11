"""Isolated settings validation: no .env, application startup, or provider access.

Run: backend/venv/Scripts/python.exe -B backend/tests/test_configuration.py
"""

import ast
import os
import tempfile
import unittest
import warnings
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

from pydantic import PydanticDeprecatedSince20, ValidationError

BACKEND = Path(__file__).resolve().parents[1]


def settings_namespace():
    path = BACKEND / "app/core/config.py"
    tree = ast.parse(path.read_text(encoding="utf-8"))
    nodes = []
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "settings"
            for target in node.targets
        ):
            break
        nodes.append(node)
    namespace = {"__file__": str(path), "__name__": "isolated_settings"}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", PydanticDeprecatedSince20)
        exec(
            compile(ast.Module(body=nodes, type_ignores=[]), str(path), "exec"),
            namespace,
        )
    return namespace


def settings_class():
    return settings_namespace()["Settings"]


Settings = settings_class()


class ConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.environment = patch.dict(os.environ, {}, clear=True)
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.directory = tempfile.TemporaryDirectory(prefix="contexify-config-")
        self.addCleanup(self.directory.cleanup)

    def config(self, **values):
        return Settings(_env_file=None, DATA_DIR=Path(self.directory.name), **values)

    def test_explicit_configuration_file_does_not_merge_default_dotenv(self):
        namespace = settings_namespace()
        cls = namespace["Settings"]
        directory = Path(self.directory.name)
        default = directory / "default.env"
        default.write_text("GEMINI_API_KEY=fixture-must-not-load\n", encoding="utf-8")
        selected = directory / "test.env"
        selected.write_text(
            f"DATA_DIR={directory.as_posix()}\nDB_MODE=local\n", encoding="utf-8"
        )
        cls.model_config["env_file"] = str(default)
        with patch.dict(os.environ, {"CONTEXIFY_ENV_FILE": str(selected)}):
            config = cls(_env_file=namespace["_configuration_env_file"]())
        self.assertEqual(config.DATA_DIR, directory)
        self.assertEqual(config.GEMINI_API_KEY, "")

    def test_missing_selected_configuration_file_never_falls_back(self):
        namespace = settings_namespace()
        with patch.dict(
            os.environ,
            {"CONTEXIFY_ENV_FILE": str(Path(self.directory.name) / "missing.env")},
        ):
            with self.assertRaises(FileNotFoundError):
                namespace["_configuration_env_file"]()
        with patch.dict(os.environ, {"CONTEXIFY_ENV_FILE": self.directory.name}):
            with self.assertRaises(ValueError):
                namespace["_configuration_env_file"]()

    def cloud(self):
        return dict(
            DB_MODE="cloud",
            TURSO_DATABASE_URL="libsql://fixture.invalid",
            TURSO_AUTH_TOKEN="fixture-token",
            PINECONE_API_KEY="fixture-key",
            PINECONE_INDEX_NAME="fixture-index",
        )

    def r2(self):
        return dict(
            CLOUDFLARE_R2_ACCOUNT_ID="fixture-account",
            CLOUDFLARE_R2_ACCESS_KEY_ID="fixture-key",
            CLOUDFLARE_R2_SECRET_ACCESS_KEY="fixture-secret",
        )

    def test_fresh_local_install_needs_no_cloud_credentials_or_directories(self):
        config = self.config()
        self.assertEqual(config.DB_MODE, "local")
        self.assertEqual(config.STORAGE_MODE, "local")
        self.assertFalse(config.is_cloudflare_r2_configured)
        self.assertFalse(config.CHROMA_PERSIST_DIR.exists())

    def test_planning_requires_security_but_neither_simulation_nor_execution(self):
        self.assertFalse(self.config().ASSISTANT_PLANNING_ENABLED)
        with self.assertRaises(ValidationError):
            self.config(ASSISTANT_PLANNING_ENABLED=True)
        config = self.config(
            ASSISTANT_PLANNING_ENABLED=True,
            ASSISTANT_SECURITY_ENABLED=True,
            ASSISTANT_API_ORIGIN="https://api.fixture.invalid",
            ASSISTANT_WEB_ORIGINS=["https://web.fixture.invalid"],
            CORS_ORIGINS=["https://web.fixture.invalid"],
        )
        self.assertTrue(config.ASSISTANT_PLANNING_ENABLED)
        self.assertFalse(config.ASSISTANT_SIMULATION_ENABLED)
        self.assertFalse(config.ASSISTANT_EXECUTION_ENABLED)

    def test_conversation_requires_security_and_explicit_free_tier_acknowledgement(
        self,
    ):
        self.assertFalse(self.config().ASSISTANT_CONVERSATION_ENABLED)
        for extra in ({}, {"ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED": True}):
            with self.assertRaises(ValidationError):
                self.config(ASSISTANT_CONVERSATION_ENABLED=True, **extra)
        base = dict(
            ASSISTANT_SECURITY_ENABLED=True,
            ASSISTANT_API_ORIGIN="https://api.fixture.invalid",
            ASSISTANT_WEB_ORIGINS=["https://web.fixture.invalid"],
            CORS_ORIGINS=["https://web.fixture.invalid"],
            ASSISTANT_CONVERSATION_ENABLED=True,
        )
        with self.assertRaises(ValidationError):
            self.config(**base)
        config = self.config(**base, ASSISTANT_CONVERSATION_FREE_TIER_CONFIRMED=True)
        self.assertFalse(config.ASSISTANT_PLANNING_ENABLED)
        self.assertFalse(config.ASSISTANT_EXECUTION_ENABLED)

    def test_request_budgets_are_configurable_and_cannot_be_disabled_with_zero(self):
        names = [
            name for name in Settings.model_fields if name.startswith("RATE_LIMIT_")
        ]
        self.assertEqual(len(names), 9)
        for name in names:
            with self.subTest(name=name):
                self.assertEqual(getattr(self.config(**{name: 7}), name), 7)
                for value in (0, -1):
                    with self.assertRaises(ValidationError):
                        self.config(**{name: value})

    def test_cloud_credentials_are_required_without_exposing_values(self):
        for field in (
            "TURSO_DATABASE_URL",
            "TURSO_AUTH_TOKEN",
            "PINECONE_API_KEY",
            "PINECONE_INDEX_NAME",
        ):
            values = self.cloud()
            values[field] = "  "
            with self.subTest(field=field), self.assertRaises(ValidationError) as error:
                self.config(**values)
            self.assertIn(field, str(error.exception))
            self.assertNotIn("fixture-token", str(error.exception))
            self.assertNotIn("fixture-key", str(error.exception))

    def test_explicit_mixed_backends_and_legacy_aliases(self):
        for mode in ("cloud", " TURSO-PINECONE ", "production", "turso", "pinecone"):
            values = self.cloud()
            values["DB_MODE"] = mode
            self.assertEqual(self.config(**values).DB_MODE, "cloud")
        self.config(DB_MODE="cloud", DATABASE_TYPE="sqlite", VECTOR_STORE_TYPE="chroma")
        self.config(
            DATABASE_TYPE="turso",
            VECTOR_STORE_TYPE="chromadb",
            TURSO_DATABASE_URL="libsql://fixture.invalid",
            TURSO_AUTH_TOKEN="fixture",
        )
        self.config(
            DATABASE_TYPE="sqlite",
            VECTOR_STORE_TYPE="pinecone",
            PINECONE_API_KEY="fixture",
        )
        for field, value in (
            ("DATABASE_TYPE", "turso"),
            ("VECTOR_STORE_TYPE", "pinecone"),
        ):
            with self.subTest(field=field), self.assertRaises(ValidationError):
                self.config(**{field: value})

    def test_resource_names_are_not_treated_as_placeholder_credentials(self):
        cloud = self.cloud()
        cloud["PINECONE_INDEX_NAME"] = "changeme-index"
        self.config(**cloud)
        self.config(
            STORAGE_MODE="cloudflare",
            CLOUDFLARE_R2_BUCKET_NAME="changeme-bucket",
            **self.r2(),
        )

    def test_unknown_modes_and_placeholder_credentials_fail(self):
        for field in ("DB_MODE", "DATABASE_TYPE", "VECTOR_STORE_TYPE", "STORAGE_MODE"):
            with self.subTest(field=field), self.assertRaises(ValidationError):
                self.config(**{field: "typo"})
        values = self.cloud()
        values["TURSO_AUTH_TOKEN"] = "paste_token_here"
        with self.assertRaises(ValidationError):
            self.config(**values)

    def test_explicit_r2_requires_complete_credentials_and_endpoint(self):
        with self.assertRaises(ValidationError):
            self.config(STORAGE_MODE="cloudflare")
        for field in self.r2():
            values = self.r2()
            values[field] = ""
            with self.subTest(field=field), self.assertRaises(ValidationError):
                self.config(STORAGE_MODE="cloudflare", **values)
        config = self.config(STORAGE_MODE="R2", **self.r2())
        self.assertTrue(config.is_cloudflare_r2_configured)
        values = self.r2()
        values.pop("CLOUDFLARE_R2_ACCOUNT_ID")
        config = self.config(
            STORAGE_MODE="cloudflare",
            CLOUDFLARE_R2_ENDPOINT_URL="https://fixture.invalid",
            **values,
        )
        self.assertTrue(config.is_cloudflare_r2_configured)

    def test_implicit_r2_preserves_existing_deployments_and_rejects_partial_setup(self):
        self.assertTrue(self.config(**self.r2()).is_cloudflare_r2_configured)
        with self.assertRaises(ValidationError):
            self.config(CLOUDFLARE_R2_ACCESS_KEY_ID="fixture-key")
        self.assertFalse(
            self.config(STORAGE_MODE="disk", **self.r2()).is_cloudflare_r2_configured
        )

    def test_backend_selectors_follow_validated_mode_not_credential_presence(self):
        for relative, name, override, remote in (
            ("db/database.py", "is_turso_configured", "DATABASE_TYPE", "turso"),
            (
                "repositories/vector_store.py",
                "is_pinecone_configured",
                "VECTOR_STORE_TYPE",
                "pinecone",
            ),
        ):
            path = BACKEND / "app" / relative
            tree = ast.parse(path.read_text(encoding="utf-8"))
            function = next(
                n
                for n in tree.body
                if isinstance(n, ast.FunctionDef) and n.name == name
            )
            for mode, explicit, expected in (
                ("local", "", False),
                ("cloud", "", True),
                ("local", remote, True),
                ("cloud", "local", False),
            ):
                with self.subTest(selector=name, mode=mode, explicit=explicit):
                    namespace: dict[str, Any] = {
                        "settings": SimpleNamespace(
                            DB_MODE=mode, **{override: explicit}
                        )
                    }
                    exec(
                        compile(
                            ast.Module(body=[function], type_ignores=[]),
                            str(path),
                            "exec",
                        ),
                        namespace,
                    )
                    self.assertEqual(namespace[name](), expected)

    def test_assistant_security_is_opt_in_and_requires_exact_https_origins(self):
        self.assertFalse(self.config().ASSISTANT_SECURITY_ENABLED)
        self.assertFalse(self.config().ASSISTANT_SIMULATION_ENABLED)
        self.assertFalse(self.config().ASSISTANT_EXECUTION_ENABLED)
        with self.assertRaises(ValidationError):
            self.config(ASSISTANT_EXECUTION_ENABLED=True)
        with self.assertRaises(ValidationError):
            self.config(ASSISTANT_SIMULATION_ENABLED=True)
        values = dict(
            ASSISTANT_SECURITY_ENABLED=True,
            ASSISTANT_API_ORIGIN="https://api.example.invalid",
            ASSISTANT_WEB_ORIGINS=["https://web.example.invalid"],
            CORS_ORIGINS=["https://web.example.invalid"],
        )
        self.assertTrue(self.config(**values).ASSISTANT_SECURITY_ENABLED)
        self.assertTrue(
            self.config(
                **values, ASSISTANT_EXECUTION_ENABLED=True
            ).ASSISTANT_EXECUTION_ENABLED
        )
        self.assertTrue(
            self.config(
                **values, ASSISTANT_SIMULATION_ENABLED=True
            ).ASSISTANT_SIMULATION_ENABLED
        )
        for field, invalid in [
            ("ASSISTANT_API_ORIGIN", "http://api.example.invalid"),
            ("ASSISTANT_API_ORIGIN", "https://api.example.invalid/"),
            ("ASSISTANT_API_ORIGIN", "https://private@api.example.invalid"),
            ("ASSISTANT_API_ORIGIN", "https://api.example.invalid?secret=x"),
            ("ASSISTANT_WEB_ORIGINS", ["*"]),
            ("ASSISTANT_WEB_ORIGINS", []),
            ("CORS_ORIGINS", ["*"]),
            ("CORS_ORIGINS", ["https://another.example.invalid"]),
            ("ASSISTANT_SESSION_TTL_SECONDS", 901),
            ("ASSISTANT_FRESH_AUTH_SECONDS", 301),
        ]:
            with (
                self.subTest(field=field, invalid=invalid),
                self.assertRaises(ValidationError),
            ):
                self.config(**{**values, field: invalid})


if __name__ == "__main__":
    unittest.main()
