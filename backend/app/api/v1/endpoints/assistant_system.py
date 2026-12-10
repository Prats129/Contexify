"""Device-bound Android flashlight and settings operations."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.assistant.execution import require_enabled
from app.assistant.percent_control import ControlAuthority
from app.assistant.system_control import system_control
from app.schemas.assistant import (
    ActionRevisionRequest,
    ClaimRequest,
    SimulationChallenge,
    SimulationPermit,
    SimulationProofRequest,
)
from app.schemas.assistant_security import EmptySecurityRequest
from app.schemas.assistant_system import (
    SystemClaim,
    SystemOperationRequest,
    SystemReceiptRequest,
    SystemResultRequest,
    SystemSessionResponse,
    SystemTaskView,
)
from app.services.assistant_security import SecuritySession, require_security_session

router = APIRouter(dependencies=[Depends(require_enabled)])
Authority = Annotated[ControlAuthority, Depends(system_control.require_authority)]


@router.post("/sessions", response_model=SystemSessionResponse)
def session(
    payload: EmptySecurityRequest,
    management: Annotated[SecuritySession, Depends(require_security_session)],
):
    return system_control.create_session(management)


@router.post("/operations", response_model=SystemTaskView)
def create(payload: SystemOperationRequest, authority: Authority):
    return system_control.create_operation(authority, payload)


@router.post(
    "/tasks/{task_id}/authorization-challenge", response_model=SimulationChallenge
)
def challenge(task_id: str, payload: ActionRevisionRequest, authority: Authority):
    return system_control.authorization_challenge(
        authority, task_id, payload.expected_revision
    )


@router.post("/tasks/{task_id}/authorize", response_model=SimulationPermit)
def authorize(task_id: str, payload: SimulationProofRequest, authority: Authority):
    return system_control.authorize(authority, task_id, payload)


@router.post("/tasks/{task_id}/claim", response_model=SystemClaim)
def claim(task_id: str, payload: ClaimRequest, authority: Authority):
    return system_control.claim(authority, task_id, payload)


@router.post("/tasks/{task_id}/cancel", response_model=SystemTaskView)
def cancel(task_id: str, payload: EmptySecurityRequest, authority: Authority):
    return system_control.cancel(authority, task_id)


@router.post("/tasks/{task_id}/receipt-challenge", response_model=SimulationChallenge)
def receipt_challenge(task_id: str, payload: SystemResultRequest, authority: Authority):
    return system_control.receipt_challenge(authority, task_id, payload)


@router.post("/tasks/{task_id}/receipt", response_model=SystemTaskView)
def receipt(task_id: str, payload: SystemReceiptRequest, authority: Authority):
    return system_control.receipt(authority, task_id, payload)
