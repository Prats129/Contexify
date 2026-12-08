"""Separate explicit permission to send non-sensitive live microphone audio."""

from typing import Annotated, Literal

from pydantic import BeforeValidator, Field, model_validator

from app.schemas.assistant import ActionInput, VersionOne
from app.schemas.assistant_security import SecurityModel
from app.schemas.assistant_system import SystemControlAction


def explicit_consent(value: object) -> bool:
    if value is not True:
        raise ValueError("Explicit conversation consent required.")
    return True


class ConversationConsent(SecurityModel):
    consent: Annotated[Literal[True], BeforeValidator(explicit_consent)]
    consent_policy_version: VersionOne
    data_scope: Literal["non_sensitive_live_audio"]
    chat_session_id: str | None = Field(default=None, min_length=1, max_length=128)
    history_consent: (
        Annotated[Literal[True], BeforeValidator(explicit_consent)] | None
    ) = None

    @model_validator(mode="after")
    def require_history_consent(self):
        if (self.chat_session_id is None) != (self.history_consent is None):
            raise ValueError(
                "Saved conversation requires explicit non-sensitive history consent."
            )
        return self


class ConversationTicket(SecurityModel):
    session_id: str
    ticket: str
    expires_at: float
    connect_before: float
    protocol_version: VersionOne = 1


class BackgroundConversationAccess(SecurityModel):
    access_token: str
    device_id: str
    expires_at: float
    scope: Literal["conversation:live"]


class ClockTimerAction(SecurityModel):
    capability_id: Literal["clock.timer"]
    schema_version: VersionOne = 1
    duration_seconds: int = Field(ge=1, le=86400)
    clock: Literal["auto", "google", "android", "samsung"] = "auto"


class ConversationAction(SecurityModel):
    action: ActionInput | SystemControlAction | ClockTimerAction
