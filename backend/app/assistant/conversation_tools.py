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
from app.schemas.assistant_conversation import ClockTimerAction, ConversationAction
from app.schemas.assistant_system import LegacySystemTarget, SystemControlAction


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
SYSTEM_TOOL = "request_system_control"
LEGACY_SYSTEM_TARGETS = get_args(LegacySystemTarget)
SYSTEM_PARAMETERS: dict[str, Any] = {
    "type": "object",
    "properties": {
        "target": SystemControlAction.model_json_schema()["properties"]["target"]
    },
    "required": ["target"],
    "additionalProperties": False,
}
TIMER_TOOL = "request_clock_timer"
_TIMER_FIELDS = ClockTimerAction.model_json_schema()["properties"]
TIMER_PARAMETERS = {
    "type": "object",
    "properties": {key: _TIMER_FIELDS[key] for key in ("duration_seconds", "clock")},
    "required": ["duration_seconds"],
    "additionalProperties": False,
}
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


def live_functions(
    *,
    expanded_app_catalog: bool = False,
    system_controls: int = 0,
    clock_timers: bool = False,
) -> list[dict]:
    def tool_parameters(capability: str, parameters: dict) -> dict:
        result = deepcopy(parameters)
        if capability == "application.open" and not expanded_app_catalog:
            result["properties"]["application_id"]["enum"] = list(LEGACY_APPS)
        return result

    tools = [
        {
            "name": name,
            "description": f"Request {capability} through the Android device controls. "
            "Ask for missing or ambiguous values. Respect the parameter limits. "
            "Only request one action at a time and wait for its actual result.",
            "parameters_json_schema": tool_parameters(capability, parameters),
        }
        for name, (capability, parameters) in DEVICE_TOOLS.items()
    ]
    if system_controls:
        parameters = deepcopy(SYSTEM_PARAMETERS)
        description = (
            "Request a flashlight on/off change or open Android Wi-Fi or Bluetooth settings. "
            "Opening settings leaves the actual toggle to the user. "
        )
        if system_controls >= 2:
            description += (
                "For an explicit play, pause, next track or previous track request, "
                "send a media key to Android's current media player. Do not use media keys "
                "for a named app, track or playlist, or to pause the Assistant's voice. "
                "A handoff means Android received the key request; playback is unverified. "
            )
        else:
            parameters["properties"]["target"]["enum"] = list(LEGACY_SYSTEM_TARGETS)
        tools.append(
            {
                "name": SYSTEM_TOOL,
                "description": description
                + "Wait for the result and report it accurately.",
                "parameters_json_schema": parameters,
            }
        )
    if clock_timers:
        tools.append(
            {
                "name": TIMER_TOOL,
                "description": "Request an Android Clock countdown for an exact duration in seconds. "
                "Ask if the duration is missing or ambiguous. Specify a Clock app only if the user names one. "
                "Wait for native approval and the actual result. A handoff is not proof the timer started.",
                "parameters_json_schema": deepcopy(TIMER_PARAMETERS),
            }
        )
    return tools


def parse_device_action(
    name: str,
    arguments: object,
    *,
    expanded_app_catalog: bool = False,
    system_controls: int = 0,
    clock_timers: bool = False,
) -> ConversationAction:
    if name == TIMER_TOOL and clock_timers and isinstance(arguments, dict):
        if "duration_seconds" not in arguments or set(arguments) - {
            "duration_seconds",
            "clock",
        }:
            raise ValueError("Unexpected timer tool arguments.")
        return ConversationAction.model_validate(
            {"action": {**arguments, "capability_id": "clock.timer"}}
        )
    if name == SYSTEM_TOOL and system_controls and isinstance(arguments, dict):
        if set(arguments) != {"target"}:
            raise ValueError("Unexpected system tool arguments.")
        if system_controls < 2 and arguments["target"] not in LEGACY_SYSTEM_TARGETS:
            raise ValueError(
                "System target requires a newer Android capability version."
            )
        return ConversationAction.model_validate(
            {"action": {**arguments, "capability_id": "system.control"}}
        )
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
