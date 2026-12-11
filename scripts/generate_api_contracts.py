"""Generate client wire types from Pydantic schemas without importing the app.

Run with backend/venv/Scripts/python.exe -B scripts/generate_api_contracts.py.
Use --check in verification to reject stale generated files without writing them.
Check mode requires Node.js and installed frontend TypeScript dependencies.
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECKER = Path(__file__).with_name("check_api_contracts.cjs")
sys.path.insert(0, str(ROOT / "backend"))

from pydantic.json_schema import models_json_schema  # noqa: E402

from app.schemas import (  # noqa: E402
    assistant,
    assistant_alarm,
    assistant_application,
    assistant_brightness,
    assistant_communication,
    assistant_conversation,
    assistant_operations,
    assistant_planning,
    assistant_reminder,
    assistant_security,
    assistant_system,
    assistant_volume,
    chat,
    document,
    media,
    session,
    user,
)

MODELS = (
    assistant_conversation.ConversationConsent,
    assistant_conversation.ConversationTicket,
    assistant_conversation.ClockTimerAction,
    assistant_system.SystemControlAction,
    assistant_communication.CommunicationProposal,
    assistant_communication.CommunicationPlanningResponse,
    assistant_alarm.AlarmOperationRequest,
    assistant_alarm.AlarmSessionResponse,
    assistant_alarm.AlarmTaskView,
    assistant_alarm.AlarmClaim,
    assistant_alarm.AlarmReceiptRequest,
    assistant_alarm.AlarmResultRequest,
    assistant_reminder.ReminderOperationRequest,
    assistant_reminder.ReminderSessionResponse,
    assistant_reminder.ReminderTaskView,
    assistant_reminder.ReminderClaim,
    assistant_reminder.ReminderReceiptRequest,
    assistant_reminder.ReminderResultRequest,
    assistant_reminder.ReminderStorageView,
    assistant_reminder.ReminderCopySaved,
    assistant_reminder.ReminderCopyRequest,
    assistant_reminder.ReminderCopyPage,
    assistant_reminder.ReminderCopyPageRequest,
    assistant_reminder.ReminderIdentityRequest,
    assistant_application.ApplicationOperationRequest,
    assistant_application.ApplicationSessionResponse,
    assistant_application.ApplicationTaskView,
    assistant_application.ApplicationClaim,
    assistant_application.ApplicationReceiptRequest,
    assistant_application.ApplicationResultRequest,
    assistant_operations.OperationIdentity,
    assistant_operations.OperationBinding,
    assistant_operations.PercentOperationRequest,
    assistant_planning.PlanningGrantRequest,
    assistant_planning.PlanningGrant,
    assistant_planning.PlanningRequest,
    assistant_planning.PlanningActions,
    assistant_planning.PlanningFeedback,
    assistant_planning.PlanningResponse,
    assistant_planning.PlanningCapability,
    assistant_brightness.BrightnessSessionResponse,
    assistant_brightness.BrightnessTaskRequest,
    assistant_brightness.BrightnessTaskView,
    assistant_brightness.BrightnessClaim,
    assistant_brightness.BrightnessReceiptRequest,
    assistant_brightness.BrightnessResultRequest,
    assistant_volume.VolumeSessionResponse,
    assistant_volume.VolumeTaskRequest,
    assistant_volume.VolumeTaskView,
    assistant_volume.VolumeClaim,
    assistant_volume.VolumeReceiptRequest,
    assistant_volume.VolumeResultRequest,
    assistant.AssistantProposal,
    assistant.CapabilityDescriptor,
    assistant.CreateTaskRequest,
    assistant.SimulationSessionResponse,
    assistant.SimulationTaskView,
    assistant.ActionRevisionRequest,
    assistant.SimulationProofRequest,
    assistant.SimulationChallenge,
    assistant.SimulationPermit,
    assistant.ClaimRequest,
    assistant.SimulationClaim,
    assistant.SimulationResultRequest,
    assistant.SimulationReceiptRequest,
    assistant.SimulationEvent,
    assistant_security.EmptySecurityRequest,
    assistant_security.EnrollmentRequest,
    assistant_security.ChallengeResponse,
    assistant_security.ProofRequest,
    assistant_security.DeviceResponse,
    assistant_security.SecuritySessionResponse,
    assistant_security.WebSessionResponse,
    assistant_security.DeviceSessionResponse,
    assistant_security.SessionChallengeRequest,
    chat.ChatRequest,
    chat.MessageAcknowledgement,
    chat.StreamChunkResponse,
    document.DocumentUploadResponse,
    document.DocumentListResponse,
    document.DocumentChunksResponse,
    media.PaginatedAssetsResponse,
    media.AssetDeleteResponse,
    session.ChatSessionCreate,
    session.ChatSessionUpdate,
    session.TitleUpdatePayload,
    session.ModeUpdatePayload,
    session.PinUpdatePayload,
    session.SessionHistoryResponse,
    session.PaginatedChatSessionsResponse,
    user.UserRegisterRequest,
    user.UserLoginRequest,
    user.UserProfileUpdateRequest,
    user.UserPasswordChangeRequest,
    user.SendOtpRequest,
    user.SendOtpResponse,
    user.VerifyOtpLoginRequest,
    user.ResetPasswordWithOtpRequest,
    user.GoogleAuthRequest,
    user.UserResponse,
    user.AuthResponse,
    user.GuestAuthResponse,
)


def typescript(schema: dict) -> str:
    """Translate only schema forms used by our contracts; reject unknown forms."""
    if "$ref" in schema:
        return schema["$ref"].rsplit("/", 1)[1]
    if "anyOf" in schema:
        return " | ".join(typescript(part) for part in schema["anyOf"])
    if "oneOf" in schema:
        return " | ".join(typescript(part) for part in schema["oneOf"])
    if "enum" in schema:
        return " | ".join(json.dumps(value) for value in schema["enum"])
    if "const" in schema:
        return json.dumps(schema["const"])
    kind = schema.get("type")
    if kind == "array":
        return f"Array<{typescript(schema['items'])}>"
    if kind == "object":
        if "properties" in schema:
            required = set(schema.get("required", []))
            fields = [
                f"  {json.dumps(name)}{'' if name in required else '?'}: {typescript(value)};"
                for name, value in schema["properties"].items()
            ]
            return "{\n" + "\n".join(fields) + "\n}"
        extra = schema.get("additionalProperties", True)
        return f"Record<string, {typescript(extra) if isinstance(extra, dict) else 'unknown'}>"
    scalar = {
        "string": "string",
        "integer": "number",
        "number": "number",
        "boolean": "boolean",
        "null": "null",
    }
    if kind in scalar:
        return scalar[kind]
    if not schema or set(schema) <= {"title", "description", "default"}:
        return "unknown"
    raise ValueError(f"Unsupported contract schema: {schema}")


def render(models=MODELS) -> str:
    _, schema = models_json_schema([(model, "validation") for model in models])
    definitions = schema["$defs"]
    return (
        "// Generated by scripts/generate_api_contracts.py. Do not edit.\n"
        "// Wire contracts only; optimistic state and UI callbacks belong in index.ts.\n\n"
        + "\n\n".join(
            f"export type {name} = {typescript(value)};"
            for name, value in sorted(definitions.items())
        )
        + "\n"
    )


def verify_contracts(expected: str, sources: dict[str, str]) -> list[str]:
    """Compare type declarations with the existing frontend TypeScript parser."""
    try:
        result = subprocess.run(
            ["node", str(CHECKER)],
            input=json.dumps({"expected": expected, "sources": sources}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        )
    except FileNotFoundError:
        raise RuntimeError("Node.js is required to check API contracts.") from None
    except subprocess.TimeoutExpired:
        raise RuntimeError("API contract verification timed out.") from None
    if result.returncode not in (0, 1):
        raise RuntimeError(result.stderr.strip() or "API contract parser failed.")
    try:
        errors = json.loads(result.stdout)
    except json.JSONDecodeError:
        raise RuntimeError("API contract parser returned an invalid result.") from None
    if not isinstance(errors, list) or any(
        not isinstance(error, str) for error in errors
    ):
        raise RuntimeError("API contract parser returned an invalid result.")
    if result.returncode == 1 and not errors:
        raise RuntimeError("API contract parser failed without diagnostics.")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    generated = render()
    stale = []
    sources = {}
    for platform in ("frontend", "mobile"):
        target = ROOT / platform / "src/types/api-contracts.ts"
        if args.check:
            relative = target.relative_to(ROOT).as_posix()
            if not target.exists():
                stale.append(f"{relative}: missing file")
            else:
                sources[relative] = target.read_text(encoding="utf-8-sig")
        else:
            target.write_text(generated, encoding="utf-8")
    core = ROOT / "packages/assistant-core/src/contracts.ts"
    core_generated = render(
        tuple(
            model
            for model in MODELS
            if model.__module__
            in (
                "app.schemas.assistant",
                "app.schemas.assistant_planning",
                "app.schemas.assistant_communication",
                "app.schemas.assistant_conversation",
                "app.schemas.assistant_system",
                "app.schemas.assistant_reminder",
            )
        )
    )
    core_sources = {}
    if args.check:
        if not core.exists():
            stale.append("packages/assistant-core/src/contracts.ts: missing file")
        else:
            core_sources["packages/assistant-core/src/contracts.ts"] = core.read_text(
                encoding="utf-8-sig"
            )
    else:
        core.parent.mkdir(parents=True, exist_ok=True)
        core.write_text(core_generated, encoding="utf-8")
    if args.check and sources:
        try:
            stale.extend(verify_contracts(generated, sources))
            if core_sources:
                stale.extend(verify_contracts(core_generated, core_sources))
        except RuntimeError as error:
            print(str(error), file=sys.stderr)
            return 2
    if stale:
        print("Stale API contracts: " + ", ".join(stale), file=sys.stderr)
        return 1
    print("API contracts " + ("verified." if args.check else "generated."))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
