"""Exact Android system actions and their signed operation evidence."""

from typing import Literal

from pydantic import Field

from app.schemas.assistant import (
    ActionRevisionRequest,
    SimulationProofRequest,
    VersionOne,
)
from app.schemas.assistant_operations import OperationIdentity
from app.schemas.assistant_security import SecurityModel

LegacySystemTarget = Literal[
    "flashlight_on", "flashlight_off", "wifi_settings", "bluetooth_settings"
]
MediaPlaybackTarget = Literal[
    "media_play", "media_pause", "media_next", "media_previous"
]


class SystemControlAction(SecurityModel):
    capability_id: Literal["system.control"]
    schema_version: VersionOne = 1
    target: Literal[LegacySystemTarget, MediaPlaybackTarget]


class SystemOperationRequest(OperationIdentity):
    action: SystemControlAction


class SystemSessionResponse(SecurityModel):
    access_token: str
    expires_at: float
    scope: Literal["assistant:system"]


class SystemClaim(SecurityModel):
    claim_id: str
    action_revision: int
    execution: Literal["android_system_control"]
    expires_at: float


class SystemEvidence(SecurityModel):
    outcome: Literal["verified", "handoff_requested", "failed", "outcome_unknown"]


class SystemResultRequest(ActionRevisionRequest, SystemEvidence):
    claim_id: str = Field(min_length=36, max_length=36)


class SystemReceiptRequest(SystemResultRequest, SimulationProofRequest):
    pass


class SystemTaskView(SecurityModel):
    task_id: str
    mode: Literal["system"] = "system"
    action: SystemControlAction
    revision: int
    state: Literal[
        "awaiting_confirmation",
        "authorized",
        "executing",
        "verified",
        "handoff_requested",
        "failed",
        "outcome_unknown",
        "cancelled",
        "expired",
    ]
    result: SystemEvidence | None = None
