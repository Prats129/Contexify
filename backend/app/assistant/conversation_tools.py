"""Flat Live tool schemas generated from the existing reviewed action contracts.

The provider selects a function; it cannot invent the native capability tag or
schema version. Returned arguments are still untrusted and strictly validated.
"""

from copy import deepcopy
from typing import Any, get_args

from pydantic import TypeAdapter

from app.assistant.planning_catalog import planning_catalog
from app.schemas.assistant import (
    ActionInput,
    LegacyApplicationId,
    OpenApplicationAction,
)
from app.schemas.assistant_conversation import ConversationAction


def _specs() -> dict[str, tuple[str, dict[str, Any]]]:
    supported = {item.capability_id for item in planning_catalog("android")}
    definitions = TypeAdapter(ActionInput).json_schema()["$defs"]
    result = {}
    for definition in definitions.values():
        fields = definition["properties"]
        capability = fields["capability_id"]["const"]
        if capability not in supported:
            continue
        # Capability/version are owned by this binding, not generated arguments.
        parameters = {
            "type": "object",
            "properties": {
                key: value
                for key, value in fields.items()
                if key not in ("capability_id", "schema_version")
            },
            "required": [
                key
                for key in definition["required"]
                if key not in ("capability_id", "schema_version")
            ],
            "additionalProperties": False,
        }
        result["request_" + capability.replace(".", "_")] = (capability, parameters)
    return result


DEVICE_TOOLS = _specs()
LEGACY_APPS = get_args(LegacyApplicationId)
END_CONVERSATION_FUNCTION = {
    "name": "end_conversation",
    "description": "End this voice conversation only when the user clearly asks to stop or end it. "
    "Do not call for quotes, examples, hypothetical questions or requests to stop a device action. "
    "This closes voice, saves the chat and returns to wake listening when enabled.",
    "parameters_json_schema": {
        "type": "object",
        "properties": {},
        "additionalProperties": False,
    },
}


def live_functions(*, expanded_app_catalog: bool = False) -> list[dict]:
    def tool_parameters(capability: str, parameters: dict) -> dict:
        result = deepcopy(parameters)
        if capability == "application.open" and not expanded_app_catalog:
            result["properties"]["application_id"]["enum"] = list(LEGACY_APPS)
        return result

    return [
        {
            "name": name,
            "description": f"Propose {capability} for separate exact Android approval. "
            "Ask for missing or ambiguous values. Respect the parameter limits. "
            "Only request one action at a time and wait for its actual result.",
            "parameters_json_schema": tool_parameters(capability, parameters),
        }
        for name, (capability, parameters) in DEVICE_TOOLS.items()
    ]


def parse_device_action(
    name: str, arguments: object, *, expanded_app_catalog: bool = False
) -> ConversationAction:
    if name not in DEVICE_TOOLS or not isinstance(arguments, dict):
        raise ValueError("Unsupported conversation tool.")
    capability, parameters = DEVICE_TOOLS[name]
    if set(arguments) - set(parameters["properties"]) or not set(
        parameters["required"]
    ).issubset(arguments):
        raise ValueError("Unexpected tool arguments.")
    proposal = ConversationAction.model_validate(
        {"action": {**arguments, "capability_id": capability}}
    )
    if (
        not expanded_app_catalog
        and isinstance(proposal.action, OpenApplicationAction)
        and proposal.action.application_id not in LEGACY_APPS
    ):
        raise ValueError("Application requires the expanded Android catalog.")
    return proposal
