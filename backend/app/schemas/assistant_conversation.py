"""Separate explicit permission to send non-sensitive live microphone audio."""

from typing import Annotated, Literal

from pydantic import BeforeValidator

from app.schemas.assistant import ActionInput, VersionOne
from app.schemas.assistant_security import SecurityModel


def explicit_consent(value: object) -> bool:
    if value is not True:
        raise ValueError("Explicit conversation consent required.")
    return True


class ConversationConsent(SecurityModel):
    consent: Annotated[Literal[True], BeforeValidator(explicit_consent)]
    consent_policy_version: VersionOne
    data_scope: Literal["non_sensitive_live_audio"]


class ConversationTicket(SecurityModel):
    session_id: str
    ticket: str
    expires_at: float
    connect_before: float
    protocol_version: VersionOne = 1


class ConversationAction(SecurityModel):
    action: ActionInput
