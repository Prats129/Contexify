"""Device-bound Android system control using the shared approval and receipt flow."""

from fastapi import HTTPException

from app.assistant.percent_control import PercentControl
from app.schemas.assistant_system import SystemControlAction, SystemTaskView


class AndroidSystemControl(PercentControl):
    def _result(self, row, result):
        if result.claim_id != row["claim_id"]:
            raise HTTPException(409, "Result belongs to another control claim.")
        expected = (
            "verified"
            if row["target"].startswith("flashlight_")
            else "handoff_requested"
        )
        if result.outcome not in (expected, "failed", "outcome_unknown"):
            raise HTTPException(
                409, "Outcome does not match the approved system action."
            )
        return {"claim_id": result.claim_id, "outcome": result.outcome}


system_control = AndroidSystemControl(
    "system", SystemControlAction, SystemTaskView, lambda: 1
)
